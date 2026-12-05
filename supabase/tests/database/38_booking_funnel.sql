-- Offers shown and offers paid: migration 20261205110001.
begin;

select plan(8);

select has_view('public', 'booking_funnel', 'the funnel is a view');

select tests.create_test_user('alice-funnel') as alice_id \gset
select tests.create_test_user('erin-funnel') as erin_id \gset
select tests.create_test_user('bob-funnel') as bob_id \gset
select tests.create_test_user('dana-funnel') as dana_id \gset

update public.profiles set role = 'dispatcher' where id = :'dana_id'::uuid;
update public.profiles set role = 'agent' where id = :'bob_id'::uuid;
update public.profiles set verification_level = 2 where id in (:'alice_id'::uuid, :'erin_id'::uuid);
insert into public.agents (id, status, is_available) values (:'bob_id'::uuid, 'active', true);

select
  (date_trunc('week', now() at time zone 'Europe/Bucharest') + interval '1 week 1 day 12 hours')
    at time zone 'Europe/Bucharest' as tuesday_noon,
  public.pricing_local_time(now())::date as today
\gset

-- Alice: two Escort offers of 99 lei, one of them paid; one Protect Ride offer, not paid.
select tests.authenticate_as(:'alice_id'::uuid);
insert into public.missions (client_id, service_id, city, mobility, agent_count, duration_hours, scheduled_at)
select :'alice_id'::uuid, id, 'Oradea', 'on_foot', 1, 0.5, :'tuesday_noon'::timestamptz
from public.services where key = 'escort'
returning id as escort_paid \gset
update public.missions set status = 'quoted' where id = :'escort_paid'::uuid;
select public.create_quote_for_mission(:'escort_paid'::uuid);

insert into public.missions (client_id, service_id, city, mobility, agent_count, duration_hours, scheduled_at)
select :'alice_id'::uuid, id, 'Oradea', 'on_foot', 1, 0.5, :'tuesday_noon'::timestamptz
from public.services where key = 'escort'
returning id as escort_seen \gset
update public.missions set status = 'quoted' where id = :'escort_seen'::uuid;
-- Asked for the price twice: still one offer.
select public.create_quote_for_mission(:'escort_seen'::uuid);
select public.create_quote_for_mission(:'escort_seen'::uuid);

insert into public.missions (client_id, service_id, city, mobility, agent_count, distance_km, scheduled_at)
select :'alice_id'::uuid, id, 'Oradea', 'protego_vehicle', 1, 4.2, :'tuesday_noon'::timestamptz
from public.services where key = 'protect_ride'
returning id as ride_seen \gset
update public.missions set status = 'quoted' where id = :'ride_seen'::uuid;
select public.create_quote_for_mission(:'ride_seen'::uuid);
select tests.clear_authentication();

set local role service_role;
select public.record_payment_event(:'escort_paid'::uuid, 'auth', 'pi_fixture_funnel_ok', '198.00', 'requires_capture');
-- A card form opened and closed: an authorisation that never held.
select public.record_payment_event(:'escort_seen'::uuid, 'auth', 'pi_fixture_funnel_open', '198.00', 'processing');
reset role;

-- The dispatcher sees every mission.
select tests.authenticate_as(:'dana_id'::uuid);
select is(
  (select array[offers, paid, in_review, not_paid] from public.booking_funnel
   where day = :'today'::date and service_key = 'escort' and city = 'Oradea' and offer_total = 99.00 and not is_night),
  array[2, 1, 0, 1],
  'two Escort offers of 99 lei: one paid, one seen and not paid (asking twice is one offer; a card form left open is not a payment)'
);

select is(
  (select array[offers, paid, in_review, not_paid] from public.booking_funnel
   where day = :'today'::date and service_key = 'protect_ride' and city = 'Oradea' and offer_total = 79.00 and not is_night),
  array[1, 0, 0, 1],
  'one Protect Ride offer of 79 lei, not paid'
);

-- A high-risk mission waiting for the dispatcher is not counted as a client who walked away.
select tests.authenticate_as(:'alice_id'::uuid);
insert into public.missions (
  client_id, service_id, city, mobility, agent_count, duration_hours, scheduled_at, context_threat_known
)
select :'alice_id'::uuid, id, 'Oradea', 'on_foot', 1, 2, :'tuesday_noon'::timestamptz, true
from public.services where key = 'hourly'
returning id as hourly_review \gset
update public.missions set status = 'quoted' where id = :'hourly_review'::uuid;
select public.create_quote_for_mission(:'hourly_review'::uuid);
update public.missions set status = 'review' where id = :'hourly_review'::uuid;

select tests.authenticate_as(:'dana_id'::uuid);
select is(
  (select array[offers, paid, in_review, not_paid] from public.booking_funnel
   where day = :'today'::date and service_key = 'hourly' and city = 'Oradea' and offer_total = 338.80),
  array[1, 0, 1, 0],
  'a mission waiting for the dispatcher counts as in review, not as not paid'
);

-- A client sees only their own missions in it; another client, none of these.
select tests.authenticate_as(:'alice_id'::uuid);
select is(
  (select sum(offers)::integer from public.booking_funnel where day = :'today'::date),
  4,
  'the client who made the four bookings sees four offers'
);

select tests.authenticate_as(:'erin_id'::uuid);
select is(
  (select count(*) from public.booking_funnel where day = :'today'::date),
  0::bigint,
  'another client sees nothing of them'
);

-- An agent cannot read offers, so the funnel is empty for them.
select tests.authenticate_as(:'bob_id'::uuid);
select is(
  (select count(*) from public.booking_funnel where day = :'today'::date),
  0::bigint,
  'an agent sees nothing in it'
);
select tests.clear_authentication();

select is(
  has_table_privilege('anon', 'public.booking_funnel', 'select'),
  false,
  'it cannot be read without an account'
);

select * from finish();
rollback;
