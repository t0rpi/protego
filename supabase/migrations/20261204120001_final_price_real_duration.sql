-- The final price of a time-based mission (Escort, Hourly) follows the
-- real duration and the tariff of the offer (B9 and B10, found at the
-- first end-to-end booking, 2026-12-04).
--
-- business-rules.md Sec3: the amount is authorised at confirmation and
-- captured at the end "pe baza duratei/traseului real". Two defects kept
-- that from happening:
--
--   B9   missions.started_at was documented as "set by
--        start_mission_protection()" but nothing ever set it. With no
--        start, complete_mission() measured a duration of zero, and the
--        final price fell to the minimum billing whatever the mission
--        had actually lasted - for the client's capture and for the
--        agent's earnings alike.
--   B10  complete_mission() recomputed the final price with every
--        coefficient switched off. A mission offered at the night tariff
--        was authorised at that tariff and then captured at the day one.
--
-- From here on: the start is recorded when protection begins; the offer
-- keeps the tariff flags it was priced with; and the final price is the
-- real duration at those same flags - the tariff the client was shown.
-- Still never more than what was authorised (least(final, initial)).
-- No prices, tables or policies change. Can be run twice.

alter table public.quotes
  add column if not exists is_night boolean not null default false,
  add column if not exists is_weekend boolean not null default false,
  add column if not exists is_urgent boolean not null default false;

comment on column public.quotes.is_night is
  'The offer was priced inside the night window (22:00-06:00 Romanian time). Kept so the final price uses the tariff the client was shown, and so the app can say which tariff applied.';
comment on column public.quotes.is_weekend is
  'The offer was priced inside the weekend window. The coefficient itself is configuration (1.00 at pilot).';
comment on column public.quotes.is_urgent is
  'The offer was priced as an urgent booking. The coefficient itself is configuration (1.00 at pilot).';

-- ---------------------------------------------------------------------
-- 1. The offer remembers its tariff
-- ---------------------------------------------------------------------
-- Same function as 20261204100001, with the three flags stored.
create or replace function public.create_quote_for_mission(p_mission_id uuid)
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
  v_quote_id uuid;
begin
  select * into m from public.missions where id = p_mission_id;
  if not found then
    raise exception 'mission % not found', p_mission_id;
  end if;

  if m.client_id <> auth.uid() and public.current_user_role() not in ('dispatcher', 'admin') then
    raise exception 'only the mission''s own client (or dispatcher/admin) can request a quote for it';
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
    coalesce(m.wait_at_destination_minutes, 0), coalesce(m.accompany_inside_minutes, 0)
  );

  insert into public.quotes (
    mission_id, breakdown, total_estimate, currency, labor_component, kind,
    is_night, is_weekend, is_urgent
  )
  values (
    p_mission_id, v_result -> 'lines', (v_result ->> 'total')::numeric, v_result ->> 'currency',
    (v_result ->> 'labor_component')::numeric, 'initial',
    v_is_night, v_is_weekend, v_is_urgent
  )
  returning id into v_quote_id;

  return v_quote_id;
end;
$$;

-- ---------------------------------------------------------------------
-- 2. The start of protection is recorded
-- ---------------------------------------------------------------------
-- Same function as 20260731110007, with started_at set in the one
-- guarded update that moves the mission to 'active'.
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

  if v_mission.status <> 'arrived' then
    raise exception 'mission % must be arrived before starting protection (status=%)', p_mission_id, v_mission.status;
  end if;

  if p_entered_code is null or p_entered_code <> v_mission.verification_code then
    raise exception 'verification code does not match';
  end if;

  if not public.agent_has_no_expired_documents(auth.uid()) then
    raise exception 'agent has an expired document — cannot start missions (repository-audit.md §6)';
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
-- 3. The final price: real duration, the offer's tariff
-- ---------------------------------------------------------------------
-- Same function as 20260731130003, with the offer's flags passed to
-- compute_quote() and copied onto the final quote row. v_mission is read
-- before the update that stamps completed_at, so the duration below is
-- now() - started_at. A mission started before this migration has no
-- started_at and keeps the old result (the minimum billing).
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
begin
  select * into v_mission from public.missions where id = p_mission_id;
  if not found then
    raise exception 'mission % not found', p_mission_id;
  end if;

  select mo.agent_id into v_agent_id
  from public.mission_offers mo
  where mo.mission_id = p_mission_id and mo.status = 'accepted';

  if v_agent_id is null or v_agent_id <> auth.uid() then
    raise exception 'only the assigned agent can complete this mission';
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

    v_capture_amount := least(v_final_total, v_initial_quote.total_estimate);

    insert into public.quotes (
      mission_id, breakdown, total_estimate, currency, labor_component, kind,
      is_night, is_weekend, is_urgent
    )
    values (
      p_mission_id, coalesce(v_final_result -> 'lines', v_initial_quote.breakdown), v_final_total, 'RON',
      v_final_labor, 'final',
      v_initial_quote.is_night, v_initial_quote.is_weekend, v_initial_quote.is_urgent
    );

    select pc.agent_share_pct, pc.agent_minimum_per_mission into v_share_pct, v_agent_floor
    from public.pricing_config pc
    where pc.service_id = v_mission.service_id and pc.city = v_mission.city;

    v_amount := round(v_final_labor * coalesce(v_share_pct, 0), 2);
    if v_agent_floor is not null and v_amount < v_agent_floor then
      v_amount := v_agent_floor;
    end if;

    insert into public.agent_earnings (mission_id, agent_id, amount, currency)
    values (p_mission_id, v_agent_id, v_amount, 'RON');

    select coalesce(sum(total_estimate), 0) into v_overage_total
    from public.quotes
    where mission_id = p_mission_id and kind = 'overage';
  end if;

  return jsonb_build_object('capture_amount', v_capture_amount, 'overage_total', v_overage_total);
end;
$$;
