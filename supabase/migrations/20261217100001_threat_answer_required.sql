-- The question about a known threat must be answered; no answer is not
-- "no".
--
-- A mission row used to start with context_threat_known = false. The
-- app showed "No" already chosen, and a booking sent on without the
-- client ever touching the question was recorded as "no known threat",
-- i.e. normal risk. The app now asks for an explicit answer (audit of
-- the client's path, proposal F1, approved by the founder on
-- 2026-12-17). This is the same rule on the server, approved by the
-- founder the same day:
--   1. a new mission starts with NO answer;
--   2. no offer (quote) can be made for a mission without an answer,
--      so it can never be paid or confirmed;
--   3. an answer, once given, cannot be emptied again.
--
-- Nothing changes in how risk is decided: "yes" is high risk and goes
-- to a dispatcher, never confirmed automatically; "no" is normal.
-- Existing missions keep the answer they have.

-- ---------------------------------------------------------------------
-- 1. The answer starts empty
-- ---------------------------------------------------------------------
alter table public.missions
  alter column context_threat_known drop default,
  alter column context_threat_known drop not null;

comment on column public.missions.context_threat_known is
  'The client''s answer to "has anyone threatened you, or are you afraid of someone in particular?". Null until the client answers; true = known threat (risk_level high, a dispatcher confirms the mission), false = none. A mission with no answer cannot be quoted (create_quote_for_mission), and an answer cannot be set back to null.';

-- ---------------------------------------------------------------------
-- 2. Risk from the answer; an answer is never emptied
-- ---------------------------------------------------------------------
-- Same decision as before (mirrors computeRiskLevel() in
-- packages/domain): only a "yes" is high risk. A mission with no answer
-- yet reads as normal, and cannot go anywhere until it has one.
create or replace function public.derive_mission_risk_level()
returns trigger
language plpgsql
as $$
begin
  if TG_OP = 'UPDATE' and OLD.context_threat_known is not null and NEW.context_threat_known is null then
    raise exception 'the answer about a known threat cannot be removed once given';
  end if;

  new.risk_level := case when new.context_threat_known is true then 'high' else 'normal' end;
  return new;
end;
$$;

-- ---------------------------------------------------------------------
-- 3. No answer, no offer
-- ---------------------------------------------------------------------
-- The function is the one in 20261206110001, with one check added.
create or replace function public.create_quote_for_mission(
  p_mission_id uuid
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  m public.missions%rowtype;
  v_service_key text;
  v_when timestamptz;
  v_is_night boolean;
  v_is_weekend boolean;
  v_is_urgent boolean;
  v_result jsonb;
  v_total numeric;
  v_extra_hours numeric;
  v_hold numeric;
  v_quote_id uuid;
begin
  select * into m from public.missions where id = p_mission_id;
  if not found then
    raise exception 'mission % not found', p_mission_id;
  end if;

  if m.client_id <> auth.uid() and public.current_user_role() not in ('dispatcher', 'admin') then
    raise exception 'only the mission''s own client (or dispatcher/admin) can request a quote for it';
  end if;

  -- No offer for a booking whose question about a known threat has no
  -- answer. The app asks for it before this point; this is the same
  -- rule for anything that reaches the server another way.
  if m.context_threat_known is null then
    raise exception 'threat_unanswered: the question about a known threat has no answer yet for mission %', p_mission_id
      using errcode = 'PT005';
  end if;

  select key into v_service_key from public.services where id = m.service_id;

  v_when := coalesce(m.scheduled_at, now());
  v_is_night := public.is_night_pricing_window(v_when);
  v_is_weekend := public.is_weekend_pricing_window(v_when);
  -- P1b: only a scheduled booking placed <30min before its own start
  -- counts as urgent. "Acum" (scheduled_at is null) never does.
  v_is_urgent := m.scheduled_at is not null and m.scheduled_at <= now() + interval '30 minutes';

  v_result := public.compute_quote(
    v_service_key, m.city, m.agent_count, coalesce(m.duration_hours, 0), m.distance_km, m.mobility::text,
    v_is_night, v_is_weekend, v_is_urgent,
    coalesce(m.wait_at_destination_minutes, 0), coalesce(m.accompany_inside_minutes, 0),
    coalesce(m.route_stop_requested, false),
    coalesce(m.round_trip_requested, false)
  );
  v_total := (v_result ->> 'total')::numeric;

  select pc.hold_extra_hours into v_extra_hours
  from public.pricing_config pc
  where pc.service_id = m.service_id and pc.city = m.city;

  v_hold := v_total;
  if coalesce(v_extra_hours, 0) > 0 and v_service_key <> 'protect_ride' then
    v_hold := greatest(
      (
        public.compute_quote(
          v_service_key, m.city, m.agent_count, coalesce(m.duration_hours, 0) + v_extra_hours,
          m.distance_km, m.mobility::text,
          v_is_night, v_is_weekend, v_is_urgent
        ) ->> 'total'
      )::numeric,
      v_total
    );
  end if;

  insert into public.quotes (
    mission_id, breakdown, total_estimate, currency, labor_component, kind,
    is_night, is_weekend, is_urgent, hold_amount
  )
  values (
    p_mission_id, v_result -> 'lines', v_total, v_result ->> 'currency',
    (v_result ->> 'labor_component')::numeric, 'initial',
    v_is_night, v_is_weekend, v_is_urgent, v_hold
  )
  returning id into v_quote_id;

  return v_quote_id;
end;
$$;
