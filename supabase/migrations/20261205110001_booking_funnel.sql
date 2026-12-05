-- How many people see an offer and how many pay it (founder, 2026-12-04:
-- the pilot prices are a trial; "ar plăti cineva?" has to be measured,
-- not guessed).
--
-- booking_funnel: one row per day (Romanian time), service, city, tariff
-- and offered price, with
--
--   offers     missions that reached an offer (their latest one counts)
--   paid       of those, the ones with a card authorisation that held
--   in_review  not paid because a dispatcher has not decided yet
--              (high-risk missions are never confirmed automatically)
--   not_paid   the rest: the client saw the price and did not pay
--
-- It is a view over rows that already exist, with the rights of whoever
-- reads it (security_invoker): a dispatcher or an admin sees every
-- mission, a client only their own, an agent none. No new table, no
-- personal data: counts and prices only.
--
-- Idempotent.

create or replace view public.booking_funnel
with (security_invoker = true)
as
with latest_offer as (
  select distinct on (q.mission_id)
    q.mission_id,
    q.total_estimate,
    q.is_night,
    q.created_at
  from public.quotes q
  where q.kind = 'initial'
  order by q.mission_id, q.created_at desc
)
select
  public.pricing_local_time(o.created_at)::date as day,
  s.key as service_key,
  m.city,
  coalesce(o.is_night, false) as is_night,
  o.total_estimate as offer_total,
  count(*)::integer as offers,
  (count(*) filter (where held.mission_id is not null))::integer as paid,
  (count(*) filter (where held.mission_id is null and m.status = 'review'))::integer as in_review,
  (count(*) filter (where held.mission_id is null and m.status <> 'review'))::integer as not_paid
from latest_offer o
join public.missions m on m.id = o.mission_id
join public.services s on s.id = m.service_id
left join lateral (
  select p.mission_id
  from public.payments p
  where p.mission_id = o.mission_id
    and p.type = 'auth'
    and p.status in ('requires_capture', 'succeeded')
  limit 1
) held on true
group by 1, 2, 3, 4, 5;

comment on view public.booking_funnel is
  'Offers shown and offers paid, by day (Romanian time), service, city, tariff and price. Counts only. Read with the caller''s own rights.';

revoke all on public.booking_funnel from public, anon;
grant select on public.booking_funnel to authenticated, service_role;
