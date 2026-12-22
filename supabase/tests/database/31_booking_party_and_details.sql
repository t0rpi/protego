begin;

select plan(30);

-- Address details, party size and their limits
-- (20261204110001_booking_party_and_address_details.sql).

select tests.create_test_user('alice-party') as alice_id \gset
select tests.create_test_user('zoe-party') as zoe_id \gset
select tests.create_test_user('bob-party') as bob_id \gset
select tests.create_test_user('dana-party') as dana_id \gset

update public.profiles set role = 'dispatcher' where id = :'dana_id'::uuid;
update public.profiles set role = 'agent' where id = :'bob_id'::uuid;
update public.profiles set verification_level = 2 where id in (:'alice_id'::uuid, :'zoe_id'::uuid);
insert into public.agents (id, status, is_available) values (:'bob_id'::uuid, 'active', true);

-- 1: the pilot limits are configuration, one row per service and city
select results_eq(
  $$
    select s.key::text, pc.max_party_size::int, pc.max_agent_count::int, pc.second_agent_from_party_size::int
    from public.pricing_config pc
    join public.services s on s.id = pc.service_id
    where pc.city = 'Oradea' and s.key in ('protect_ride', 'escort', 'hourly')
    order by s.key
  $$,
  $$ values ('escort', 4, 3, 3), ('hourly', 4, 3, 3), ('protect_ride', 3, 2, null::int) $$,
  'pilot limits: Escort and Hourly 4 people / 3 agents / second agent from 3; Protect Ride 3 people / 2 agents'
);

-- Saved people: one each, so ownership can be told apart.
select tests.authenticate_as(:'zoe_id'::uuid);
insert into public.protected_persons (owner_id, full_name, relation)
values (:'zoe_id'::uuid, 'Tudor Party', 'child')
returning id as zoe_person \gset

select tests.authenticate_as(:'alice_id'::uuid);
insert into public.protected_persons (owner_id, full_name, relation)
values (:'alice_id'::uuid, 'Maria Party', 'parent')
returning id as alice_person \gset

-- mission_h: Hourly, the mission that goes all the way to an agent.
insert into public.missions (client_id, service_id, city, mobility, agent_count, duration_hours, pickup_address)
select :'alice_id'::uuid, id, 'Oradea', 'on_foot', 1, 2, 'Strada Republicii 10, Oradea' from public.services where key = 'hourly'
returning id as mission_h \gset

-- 2: a new mission is for one person until the client says otherwise
select is(
  (select party_size::int from public.missions where id = :'mission_h'::uuid),
  1,
  'party_size defaults to 1'
);

-- 3-4: the client fills in the details and the party size of their own draft
select lives_ok(
  format(
    'update public.missions set pickup_details = %L, party_size = 3, protected_person_id = %L where id = %L',
    'Bl. C4, sc. B, ap. 12, interfon 12', :'alice_person'::text, :'mission_h'::text
  ),
  'the client can set address details, party size and their own saved person on a draft'
);

select results_eq(
  format('select pickup_details, party_size::int from public.missions where id = %L', :'mission_h'::text),
  $$ values ('Bl. C4, sc. B, ap. 12, interfon 12'::text, 3) $$,
  'the details and the party size are stored as given'
);

-- 5-6: bounds on the values themselves
select throws_ok(
  format('update public.missions set pickup_details = %L where id = %L', repeat('x', 201), :'mission_h'::text),
  '23514',
  null,
  'address details longer than 200 characters are rejected'
);

select throws_ok(
  format('update public.missions set party_size = 0 where id = %L', :'mission_h'::text),
  '23514',
  null,
  'a party of zero is rejected'
);

-- 7-8: the saved person must belong to the mission's own client
select throws_ok(
  format('update public.missions set protected_person_id = %L where id = %L', :'zoe_person'::text, :'mission_h'::text),
  'P0001',
  'the protected person must be one saved by the mission''s own client',
  'a mission cannot point at another client''s saved person'
);

select throws_ok(
  format(
    'insert into public.missions (client_id, service_id, city, protected_person_id) select %L, id, %L, %L from public.services where key = %L',
    :'alice_id'::text, 'Oradea', :'zoe_person'::text, 'hourly'
  ),
  'P0001',
  'the protected person must be one saved by the mission''s own client',
  'nor can a new mission be created pointing at one'
);

-- 9-10: Hourly protects at most 4 people
update public.missions set party_size = 5 where id = :'mission_h'::uuid;
select throws_ok(
  format('update public.missions set status = %L where id = %L', 'quoted', :'mission_h'::text),
  'P0001',
  'this service protects at most 4 people per mission in Oradea (party_size=5)',
  'Hourly: a party of 5 cannot be quoted'
);

select is(
  (select status::text from public.missions where id = :'mission_h'::uuid),
  'draft',
  'the refused booking stays a draft the client can correct'
);

update public.missions set party_size = 4 where id = :'mission_h'::uuid;
update public.missions set agent_count = 4 where id = :'mission_h'::uuid;

-- 11: ...and at most 3 agents
select throws_ok(
  format('update public.missions set status = %L where id = %L', 'quoted', :'mission_h'::text),
  'P0001',
  'at most 3 agents can be booked for this service in Oradea (agent_count=4)',
  'Hourly: 4 agents cannot be quoted'
);

update public.missions set agent_count = 2, party_size = 3 where id = :'mission_h'::uuid;

-- 12: inside the limits the booking is quoted as before
select lives_ok(
  format('update public.missions set status = %L where id = %L', 'quoted', :'mission_h'::text),
  'Hourly: 3 people with 2 agents can be quoted'
);

-- mission_r: Protect Ride, with details on both addresses.
insert into public.missions (
  client_id, service_id, city, mobility, agent_count, distance_km,
  pickup_address, destination_address, pickup_details, destination_details, party_size
)
select :'alice_id'::uuid, id, 'Oradea', 'protego_vehicle', 1, 5,
  'Piata Unirii 1, Oradea', 'Aeroportul Oradea', 'intrarea din spate', 'terminal plecari', 4
from public.services where key = 'protect_ride'
returning id as mission_r \gset

-- 13-15: Protect Ride follows the car: 3 passengers, 2 agents
select throws_ok(
  format('update public.missions set status = %L where id = %L', 'quoted', :'mission_r'::text),
  'P0001',
  'this service protects at most 3 people per mission in Oradea (party_size=4)',
  'Protect Ride: a party of 4 does not fit the car'
);

update public.missions set party_size = 3, agent_count = 3 where id = :'mission_r'::uuid;
select throws_ok(
  format('update public.missions set status = %L where id = %L', 'quoted', :'mission_r'::text),
  'P0001',
  'at most 2 agents can be booked for this service in Oradea (agent_count=3)',
  'Protect Ride: 3 agents cannot be quoted'
);

update public.missions set agent_count = 2 where id = :'mission_r'::uuid;
select lives_ok(
  format('update public.missions set status = %L where id = %L', 'quoted', :'mission_r'::text),
  'Protect Ride: 3 people with 2 agents can be quoted'
);

-- mission_d: a draft over the limits, for the dispatcher exception.
insert into public.missions (client_id, service_id, city, mobility, agent_count, duration_hours, party_size)
select :'alice_id'::uuid, id, 'Oradea', 'on_foot', 5, 2, 6 from public.services where key = 'hourly'
returning id as mission_d \gset

-- 16: another client sees none of it
select tests.authenticate_as(:'zoe_id'::uuid);
select is_empty(
  format('select pickup_details from public.missions where id = %L', :'mission_h'::text),
  'another client cannot read the address details'
);

-- 17: a dispatcher arranges exceptions and is not bound by the limits
select tests.authenticate_as(:'dana_id'::uuid);
select lives_ok(
  format('update public.missions set status = %L where id = %L', 'quoted', :'mission_d'::text),
  'a dispatcher can quote a mission above the client limits'
);

-- 18: the dispatcher reads the details
select is(
  (select pickup_details from public.missions where id = :'mission_h'::uuid),
  'Bl. C4, sc. B, ap. 12, interfon 12',
  'the dispatcher reads the address details'
);

-- mission_h: paid, confirmed, offered to bob.
select tests.clear_authentication();
-- One agent is enough for what this file checks: with a team of two
-- the mission would wait for the second agent (54_mission_team.sql).
update public.missions set agent_count = 1 where id = :'mission_h'::uuid;
set local role service_role;
select public.record_payment_event(:'mission_h'::uuid, 'auth', 'pi_fixture_party_h', '1.00', 'requires_capture');
reset role;
select tests.authenticate_as(:'alice_id'::uuid);
update public.missions set status = 'confirmed' where id = :'mission_h'::uuid;

select tests.authenticate_as(:'dana_id'::uuid);
select public.create_mission_offer(:'mission_h'::uuid, :'bob_id'::uuid) as offer_h \gset

-- 19-21: while the offer is pending the agent sees the size of the
-- party, and nothing that identifies a door or a person
select tests.authenticate_as(:'bob_id'::uuid);
select is(
  (select party_size::int from public.agent_mission_briefs where offer_id = :'offer_h'::uuid),
  3,
  'pending offer: the agent sees how many people are protected'
);

select is(
  (select pickup_details from public.agent_mission_briefs where offer_id = :'offer_h'::uuid),
  null,
  'pending offer: the address details are masked'
);

select is(
  (select protected_person_name from public.agent_mission_briefs where offer_id = :'offer_h'::uuid),
  null,
  'pending offer: the protected person''s name is masked'
);

select public.accept_mission_offer(:'offer_h'::uuid);

-- 22-24: after accepting, the brief is complete
select is(
  (select pickup_details from public.agent_mission_briefs where offer_id = :'offer_h'::uuid),
  'Bl. C4, sc. B, ap. 12, interfon 12',
  'accepted offer: the agent reads the address details'
);

select is(
  (select protected_person_name from public.agent_mission_briefs where offer_id = :'offer_h'::uuid),
  'Maria Party',
  'accepted offer: the agent reads who is protected'
);

select is(
  (select protected_person_relation::text from public.agent_mission_briefs where offer_id = :'offer_h'::uuid),
  'parent',
  'accepted offer: and how that person is related to the client'
);

-- 25-29: the assigned agent changes the status and nothing else -
-- the new columns, and the three older ones the guard had missed
select throws_ok(
  format('update public.missions set party_size = 1 where id = %L', :'mission_h'::text),
  'P0001',
  'an assigned agent may only update mission status, not booking fields',
  'the assigned agent cannot change the party size'
);

select throws_ok(
  format('update public.missions set pickup_details = %L where id = %L', 'alta usa', :'mission_h'::text),
  'P0001',
  'an assigned agent may only update mission status, not booking fields',
  'the assigned agent cannot change the address details'
);

select throws_ok(
  format('update public.missions set protected_person_id = null where id = %L', :'mission_h'::text),
  'P0001',
  'an assigned agent may only update mission status, not booking fields',
  'the assigned agent cannot change who is protected'
);

select throws_ok(
  format('update public.missions set wait_at_destination_minutes = 90 where id = %L', :'mission_h'::text),
  'P0001',
  'an assigned agent may only update mission status, not booking fields',
  'the assigned agent cannot change the booked waiting time'
);

select throws_ok(
  format('update public.missions set accompany_inside_minutes = 90 where id = %L', :'mission_h'::text),
  'P0001',
  'an assigned agent may only update mission status, not booking fields',
  'the assigned agent cannot change the booked accompany time'
);

-- 30: the status is still theirs to move
select lives_ok(
  format('update public.missions set status = %L where id = %L', 'enroute', :'mission_h'::text),
  'the assigned agent can still mark assigned -> enroute'
);

select * from finish();
rollback;
