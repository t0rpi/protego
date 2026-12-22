-- Time added during a mission costs more than time booked from the
-- start, and an extension can be bought in more than one size.
--
-- Founder decision, 2026-12-22: "any extension is more expensive: if
-- they take an hour and want an extension it is more expensive because
-- they did not say so from the start; the same for a Dedicated agent
-- who wants one more hour, 15% more". Why: when the added hour costs
-- what the booked hour costs, nobody has a reason to say how long they
-- need, and the dispatch cannot plan the agent's next mission.
--
-- The rule. On a mission sold by time (Escort, Dedicated agent), the
-- time past what was booked is priced at the tariff of the service,
-- multiplied by pricing_config.coef_extension:
--
--   * on the price of an extension, shown before the client taps;
--   * on the final price, for time used past the booking whether or not
--     an extension was bought (otherwise letting the time run would be
--     cheaper than extending);
--   * on the interval held in reserve on the card, which pays for that
--     time when no extension was bought;
--   * on the labour in it too, so the agent has the usual share of it.
--
-- The coefficient is 1.00 until a value is written, so this migration
-- changes no price: the pilot's 1.15 is written on the test project by
-- hand, with the founder's yes, like every other pilot figure.
--
-- Two sizes of extension. An Escort was extended 30 minutes at a time:
-- two taps and two card confirmations for an hour. The server counted
-- the extensions paid for and multiplied by the service's one step, so
-- a second size could not exist. It now reads the time of each
-- extension from the offer it was paid at, and tells the app which
-- steps are on offer and what each costs.
--
--   pricing_config.coef_extension      new, 1.00 = as before
--   service_extension_step_hours()     the step a service is sold in
--   mission_time_quote()               the price of a time, given what
--                                      was booked
--   mission_paid_extension_hours()     the time bought by extensions
--   mission_extension_quote()          priced by the rule, from the
--                                      time really bought so far
--   mission_extension_offer()          for the app: the steps on offer
--                                      now, each with its price
--   create_quote_for_mission(),
--   complete_mission(),
--   dispatcher_close_amounts()         the reserve and the time used are
--                                      priced by the rule; nothing else
--                                      in them changes
--
-- Idempotent. Touches no existing mission, offer or payment row.

-- ---------------------------------------------------------------------
-- 1. The coefficient
-- ---------------------------------------------------------------------
alter table public.pricing_config
  add column if not exists coef_extension numeric(4, 2) not null default 1.00;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'pricing_config_coef_extension_range'
  ) then
    alter table public.pricing_config
      add constraint pricing_config_coef_extension_range
      check (coef_extension >= 1.00 and coef_extension <= 2.00);
  end if;
end;
$$;

comment on column public.pricing_config.coef_extension is
  'What the time past the booked duration is multiplied by, on a mission sold by time: 1.00 = the same price as booked time, 1.15 = 15% more. Applies to extensions, to time used past the booking and to the reserve held on the card. Founder decision 2026-12-22.';

-- ---------------------------------------------------------------------
-- 2. The step a service is extended in
-- ---------------------------------------------------------------------
-- A service sold in blocks is extended one block at a time; one sold by
-- the hour, one hour at a time. The same sizes the apps had written in
-- them (30 minutes for an Escort, one hour for a Dedicated agent).
create or replace function public.service_extension_step_hours(p_service_key text, p_city text)
returns numeric
language sql
stable
set search_path = public
as $$
  select coalesce(
    (
      select case when pc.block_minutes is not null then pc.block_minutes / 60.0 else 1 end
      from public.pricing_config pc
      join public.services s on s.id = pc.service_id
      where s.key = p_service_key and pc.city = p_city
    ),
    1
  )::numeric;
$$;

comment on function public.service_extension_step_hours(text, text) is
  'The time the smallest extension adds to a mission of this service, in hours: one block for a service sold in blocks, one hour otherwise.';

revoke all on function public.service_extension_step_hours(text, text) from public, anon, authenticated;
grant execute on function public.service_extension_step_hours(text, text) to service_role;

-- ---------------------------------------------------------------------
-- 3. The price of a time, given what was booked
-- ---------------------------------------------------------------------
-- compute_quote() for the whole time, plus the surcharge on the part
-- past the booking:
--
--   surcharge = (price of the whole time - price of the booked time)
--               x (coef_extension - 1)
--
-- to the cent, VAT included. It is one more line of the offer
-- ("extension_surcharge", just before the VAT line), the VAT line grows
-- by the VAT in it, and the labour grows by the same coefficient on the
-- labour of the added time. With the coefficient at 1.00, with nothing
-- booked, or with a time within the booking, the answer is
-- compute_quote()'s to the letter.
create or replace function public.mission_time_quote(
  p_service_key text,
  p_city text,
  p_agent_count integer,
  p_booked_hours numeric,
  p_hours numeric,
  p_km numeric,
  p_mobility text,
  p_night boolean default false,
  p_weekend boolean default false,
  p_urgent boolean default false
)
returns jsonb
language plpgsql
stable
set search_path = public
as $$
declare
  v_full jsonb;
  v_base jsonb;
  v_coef numeric;
  v_vat_rate numeric;
  v_extra numeric;
  v_surcharge numeric;
  v_net numeric;
  v_includes_vat boolean;
  v_lines jsonb;
  v_labor numeric;
begin
  v_full := public.compute_quote(
    p_service_key, p_city, p_agent_count, p_hours, p_km, p_mobility, p_night, p_weekend, p_urgent
  );

  select pc.coef_extension, pc.vat_rate
  into v_coef, v_vat_rate
  from public.pricing_config pc
  join public.services s on s.id = pc.service_id
  where s.key = p_service_key and pc.city = p_city;

  if coalesce(v_coef, 1) <= 1
     or p_booked_hours is null or p_booked_hours <= 0
     or coalesce(p_hours, 0) <= p_booked_hours
  then
    return v_full;
  end if;

  v_base := public.compute_quote(
    p_service_key, p_city, p_agent_count, p_booked_hours, p_km, p_mobility, p_night, p_weekend, p_urgent
  );

  v_extra := (v_full ->> 'total')::numeric - (v_base ->> 'total')::numeric;
  v_surcharge := round(greatest(v_extra, 0) * (v_coef - 1), 2);
  if v_surcharge <= 0 then
    return v_full;
  end if;

  v_includes_vat := coalesce((v_full ->> 'prices_include_vat')::boolean, false);
  v_net := round(v_surcharge / (1 + coalesce(v_vat_rate, 0)), 2);

  v_lines :=
    coalesce(
      (
        select jsonb_agg(l order by ord)
        from jsonb_array_elements(v_full -> 'lines') with ordinality as t(l, ord)
        where l ->> 'label' not in ('vat', 'vat_included')
      ),
      '[]'::jsonb
    )
    || jsonb_build_array(
      jsonb_build_object(
        'label', 'extension_surcharge',
        'amount', case when v_includes_vat then v_surcharge else v_net end,
        'pct', round((v_coef - 1) * 100, 2)
      )
    )
    || coalesce(
      (
        select jsonb_agg(
          jsonb_set(l, '{amount}', to_jsonb(round((l ->> 'amount')::numeric + (v_surcharge - v_net), 2)))
          order by ord
        )
        from jsonb_array_elements(v_full -> 'lines') with ordinality as t(l, ord)
        where l ->> 'label' in ('vat', 'vat_included')
      ),
      '[]'::jsonb
    );

  v_labor := (v_full ->> 'labor_component')::numeric
    + round(
        greatest((v_full ->> 'labor_component')::numeric - (v_base ->> 'labor_component')::numeric, 0) * (v_coef - 1),
        2
      );

  return v_full || jsonb_build_object(
    'lines', v_lines,
    'total', (v_full ->> 'total')::numeric + v_surcharge,
    'labor_component', v_labor,
    'extension_surcharge', v_surcharge
  );
end;
$$;

comment on function public.mission_time_quote(text, text, integer, numeric, numeric, numeric, text, boolean, boolean, boolean) is
  'The price of a time on a mission sold by time, given the time booked: the service''s tariff, with the part past the booking multiplied by pricing_config.coef_extension. Internal.';

revoke all on function public.mission_time_quote(text, text, integer, numeric, numeric, numeric, text, boolean, boolean, boolean)
  from public, anon, authenticated;
grant execute on function public.mission_time_quote(text, text, integer, numeric, numeric, numeric, text, boolean, boolean, boolean)
  to service_role;

-- ---------------------------------------------------------------------
-- 4. The time bought by the extensions paid for
-- ---------------------------------------------------------------------
-- Extensions used to have one size per service, so "how many" was
-- enough. Each extension paid for is now matched to the offer it was
-- made at: the newest extension offer of that amount, on that mission,
-- not made after the payment (create-overage-payment writes the offer
-- and then the payment, in that order). The offer's line carries the
-- hours. An offer from before 2026-12-05 carries blocks instead; a
-- payment with no offer to match counts for one step of the service.
create or replace function public.mission_paid_extension_hours_unchecked(p_mission_id uuid)
returns numeric
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(sum(
    coalesce(
      (
        select coalesce(
          (l ->> 'hours')::numeric,
          (l ->> 'blocks')::numeric * (l ->> 'block_minutes')::numeric / 60.0
        )
        from public.quotes q
        cross join lateral jsonb_array_elements(q.breakdown) l
        where q.mission_id = p_mission_id
          and q.kind = 'overage'
          and q.total_estimate = h.amount
          and q.created_at <= h.held_since
          and l ->> 'label' = 'overage'
        order by q.created_at desc
        limit 1
      ),
      (
        select public.service_extension_step_hours(s.key, m.city)
        from public.missions m
        join public.services s on s.id = m.service_id
        where m.id = p_mission_id
      )
    )
  ), 0)::numeric
  from public.mission_payment_holds(p_mission_id) h
  where h.kind = 'extension';
$$;

comment on function public.mission_paid_extension_hours_unchecked(uuid) is
  'The time added to a mission by the extensions the client has paid for and that are still held, in hours. Internal: no check of who asks.';

revoke all on function public.mission_paid_extension_hours_unchecked(uuid) from public, anon, authenticated;
grant execute on function public.mission_paid_extension_hours_unchecked(uuid) to service_role;

-- For the apps, with the same rule as mission_paid_extension_count():
-- the mission's client, an agent who accepted it, the dispatch.
create or replace function public.mission_paid_extension_hours(p_mission_id uuid)
returns numeric
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_allowed boolean;
begin
  select
    coalesce(m.client_id = auth.uid(), false)
    or exists (
      select 1 from public.mission_offers mo
      where mo.mission_id = m.id and mo.agent_id = auth.uid() and mo.status = 'accepted'
    )
    or coalesce(public.current_user_role() in ('dispatcher', 'admin'), false)
  into v_allowed
  from public.missions m
  where m.id = p_mission_id;

  if not coalesce(v_allowed, false) then
    return 0;
  end if;

  return public.mission_paid_extension_hours_unchecked(p_mission_id);
end;
$$;

comment on function public.mission_paid_extension_hours(uuid) is
  'The time the client has added to a mission by extensions paid for, in hours, for the mission''s client, its agents and the dispatch. 0 for anyone else.';

revoke all on function public.mission_paid_extension_hours(uuid) from public, anon;
grant execute on function public.mission_paid_extension_hours(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- 5. The price of an extension
-- ---------------------------------------------------------------------
-- Same function as in 20261205130001: same checks, same shape of
-- answer. Two things change: the time bought so far is the time of the
-- extensions really paid for (not their number times the step asked
-- for now), and both prices come from mission_time_quote(), so the
-- added time carries the coefficient.
create or replace function public.mission_extension_quote(p_mission_id uuid, p_additional_hours numeric)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_mission public.missions%rowtype;
  v_service_key text;
  v_initial public.quotes%rowtype;
  v_night boolean;
  v_weekend boolean;
  v_urgent boolean;
  v_base_hours numeric;
  v_before jsonb;
  v_after jsonb;
  v_total numeric;
  v_labor numeric;
  v_vat numeric;
  v_includes_vat boolean;
begin
  select * into v_mission from public.missions where id = p_mission_id;
  if not found then
    raise exception 'mission % not found', p_mission_id;
  end if;
  if v_mission.client_id is distinct from auth.uid() then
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

  -- The tariff of the booking. A mission with no offer on record (none
  -- is made that way by the app) falls back to the tariff of the moment.
  select * into v_initial
  from public.quotes q
  where q.mission_id = p_mission_id and q.kind = 'initial'
  order by q.created_at desc
  limit 1;

  v_night := coalesce(v_initial.is_night, public.is_night_pricing_window(now()));
  v_weekend := coalesce(v_initial.is_weekend, public.is_weekend_pricing_window(now()));
  v_urgent := coalesce(v_initial.is_urgent, false);

  -- The time bought so far: what was booked, plus the extensions paid for.
  v_base_hours := coalesce(v_mission.duration_hours, 0) + public.mission_paid_extension_hours_unchecked(p_mission_id);

  v_before := public.mission_time_quote(
    v_service_key, v_mission.city, v_mission.agent_count, v_mission.duration_hours, v_base_hours,
    v_mission.distance_km, v_mission.mobility::text, v_night, v_weekend, v_urgent
  );
  v_after := public.mission_time_quote(
    v_service_key, v_mission.city, v_mission.agent_count, v_mission.duration_hours, v_base_hours + p_additional_hours,
    v_mission.distance_km, v_mission.mobility::text, v_night, v_weekend, v_urgent
  );

  v_total := (v_after ->> 'total')::numeric - (v_before ->> 'total')::numeric;
  if v_total <= 0 then
    raise exception 'an extension of % hours adds nothing to the price of this mission', p_additional_hours;
  end if;

  v_labor := greatest((v_after ->> 'labor_component')::numeric - (v_before ->> 'labor_component')::numeric, 0);
  v_includes_vat := coalesce((v_after ->> 'prices_include_vat')::boolean, false);

  select
    coalesce((select sum((l ->> 'amount')::numeric) from jsonb_array_elements(v_after -> 'lines') l
              where l ->> 'label' in ('vat', 'vat_included')), 0)
    - coalesce((select sum((l ->> 'amount')::numeric) from jsonb_array_elements(v_before -> 'lines') l
                where l ->> 'label' in ('vat', 'vat_included')), 0)
  into v_vat;

  return jsonb_build_object(
    'lines', jsonb_build_array(
      jsonb_build_object(
        'label', 'overage',
        'amount', case when v_includes_vat then v_total else v_total - v_vat end,
        'hours', p_additional_hours
      ),
      jsonb_build_object('label', case when v_includes_vat then 'vat_included' else 'vat' end, 'amount', v_vat)
    ),
    'total', v_total,
    'currency', coalesce(v_after ->> 'currency', 'RON'),
    'labor_component', v_labor,
    'is_night', v_night,
    'is_weekend', v_weekend,
    'is_urgent', v_urgent
  );
end;
$$;

comment on function public.mission_extension_quote(uuid, numeric) is
  'The price of extending an active mission by a given time: what the price of the time bought grows by, at the tariff of the booking, with pricing_config.coef_extension on the added time. Internal; the app calls mission_extension_offer() and request_mission_overage().';

revoke all on function public.mission_extension_quote(uuid, numeric) from public, anon, authenticated;
grant execute on function public.mission_extension_quote(uuid, numeric) to service_role;

-- ---------------------------------------------------------------------
-- 6. What the buttons offer
-- ---------------------------------------------------------------------
-- The steps on offer now and the price of each, before the client taps.
-- The app used to know the one step of each service by itself and asked
-- only for its price (preview_mission_overage(), which still answers,
-- for a build that has not been refreshed). Reads only.
--
--   steps          [{hours, total}]: the service's own step and, when
--                  that is shorter than an hour, a whole hour too
--   bought_hours   the time bought so far: booked plus extensions
--   surcharge_pct  how much more the added time costs than booked time,
--                  in percent (0 = the same), for the app to say so
create or replace function public.mission_extension_offer(p_mission_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_mission public.missions%rowtype;
  v_service_key text;
  v_coef numeric;
  v_step numeric;
  v_hours numeric;
  v_quote jsonb;
  v_steps jsonb := '[]'::jsonb;
  v_currency text := 'RON';
begin
  select * into v_mission from public.missions where id = p_mission_id;
  if not found then
    raise exception 'mission % not found', p_mission_id;
  end if;
  if v_mission.client_id is distinct from auth.uid() then
    raise exception 'only the mission''s own client can request an extension';
  end if;

  select key into v_service_key from public.services where id = v_mission.service_id;

  select pc.coef_extension into v_coef
  from public.pricing_config pc
  where pc.service_id = v_mission.service_id and pc.city = v_mission.city;

  v_step := public.service_extension_step_hours(v_service_key, v_mission.city);

  -- Who may ask and when is checked in mission_extension_quote(), as
  -- for the request itself.
  foreach v_hours in array (case when v_step < 1 then array[v_step, 1::numeric] else array[v_step] end)
  loop
    v_quote := public.mission_extension_quote(p_mission_id, v_hours);
    v_currency := coalesce(v_quote ->> 'currency', v_currency);
    v_steps := v_steps || jsonb_build_array(jsonb_build_object('hours', v_hours, 'total', v_quote -> 'total'));
  end loop;

  return jsonb_build_object(
    'steps', v_steps,
    'currency', v_currency,
    'bought_hours', coalesce(v_mission.duration_hours, 0) + public.mission_paid_extension_hours_unchecked(p_mission_id),
    'surcharge_pct', round((coalesce(v_coef, 1) - 1) * 100, 2)
  );
end;
$$;

comment on function public.mission_extension_offer(uuid) is
  'The extensions on offer on an active mission, for its own client: each step with its price, the time bought so far, and by how much added time costs more than booked time. Reads only.';

revoke all on function public.mission_extension_offer(uuid) from public, anon;
grant execute on function public.mission_extension_offer(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- 7. The reserve and the time used, priced by the same rule
-- ---------------------------------------------------------------------
-- create_quote_for_mission() exactly as in 20261217100001, and
-- complete_mission() and dispatcher_close_amounts() exactly as in
-- 20261222120001, with one call changed in each: the price of the time
-- past the booking (the reserve held on the card; the time really used)
-- comes from mission_time_quote() instead of compute_quote(). With the
-- coefficient at 1.00 the two give the same answer.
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
        public.mission_time_quote(
          v_service_key, m.city, m.agent_count, m.duration_hours, coalesce(m.duration_hours, 0) + v_extra_hours,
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
      v_final_result := public.mission_time_quote(
        v_service_key, v_mission.city, v_mission.agent_count, v_mission.duration_hours, v_real_hours, v_mission.distance_km,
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
          public.mission_time_quote(
            v_service_key, v_mission.city, v_mission.agent_count, v_mission.duration_hours, v_real_hours, v_mission.distance_km,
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
