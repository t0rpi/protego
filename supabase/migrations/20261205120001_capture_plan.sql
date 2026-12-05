-- B14 (found 2026-12-05 reading the payment functions): a mission with a
-- paid extension, or a continued ride, was not charged at all.
--
-- What happened. An extension ("+30 de minute") and a continued ride
-- ("continuă spre altă adresă") each have their own card authorisation,
-- recorded as overage_auth / segment_auth while the card form is open.
-- When the bank confirmed the hold, the Stripe webhook recorded it a
-- second time as a plain "auth" on the mission. At the end the capture
-- function looked for "the" authorisation of the mission, found two,
-- and charged neither; the extension's own row was still "processing",
-- so it was not charged either. A continued ride's payment was never
-- charged in any case: nothing captured segment authorisations.
--
-- The fix has two halves. The webhook (same commit) now records each
-- confirmed hold under its own type. And the decision about what to
-- charge moves here, into one place that the tests can reach:
--
--   mission_payment_holds(mission)  the card holds of a mission that are
--                                   still there to be charged, each as
--                                   'mission', 'extension' or 'segment'
--   mission_capture_plan(mission)   what to charge on each of them
--
-- The capture function only carries the plan out. complete_mission()
-- measures the reserve (C18) and the extensions already paid against the
-- same holds, instead of reading the payment rows a second way.
--
-- Both functions read a hold by its payment intent, not by one row, so
-- they are right for rows written the old way too (the same intent under
-- two types): the fix does not depend on the webhook being redeployed
-- first, and missions already in the table are read correctly.
--
-- Idempotent. Touches no existing mission, offer or payment row.

-- ---------------------------------------------------------------------
-- 1. The holds of a mission that are still there to be charged
-- ---------------------------------------------------------------------
-- A payment intent is:
--   an extension  if any of its rows is an overage_auth
--   a segment     if any of its rows is a segment_auth
--   the mission's own authorisation otherwise
-- and it is still there to be charged if some row says the bank holds
-- it (requires_capture) and none says it was charged in full
-- (succeeded) or released (canceled).
create or replace function public.mission_payment_holds(p_mission_id uuid)
returns table (kind text, stripe_payment_intent_id text, amount numeric, held_since timestamptz)
language sql
stable
security definer
set search_path = public
as $$
  with intents as (
    select
      p.stripe_payment_intent_id,
      bool_or(p.type = 'overage_auth') as is_extension,
      bool_or(p.type = 'segment_auth') as is_segment,
      bool_or(p.status = 'requires_capture' and p.type in ('auth', 'overage_auth', 'segment_auth')) as is_held,
      bool_or(p.status in ('succeeded', 'canceled')) as is_settled,
      max(p.amount) filter (
        where p.status = 'requires_capture' and p.type in ('auth', 'overage_auth', 'segment_auth')
      ) as amount,
      min(p.created_at) as held_since
    from public.payments p
    where p.mission_id = p_mission_id
    group by p.stripe_payment_intent_id
  )
  select
    case when i.is_extension then 'extension' when i.is_segment then 'segment' else 'mission' end,
    i.stripe_payment_intent_id,
    i.amount,
    i.held_since
  from intents i
  where i.is_held and not i.is_settled;
$$;

comment on function public.mission_payment_holds(uuid) is
  'The card holds of a mission still there to be charged: the mission''s own authorisation, paid extensions, paid segments. One row per payment intent. Server only.';

revoke all on function public.mission_payment_holds(uuid) from public, anon, authenticated;
grant execute on function public.mission_payment_holds(uuid) to service_role;

-- ---------------------------------------------------------------------
-- 2. What to charge on each hold
-- ---------------------------------------------------------------------
-- The mission's own authorisation is charged what complete_mission()
-- decided (quotes.capture_amount on the final price), never more than
-- what is held; with no such figure, the final price, at most the hold,
-- as before. An extension and a segment are charged what was agreed for
-- them. A mission that is not done has no plan. Calling this again after
-- the charges went through returns nothing: a hold already charged is no
-- longer a hold.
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

  return query
  with holds as (
    select h.kind, h.stripe_payment_intent_id, h.amount, h.held_since
    from public.mission_payment_holds(p_mission_id) h
  ),
  own as (
    -- One authorisation is the mission's own. If rows ever show more
    -- than one, the first is charged and the rest are left alone.
    select h.* from holds h where h.kind = 'mission' order by h.held_since limit 1
  )
  select
    'mission'::text,
    o.stripe_payment_intent_id,
    least(coalesce(v_final.capture_amount, v_final.total_estimate, o.amount), o.amount)
  from own o
  union all
  select h.kind, h.stripe_payment_intent_id, h.amount
  from holds h
  where h.kind in ('extension', 'segment');
end;
$$;

comment on function public.mission_capture_plan(uuid) is
  'What to charge at the end of a mission, per card hold. The capture function carries it out. Server only.';

revoke all on function public.mission_capture_plan(uuid) from public, anon, authenticated;
grant execute on function public.mission_capture_plan(uuid) to service_role;

-- ---------------------------------------------------------------------
-- 3. complete_mission() measures against the same holds
-- ---------------------------------------------------------------------
-- Same function as in 20261204160001. Two reads change: what is held
-- for the mission itself, and what the client has paid in extensions.
-- Both used to read payment rows by type; a hold recorded under two
-- types (the old webhook) made the extension look like the mission's
-- own authorisation and the reserve like zero.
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

  return jsonb_build_object(
    'capture_amount', v_capture_amount,
    'overage_total', v_overage_total,
    'held_amount', v_held
  );
end;
$$;

-- ---------------------------------------------------------------------
-- 4. Paid extensions are counted the same way everywhere
-- ---------------------------------------------------------------------
-- The client's mission screen and the agent's brief both show the end
-- of the booked time moved by the extensions paid for. Both counted
-- payment rows of type overage_auth held by the bank; rows written by
-- the old webhook never reach that state under that type. Both now
-- count holds.
--
-- For the app: a count only, and only for someone who is part of the
-- mission (its client, its assigned agent) or a dispatcher or an admin.
-- Anyone else gets 0, the same answer as for a mission without
-- extensions.
create or replace function public.mission_paid_extension_count(p_mission_id uuid)
returns integer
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

  return (
    select count(*)::integer
    from public.mission_payment_holds(p_mission_id) h
    where h.kind = 'extension'
  );
end;
$$;

comment on function public.mission_paid_extension_count(uuid) is
  'How many extensions of a mission are paid for. A count only. For the mission''s own client, its assigned agent, a dispatcher or an admin; 0 for anyone else.';

revoke all on function public.mission_paid_extension_count(uuid) from public, anon;
grant execute on function public.mission_paid_extension_count(uuid) to authenticated, service_role;

-- The agent's brief: same columns as in 20261205100001, with
-- paid_extensions counted from the holds. A function called inside a
-- view runs with the caller's rights, so the view calls the one the app
-- may call, not the server-only one.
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
    public.mission_paid_extension_count(m.id) AS paid_extensions
   FROM public.mission_offers mo
     JOIN public.missions m ON m.id = mo.mission_id
     JOIN public.services s ON s.id = m.service_id
     JOIN public.profiles p ON p.id = m.client_id
     LEFT JOIN public.protected_persons pp ON pp.id = m.protected_person_id
  WHERE mo.agent_id = auth.uid() OR (public.current_user_role() = ANY (ARRAY['dispatcher'::public.user_role, 'admin'::public.user_role]));
