-- Pricing windows on Romanian time (B5, found 2026-12-04).
--
-- The night (22:00-06:00) and weekend (Friday 20:00 - Sunday 24:00)
-- coefficients of v2.3 Sec21 were decided from
-- extract(hour/isodow from <timestamptz>), which reads the timestamp in
-- the session's TimeZone. On Supabase that is UTC, so in winter the
-- night tariff ran 00:00-08:00 Romanian time instead of 22:00-06:00 and
-- the weekend began Friday 22:00 instead of 20:00 (one more hour off in
-- summer): a client was charged a different tariff than the published
-- one. is_weekend_pricing_window() was also declared immutable while
-- its answer changed with the session setting.
--
-- The windows are now read on Romanian local time, in one place:
-- pricing_local_time(). PROTEGO operates in Romania only, a single time
-- zone, and the window hours themselves are fixed by the price list, so
-- the zone is a constant here rather than a per-city setting; daylight
-- saving time is handled by the zone name. The night rule, until now
-- repeated inline in three functions, moves next to the weekend rule
-- as is_night_pricing_window().
--
-- The three functions below are re-created unchanged except for that
-- one expression each. No table, policy or price value changes.
--
-- Every statement is create-or-replace / grant, so the file can be run
-- again safely: migrations have no automated path to the hosted
-- database yet and this one is applied there by hand.

create or replace function public.pricing_local_time(p_when timestamptz)
returns timestamp
language sql
immutable
as $$
  select p_when at time zone 'Europe/Bucharest';
$$;

comment on function public.pricing_local_time(timestamptz) is
  'The wall-clock time in Romania at a given instant. The only place the pricing windows take their clock from - never the session TimeZone.';

create or replace function public.is_night_pricing_window(p_when timestamptz)
returns boolean
language sql
immutable
as $$
  select
    extract(hour from public.pricing_local_time(p_when)) >= 22
    or extract(hour from public.pricing_local_time(p_when)) < 6;
$$;

comment on function public.is_night_pricing_window(timestamptz) is
  'v2.3 Sec21: the night coefficient window is 22:00-06:00, Romanian time.';

create or replace function public.is_weekend_pricing_window(p_when timestamptz)
returns boolean
language sql
immutable
as $$
  select
    (extract(isodow from public.pricing_local_time(p_when)) = 5
      and extract(hour from public.pricing_local_time(p_when)) >= 20)
    or extract(isodow from public.pricing_local_time(p_when)) in (6, 7);
$$;

comment on function public.is_weekend_pricing_window(timestamptz) is
  'v2.3 Sec21: the weekend coefficient window is Friday 20:00 through Sunday 24:00, Romanian time (isodow 5>=20h, or isodow 6/7 all day) - not just Sat/Sun.';

grant execute on function public.pricing_local_time(timestamptz) to authenticated;
grant execute on function public.is_night_pricing_window(timestamptz) to authenticated;

-- create_quote_for_mission(): as in 20260807100001, with the night flag
-- taken from is_night_pricing_window().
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

  insert into public.quotes (mission_id, breakdown, total_estimate, currency, labor_component, kind)
  values (
    p_mission_id, v_result -> 'lines', (v_result ->> 'total')::numeric, v_result ->> 'currency',
    (v_result ->> 'labor_component')::numeric, 'initial'
  )
  returning id into v_quote_id;

  return v_quote_id;
end;
$$;

-- request_mission_overage(): as in 20260731140001, with the night flag
-- taken from is_night_pricing_window().
create or replace function public.request_mission_overage(p_mission_id uuid, p_additional_hours numeric)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_mission public.missions%rowtype;
  v_service_key text;
  v_result jsonb;
  v_quote_id uuid;
begin
  select * into v_mission from public.missions where id = p_mission_id;
  if not found then
    raise exception 'mission % not found', p_mission_id;
  end if;
  if v_mission.client_id <> auth.uid() then
    raise exception 'only the mission''s own client can request an extension';
  end if;
  if v_mission.status <> 'active' then
    raise exception 'mission % must be active to request an extension (status=%)', p_mission_id, v_mission.status;
  end if;
  if p_additional_hours is null or p_additional_hours <= 0 then
    raise exception 'additional hours must be positive';
  end if;

  select key into v_service_key from public.services where id = v_mission.service_id;
  if v_service_key = 'protect_ride' then
    raise exception 'overage does not apply to Protect Ride (distance-based, not hourly)';
  end if;

  v_result := public.compute_overage_quote(
    v_service_key, v_mission.city, v_mission.agent_count, p_additional_hours,
    public.is_night_pricing_window(now()),
    public.is_weekend_pricing_window(now()),
    false
  );

  insert into public.quotes (mission_id, breakdown, total_estimate, currency, labor_component, kind)
  values (
    p_mission_id, v_result -> 'lines', (v_result ->> 'total')::numeric, v_result ->> 'currency',
    (v_result ->> 'labor_component')::numeric, 'overage'
  )
  returning id into v_quote_id;

  return jsonb_build_object(
    'quote_id', v_quote_id,
    'total', v_result -> 'total',
    'labor_component', v_result -> 'labor_component'
  );
end;
$$;

-- request_mission_segment(): as in 20260804120002, with the night flag
-- taken from is_night_pricing_window().
create or replace function public.request_mission_segment(
  p_mission_id uuid,
  p_new_destination_address text,
  p_new_destination_km numeric,
  p_consumed_wait_minutes int
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_mission public.missions%rowtype;
  v_service_key text;
  v_result jsonb;
  v_quote_id uuid;
  v_segment_id uuid;
  v_segment_number int;
  v_agent_id uuid;
  v_dispatcher record;
  v_payload jsonb;
begin
  select * into v_mission from public.missions where id = p_mission_id;
  if not found then
    raise exception 'mission % not found', p_mission_id;
  end if;
  if v_mission.client_id <> auth.uid() then
    raise exception 'only the mission''s own client can continue to a new address';
  end if;
  if v_mission.status <> 'active' then
    raise exception 'mission % must be active to continue to a new address (status=%)', p_mission_id, v_mission.status;
  end if;
  if v_mission.wait_at_destination_minutes is null or v_mission.wait_at_destination_minutes <= 0 then
    raise exception 'chained rides require the wait-at-destination add-on to have been booked';
  end if;
  if p_new_destination_address is null or length(trim(p_new_destination_address)) = 0 then
    raise exception 'a new destination address is required';
  end if;
  if p_new_destination_km is null or p_new_destination_km < 0 then
    raise exception 'the new segment''s distance must be a non-negative number';
  end if;
  if p_consumed_wait_minutes is null or p_consumed_wait_minutes < 0 then
    raise exception 'consumed wait minutes must be a non-negative number';
  end if;

  select key into v_service_key from public.services where id = v_mission.service_id;
  if v_service_key <> 'protect_ride' then
    raise exception 'chained rides only apply to Protect Ride (distance/wait based)';
  end if;

  v_result := public.compute_segment_quote(
    v_mission.city, p_consumed_wait_minutes, p_new_destination_km,
    public.is_night_pricing_window(now()),
    public.is_weekend_pricing_window(now()),
    false
  );

  insert into public.quotes (mission_id, breakdown, total_estimate, currency, labor_component, kind)
  values (
    p_mission_id, v_result -> 'lines', (v_result ->> 'total')::numeric, v_result ->> 'currency',
    (v_result ->> 'labor_component')::numeric, 'segment'
  )
  returning id into v_quote_id;

  select coalesce(max(segment_number), 1) + 1 into v_segment_number
  from public.mission_segments where mission_id = p_mission_id;

  insert into public.mission_segments (
    mission_id, segment_number, previous_destination_address, destination_address,
    distance_km, consumed_wait_minutes, consumed_wait_billable_minutes, incremental_cost, quote_id
  )
  values (
    p_mission_id, v_segment_number, v_mission.destination_address, p_new_destination_address,
    p_new_destination_km, p_consumed_wait_minutes,
    greatest(0, p_consumed_wait_minutes - (
      select coalesce(wait_free_minutes, 0) from public.pricing_config pc
      join public.services s on s.id = pc.service_id
      where s.key = 'protect_ride' and pc.city = v_mission.city
    )),
    (v_result ->> 'total')::numeric, v_quote_id
  )
  returning id into v_segment_id;

  update public.missions
  set destination_address = p_new_destination_address, distance_km = p_new_destination_km
  where id = p_mission_id;

  v_payload := jsonb_build_object('mission_id', p_mission_id, 'destination_address', p_new_destination_address);

  select mo.agent_id into v_agent_id
  from public.mission_offers mo
  where mo.mission_id = p_mission_id and mo.status = 'accepted'
  limit 1;

  if v_agent_id is not null then
    perform public.notify_event(v_agent_id, 'destination_changed', p_mission_id, v_payload);
  end if;

  for v_dispatcher in select id from public.profiles where role in ('dispatcher', 'admin') loop
    perform public.notify_event(v_dispatcher.id, 'destination_changed', p_mission_id, v_payload);
  end loop;

  return jsonb_build_object(
    'quote_id', v_quote_id,
    'segment_id', v_segment_id,
    'segment_number', v_segment_number,
    'total', v_result -> 'total',
    'labor_component', v_result -> 'labor_component'
  );
end;
$$;
