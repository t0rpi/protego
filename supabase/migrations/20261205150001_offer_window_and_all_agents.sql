-- An offer goes to every available agent at once and the first to
-- accept gets the mission; an agent has three minutes to answer.
-- Founder decision of 2026-12-05, 22:50, which changes closed decision
-- 13 of the master prompt (a 45-second window, one agent at a time):
-- "45 de secunde e puțin" while there are few agents, and with several
-- available the client should not wait for them to be tried one by one.
--
--   dispatch_settings                      how long an agent has to
--                                          answer, per city (not in code)
--   offer_window_seconds(city)             that value
--   create_mission_offer(mission, agent)   as before, for an agent the
--                                          dispatcher picks; several
--                                          agents may now hold an offer
--                                          for the same mission
--   offer_mission_to_available_agents()    one offer to each agent who
--                                          can take the mission now
--   accept_mission_offer(offer)            the first acceptance wins;
--                                          the second agent is told the
--                                          mission was taken
--
-- A dispatcher still sends every offer: nothing goes out on its own,
-- and a high-risk mission still reaches the queue only after a
-- dispatcher confirms it. The rule "no offer without a valid card hold"
-- (20261205140001) applies to both ways of sending.
--
-- Idempotent. Touches no existing mission, offer or payment row.

-- ---------------------------------------------------------------------
-- 1. How long an agent has to answer
-- ---------------------------------------------------------------------
create table if not exists public.dispatch_settings (
  city text primary key,
  offer_seconds integer not null default 180,
  updated_at timestamptz not null default now(),
  constraint dispatch_settings_offer_seconds_range check (offer_seconds between 30 and 900)
);

comment on table public.dispatch_settings is
  'Dispatch settings per city. offer_seconds: how long an agent has to answer a mission offer (founder decision 2026-12-05: 3 minutes during the pilot).';

alter table public.dispatch_settings enable row level security;

drop policy if exists "signed-in users can read dispatch settings" on public.dispatch_settings;
create policy "signed-in users can read dispatch settings"
  on public.dispatch_settings for select
  to authenticated
  using (true);

drop policy if exists "admin can change dispatch settings" on public.dispatch_settings;
create policy "admin can change dispatch settings"
  on public.dispatch_settings for all
  to authenticated
  using (coalesce(public.current_user_role() = 'admin', false))
  with check (coalesce(public.current_user_role() = 'admin', false));

revoke all on public.dispatch_settings from anon;
grant select, insert, update, delete on public.dispatch_settings to authenticated;
grant all on public.dispatch_settings to service_role;

insert into public.dispatch_settings (city, offer_seconds)
values ('Oradea', 180)
on conflict (city) do nothing;

-- A city with no row of its own uses the column default.
create or replace function public.offer_window_seconds(p_city text)
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select ds.offer_seconds from public.dispatch_settings ds where ds.city = p_city),
    180
  );
$$;

comment on function public.offer_window_seconds(text) is
  'How many seconds an agent has to answer a mission offer in a city (dispatch_settings).';

revoke all on function public.offer_window_seconds(text) from public, anon;
grant execute on function public.offer_window_seconds(text) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- 2. An offer to an agent the dispatcher picks
-- ---------------------------------------------------------------------
-- Same function as in 20261205140001. Two changes: the answer window
-- comes from dispatch_settings, and "already pending" is checked per
-- agent, not per mission.
create or replace function public.create_mission_offer(p_mission_id uuid, p_agent_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_mission public.missions%rowtype;
  v_agent public.agents%rowtype;
  v_offer_id uuid;
begin
  if not coalesce(public.current_user_role() in ('dispatcher', 'admin'), false) then
    raise exception 'only a dispatcher or admin can create a mission offer';
  end if;

  select * into v_mission from public.missions where id = p_mission_id;
  if not found then
    raise exception 'mission % not found', p_mission_id;
  end if;
  if v_mission.status <> 'confirmed' then
    raise exception 'mission % is not in the unassigned pool (status=%)', p_mission_id, v_mission.status;
  end if;

  -- Paid in advance (founder rule, C3): no agent is sent for a mission
  -- whose amount is no longer held on the client's card.
  if not exists (
    select 1 from public.mission_payment_holds(p_mission_id) h where h.kind = 'mission'
  ) then
    raise exception 'no_valid_hold: the amount for mission % is not held on the client''s card any more', p_mission_id
      using errcode = 'PT002';
  end if;

  select * into v_agent from public.agents where id = p_agent_id;
  if not found then
    raise exception 'agent % not found', p_agent_id;
  end if;
  if v_agent.status <> 'active' then
    raise exception 'agent % is not active (status=%)', p_agent_id, v_agent.status;
  end if;
  if not v_agent.is_available then
    raise exception 'agent % is not available', p_agent_id;
  end if;
  if not public.agent_has_no_expired_documents(p_agent_id) then
    raise exception 'agent % has an expired document — cannot receive offers (repository-audit.md §6)', p_agent_id;
  end if;

  -- One offer waiting per agent. Several agents may hold an offer for
  -- the same mission at once: the first to accept gets it (founder
  -- decision of 2026-12-05).
  if exists (
    select 1 from public.mission_offers
    where mission_id = p_mission_id and agent_id = p_agent_id and status = 'pending' and expires_at > now()
  ) then
    raise exception 'agent % already has a pending offer for mission %', p_agent_id, p_mission_id;
  end if;

  insert into public.mission_offers (mission_id, agent_id, expires_at)
  values (
    p_mission_id, p_agent_id,
    now() + make_interval(secs => public.offer_window_seconds(v_mission.city))
  )
  returning id into v_offer_id;

  return v_offer_id;
end;
$$;

-- ---------------------------------------------------------------------
-- 3. One offer to each agent who can take the mission now
-- ---------------------------------------------------------------------
-- Active, available, with valid documents, not on another mission that
-- is under way, and without an offer for this mission still waiting.
-- Returns how many offers went out (0 when nobody can take it).
create or replace function public.offer_mission_to_available_agents(p_mission_id uuid)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_mission public.missions%rowtype;
  v_expires_at timestamptz;
  v_count integer;
begin
  if not coalesce(public.current_user_role() in ('dispatcher', 'admin'), false) then
    raise exception 'only a dispatcher or admin can create a mission offer';
  end if;

  select * into v_mission from public.missions where id = p_mission_id;
  if not found then
    raise exception 'mission % not found', p_mission_id;
  end if;
  if v_mission.status <> 'confirmed' then
    raise exception 'mission % is not in the unassigned pool (status=%)', p_mission_id, v_mission.status;
  end if;

  if not exists (
    select 1 from public.mission_payment_holds(p_mission_id) h where h.kind = 'mission'
  ) then
    raise exception 'no_valid_hold: the amount for mission % is not held on the client''s card any more', p_mission_id
      using errcode = 'PT002';
  end if;

  v_expires_at := now() + make_interval(secs => public.offer_window_seconds(v_mission.city));

  with sent as (
    insert into public.mission_offers (mission_id, agent_id, expires_at)
    select p_mission_id, a.id, v_expires_at
    from public.agents a
    where a.status = 'active'
      and a.is_available
      and public.agent_has_no_expired_documents(a.id)
      and not exists (
        select 1
        from public.mission_offers busy
        join public.missions bm on bm.id = busy.mission_id
        where busy.agent_id = a.id
          and busy.status = 'accepted'
          and bm.status in ('assigned', 'enroute', 'arrived', 'active')
      )
      and not exists (
        select 1 from public.mission_offers waiting
        where waiting.mission_id = p_mission_id
          and waiting.agent_id = a.id
          and waiting.status = 'pending'
          and waiting.expires_at > now()
      )
    returning 1
  )
  select count(*)::integer into v_count from sent;

  return v_count;
end;
$$;

comment on function public.offer_mission_to_available_agents(uuid) is
  'Sends a mission offer to every agent who can take the mission now; the first to accept gets it. Dispatcher or admin. Returns how many offers went out.';

revoke all on function public.offer_mission_to_available_agents(uuid) from public, anon;
grant execute on function public.offer_mission_to_available_agents(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- 4. The first acceptance wins
-- ---------------------------------------------------------------------
-- Same function as in 20260731110002, with acceptances of one mission
-- taken one at a time and a clear answer for the agent who came second.
create or replace function public.accept_mission_offer(p_offer_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_offer public.mission_offers%rowtype;
begin
  select * into v_offer from public.mission_offers where id = p_offer_id;
  if not found then
    raise exception 'offer % not found', p_offer_id;
  end if;
  if v_offer.agent_id is distinct from auth.uid() then
    raise exception 'only the offered agent can accept this offer';
  end if;

  -- With an offer out to several agents, two may accept in the same
  -- instant. The mission row is locked first, so acceptances of one
  -- mission are taken one at a time, and the offer is read again once
  -- the lock is held: the second agent then finds the offer already
  -- declined in favour of the first.
  perform 1 from public.missions m where m.id = v_offer.mission_id for update;
  select * into v_offer from public.mission_offers where id = p_offer_id;

  if v_offer.status <> 'pending' then
    if exists (
      select 1 from public.mission_offers mo
      where mo.mission_id = v_offer.mission_id and mo.status = 'accepted' and mo.id <> p_offer_id
    ) then
      raise exception 'offer_taken: another agent has already accepted this mission'
        using errcode = 'PT003';
    end if;
    raise exception 'offer % is no longer pending (status=%)', p_offer_id, v_offer.status;
  end if;
  if exists (
    select 1 from public.mission_offers mo
    where mo.mission_id = v_offer.mission_id and mo.status = 'accepted'
  ) then
    raise exception 'offer_taken: another agent has already accepted this mission'
      using errcode = 'PT003';
  end if;
  if now() > v_offer.expires_at then
    raise exception 'offer % has expired', p_offer_id;
  end if;
  if not public.agent_has_no_expired_documents(v_offer.agent_id) then
    raise exception 'agent has an expired document — cannot accept missions (repository-audit.md §6)';
  end if;

  update public.mission_offers set status = 'accepted', responded_at = now() where id = p_offer_id;

  update public.mission_offers
  set status = 'declined', responded_at = now()
  where mission_id = v_offer.mission_id and id <> p_offer_id and status = 'pending';

  update public.missions set status = 'assigned' where id = v_offer.mission_id;
end;
$$;

-- ---------------------------------------------------------------------
-- 5. The notification no longer says "45 seconds"
-- ---------------------------------------------------------------------
-- Same function as in 20260808110001, one sentence changed.
create or replace function public.notify_event(
  p_user_id uuid,
  p_event public.notification_event,
  p_mission_id uuid default null,
  p_payload jsonb default null
) returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_prefs public.notification_preferences%rowtype;
  v_token record;
  v_status text;
  v_title text := 'PROTEGO';
  v_body text;
begin
  select * into v_prefs from public.notification_preferences where user_id = p_user_id;

  v_body := case p_event
    when 'offer_received' then 'Ai o ofertă nouă de misiune. Deschide aplicația ca să o accepți sau să o refuzi.'
    when 'mission_confirmed' then 'Misiunea ta a fost confirmată.'
    when 'agent_arrived' then 'Agentul tău a ajuns la locul de preluare.'
    when 'mission_completed' then 'Misiunea s-a încheiat. Mulțumim!'
    when 'sos_acknowledged' then 'Alerta ta SOS a fost preluată de dispecerat.'
    else p_event::text
  end;

  if coalesce(v_prefs.push_enabled, true) then
    for v_token in select expo_push_token from public.push_tokens where user_id = p_user_id loop
      v_status := 'stub_logged';
      begin
        perform net.http_post(
          url := 'https://exp.host/--/api/v2/push/send',
          body := jsonb_build_object(
            'to', v_token.expo_push_token,
            'title', v_title,
            'body', v_body,
            'data', coalesce(p_payload, '{}'::jsonb)
          )
        );
        v_status := 'attempted';
      exception when others then
        -- Best-effort only — a missing/unreachable pg_net egress in
        -- this environment must never block the notification_log
        -- record from being written (that record is the real,
        -- pgTAP-tested contract; the HTTP call is not).
        v_status := 'stub_logged';
      end;

      insert into public.notification_log (user_id, event, channel, mission_id, payload, provider_status)
      values (p_user_id, p_event, 'push', p_mission_id, p_payload, v_status);
    end loop;
  end if;

  if coalesce(v_prefs.sms_enabled, true) then
    insert into public.notification_log (user_id, event, channel, mission_id, payload, provider_status)
    values (p_user_id, p_event, 'sms', p_mission_id, p_payload, 'stub_logged');
  end if;
end;
$$;
