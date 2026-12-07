begin;

select plan(16);

-- The exact pickup point (20261207100001_pickup_point.sql).

select tests.create_test_user('alice-pin') as alice_id \gset
select tests.create_test_user('zoe-pin') as zoe_id \gset
select tests.create_test_user('bob-pin') as bob_id \gset
select tests.create_test_user('dana-pin') as dana_id \gset

update public.profiles set role = 'dispatcher' where id = :'dana_id'::uuid;
update public.profiles set role = 'agent' where id = :'bob_id'::uuid;
update public.profiles set verification_level = 2 where id in (:'alice_id'::uuid, :'zoe_id'::uuid);
insert into public.agents (id, status, is_available) values (:'bob_id'::uuid, 'active', true);

select tests.authenticate_as(:'alice_id'::uuid);
insert into public.missions (client_id, service_id, city, mobility, agent_count, duration_hours, pickup_address)
select :'alice_id'::uuid, id, 'Oradea', 'on_foot', 1, 2, 'Strada Republicii 10, Oradea' from public.services where key = 'hourly'
returning id as mission_p \gset

-- 1: a booking made without the map has no point
select results_eq(
  format('select pickup_lat, pickup_lng from public.missions where id = %L', :'mission_p'::text),
  $$ values (null::numeric, null::numeric) $$,
  'a new mission has no pickup point until the client confirms one on the map'
);

-- 2-3: the client stores the pin of their own draft
select lives_ok(
  format('update public.missions set pickup_lat = 47.0722131, pickup_lng = 21.9211049 where id = %L', :'mission_p'::text),
  'the client can set the pickup point on their own draft'
);

select results_eq(
  format('select pickup_lat, pickup_lng from public.missions where id = %L', :'mission_p'::text),
  $$ values (47.072213::numeric, 21.921105::numeric) $$,
  'the point is kept to six decimals (about ten centimetres)'
);

-- 4-6: half a point, or one off the globe, is not a point
select throws_ok(
  format('update public.missions set pickup_lng = null where id = %L', :'mission_p'::text),
  '23514',
  null,
  'a latitude without a longitude is rejected'
);

select throws_ok(
  format('update public.missions set pickup_lat = 91 where id = %L', :'mission_p'::text),
  '23514',
  null,
  'a latitude off the globe is rejected'
);

select throws_ok(
  format('update public.missions set pickup_lng = 181 where id = %L', :'mission_p'::text),
  '23514',
  null,
  'a longitude off the globe is rejected'
);

-- 7: both can be cleared together (the client went back to a typed address)
select lives_ok(
  format('update public.missions set pickup_lat = null, pickup_lng = null where id = %L', :'mission_p'::text),
  'the point can be cleared, both halves together'
);

update public.missions set pickup_lat = 47.072213, pickup_lng = 21.921105 where id = :'mission_p'::uuid;

-- 8-9: another client neither reads nor moves it
select tests.authenticate_as(:'zoe_id'::uuid);
select is_empty(
  format('select pickup_lat from public.missions where id = %L', :'mission_p'::text),
  'another client cannot read the pickup point'
);

update public.missions set pickup_lat = 46, pickup_lng = 21 where id = :'mission_p'::uuid;
select tests.authenticate_as(:'alice_id'::uuid);
select is(
  (select pickup_lat from public.missions where id = :'mission_p'::uuid),
  47.072213::numeric,
  'another client cannot move the pickup point'
);

-- mission_p: quoted, paid, confirmed, offered to bob.
update public.missions set status = 'quoted' where id = :'mission_p'::uuid;
select tests.clear_authentication();
set local role service_role;
select public.record_payment_event(:'mission_p'::uuid, 'auth', 'pi_fixture_pin_p', '1.00', 'requires_capture');
reset role;
select tests.authenticate_as(:'alice_id'::uuid);
update public.missions set status = 'confirmed' where id = :'mission_p'::uuid;

-- 10: the dispatcher reads the point
select tests.authenticate_as(:'dana_id'::uuid);
select results_eq(
  format('select pickup_lat, pickup_lng from public.missions where id = %L', :'mission_p'::text),
  $$ values (47.072213::numeric, 21.921105::numeric) $$,
  'the dispatcher reads the pickup point'
);

select public.create_mission_offer(:'mission_p'::uuid, :'bob_id'::uuid) as offer_p \gset

-- 11-12: while the offer is pending the agent learns nothing about where
select tests.authenticate_as(:'bob_id'::uuid);
select results_eq(
  format('select pickup_lat, pickup_lng from public.agent_mission_briefs where offer_id = %L', :'offer_p'::text),
  $$ values (null::numeric, null::numeric) $$,
  'pending offer: the pickup point is masked'
);

select is_empty(
  format('select 1 from public.missions where id = %L', :'mission_p'::text),
  'pending offer: the agent cannot read the mission row either'
);

select public.accept_mission_offer(:'offer_p'::uuid);

-- 13: after accepting, the agent has the exact point
select results_eq(
  format('select pickup_lat, pickup_lng from public.agent_mission_briefs where offer_id = %L', :'offer_p'::text),
  $$ values (47.072213::numeric, 21.921105::numeric) $$,
  'accepted offer: the agent reads the exact pickup point'
);

-- 14-15: and cannot move it
select throws_ok(
  format('update public.missions set pickup_lat = 47.08, pickup_lng = 21.93 where id = %L', :'mission_p'::text),
  'P0001',
  'an assigned agent may only update mission status, not booking fields',
  'the assigned agent cannot move the pickup point'
);

select throws_ok(
  format('update public.missions set pickup_lat = null, pickup_lng = null where id = %L', :'mission_p'::text),
  'P0001',
  'an assigned agent may only update mission status, not booking fields',
  'the assigned agent cannot clear the pickup point'
);

-- 16: the status is still theirs to move
select lives_ok(
  format('update public.missions set status = %L where id = %L', 'enroute', :'mission_p'::text),
  'the assigned agent can still mark assigned -> enroute'
);

select * from finish();
rollback;
