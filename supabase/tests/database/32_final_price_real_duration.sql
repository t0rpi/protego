begin;

select plan(19);

-- The final price of a time-based mission follows the real duration and
-- the tariff of the offer (20261204120001_final_price_real_duration.sql).
--
-- Every mission here is scheduled for next Tuesday, at noon or at 23:00
-- Romanian time, so the tariff of each offer is known whatever the clock
-- says when the suite runs. Durations are set by moving started_at back
-- a whole number of hours; now() does not advance inside a transaction.

select tests.create_test_user('alice-final') as alice_id \gset
select tests.create_test_user('bob-final') as bob_id \gset
select tests.create_test_user('dana-final') as dana_id \gset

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
-- Mission A: day tariff, booked 4 h, lasts 3 h
-- ---------------------------------------------------------------------
select tests.authenticate_as(:'alice_id'::uuid);
insert into public.missions (client_id, service_id, city, mobility, agent_count, duration_hours, scheduled_at)
select :'alice_id'::uuid, id, 'Oradea', 'on_foot', 1, 4, :'tuesday_noon'::timestamptz
from public.services where key = 'hourly'
returning id as mission_a \gset
update public.missions set status = 'quoted' where id = :'mission_a'::uuid;
select public.create_quote_for_mission(:'mission_a'::uuid) as quote_a \gset

-- 1: a daytime offer carries no tariff flag
select results_eq(
  format('select is_night, is_weekend, is_urgent from public.quotes where id = %L', :'quote_a'::text),
  $$ values (false, false, false) $$,
  'an offer for Tuesday noon is priced at the day tariff'
);

select tests.clear_authentication();
set local role service_role;
select public.record_payment_event(:'mission_a'::uuid, 'auth', 'pi_fixture_final_a', '1.00', 'requires_capture');
reset role;
select tests.authenticate_as(:'alice_id'::uuid);
update public.missions set status = 'confirmed' where id = :'mission_a'::uuid;
select tests.authenticate_as(:'dana_id'::uuid);
select public.create_mission_offer(:'mission_a'::uuid, :'bob_id'::uuid) as offer_a \gset
select tests.authenticate_as(:'bob_id'::uuid);
select public.accept_mission_offer(:'offer_a'::uuid);
update public.missions set status = 'enroute' where id = :'mission_a'::uuid;
update public.missions set status = 'arrived' where id = :'mission_a'::uuid;

-- 2: nothing is stamped before protection begins
select is(
  (select started_at from public.missions where id = :'mission_a'::uuid),
  null,
  'started_at is empty until protection begins'
);

select public.start_mission_protection(
  :'mission_a'::uuid,
  (select verification_code from public.missions where id = :'mission_a'::uuid)
);

-- 3: the start of protection is recorded
select is(
  (select started_at from public.missions where id = :'mission_a'::uuid),
  now(),
  'start_mission_protection() records when protection began'
);

-- 4: the agent cannot rewrite the start by hand
select throws_ok(
  format('update public.missions set started_at = now() - interval %L where id = %L', '9 hours', :'mission_a'::text),
  '42501',
  null,
  'the assigned agent cannot change started_at directly'
);

select tests.clear_authentication();
update public.missions set started_at = now() - interval '3 hours' where id = :'mission_a'::uuid;
select tests.authenticate_as(:'bob_id'::uuid);
select public.complete_mission(:'mission_a'::uuid, 'three hours of four') as done_a \gset
-- Quotes are not readable by the agent: the checks below read as the database owner.
select tests.clear_authentication();

-- 5-7: three real hours are charged, not the four booked and not the minimum
select is(
  (select labor_component from public.quotes where mission_id = :'mission_a'::uuid and kind = 'final'),
  390.00,
  'final labor = 3 real hours x 130'
);

select is(
  (:'done_a'::jsonb ->> 'capture_amount')::numeric,
  (public.compute_quote('hourly', 'Oradea', 1, 3, null, 'on_foot') ->> 'total')::numeric,
  'the amount to capture is the price of 3 hours'
);

select is(
  (select amount from public.agent_earnings where mission_id = :'mission_a'::uuid),
  214.50,
  'the agent earns 55% of the labor of 3 hours'
);

-- ---------------------------------------------------------------------
-- Mission B: day tariff, booked 4 h, ends after 30 minutes
-- ---------------------------------------------------------------------
select tests.authenticate_as(:'alice_id'::uuid);
insert into public.missions (client_id, service_id, city, mobility, agent_count, duration_hours, scheduled_at)
select :'alice_id'::uuid, id, 'Oradea', 'on_foot', 1, 4, :'tuesday_noon'::timestamptz
from public.services where key = 'hourly'
returning id as mission_b \gset
update public.missions set status = 'quoted' where id = :'mission_b'::uuid;
select public.create_quote_for_mission(:'mission_b'::uuid);
select tests.clear_authentication();
set local role service_role;
select public.record_payment_event(:'mission_b'::uuid, 'auth', 'pi_fixture_final_b', '1.00', 'requires_capture');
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
update public.missions set started_at = now() - interval '30 minutes' where id = :'mission_b'::uuid;
select tests.authenticate_as(:'bob_id'::uuid);
select public.complete_mission(:'mission_b'::uuid, 'ended early') as done_b \gset
select tests.clear_authentication();

-- 8-9: the minimum billing (2 h for Hourly) is the floor
select is(
  (select labor_component from public.quotes where mission_id = :'mission_b'::uuid and kind = 'final'),
  260.00,
  'a mission that ends early is charged the minimum billing: 2 hours x 130'
);

select is(
  (:'done_b'::jsonb ->> 'capture_amount')::numeric,
  (public.compute_quote('hourly', 'Oradea', 1, 2, null, 'on_foot') ->> 'total')::numeric,
  'the amount to capture is the price of the minimum 2 hours'
);

-- ---------------------------------------------------------------------
-- Mission C: day tariff, booked 2 h, runs 5 h with no approved extension
-- ---------------------------------------------------------------------
select tests.authenticate_as(:'alice_id'::uuid);
insert into public.missions (client_id, service_id, city, mobility, agent_count, duration_hours, scheduled_at)
select :'alice_id'::uuid, id, 'Oradea', 'on_foot', 1, 2, :'tuesday_noon'::timestamptz
from public.services where key = 'hourly'
returning id as mission_c \gset
update public.missions set status = 'quoted' where id = :'mission_c'::uuid;
select public.create_quote_for_mission(:'mission_c'::uuid) as quote_c \gset
select tests.clear_authentication();
set local role service_role;
select public.record_payment_event(:'mission_c'::uuid, 'auth', 'pi_fixture_final_c', '1.00', 'requires_capture');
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
select tests.clear_authentication();
update public.missions set started_at = now() - interval '5 hours' where id = :'mission_c'::uuid;
select tests.authenticate_as(:'bob_id'::uuid);
select public.complete_mission(:'mission_c'::uuid, 'ran long') as done_c \gset
select tests.clear_authentication();

-- 10-12: never more than was authorised; the real work is still on record
select is(
  (:'done_c'::jsonb ->> 'capture_amount')::numeric,
  (select total_estimate from public.quotes where id = :'quote_c'::uuid),
  'a mission that runs long without an approved extension captures only what was authorised'
);

select is(
  (select labor_component from public.quotes where mission_id = :'mission_c'::uuid and kind = 'final'),
  650.00,
  'the final quote still records the labor of the 5 real hours'
);

select is(
  (select amount from public.agent_earnings where mission_id = :'mission_c'::uuid),
  357.50,
  'the agent is paid for the hours actually worked'
);

-- ---------------------------------------------------------------------
-- Mission D: night tariff, booked 2 h, lasts 2 h
-- ---------------------------------------------------------------------
select tests.authenticate_as(:'alice_id'::uuid);
insert into public.missions (client_id, service_id, city, mobility, agent_count, duration_hours, scheduled_at)
select :'alice_id'::uuid, id, 'Oradea', 'on_foot', 1, 2, :'tuesday_night'::timestamptz
from public.services where key = 'hourly'
returning id as mission_d \gset
update public.missions set status = 'quoted' where id = :'mission_d'::uuid;
select public.create_quote_for_mission(:'mission_d'::uuid) as quote_d \gset

-- 13-14: an offer for 23:00 is a night offer, and says so
select is(
  (select is_night from public.quotes where id = :'quote_d'::uuid),
  true,
  'an offer for Tuesday 23:00 is priced at the night tariff'
);

select is(
  (select labor_component from public.quotes where id = :'quote_d'::uuid),
  325.00,
  'night offer: 2 hours x 130 x 1.25'
);

select tests.clear_authentication();
set local role service_role;
select public.record_payment_event(:'mission_d'::uuid, 'auth', 'pi_fixture_final_d', '1.00', 'requires_capture');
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
update public.missions set started_at = now() - interval '2 hours' where id = :'mission_d'::uuid;
select tests.authenticate_as(:'bob_id'::uuid);
select public.complete_mission(:'mission_d'::uuid, 'night shift') as done_d \gset
select tests.clear_authentication();

-- 15-18: the night tariff the client was shown is the one captured
select is(
  (select labor_component from public.quotes where mission_id = :'mission_d'::uuid and kind = 'final'),
  325.00,
  'final labor keeps the night tariff of the offer'
);

select is(
  (:'done_d'::jsonb ->> 'capture_amount')::numeric,
  (select total_estimate from public.quotes where id = :'quote_d'::uuid),
  'the amount to capture equals the night offer'
);

select is(
  (select is_night from public.quotes where mission_id = :'mission_d'::uuid and kind = 'final'),
  true,
  'the final quote records the tariff it was priced with'
);

select is(
  (select amount from public.agent_earnings where mission_id = :'mission_d'::uuid),
  178.75,
  'the agent earns 55% of the night labor'
);

-- 19: the client sees the tariff of their own offer
select tests.authenticate_as(:'alice_id'::uuid);
select is(
  (select is_night from public.quotes where id = :'quote_d'::uuid),
  true,
  'the client can read which tariff their offer used'
);

select * from finish();
rollback;
