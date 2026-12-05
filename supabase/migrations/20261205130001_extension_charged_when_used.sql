-- B15 (found 2026-12-05 at the live test of B14): an extension the
-- client paid for and did not use was charged anyway.
--
-- What happened. An Escort booked for 30 minutes (99 lei), extended by
-- 30 minutes (99 lei held on its own authorisation), ended after two
-- minutes. The final price was one block, 99 lei, and that is what the
-- client's screen showed. The card was charged 198: the capture plan
-- charged every paid extension in full, used or not. The booking screen
-- says the opposite ("you pay only the intervals started").
--
-- The rule from here on: at the end of a mission the client is charged
-- the final price, and nothing else. The final price is the one
-- complete_mission() already works out from the time really used. The
-- part of it above the offer is taken first from the extensions paid
-- for, in the order they were bought, then from the reserve (C18). An
-- extension that was not reached is charged nothing and its hold is
-- released; one reached in part (Hourly, sold by the hour and billed by
-- the minute) is charged that part.
--
-- For that to hold, the price shown for an extension has to be what the
-- final price grows by if the extension is used. It was not: an
-- extension was priced on its own, as agent time at the tariff of the
-- moment it was asked for. So a booking with a PROTEGO vehicle was shown
-- the block without the vehicle (99 lei) and charged the block with it
-- (129), and a booking made at one tariff and extended across 22:00 or
-- 06:00 was shown one price and charged another. An extension is now
-- priced as exactly that difference: the price of the mission one step
-- longer minus the price of the mission as bought so far, at the tariff
-- of the booking. One tariff for the whole mission, set at booking
-- (founder mandate, decision C20).
--
--   mission_extension_quote(mission, hours)   internal: the price of one
--                                             more step
--   preview_mission_overage(mission, hours)   for the app: that price,
--                                             before the client taps
--   request_mission_overage(mission, hours)   as before, at that price
--   mission_capture_plan(mission)             extensions: only what was
--                                             used; 0 means "release"
--
-- complete_mission() does not change: what it charges on the mission's
-- own authorisation was already "the offer, plus the overrun the paid
-- extensions do not cover, at most the reserve".
--
-- Idempotent. Touches no existing mission, offer or payment row.

-- ---------------------------------------------------------------------
-- 1. The price of one more step
-- ---------------------------------------------------------------------
-- Who may ask and when is checked here, once, for both the preview and
-- the request: the mission's own client, on an active mission, for a
-- service sold by time.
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
  v_paid_steps integer;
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

  -- The time bought so far: what was booked, plus the extensions paid
  -- for. Extensions are sold in one step per service, so each one paid
  -- counts as one step of the size asked for now.
  select count(*)::integer into v_paid_steps
  from public.mission_payment_holds(p_mission_id) h
  where h.kind = 'extension';

  v_base_hours := coalesce(v_mission.duration_hours, 0) + v_paid_steps * p_additional_hours;

  v_before := public.compute_quote(
    v_service_key, v_mission.city, v_mission.agent_count, v_base_hours, v_mission.distance_km,
    v_mission.mobility::text, v_night, v_weekend, v_urgent
  );
  v_after := public.compute_quote(
    v_service_key, v_mission.city, v_mission.agent_count, v_base_hours + p_additional_hours, v_mission.distance_km,
    v_mission.mobility::text, v_night, v_weekend, v_urgent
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
  'The price of extending an active mission by one step: what the final price grows by, at the tariff of the booking. Internal; the app calls preview_mission_overage() and request_mission_overage().';

revoke all on function public.mission_extension_quote(uuid, numeric) from public, anon, authenticated;
grant execute on function public.mission_extension_quote(uuid, numeric) to service_role;

-- ---------------------------------------------------------------------
-- 2. The price, before the client taps
-- ---------------------------------------------------------------------
-- The button used to say "+30 de minute" with no price, and the card
-- form that followed showed none either. Reads only: no offer row, no
-- payment.
create or replace function public.preview_mission_overage(p_mission_id uuid, p_additional_hours numeric)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_result jsonb;
begin
  v_result := public.mission_extension_quote(p_mission_id, p_additional_hours);
  return jsonb_build_object('total', v_result -> 'total', 'currency', v_result -> 'currency');
end;
$$;

comment on function public.preview_mission_overage(uuid, numeric) is
  'What an extension of an active mission costs, for the mission''s own client. Reads only.';

revoke all on function public.preview_mission_overage(uuid, numeric) from public, anon;
grant execute on function public.preview_mission_overage(uuid, numeric) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- 3. The request, at that price
-- ---------------------------------------------------------------------
-- Same function as in 20261204100001: same checks (now in
-- mission_extension_quote), same row written, same answer. Only the
-- price changes, and the row records the tariff it was priced at.
create or replace function public.request_mission_overage(p_mission_id uuid, p_additional_hours numeric)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_result jsonb;
  v_quote_id uuid;
begin
  v_result := public.mission_extension_quote(p_mission_id, p_additional_hours);

  insert into public.quotes (
    mission_id, breakdown, total_estimate, currency, labor_component, kind,
    is_night, is_weekend, is_urgent
  )
  values (
    p_mission_id, v_result -> 'lines', (v_result ->> 'total')::numeric, v_result ->> 'currency',
    (v_result ->> 'labor_component')::numeric, 'overage',
    (v_result ->> 'is_night')::boolean, (v_result ->> 'is_weekend')::boolean, (v_result ->> 'is_urgent')::boolean
  )
  returning id into v_quote_id;

  return jsonb_build_object(
    'quote_id', v_quote_id,
    'total', v_result -> 'total',
    'labor_component', v_result -> 'labor_component'
  );
end;
$$;

-- ---------------------------------------------------------------------
-- 4. What to charge on each hold
-- ---------------------------------------------------------------------
-- Same function as in 20261205120001. The mission's own authorisation
-- and a paid next leg are charged as before. An extension is charged
-- what was used of it:
--
--   overrun  = final price - offer            (0 if the mission ended
--                                              within the offer)
--   each extension, in the order bought, takes from the overrun what it
--   can hold, until the overrun is used up
--
-- A row with amount 0 tells the capture function to release that hold.
-- The order is worked out over every extension the client paid for,
-- charged already or not, so asking again half-way through (one charged,
-- one still held) gives the same answer for the ones left.
-- With no final price on record there is nothing to measure against and
-- an extension is charged in full, as before.
create or replace function public.mission_capture_plan(p_mission_id uuid)
returns table (kind text, stripe_payment_intent_id text, amount numeric)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_status public.mission_status;
  v_final public.quotes%rowtype;
  v_initial_total numeric;
  v_overrun numeric;
begin
  select m.status into v_status from public.missions m where m.id = p_mission_id;
  if v_status is distinct from 'done' then
    return;
  end if;

  select * into v_final
  from public.quotes q
  where q.mission_id = p_mission_id and q.kind = 'final'
  order by q.created_at desc
  limit 1;

  select q.total_estimate into v_initial_total
  from public.quotes q
  where q.mission_id = p_mission_id and q.kind = 'initial'
  order by q.created_at desc
  limit 1;

  if v_final.id is not null and v_initial_total is not null then
    v_overrun := greatest(v_final.total_estimate - v_initial_total, 0);
  end if;

  return query
  with holds as (
    select h.kind, h.stripe_payment_intent_id, h.amount, h.held_since
    from public.mission_payment_holds(p_mission_id) h
  ),
  own as (
    -- One authorisation is the mission's own. If rows ever show more
    -- than one, the first is charged and the rest are left alone.
    select h.* from holds h where h.kind = 'mission' order by h.held_since limit 1
  ),
  extension_intents as (
    select
      p.stripe_payment_intent_id,
      min(p.created_at) as bought_at,
      bool_or(p.status = 'canceled') as is_released,
      bool_or(p.status = 'succeeded') as is_charged,
      max(p.amount) filter (where p.status = 'succeeded') as charged_amount,
      max(p.amount) filter (
        where p.status = 'requires_capture' and p.type in ('auth', 'overage_auth', 'segment_auth')
      ) as held_amount
    from public.payments p
    where p.mission_id = p_mission_id
    group by p.stripe_payment_intent_id
    having bool_or(p.type = 'overage_auth')
  ),
  paid_extensions as (
    -- Charged already: counts for what was charged. Still held: counts
    -- for the whole hold. Released, or never confirmed by the bank: not
    -- an extension the client paid for.
    select
      e.stripe_payment_intent_id,
      e.bought_at,
      case when e.is_charged then coalesce(e.charged_amount, 0) else e.held_amount end as counted
    from extension_intents e
    where not e.is_released and (e.is_charged or e.held_amount is not null)
  ),
  shares as (
    select
      x.stripe_payment_intent_id,
      greatest(
        least(
          x.counted,
          v_overrun - coalesce(
            sum(x.counted) over (
              order by x.bought_at, x.stripe_payment_intent_id
              rows between unbounded preceding and 1 preceding
            ),
            0
          )
        ),
        0
      ) as used
    from paid_extensions x
  )
  select
    'mission'::text,
    o.stripe_payment_intent_id,
    least(coalesce(v_final.capture_amount, v_final.total_estimate, o.amount), o.amount)
  from own o
  union all
  select
    h.kind,
    h.stripe_payment_intent_id,
    case when v_overrun is null then h.amount else coalesce(s.used, 0) end
  from holds h
  left join shares s on s.stripe_payment_intent_id = h.stripe_payment_intent_id
  where h.kind = 'extension'
  union all
  select h.kind, h.stripe_payment_intent_id, h.amount
  from holds h
  where h.kind = 'segment';
end;
$$;

comment on function public.mission_capture_plan(uuid) is
  'What to charge at the end of a mission, per card hold. An extension is charged what was used of it; amount 0 means release the hold. The capture function carries it out. Server only.';

revoke all on function public.mission_capture_plan(uuid) from public, anon, authenticated;
grant execute on function public.mission_capture_plan(uuid) to service_role;
