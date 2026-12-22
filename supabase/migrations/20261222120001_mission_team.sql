-- A mission with a team of two or three agents (registry B8).
--
-- Until now the app SOLD two or three agents (the client is charged for
-- each one at Escort and at Dedicated agent) but could send, follow and
-- pay only one: the first acceptance moved the mission to "assigned" and
-- turned every other offer down, and at the end one agent was paid 55%
-- of the labour of the whole team.
--
-- What this changes:
--   * a mission stays in the dispatch queue ("confirmed") until as many
--     agents have accepted as the client asked for (missions.agent_count);
--     only then does it become "assigned";
--   * the dispatcher can keep sending offers for it meanwhile; an agent
--     who has accepted and waits can step out again;
--   * the first agent to accept is the TEAM LEAD: only the lead (or a
--     dispatcher) moves the mission forward (on the way, arrived, start
--     with the client's code, end). Every member keeps what they had:
--     the brief, the chat, SOS, incident reports;
--   * at the end, and when a dispatcher closes a mission, every member
--     gets a row in agent_earnings: the agents' share of the labour,
--     split equally, with the per-mission minimum kept for each;
--   * cancelling stays free for the client until the team is complete.
--
-- A mission with one agent behaves exactly as before.

-- ---------------------------------------------------------------------
-- 1. Helpers (internal: called from the functions and views below)
-- ---------------------------------------------------------------------
create or replace function public.mission_accepted_count(p_mission_id uuid)
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select count(*)::integer
  from public.mission_offers mo
  where mo.mission_id = p_mission_id and mo.status = 'accepted';
$$;

comment on function public.mission_accepted_count(uuid) is
  'How many agents have accepted this mission. Internal.';

create or replace function public.mission_lead_agent(p_mission_id uuid)
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select mo.agent_id
  from public.mission_offers mo
  where mo.mission_id = p_mission_id and mo.status = 'accepted'
  order by mo.responded_at, mo.id
  limit 1;
$$;

comment on function public.mission_lead_agent(uuid) is
  'The team lead of a mission: the agent whose acceptance came first. If the lead steps out, the next one becomes lead. Internal.';

revoke all on function public.mission_accepted_count(uuid) from public, anon, authenticated;
revoke all on function public.mission_lead_agent(uuid) from public, anon, authenticated;
grant execute on function public.mission_accepted_count(uuid) to service_role;
grant execute on function public.mission_lead_agent(uuid) to service_role;

-- ---------------------------------------------------------------------
-- 2. One earnings row per agent of the mission (was: one per mission)
-- ---------------------------------------------------------------------
alter table public.agent_earnings drop constraint agent_earnings_mission_id_key;
alter table public.agent_earnings
  add constraint agent_earnings_mission_agent_key unique (mission_id, agent_id);

-- ---------------------------------------------------------------------
-- 3. Accepting: the mission is assigned when the team is complete
-- ---------------------------------------------------------------------
create or replace function public.accept_mission_offer(p_offer_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_offer public.mission_offers%rowtype;
  v_mission public.missions%rowtype;
  v_accepted integer;
begin
  select * into v_offer from public.mission_offers where id = p_offer_id;
  if not found then
    raise exception 'offer % not found', p_offer_id;
  end if;
  if v_offer.agent_id is distinct from auth.uid() then
    raise exception 'only the offered agent can accept this offer';
  end if;

  -- One acceptance at a time per mission: the row lock makes two agents
  -- who press at the same moment go one after the other.
  select * into v_mission from public.missions m where m.id = v_offer.mission_id for update;
  select * into v_offer from public.mission_offers where id = p_offer_id;
  v_accepted := public.mission_accepted_count(v_offer.mission_id);

  if v_offer.status <> 'pending' then
    if v_offer.status <> 'accepted' and v_accepted >= v_mission.agent_count then
      raise exception 'offer_taken: the team for this mission is already complete'
        using errcode = 'PT003';
    end if;
    raise exception 'offer % is no longer pending (status=%)', p_offer_id, v_offer.status;
  end if;
  if v_accepted >= v_mission.agent_count then
    raise exception 'offer_taken: the team for this mission is already complete'
      using errcode = 'PT003';
  end if;
  if v_mission.status <> 'confirmed' then
    raise exception 'mission % is no longer waiting for agents (status=%)', v_offer.mission_id, v_mission.status;
  end if;
  if now() > v_offer.expires_at then
    raise exception 'offer % has expired', p_offer_id;
  end if;
  if not public.agent_has_no_expired_documents(v_offer.agent_id) then
    raise exception 'agent has an expired document — cannot accept missions (repository-audit.md §6)';
  end if;
  if not public.agent_has_verified_certificate(v_offer.agent_id) then
    raise exception 'no_verified_certificate: the agent''s professional certificate is not verified by the company'
      using errcode = 'PT004';
  end if;

  -- The real clock, not the transaction's: who accepted first decides
  -- who leads the team.
  update public.mission_offers set status = 'accepted', responded_at = clock_timestamp() where id = p_offer_id;

  -- The team is complete with this acceptance: the offers still out are
  -- closed and the mission leaves the queue. Until then it stays
  -- "confirmed", so the dispatcher can go on offering it.
  if v_accepted + 1 >= v_mission.agent_count then
    update public.mission_offers
    set status = 'declined', responded_at = now()
    where mission_id = v_offer.mission_id and id <> p_offer_id and status = 'pending';

    update public.missions set status = 'assigned' where id = v_offer.mission_id;
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- 4. Offering: not to an agent who is already on the team, or busy
-- ---------------------------------------------------------------------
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
  -- No offer goes to an agent whose professional certificate the
  -- company has not verified.
  if not public.agent_has_verified_certificate(p_agent_id) then
    raise exception 'no_verified_certificate: agent % has no professional certificate verified by the company', p_agent_id
      using errcode = 'PT004';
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

  if exists (
    select 1 from public.mission_offers
    where mission_id = p_mission_id and agent_id = p_agent_id and status = 'accepted'
  ) then
    raise exception 'agent % is already on the team for mission %', p_agent_id, p_mission_id;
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


-- An agent who has accepted a mission whose team is still filling
-- ("confirmed") is taken too, on this mission or on another.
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
      and a.certificate_verified_at is not null
      and not exists (
        select 1
        from public.mission_offers busy
        join public.missions bm on bm.id = busy.mission_id
        where busy.agent_id = a.id
          and busy.status = 'accepted'
          and bm.status in ('confirmed', 'assigned', 'enroute', 'arrived', 'active')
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


-- ---------------------------------------------------------------------
-- 5. Moving the mission: assigned only with a full team; on the way and
--    arrived by the team lead (or a dispatcher)
-- ---------------------------------------------------------------------
create or replace function public.enforce_mission_transition()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_verification_level smallint;
  v_checklist_ok boolean;
  v_is_assigned_agent boolean;
begin
  if TG_OP = 'UPDATE' and OLD.status is distinct from NEW.status then

    if OLD.status = 'draft' and NEW.status = 'quoted' then
      if NEW.service_id is null or NEW.mobility is null or NEW.city is null then
        raise exception 'mission incomplete: service, mobility and city are required before quoting';
      end if;

      if not exists (
        select 1 from public.service_city_status scs
        where scs.service_id = NEW.service_id and scs.city = NEW.city and scs.enabled
      ) then
        raise exception 'this service is not enabled in city % (catalog on/off switch)', NEW.city;
      end if;

    elsif OLD.status = 'quoted' and NEW.status = 'review' then
      if NEW.risk_level <> 'high' then
        raise exception 'quoted -> review is only for high-risk missions (risk_level=%)', NEW.risk_level;
      end if;

    elsif OLD.status = 'quoted' and NEW.status = 'confirmed' then
      if NEW.risk_level <> 'normal' then
        raise exception 'high-risk missions cannot confirm directly — must go through review (risk_level=%)', NEW.risk_level;
      end if;

      select verification_level into v_verification_level from public.profiles where id = NEW.client_id;
      if coalesce(v_verification_level, 1) < 2 then
        raise exception 'client verification_level must be 2 to confirm a mission (acceptance-tests.md M1/M2)';
      end if;

      if NEW.mobility = 'client_vehicle' then
        select
          c.consent_signed_at is not null
          and c.insurance_confirmed
          and c.client_signature_at is not null
          into v_checklist_ok
        from public.mission_vehicle_checklists c
        where c.mission_id = NEW.id;

        if not coalesce(v_checklist_ok, false) then
          raise exception 'client-vehicle checklist incomplete (consent + insurance + signature required before payment step)';
        end if;
      end if;

      if not exists (
        select 1 from public.payments
        where mission_id = NEW.id and type = 'auth' and status = 'requires_capture'
      ) then
        raise exception 'a successful payment authorization is required before confirming (audit §4.1)';
      end if;

    elsif OLD.status = 'review' and NEW.status = 'confirmed' then
      if public.current_user_role() not in ('dispatcher', 'admin') then
        raise exception 'only a dispatcher or admin can confirm a high-risk mission — never automatic (business-rules.md §6)';
      end if;

      select verification_level into v_verification_level from public.profiles where id = NEW.client_id;
      if coalesce(v_verification_level, 1) < 2 then
        raise exception 'client verification_level must be 2 to confirm a mission';
      end if;

      if not exists (
        select 1 from public.call_intents ci
        where ci.mission_id = NEW.id and ci.purpose = 'high_risk_review_call'
      ) then
        raise exception 'a dispatcher call must be logged for this mission before confirming (dispatcher.level2Gate)';
      end if;

    elsif OLD.status = 'review' and NEW.status = 'cancelled_dispatcher' then
      if public.current_user_role() not in ('dispatcher', 'admin') then
        raise exception 'only a dispatcher or admin can decline a high-risk mission';
      end if;

    elsif NEW.status = 'cancelled_client' and OLD.status in ('draft', 'quoted', 'review', 'confirmed') then
      if coalesce(current_setting('protego.verified_cancel', true), 'false') <> 'true' then
        raise exception 'client cancellation must go through cancel_mission_by_client() (cancellation-fee calculation)';
      end if;

    elsif OLD.status = 'confirmed' and NEW.status = 'assigned' then
      if public.mission_accepted_count(NEW.id) < greatest(NEW.agent_count, 1) then
        raise exception 'confirmed -> assigned requires an accepted mission offer from every agent of the team (% of %)',
          public.mission_accepted_count(NEW.id), NEW.agent_count;
      end if;

    elsif OLD.status = 'assigned' and NEW.status = 'enroute' then
      select exists (
        select 1 from public.mission_offers mo
        where mo.mission_id = NEW.id and mo.status = 'accepted' and mo.agent_id = auth.uid()
      ) into v_is_assigned_agent;
      if not v_is_assigned_agent and public.current_user_role() not in ('dispatcher', 'admin') then
        raise exception 'only the assigned agent (or dispatcher/admin) can start heading to the client';
      end if;
      if v_is_assigned_agent and public.mission_lead_agent(NEW.id) is distinct from auth.uid() then
        raise exception 'not_team_lead: the team lead moves this mission forward'
          using errcode = 'PT009';
      end if;

    elsif OLD.status = 'enroute' and NEW.status = 'arrived' then
      select exists (
        select 1 from public.mission_offers mo
        where mo.mission_id = NEW.id and mo.status = 'accepted' and mo.agent_id = auth.uid()
      ) into v_is_assigned_agent;
      if not v_is_assigned_agent and public.current_user_role() not in ('dispatcher', 'admin') then
        raise exception 'only the assigned agent (or dispatcher/admin) can mark arrival';
      end if;
      if v_is_assigned_agent and public.mission_lead_agent(NEW.id) is distinct from auth.uid() then
        raise exception 'not_team_lead: the team lead moves this mission forward'
          using errcode = 'PT009';
      end if;

    elsif OLD.status = 'arrived' and NEW.status = 'active' then
      if coalesce(current_setting('protego.verified_start', true), 'false') <> 'true' then
        raise exception 'arrived -> active requires verification via start_mission_protection()';
      end if;

      if NEW.mobility = 'client_vehicle' then
        select public.is_vehicle_photo_checklist_complete(c.photos) into v_checklist_ok
        from public.mission_vehicle_checklists c
        where c.mission_id = NEW.id;

        if not coalesce(v_checklist_ok, false) then
          raise exception 'client-vehicle photo checklist incomplete (6 photos required before starting protection)';
        end if;
      end if;

    elsif OLD.status = 'active' and NEW.status = 'done' then
      if coalesce(current_setting('protego.verified_complete', true), 'false') <> 'true' then
        raise exception 'active -> done requires completion via complete_mission()';
      end if;

    elsif OLD.status in ('assigned', 'enroute') and NEW.status = 'confirmed' then
      select exists (
        select 1 from public.mission_offers mo
        where mo.mission_id = NEW.id and mo.status = 'accepted' and mo.agent_id = auth.uid()
      ) into v_is_assigned_agent;
      if not v_is_assigned_agent and public.current_user_role() not in ('dispatcher', 'admin') then
        raise exception 'only the assigned agent (or dispatcher/admin) can release this mission back to the pool';
      end if;

    elsif NEW.status = 'cancelled_dispatcher' and OLD.status in ('confirmed', 'assigned', 'enroute', 'arrived', 'active') then
      -- A mission that cannot go on (the client does not show up, the
      -- agent cannot get there, a phone died mid-mission). Only through
      -- dispatcher_close_mission(), which checks who asks, requires a
      -- reason and writes it to the audit log.
      if coalesce(current_setting('protego.verified_dispatcher_close', true), 'false') <> 'true' then
        raise exception 'closing a mission after confirmation must go through dispatcher_close_mission()';
      end if;

    else
      raise exception 'mission transition % -> % is not allowed (or not implemented yet)', OLD.status, NEW.status;
    end if;

  end if;

  return NEW;
end;
$$;


create or replace function public.start_mission_protection(p_mission_id uuid, p_entered_code text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_mission public.missions%rowtype;
  v_checklist_ok boolean;
begin
  select * into v_mission from public.missions where id = p_mission_id;
  if not found then
    raise exception 'mission % not found', p_mission_id;
  end if;

  if not exists (
    select 1 from public.mission_offers mo
    where mo.mission_id = p_mission_id and mo.status = 'accepted' and mo.agent_id = auth.uid()
  ) then
    raise exception 'only the assigned agent can start protection for this mission';
  end if;
  if public.mission_lead_agent(p_mission_id) is distinct from auth.uid() then
    raise exception 'not_team_lead: the team lead starts the protection'
      using errcode = 'PT009';
  end if;

  if v_mission.status <> 'arrived' then
    raise exception 'mission % must be arrived before starting protection (status=%)', p_mission_id, v_mission.status;
  end if;

  if p_entered_code is null or p_entered_code <> v_mission.verification_code then
    raise exception 'verification code does not match';
  end if;

  if not public.agent_has_no_expired_documents(auth.uid()) then
    raise exception 'agent has an expired document — cannot start missions (repository-audit.md §6)';
  end if;

  -- The verification may have been withdrawn after the agent accepted.
  if not public.agent_has_verified_certificate(auth.uid()) then
    raise exception 'no_verified_certificate: the agent''s professional certificate is not verified by the company'
      using errcode = 'PT004';
  end if;

  if v_mission.mobility = 'client_vehicle' then
    select public.is_vehicle_photo_checklist_complete(c.photos) into v_checklist_ok
    from public.mission_vehicle_checklists c
    where c.mission_id = p_mission_id;

    if not coalesce(v_checklist_ok, false) then
      raise exception 'client-vehicle photo checklist incomplete (6 photos required before starting protection)';
    end if;
  end if;

  -- Reset immediately after the guarded update, not left to expire at
  -- transaction end — otherwise this flag would stay "true" for the
  -- rest of the current transaction and could wrongly wave through a
  -- later, unrelated raw UPDATE attempting the same transition (this
  -- matters most for pgTAP, where an entire test file runs as one
  -- transaction, but is the correct discipline regardless).
  perform set_config('protego.verified_start', 'true', true);
  update public.missions set status = 'active', started_at = now() where id = p_mission_id;
  perform set_config('protego.verified_start', 'false', true);
end;
$$;


-- ---------------------------------------------------------------------
-- 6. The end: by the team lead; every member is paid
-- ---------------------------------------------------------------------
create or replace function public.complete_mission(p_mission_id uuid, p_summary text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_mission public.missions%rowtype;
  v_agent_id uuid;
  v_initial_quote public.quotes%rowtype;
  v_service_key text;
  v_real_hours numeric;
  v_final_result jsonb;
  v_final_total numeric;
  v_final_labor numeric;
  v_capture_amount numeric := 0;
  v_share_pct numeric;
  v_agent_floor numeric;
  v_amount numeric;
  v_overage_total numeric := 0;
  v_overage_paid numeric := 0;
  v_held numeric;
  v_reserve numeric := 0;
  v_by_dispatch boolean := false;
  v_team integer := 1;
begin
  select * into v_mission from public.missions where id = p_mission_id;
  if not found then
    raise exception 'mission % not found', p_mission_id;
  end if;

  -- The team lead ends the mission and signs its report.
  v_agent_id := public.mission_lead_agent(p_mission_id);

  -- The assigned agent ends the mission. A dispatcher or an admin may end
  -- it in the agent's place (the agent's phone died, the agent forgot),
  -- with the reason written down: it becomes the mission report.
  v_by_dispatch := coalesce(public.current_user_role() in ('dispatcher', 'admin'), false);
  if v_agent_id is null then
    raise exception 'mission % has no assigned agent', p_mission_id;
  end if;
  if v_agent_id is distinct from auth.uid() and not v_by_dispatch then
    if exists (
      select 1 from public.mission_offers mo
      where mo.mission_id = p_mission_id and mo.status = 'accepted' and mo.agent_id = auth.uid()
    ) then
      raise exception 'not_team_lead: the team lead ends the mission'
        using errcode = 'PT009';
    end if;
    raise exception 'only the assigned agent can complete this mission';
  end if;
  if v_agent_id is distinct from auth.uid() and length(btrim(coalesce(p_summary, ''))) < 5 then
    raise exception 'a reason is required when a dispatcher ends a mission for the agent';
  end if;

  if v_mission.status <> 'active' then
    raise exception 'mission % must be active before completing (status=%)', p_mission_id, v_mission.status;
  end if;

  perform set_config('protego.verified_complete', 'true', true);
  update public.missions set status = 'done', completed_at = now() where id = p_mission_id;
  perform set_config('protego.verified_complete', 'false', true);

  insert into public.mission_reports (mission_id, agent_id, summary)
  values (p_mission_id, v_agent_id, p_summary);

  select * into v_initial_quote
  from public.quotes
  where mission_id = p_mission_id and kind = 'initial'
  order by created_at desc
  limit 1;

  if v_initial_quote.id is not null then
    select key into v_service_key from public.services where id = v_mission.service_id;

    if v_service_key = 'protect_ride' then
      v_final_total := v_initial_quote.total_estimate;
      v_final_labor := v_initial_quote.labor_component;
    else
      v_real_hours := greatest(
        extract(
          epoch from coalesce(v_mission.completed_at, now())
            - coalesce(v_mission.started_at, v_mission.completed_at, now())
        ) / 3600.0,
        0
      );
      v_final_result := public.compute_quote(
        v_service_key, v_mission.city, v_mission.agent_count, v_real_hours, v_mission.distance_km,
        v_mission.mobility::text,
        v_initial_quote.is_night, v_initial_quote.is_weekend, v_initial_quote.is_urgent
      );
      v_final_total := (v_final_result ->> 'total')::numeric;
      v_final_labor := (v_final_result ->> 'labor_component')::numeric;
    end if;

    -- What is really held for the mission itself.
    select h.amount into v_held
    from public.mission_payment_holds(p_mission_id) h
    where h.kind = 'mission'
    order by h.held_since
    limit 1;
    v_held := coalesce(v_held, v_initial_quote.hold_amount, v_initial_quote.total_estimate);
    v_reserve := greatest(v_held - v_initial_quote.total_estimate, 0);

    -- Extensions the client has really paid for: each has its own hold
    -- and is charged from it, not from the reserve. An extension asked
    -- for but never paid counts for nothing here.
    select coalesce(sum(h.amount), 0) into v_overage_paid
    from public.mission_payment_holds(p_mission_id) h
    where h.kind = 'extension';

    v_capture_amount :=
      least(v_final_total, v_initial_quote.total_estimate)
      + least(
          greatest(v_final_total - v_initial_quote.total_estimate - v_overage_paid, 0),
          v_reserve
        );

    insert into public.quotes (
      mission_id, breakdown, total_estimate, currency, labor_component, kind,
      is_night, is_weekend, is_urgent, capture_amount
    )
    values (
      p_mission_id, coalesce(v_final_result -> 'lines', v_initial_quote.breakdown), v_final_total, 'RON',
      v_final_labor, 'final',
      v_initial_quote.is_night, v_initial_quote.is_weekend, v_initial_quote.is_urgent, v_capture_amount
    );

    select pc.agent_share_pct, pc.agent_minimum_per_mission into v_share_pct, v_agent_floor
    from public.pricing_config pc
    where pc.service_id = v_mission.service_id and pc.city = v_mission.city;

    -- The labour on the quote is the whole team's: each agent gets an
    -- equal part of the agents' share, and the minimum holds per agent.
    v_team := greatest(public.mission_accepted_count(p_mission_id), 1);
    v_amount := round(v_final_labor * coalesce(v_share_pct, 0) / v_team, 2);
    if v_agent_floor is not null and v_amount < v_agent_floor then
      v_amount := v_agent_floor;
    end if;

    insert into public.agent_earnings (mission_id, agent_id, amount, currency)
    select p_mission_id, mo.agent_id, v_amount, 'RON'
    from public.mission_offers mo
    where mo.mission_id = p_mission_id and mo.status = 'accepted';

    select coalesce(sum(total_estimate), 0) into v_overage_total
    from public.quotes
    where mission_id = p_mission_id and kind = 'overage';
  end if;

  if v_agent_id is distinct from auth.uid() then
    perform public.log_audit_event(
      auth.uid(), public.current_user_role()::text, 'mission_completed_by_dispatcher', 'missions', p_mission_id,
      jsonb_build_object('reason', btrim(p_summary), 'agent_id', v_agent_id, 'capture_amount', v_capture_amount)
    );
  end if;

  return jsonb_build_object(
    'capture_amount', v_capture_amount,
    'overage_total', v_overage_total,
    'held_amount', v_held
  );
end;
$$;


-- ---------------------------------------------------------------------
-- 7. Stepping out: also while the team is still filling
-- ---------------------------------------------------------------------
create or replace function public.agent_cancel_mission(p_mission_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_mission public.missions%rowtype;
begin
  select * into v_mission from public.missions where id = p_mission_id for update;
  if not found then
    raise exception 'mission % not found', p_mission_id;
  end if;

  if not exists (
    select 1 from public.mission_offers mo
    where mo.mission_id = p_mission_id and mo.status = 'accepted' and mo.agent_id = auth.uid()
  ) then
    raise exception 'only the assigned agent can cancel their own assignment on this mission';
  end if;

  if v_mission.status not in ('confirmed', 'assigned', 'enroute') then
    raise exception 'mission % cannot be released back to the pool from status %', p_mission_id, v_mission.status;
  end if;

  -- With the team complete the mission goes back to the queue, at the
  -- front; while the team is still filling it is already there.
  if v_mission.status in ('assigned', 'enroute') then
    update public.missions set status = 'confirmed', elevated_priority = true where id = p_mission_id;
  else
    update public.missions set elevated_priority = true where id = p_mission_id;
  end if;

  update public.mission_offers
  set status = 'declined', responded_at = now()
  where mission_id = p_mission_id and agent_id = auth.uid() and status = 'accepted';
end;
$$;


-- ---------------------------------------------------------------------
-- 8. Cancelling and closing: free for the client until the team is
--    complete; every member is paid where an agent was paid
-- ---------------------------------------------------------------------
create or replace function public.cancel_mission_by_client(p_mission_id uuid)
returns numeric
language plpgsql
security definer
set search_path = public
as $$
declare
  v_mission public.missions%rowtype;
  v_cfg public.pricing_config%rowtype;
  v_has_cfg boolean;
  v_quote public.quotes%rowtype;
  v_agent_accepted boolean;
  v_within_free_window boolean;
  v_fee numeric := 0;
begin
  select * into v_mission from public.missions where id = p_mission_id;
  if not found then
    raise exception 'mission % not found', p_mission_id;
  end if;
  if v_mission.client_id <> auth.uid() then
    raise exception 'only the mission''s own client can cancel it';
  end if;
  if v_mission.status not in ('draft', 'quoted', 'review', 'confirmed') then
    raise exception 'mission % cannot be cancelled from status %', p_mission_id, v_mission.status;
  end if;

  -- Until an agent has accepted, nobody has been committed to the
  -- mission: no fee, whenever it was booked for.
  -- For a team that means: until every agent asked for has accepted.
  v_agent_accepted :=
    public.mission_accepted_count(p_mission_id) >= greatest(v_mission.agent_count, 1);

  select pc.* into v_cfg
  from public.pricing_config pc
  where pc.service_id = v_mission.service_id and pc.city = v_mission.city;
  v_has_cfg := found;

  -- Accepting an offer moves the mission to 'assigned', which this
  -- function does not cancel, so today the fee below is never reached
  -- from the app. It is kept, written against the fact the rule is
  -- about, for the day the app lets the client cancel after acceptance.
  if v_mission.status = 'confirmed' and v_has_cfg and v_agent_accepted then
    v_within_free_window :=
      v_mission.scheduled_at is not null
      and v_mission.scheduled_at - now() >= (v_cfg.free_cancel_minutes || ' minutes')::interval;

    if not v_within_free_window then
      select * into v_quote
      from public.quotes
      where mission_id = p_mission_id and kind = 'initial'
      order by created_at desc
      limit 1;

      if v_quote.id is not null then
        v_fee := least(
          greatest(v_quote.total_estimate * v_cfg.cancellation_fee_pct, v_cfg.cancellation_fee_minimum),
          v_quote.total_estimate
        );
      end if;
    end if;
  end if;

  perform set_config('protego.verified_cancel', 'true', true);
  update public.missions set status = 'cancelled_client' where id = p_mission_id;
  perform set_config('protego.verified_cancel', 'false', true);

  -- An offer still waiting for an answer is withdrawn.
  update public.mission_offers
  set status = 'expired', responded_at = now()
  where mission_id = p_mission_id and status = 'pending';

  perform public.log_audit_event(
    auth.uid(), 'client', 'mission_cancelled', 'missions', p_mission_id,
    jsonb_build_object(
      'fee', v_fee,
      'from_status', v_mission.status,
      'agent_accepted', v_agent_accepted,
      'within_free_window', coalesce(v_within_free_window, true)
    )
  );

  return v_fee;
end;
$$;


-- agent_amount is now what EACH agent of the team gets.
create or replace function public.dispatcher_close_amounts(p_mission_id uuid, p_cause text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_mission public.missions%rowtype;
  v_cfg public.pricing_config%rowtype;
  v_has_cfg boolean;
  v_initial public.quotes%rowtype;
  v_agent_id uuid;
  v_service_key text;
  v_real_hours numeric;
  v_labor numeric;
  v_free_window boolean := false;
  v_before_acceptance boolean := false;
  v_client_amount numeric := 0;
  v_agent_amount numeric;
  v_team integer := 0;
begin
  if p_cause is null or p_cause not in ('company', 'client') then
    raise exception 'unknown close cause %', coalesce(p_cause, 'null');
  end if;

  select * into v_mission from public.missions where id = p_mission_id;
  if not found then
    raise exception 'mission % not found', p_mission_id;
  end if;
  if v_mission.status not in ('confirmed', 'assigned', 'enroute', 'arrived', 'active') then
    raise exception 'mission % cannot be closed from status %', p_mission_id, v_mission.status;
  end if;
  if p_cause = 'client' and v_mission.status = 'active' then
    raise exception 'protection has started: end the mission in the agent''s place, the client pays the time used';
  end if;

  v_agent_id := public.mission_lead_agent(p_mission_id);
  v_team := public.mission_accepted_count(p_mission_id);

  select pc.* into v_cfg
  from public.pricing_config pc
  where pc.service_id = v_mission.service_id and pc.city = v_mission.city;
  v_has_cfg := found;

  select * into v_initial
  from public.quotes q
  where q.mission_id = p_mission_id and q.kind = 'initial'
  order by q.created_at desc
  limit 1;

  if p_cause = 'company' then
    -- Protection had started: the agent is paid for the time worked, the
    -- same share as on a mission ended the normal way. The client is not
    -- charged, so the company bears it.
    if v_mission.status = 'active' and v_agent_id is not null and v_initial.id is not null then
      select key into v_service_key from public.services where id = v_mission.service_id;

      if v_service_key = 'protect_ride' then
        v_labor := v_initial.labor_component;
      else
        v_real_hours := greatest(
          extract(epoch from now() - coalesce(v_mission.started_at, now())) / 3600.0,
          0
        );
        v_labor := (
          public.compute_quote(
            v_service_key, v_mission.city, v_mission.agent_count, v_real_hours, v_mission.distance_km,
            v_mission.mobility::text,
            v_initial.is_night, v_initial.is_weekend, v_initial.is_urgent
          ) ->> 'labor_component'
        )::numeric;
      end if;

      -- per agent: the labour is the whole team's
      v_agent_amount := round(coalesce(v_labor, 0) * coalesce(v_cfg.agent_share_pct, 0) / greatest(v_team, 1), 2);
      if v_cfg.agent_minimum_per_mission is not null and v_agent_amount < v_cfg.agent_minimum_per_mission then
        v_agent_amount := v_cfg.agent_minimum_per_mission;
      end if;
    end if;
  else
    -- The client gave up or did not show up, before protection started.
    --
    -- Until an agent has accepted, nobody has been committed to the
    -- mission, so giving it up costs nothing, whenever it was booked
    -- for. The same rule as cancel_mission_by_client().
    v_before_acceptance := v_team < greatest(v_mission.agent_count, 1);

    -- After that: the late-cancellation fee (closed decision 22). The
    -- free window counts only while the agent has not left.
    v_free_window :=
      v_mission.status in ('confirmed', 'assigned')
      and v_has_cfg
      and v_mission.scheduled_at is not null
      and v_mission.scheduled_at - now() >= (v_cfg.free_cancel_minutes || ' minutes')::interval;

    if not v_before_acceptance and not v_free_window and v_has_cfg and v_initial.id is not null then
      v_client_amount := round(
        least(
          greatest(v_initial.total_estimate * v_cfg.cancellation_fee_pct, v_cfg.cancellation_fee_minimum),
          v_initial.total_estimate
        ),
        2
      );

      -- The agent had left for the client: paid for the trip out of the
      -- fee, the usual share, on the amount net of VAT.
      if v_mission.status in ('enroute', 'arrived') and v_agent_id is not null and v_client_amount > 0 then
        v_agent_amount := round(v_client_amount / (1 + v_cfg.vat_rate) * v_cfg.agent_share_pct / greatest(v_team, 1), 2);
      end if;
    end if;
  end if;

  return jsonb_build_object(
    'cause', p_cause,
    'from_status', v_mission.status,
    'free_window', v_free_window,
    'before_acceptance', v_before_acceptance,
    'client_amount', v_client_amount,
    'agent_id', v_agent_id,
    'agent_amount', v_agent_amount,
    'team_size', v_team
  );
end;
$$;


create or replace function public.dispatcher_close_mission(
  p_mission_id uuid,
  p_reason text,
  p_cause text default 'company'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_mission public.missions%rowtype;
  v_reason text := btrim(coalesce(p_reason, ''));
  v_amounts jsonb;
  v_agent_id uuid;
  v_agent_amount numeric;
  v_client_amount numeric;
begin
  if not coalesce(public.current_user_role() in ('dispatcher', 'admin'), false) then
    raise exception 'only a dispatcher or admin can close a mission';
  end if;
  if length(v_reason) < 5 then
    raise exception 'a reason is required to close a mission';
  end if;

  -- Locked first, so the amounts are worked out on the state that is
  -- then changed.
  select * into v_mission from public.missions where id = p_mission_id for update;
  if not found then
    raise exception 'mission % not found', p_mission_id;
  end if;

  v_amounts := public.dispatcher_close_amounts(p_mission_id, p_cause);
  v_agent_id := (v_amounts ->> 'agent_id')::uuid;
  v_agent_amount := (v_amounts ->> 'agent_amount')::numeric;
  v_client_amount := coalesce((v_amounts ->> 'client_amount')::numeric, 0);

  if v_agent_id is not null and v_agent_amount is not null and v_agent_amount > 0 then
    insert into public.agent_earnings (mission_id, agent_id, amount, currency)
    select p_mission_id, mo.agent_id, v_agent_amount, 'RON'
    from public.mission_offers mo
    where mo.mission_id = p_mission_id and mo.status = 'accepted'
    on conflict (mission_id, agent_id) do nothing;
  end if;

  perform set_config('protego.verified_dispatcher_close', 'true', true);
  update public.missions
  set status = 'cancelled_dispatcher', close_cause = p_cause, close_fee = v_client_amount
  where id = p_mission_id;
  perform set_config('protego.verified_dispatcher_close', 'false', true);

  -- An offer still waiting for an answer is withdrawn.
  update public.mission_offers
  set status = 'expired', responded_at = now()
  where mission_id = p_mission_id and status = 'pending';

  perform public.log_audit_event(
    auth.uid(), public.current_user_role()::text, 'mission_closed_by_dispatcher', 'missions', p_mission_id,
    jsonb_build_object(
      'reason', v_reason,
      'cause', p_cause,
      'from_status', v_mission.status,
      'free_window', v_amounts -> 'free_window',
      'before_acceptance', v_amounts -> 'before_acceptance',
      'client_amount', v_client_amount,
      'agent_id', v_agent_id,
      'agent_amount', v_agent_amount
    )
  );

  return jsonb_build_object(
    'cause', p_cause,
    'from_status', v_mission.status,
    'client_amount', v_client_amount,
    'agent_id', v_agent_id,
    'agent_amount', v_agent_amount,
    'team_size', (v_amounts ->> 'team_size')::integer
  );
end;
$$;


-- ---------------------------------------------------------------------
-- 9. What the client and the people with the share link see
-- ---------------------------------------------------------------------
-- While a team is filling the client already sees who has accepted
-- (an agent is shown to the client only after accepting, as before).
create or replace function public.client_mission_agents(p_mission_id uuid)
returns table (
  agent_name text,
  rating numeric,
  missions_done integer,
  accepted_at timestamptz,
  certificate_series text,
  certificate_number text
)
language sql
stable
security definer
set search_path = public
as $$
  select
    p.full_name,
    a.rating,
    (
      select count(*)::integer
      from public.mission_offers done_offer
      join public.missions done_mission on done_mission.id = done_offer.mission_id
      where done_offer.agent_id = mo.agent_id
        and done_offer.status = 'accepted'
        and done_mission.status = 'done'
    ),
    mo.responded_at,
    a.certificate_series,
    a.certificate_number
  from public.missions m
  join public.mission_offers mo on mo.mission_id = m.id and mo.status = 'accepted'
  join public.profiles p on p.id = mo.agent_id
  left join public.agents a on a.id = mo.agent_id
  where m.id = p_mission_id
    and m.status in ('confirmed', 'assigned', 'enroute', 'arrived', 'active', 'done')
    and (
      coalesce(m.client_id = auth.uid(), false)
      or coalesce(public.current_user_role() in ('dispatcher', 'admin'), false)
    )
  order by mo.responded_at, mo.id;
$$;


-- The share page names the team lead.
create or replace function public.get_shared_mission_status(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_link public.mission_share_links%rowtype;
  v_mission public.missions%rowtype;
  v_client_name text;
  v_agent_name text;
  v_position jsonb;
  v_hours numeric;
  v_trouble boolean;
begin
  select * into v_link from public.mission_share_links where token = p_token;
  if not found or v_link.revoked_at is not null then
    return jsonb_build_object('status', 'invalid');
  end if;

  select * into v_mission from public.missions where id = v_link.mission_id;
  if not found then
    return jsonb_build_object('status', 'invalid');
  end if;

  if v_mission.status in ('cancelled_client', 'cancelled_agent', 'cancelled_dispatcher', 'no_agent_available') then
    return jsonb_build_object('status', 'cancelled');
  end if;

  select full_name into v_client_name from public.profiles where id = v_mission.client_id;

  if v_mission.status = 'done' then
    select (value #>> '{}')::numeric into v_hours
    from public.platform_settings
    where key = 'share_arrived_hours';
    v_hours := coalesce(v_hours, 12);

    if v_mission.completed_at is null
       or v_mission.completed_at <= now() - make_interval(secs => v_hours * 3600) then
      return jsonb_build_object('status', 'expired');
    end if;

    -- "Arrived safely" is said only when nothing on the mission says
    -- otherwise.
    v_trouble :=
      exists (select 1 from public.shield_events se where se.mission_id = v_mission.id)
      or exists (select 1 from public.incident_reports ir where ir.mission_id = v_mission.id);

    return jsonb_build_object(
      'status', case when v_trouble then 'ended' else 'arrived' end,
      'client_name', v_client_name,
      'ended_at', v_mission.completed_at
    );
  end if;

  select p.full_name into v_agent_name
  from public.mission_offers mo
  join public.profiles p on p.id = mo.agent_id
  where mo.mission_id = v_mission.id and mo.status = 'accepted'
  order by mo.responded_at, mo.id
  limit 1;

  if v_mission.status in ('enroute', 'arrived', 'active') then
    select jsonb_build_object('lat', lat, 'lng', lng, 'recorded_at', recorded_at)
      into v_position
    from public.mission_tracking
    where mission_id = v_mission.id
    order by recorded_at desc
    limit 1;
  end if;

  return jsonb_build_object(
    'status', v_mission.status,
    'client_name', v_client_name,
    'agent_name', v_agent_name,
    'position', v_position
  );
end;
$$;


-- ---------------------------------------------------------------------
-- 10. What an agent sees: how far the team is, and whether they lead it
-- ---------------------------------------------------------------------
-- Written as sub-selects, not with the two helpers: a function used in
-- a view is run with the rights of whoever reads the view, and the
-- helpers are not for signed-in users.
create or replace view public.agent_mission_briefs
with (security_invoker = false)
as
 SELECT mo.id AS offer_id,
    mo.mission_id,
    mo.agent_id,
    mo.status AS offer_status,
    mo.offered_at,
    mo.expires_at AS offer_expires_at,
    mo.responded_at,
    s.key AS service_key,
    m.city,
    m.mobility,
    m.dress_code,
    m.agent_count,
    m.duration_hours,
    m.distance_km,
    m.scheduled_at,
    m.status AS mission_status,
    m.context_kind,
        CASE
            WHEN mo.status = 'accepted'::public.mission_offer_status THEN m.pickup_address
            ELSE NULL::text
        END AS pickup_address,
        CASE
            WHEN mo.status = 'accepted'::public.mission_offer_status THEN m.destination_address
            ELSE NULL::text
        END AS destination_address,
        CASE
            WHEN mo.status = 'accepted'::public.mission_offer_status THEN m.verification_code
            ELSE NULL::bpchar
        END AS verification_code,
        CASE
            WHEN mo.status = 'accepted'::public.mission_offer_status THEN m.context_details
            ELSE NULL::text
        END AS context_details,
        CASE
            WHEN mo.status = 'accepted'::public.mission_offer_status THEN p.full_name
            ELSE NULL::text
        END AS client_full_name,
    m.party_size,
        CASE
            WHEN mo.status = 'accepted'::public.mission_offer_status THEN m.pickup_details
            ELSE NULL::text
        END AS pickup_details,
        CASE
            WHEN mo.status = 'accepted'::public.mission_offer_status THEN m.destination_details
            ELSE NULL::text
        END AS destination_details,
        CASE
            WHEN mo.status = 'accepted'::public.mission_offer_status THEN pp.full_name
            ELSE NULL::text
        END AS protected_person_name,
        CASE
            WHEN mo.status = 'accepted'::public.mission_offer_status THEN pp.relation
            ELSE NULL::public.protected_person_relation
        END AS protected_person_relation,
    m.wait_at_destination_minutes,
    m.accompany_inside_minutes,
    m.route_stop_requested,
    m.started_at,
    public.mission_paid_extension_count(m.id) AS paid_extensions,
    m.round_trip_requested,
    m.return_started_at,
        CASE
            WHEN mo.status = 'accepted'::public.mission_offer_status THEN m.pickup_lat
            ELSE NULL::numeric
        END AS pickup_lat,
        CASE
            WHEN mo.status = 'accepted'::public.mission_offer_status THEN m.pickup_lng
            ELSE NULL::numeric
        END AS pickup_lng,
    ( SELECT count(*)::integer
           FROM public.mission_offers team
          WHERE team.mission_id = mo.mission_id AND team.status = 'accepted'::public.mission_offer_status) AS team_accepted,
    (mo.status = 'accepted'::public.mission_offer_status AND mo.id = ( SELECT lead.id
           FROM public.mission_offers lead
          WHERE lead.mission_id = mo.mission_id AND lead.status = 'accepted'::public.mission_offer_status
          ORDER BY lead.responded_at, lead.id
         LIMIT 1)) AS is_team_lead
   FROM public.mission_offers mo
     JOIN public.missions m ON m.id = mo.mission_id
     JOIN public.services s ON s.id = m.service_id
     JOIN public.profiles p ON p.id = m.client_id
     LEFT JOIN public.protected_persons pp ON pp.id = m.protected_person_id
  WHERE mo.agent_id = auth.uid() OR (public.current_user_role() = ANY (ARRAY['dispatcher'::public.user_role, 'admin'::public.user_role]));


create or replace function public.mission_team(p_mission_id uuid)
returns table (
  agent_name text,
  is_lead boolean,
  is_me boolean,
  accepted_at timestamptz
)
language sql
stable
security definer
set search_path = public
as $$
  select
    p.full_name,
    mo.agent_id = public.mission_lead_agent(p_mission_id),
    coalesce(mo.agent_id = auth.uid(), false),
    mo.responded_at
  from public.mission_offers mo
  join public.profiles p on p.id = mo.agent_id
  where mo.mission_id = p_mission_id
    and mo.status = 'accepted'
    and (
      coalesce(public.current_user_role() in ('dispatcher', 'admin'), false)
      or exists (
        select 1 from public.mission_offers mine
        where mine.mission_id = p_mission_id and mine.agent_id = auth.uid() and mine.status = 'accepted'
      )
    )
  order by mo.responded_at, mo.id;
$$;

comment on function public.mission_team(uuid) is
  'The agents who have accepted a mission, team lead first: registered name, who leads, which one is the caller. Only for the members of that team and for dispatch. Nothing else about a colleague (no id, phone, documents or position).';

revoke all on function public.mission_team(uuid) from public, anon;
grant execute on function public.mission_team(uuid) to authenticated, service_role;
