-- The client's live mission screen: the three things it needs from the
-- server (audit of 2026-12-11, proposals J3 and H3, approved by the
-- founder on 2026-12-17; the call button, 2026-12-18).
--
--   1. SOS from the moment the agent sets off, not only once protection
--      has started.
--   2. A yes/no the client's app can read: has an offer for my mission
--      gone out to agents yet?
--   3. A place for the dispatch phone number the client can call.
--
-- Idempotent. Touches no existing mission, offer, event or payment row.
-- No policy changes. The agent's side of SOS is exactly as it was.

-- ---------------------------------------------------------------------
-- 1. SOS while the agent is on the way or at the door
-- ---------------------------------------------------------------------
-- Until now a client could raise the alarm only from an ACTIVE mission.
-- The agent could already do it from the moment they accepted, with
-- this reasoning in the original migration: "danger isn't confined to
-- the active window for whoever is physically present before it
-- starts". The same holds for the client, who is the one waiting in the
-- street, or opening the door to someone they have never met. The
-- screen tells them to check the name and the code and not to leave
-- with someone who does not match; this gives them the button for when
-- that check fails.
--
-- From 'enroute' and 'arrived' as well as 'active'. Not before: while
-- nobody has set off there is nobody for a dispatcher to reach on the
-- mission, and the free Shield SOS is the tool for that.
--
-- Everything else is unchanged: who the agent is, what is written, the
-- audit entry, the answer. An SOS is an alert to PROTEGO's dispatch; it
-- is not the public emergency service and the screen says so next to
-- the button.
create or replace function public.trigger_sos(p_mission_id uuid, p_lat numeric default null, p_lng numeric default null)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_mission public.missions%rowtype;
  v_is_client boolean;
  v_is_agent boolean;
  v_event_id uuid;
begin
  select * into v_mission from public.missions where id = p_mission_id;
  if not found then
    raise exception 'mission % not found', p_mission_id;
  end if;

  v_is_client := (
    v_mission.client_id = auth.uid()
    and v_mission.status in ('enroute', 'arrived', 'active')
  );
  v_is_agent := exists (
    select 1 from public.mission_offers mo
    where mo.mission_id = p_mission_id and mo.agent_id = auth.uid() and mo.status = 'accepted'
    and v_mission.status in ('assigned', 'enroute', 'arrived', 'active')
  );

  if not v_is_client and not v_is_agent then
    raise exception 'SOS can only be triggered by the client of a mission whose agent is on the way, has arrived or is protecting them, or by its currently assigned agent';
  end if;

  insert into public.shield_events (source, event_type, triggered_by, mission_id, lat, lng)
  values ('mission', 'sos', auth.uid(), p_mission_id, p_lat, p_lng)
  returning id into v_event_id;

  perform public.log_audit_event(
    auth.uid(), public.current_user_role()::text, 'sos_triggered', 'shield_events', v_event_id,
    jsonb_build_object('mission_id', p_mission_id)
  );

  return v_event_id;
end;
$$;

comment on function public.trigger_sos(uuid, numeric, numeric) is
  'Raises a mission SOS for PROTEGO''s dispatch. The client may call it for their own mission while the agent is on the way, has arrived or is protecting them (enroute, arrived, active); the assigned agent from the moment they accepted. Not the public emergency service.';

-- ---------------------------------------------------------------------
-- 2. "An offer has gone out to agents"
-- ---------------------------------------------------------------------
-- While a paid mission waits for an agent, the client is shown three
-- steps. The middle one should say that the offer has gone out, once it
-- has. A client cannot read mission_offers (and must not: an offer row
-- names an agent who has not accepted anything). This answers only yes
-- or no, only to the mission's own client, and only while the mission
-- is waiting for an agent.
create or replace function public.client_mission_offer_sent(p_mission_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.missions m
    join public.mission_offers mo on mo.mission_id = m.id
    where m.id = p_mission_id
      and m.status = 'confirmed'
      and coalesce(m.client_id = auth.uid(), false)
  );
$$;

comment on function public.client_mission_offer_sent(uuid) is
  'True when the caller is the client of this mission, the mission is paid and waiting for an agent (confirmed), and a dispatcher has sent at least one offer for it. Says nothing about who the offer went to or what they answered.';

revoke all on function public.client_mission_offer_sent(uuid) from public, anon;
grant execute on function public.client_mission_offer_sent(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- 3. The dispatch phone number a client can call
-- ---------------------------------------------------------------------
-- The "call" button on the mission screen used to write a row and call
-- nobody. It now calls dispatch, from the client's own phone, on the
-- number kept here. Empty means there is no number yet and the app
-- shows no call button. One number per city, next to the other dispatch
-- setting; signed-in users can read the table already, admins change it.
--
-- International form only (+40…), so that the phone dials it the same
-- from anywhere.
alter table public.dispatch_settings
  add column if not exists client_call_phone text;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'dispatch_settings_client_call_phone_format'
      and conrelid = 'public.dispatch_settings'::regclass
  ) then
    alter table public.dispatch_settings
      add constraint dispatch_settings_client_call_phone_format
      check (client_call_phone is null or client_call_phone ~ '^\+[1-9][0-9]{7,14}$');
  end if;
end;
$$;

comment on column public.dispatch_settings.client_call_phone is
  'The phone number a client calls to reach dispatch about a mission, in international form (+40…). Null: no number yet, the app shows no call button.';
