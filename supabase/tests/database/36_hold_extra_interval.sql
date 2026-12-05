-- One interval held in reserve on the card (C18): migration
-- 20261204160001. The offer does not change; the hold is the offer plus
-- one interval; the client is charged the time used, never more than
-- what was held, and a paid extension is never charged twice.
begin;

select plan(27);

-- ---------------------------------------------------------------------
-- Configuration
-- ---------------------------------------------------------------------
select is(
  (select pc.hold_extra_hours from public.pricing_config pc
   join public.services s on s.id = pc.service_id where s.key = 'escort' and pc.city = 'Oradea'),
  0.5,
  'an Escort holds one 30-minute block in reserve'
);

select is(
  (select pc.hold_extra_hours from public.pricing_config pc
   join public.services s on s.id = pc.service_id where s.key = 'hourly' and pc.city = 'Oradea'),
  1::numeric,
  'Hourly protection holds one hour in reserve'
);

select is(
  (select pc.hold_extra_hours from public.pricing_config pc
   join public.services s on s.id = pc.service_id where s.key = 'protect_ride' and pc.city = 'Oradea'),
  0::numeric,
  'Protect Ride is a price per mission: nothing is held in reserve'
);

-- ---------------------------------------------------------------------
-- People and dates
-- ---------------------------------------------------------------------
select tests.create_test_user('alice-hold') as alice_id \gset
select tests.create_test_user('bob-hold') as bob_id \gset
select tests.create_test_user('dana-hold') as dana_id \gset

update public.profiles set role = 'dispatcher' where id = :'dana_id'::uuid;
update public.profiles set role = 'agent' where id = :'bob_id'::uuid;
update public.profiles set verification_level = 2 where id = :'alice_id'::uuid;
insert into public.agents (id, status, is_available) values (:'bob_id'::uuid, 'active', true);

select
  (date_trunc('week', now() at time zone 'Europe/Bucharest') + interval '1 week 1 day 12 hours')
    at time zone 'Europe/Bucharest' as tuesday_noon,
  (date_trunc('week', now() at time zone 'Europe/Bucharest') + interval '1 week 1 day 23 hours')
    at time zone 'Europe/Bucharest' as tuesday_night
\gset

-- ---------------------------------------------------------------------
-- The offer records what will be held
-- ---------------------------------------------------------------------
-- Mission A: Escort, 30 minutes, by day. Runs 50 minutes.
select tests.authenticate_as(:'alice_id'::uuid);
insert into public.missions (client_id, service_id, city, mobility, agent_count, duration_hours, scheduled_at)
select :'alice_id'::uuid, id, 'Oradea', 'on_foot', 1, 0.5, :'tuesday_noon'::timestamptz
from public.services where key = 'escort'
returning id as mission_a \gset
update public.missions set status = 'quoted' where id = :'mission_a'::uuid;
select public.create_quote_for_mission(:'mission_a'::uuid);

select is(
  (select total_estimate from public.quotes where mission_id = :'mission_a'::uuid and kind = 'initial'),
  99.00,
  'the offer for a 30-minute Escort is still 99 lei'
);

select is(
  (select hold_amount from public.quotes where mission_id = :'mission_a'::uuid and kind = 'initial'),
  198.00,
  'and 198 lei are held: the offer plus one more block'
);

-- Night: the reserve is priced at the tariff of the offer.
insert into public.missions (client_id, service_id, city, mobility, agent_count, duration_hours, scheduled_at)
select :'alice_id'::uuid, id, 'Oradea', 'on_foot', 1, 1, :'tuesday_night'::timestamptz
from public.services where key = 'escort'
returning id as mission_n \gset
update public.missions set status = 'quoted' where id = :'mission_n'::uuid;
select public.create_quote_for_mission(:'mission_n'::uuid);

select is(
  (select array[total_estimate, hold_amount] from public.quotes where mission_id = :'mission_n'::uuid and kind = 'initial'),
  array[248.00, 372.00]::numeric[],
  'an hour of Escort at night: offer 248 lei, 372 held (one more night block)'
);

-- Hourly: one hour in reserve.
insert into public.missions (client_id, service_id, city, mobility, agent_count, duration_hours, scheduled_at)
select :'alice_id'::uuid, id, 'Oradea', 'on_foot', 1, 2, :'tuesday_noon'::timestamptz
from public.services where key = 'hourly'
returning id as mission_h \gset
update public.missions set status = 'quoted' where id = :'mission_h'::uuid;
select public.create_quote_for_mission(:'mission_h'::uuid);

select is(
  (select array[total_estimate, hold_amount] from public.quotes where mission_id = :'mission_h'::uuid and kind = 'initial'),
  array[338.80, 496.10]::numeric[],
  'two hours of Hourly protection: offer 338,80 lei, 496,10 held (one more hour)'
);

-- Protect Ride: the hold is the offer.
insert into public.missions (client_id, service_id, city, mobility, agent_count, distance_km, scheduled_at)
select :'alice_id'::uuid, id, 'Oradea', 'protego_vehicle', 1, 4.2, :'tuesday_noon'::timestamptz
from public.services where key = 'protect_ride'
returning id as mission_r \gset
update public.missions set status = 'quoted' where id = :'mission_r'::uuid;
select public.create_quote_for_mission(:'mission_r'::uuid);

select is(
  (select array[total_estimate, hold_amount] from public.quotes where mission_id = :'mission_r'::uuid and kind = 'initial'),
  array[79.00, 79.00]::numeric[],
  'Protect Ride: 79 lei offered, 79 lei held'
);
select tests.clear_authentication();

-- ---------------------------------------------------------------------
-- Mission A: booked 30 minutes, runs 50, no extension
-- ---------------------------------------------------------------------
set local role service_role;
select public.record_payment_event(:'mission_a'::uuid, 'auth', 'pi_fixture_hold_a', '198.00', 'requires_capture');
reset role;
select tests.authenticate_as(:'alice_id'::uuid);
update public.missions set status = 'confirmed' where id = :'mission_a'::uuid;
select tests.authenticate_as(:'dana_id'::uuid);
select public.create_mission_offer(:'mission_a'::uuid, :'bob_id'::uuid) as offer_a \gset
select tests.authenticate_as(:'bob_id'::uuid);
select public.accept_mission_offer(:'offer_a'::uuid);
update public.missions set status = 'enroute' where id = :'mission_a'::uuid;
update public.missions set status = 'arrived' where id = :'mission_a'::uuid;
select public.start_mission_protection(
  :'mission_a'::uuid,
  (select verification_code from public.missions where id = :'mission_a'::uuid)
);
select tests.clear_authentication();
update public.missions set started_at = now() - interval '50 minutes' where id = :'mission_a'::uuid;
select tests.authenticate_as(:'bob_id'::uuid);
select public.complete_mission(:'mission_a'::uuid, 'fifty minutes of a thirty-minute escort') as done_a \gset
select tests.clear_authentication();

select is(
  (select total_estimate from public.quotes where mission_id = :'mission_a'::uuid and kind = 'final'),
  198.00,
  '50 real minutes are two blocks: the final price is 198 lei'
);

select is(
  (:'done_a'::jsonb ->> 'capture_amount')::numeric,
  198.00,
  'and now the client is charged both blocks: the second comes out of the reserve'
);

select is(
  (select capture_amount from public.quotes where mission_id = :'mission_a'::uuid and kind = 'final'),
  198.00,
  'the amount to charge is stored on the final price, for the capture function to carry out'
);

select is(
  (select amount from public.agent_earnings where mission_id = :'mission_a'::uuid),
  90.00,
  'the agent is paid for the two blocks worked, as before'
);

-- ---------------------------------------------------------------------
-- Mission B: booked 30 minutes, runs 100: the reserve covers one block only
-- ---------------------------------------------------------------------
select tests.authenticate_as(:'alice_id'::uuid);
insert into public.missions (client_id, service_id, city, mobility, agent_count, duration_hours, scheduled_at)
select :'alice_id'::uuid, id, 'Oradea', 'on_foot', 1, 0.5, :'tuesday_noon'::timestamptz
from public.services where key = 'escort'
returning id as mission_b \gset
update public.missions set status = 'quoted' where id = :'mission_b'::uuid;
select public.create_quote_for_mission(:'mission_b'::uuid);
select tests.clear_authentication();
set local role service_role;
select public.record_payment_event(:'mission_b'::uuid, 'auth', 'pi_fixture_hold_b', '198.00', 'requires_capture');
reset role;
select tests.authenticate_as(:'alice_id'::uuid);
update public.missions set status = 'confirmed' where id = :'mission_b'::uuid;
select tests.authenticate_as(:'dana_id'::uuid);
select public.create_mission_offer(:'mission_b'::uuid, :'bob_id'::uuid) as offer_b \gset
select tests.authenticate_as(:'bob_id'::uuid);
select public.accept_mission_offer(:'offer_b'::uuid);
update public.missions set status = 'enroute' where id = :'mission_b'::uuid;
update public.missions set status = 'arrived' where id = :'mission_b'::uuid;
select public.start_mission_protection(
  :'mission_b'::uuid,
  (select verification_code from public.missions where id = :'mission_b'::uuid)
);
select tests.clear_authentication();
update public.missions set started_at = now() - interval '100 minutes' where id = :'mission_b'::uuid;
select tests.authenticate_as(:'bob_id'::uuid);
select public.complete_mission(:'mission_b'::uuid, 'a hundred minutes of a thirty-minute escort') as done_b \gset
select tests.clear_authentication();

select is(
  (select total_estimate from public.quotes where mission_id = :'mission_b'::uuid and kind = 'final'),
  396.00,
  '100 real minutes are four blocks: the final price is 396 lei'
);

select is(
  (:'done_b'::jsonb ->> 'capture_amount')::numeric,
  198.00,
  'the client is never charged more than what was held: 198 lei'
);

select is(
  (select amount from public.agent_earnings where mission_id = :'mission_b'::uuid),
  180.00,
  'the agent is still paid for all four blocks worked'
);

-- ---------------------------------------------------------------------
-- Mission C: booked 30 minutes, a paid 30-minute extension, runs 80
-- ---------------------------------------------------------------------
select tests.authenticate_as(:'alice_id'::uuid);
insert into public.missions (client_id, service_id, city, mobility, agent_count, duration_hours, scheduled_at)
select :'alice_id'::uuid, id, 'Oradea', 'on_foot', 1, 0.5, :'tuesday_noon'::timestamptz
from public.services where key = 'escort'
returning id as mission_c \gset
update public.missions set status = 'quoted' where id = :'mission_c'::uuid;
select public.create_quote_for_mission(:'mission_c'::uuid);
select tests.clear_authentication();
set local role service_role;
select public.record_payment_event(:'mission_c'::uuid, 'auth', 'pi_fixture_hold_c', '198.00', 'requires_capture');
reset role;
select tests.authenticate_as(:'alice_id'::uuid);
update public.missions set status = 'confirmed' where id = :'mission_c'::uuid;
select tests.authenticate_as(:'dana_id'::uuid);
select public.create_mission_offer(:'mission_c'::uuid, :'bob_id'::uuid) as offer_c \gset
select tests.authenticate_as(:'bob_id'::uuid);
select public.accept_mission_offer(:'offer_c'::uuid);
update public.missions set status = 'enroute' where id = :'mission_c'::uuid;
update public.missions set status = 'arrived' where id = :'mission_c'::uuid;
select public.start_mission_protection(
  :'mission_c'::uuid,
  (select verification_code from public.missions where id = :'mission_c'::uuid)
);
-- The client asks for two extensions and pays for one of them.
select tests.authenticate_as(:'alice_id'::uuid);
select public.request_mission_overage(:'mission_c'::uuid, 0.5);
select public.request_mission_overage(:'mission_c'::uuid, 0.5);
select tests.clear_authentication();
set local role service_role;
select public.record_payment_event(
  :'mission_c'::uuid, 'overage_auth', 'pi_fixture_hold_c_ext_paid',
  (select total_estimate from public.quotes where mission_id = :'mission_c'::uuid and kind = 'overage' limit 1),
  'requires_capture'
);
select public.record_payment_event(
  :'mission_c'::uuid, 'overage_auth', 'pi_fixture_hold_c_ext_unpaid',
  (select total_estimate from public.quotes where mission_id = :'mission_c'::uuid and kind = 'overage' limit 1),
  'processing'
);
reset role;
update public.missions set started_at = now() - interval '80 minutes' where id = :'mission_c'::uuid;
select tests.authenticate_as(:'bob_id'::uuid);
select public.complete_mission(:'mission_c'::uuid, 'eighty minutes: thirty booked, thirty bought, twenty over') as done_c \gset
select tests.clear_authentication();

select is(
  (select total_estimate from public.quotes where mission_id = :'mission_c'::uuid and kind = 'final'),
  297.00,
  '80 real minutes are three blocks: the final price is 297 lei'
);

-- The extension is priced at the tariff of the moment it is asked for
-- (day or night), so the amounts are compared, not written out.
select is(
  (:'done_c'::jsonb ->> 'capture_amount')::numeric,
  297.00 - (select amount from public.payments
            where mission_id = :'mission_c'::uuid and type = 'overage_auth' and status = 'requires_capture'),
  'the mission''s own authorisation is charged what the paid extension does not cover; the request never paid counts for nothing'
);

select cmp_ok(
  (:'done_c'::jsonb ->> 'capture_amount')::numeric,
  '>',
  99.00,
  'so part of the overrun does come out of the reserve'
);

select is(
  (:'done_c'::jsonb ->> 'capture_amount')::numeric
    + (select sum(amount) from public.payments
       where mission_id = :'mission_c'::uuid and type = 'overage_auth' and status = 'requires_capture'),
  297.00,
  'with the extension paid on its own authorisation, the client pays 297 lei in all: no block twice'
);

select is(
  (select amount from public.agent_earnings where mission_id = :'mission_c'::uuid),
  135.00,
  'the agent is paid for the three blocks'
);

-- ---------------------------------------------------------------------
-- Mission D: booked 60 minutes, ends after 20: only the time used
-- ---------------------------------------------------------------------
select tests.authenticate_as(:'alice_id'::uuid);
insert into public.missions (client_id, service_id, city, mobility, agent_count, duration_hours, scheduled_at)
select :'alice_id'::uuid, id, 'Oradea', 'on_foot', 1, 1, :'tuesday_noon'::timestamptz
from public.services where key = 'escort'
returning id as mission_d \gset
update public.missions set status = 'quoted' where id = :'mission_d'::uuid;
select public.create_quote_for_mission(:'mission_d'::uuid);
select tests.clear_authentication();

select is(
  (select array[total_estimate, hold_amount] from public.quotes where mission_id = :'mission_d'::uuid and kind = 'initial'),
  array[198.00, 297.00]::numeric[],
  'an hour of Escort by day: offer 198 lei, 297 held'
);

set local role service_role;
select public.record_payment_event(:'mission_d'::uuid, 'auth', 'pi_fixture_hold_d', '297.00', 'requires_capture');
reset role;
select tests.authenticate_as(:'alice_id'::uuid);
update public.missions set status = 'confirmed' where id = :'mission_d'::uuid;
select tests.authenticate_as(:'dana_id'::uuid);
select public.create_mission_offer(:'mission_d'::uuid, :'bob_id'::uuid) as offer_d \gset
select tests.authenticate_as(:'bob_id'::uuid);
select public.accept_mission_offer(:'offer_d'::uuid);
update public.missions set status = 'enroute' where id = :'mission_d'::uuid;
update public.missions set status = 'arrived' where id = :'mission_d'::uuid;
select public.start_mission_protection(
  :'mission_d'::uuid,
  (select verification_code from public.missions where id = :'mission_d'::uuid)
);
select tests.clear_authentication();
update public.missions set started_at = now() - interval '20 minutes' where id = :'mission_d'::uuid;
select tests.authenticate_as(:'bob_id'::uuid);
select public.complete_mission(:'mission_d'::uuid, 'twenty minutes of an hour') as done_d \gset
select tests.clear_authentication();

select is(
  (:'done_d'::jsonb ->> 'capture_amount')::numeric,
  99.00,
  'a mission that ends early is charged the time used (one block), not the offer and not the hold'
);

-- ---------------------------------------------------------------------
-- Mission E: an authorisation made the old way holds the offer only
-- ---------------------------------------------------------------------
select tests.authenticate_as(:'alice_id'::uuid);
insert into public.missions (client_id, service_id, city, mobility, agent_count, duration_hours, scheduled_at)
select :'alice_id'::uuid, id, 'Oradea', 'on_foot', 1, 0.5, :'tuesday_noon'::timestamptz
from public.services where key = 'escort'
returning id as mission_e \gset
update public.missions set status = 'quoted' where id = :'mission_e'::uuid;
select public.create_quote_for_mission(:'mission_e'::uuid);
select tests.clear_authentication();
set local role service_role;
select public.record_payment_event(:'mission_e'::uuid, 'auth', 'pi_fixture_hold_e', '99.00', 'requires_capture');
reset role;
select tests.authenticate_as(:'alice_id'::uuid);
update public.missions set status = 'confirmed' where id = :'mission_e'::uuid;
select tests.authenticate_as(:'dana_id'::uuid);
select public.create_mission_offer(:'mission_e'::uuid, :'bob_id'::uuid) as offer_e \gset
select tests.authenticate_as(:'bob_id'::uuid);
select public.accept_mission_offer(:'offer_e'::uuid);
update public.missions set status = 'enroute' where id = :'mission_e'::uuid;
update public.missions set status = 'arrived' where id = :'mission_e'::uuid;
select public.start_mission_protection(
  :'mission_e'::uuid,
  (select verification_code from public.missions where id = :'mission_e'::uuid)
);
select tests.clear_authentication();
update public.missions set started_at = now() - interval '50 minutes' where id = :'mission_e'::uuid;
select tests.authenticate_as(:'bob_id'::uuid);
select public.complete_mission(:'mission_e'::uuid, 'held the old way') as done_e \gset
select tests.clear_authentication();

select is(
  (:'done_e'::jsonb ->> 'capture_amount')::numeric,
  99.00,
  'when only the offer is really held (99 lei), only the offer is charged, whatever the offer row says'
);

select is(
  (:'done_e'::jsonb ->> 'held_amount')::numeric,
  99.00,
  'the function reports what was really held'
);

-- ---------------------------------------------------------------------
-- Protect Ride and old offers are untouched
-- ---------------------------------------------------------------------
select is(
  (select count(*) from public.quotes where kind = 'initial' and hold_amount is not null and hold_amount < total_estimate),
  0::bigint,
  'no offer holds less than its own price'
);

select is(
  (select count(*) from public.quotes where kind = 'final' and capture_amount > total_estimate),
  0::bigint,
  'no mission is charged more than its final price'
);

select has_function_privilege('anon', 'public.complete_mission(uuid, text)', 'execute') as anon_can \gset
select is(
  :'anon_can'::boolean,
  false,
  'complete_mission() is still not callable without an account'
);

select * from finish();
rollback;
