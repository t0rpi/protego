-- The mission code, kept where an agent cannot read it:
-- migration 20261223110001_mission_code_lock.sql.
begin;

select plan(22);

select tests.create_test_user('alice-lock') as alice_id \gset
select tests.create_test_user('mallory-lock') as mallory_id \gset
select tests.create_test_user('dana-lock') as dana_id \gset
select tests.create_test_user('bob-lock') as bob_id \gset

update public.profiles set role = 'dispatcher' where id = :'dana_id'::uuid;
update public.profiles set role = 'agent' where id = :'bob_id'::uuid;
update public.profiles set verification_level = 2 where id in (:'alice_id'::uuid, :'mallory_id'::uuid);
insert into public.agents (id, status, is_available) values (:'bob_id'::uuid, 'active', true);

-- A booking by alice, paid and waiting for an agent, through the real functions.
select tests.authenticate_as(:'alice_id'::uuid);
insert into public.missions (client_id, service_id, city, mobility, agent_count, duration_hours)
select :'alice_id'::uuid, id, 'Oradea', 'on_foot', 1, 0.5 from public.services where key = 'escort'
returning id as m \gset
update public.missions set status = 'quoted' where id = :'m'::uuid;
select public.create_quote_for_mission(:'m'::uuid);
select tests.clear_authentication();
set local role service_role;
select public.record_payment_event(:'m'::uuid, 'auth', 'pi_lock_m', '1.00', 'requires_capture');
reset role;
select tests.authenticate_as(:'alice_id'::uuid);
update public.missions set status = 'confirmed' where id = :'m'::uuid;
select tests.clear_authentication();

select code::text as code from public.mission_codes where mission_id = :'m'::uuid \gset

-- ---------------------------------------------------------------------
-- Where the code is, and who may touch the table
-- ---------------------------------------------------------------------
select ok(:'code' ~ '^[0-9]{4}$', 'a new mission gets a four-digit code in mission_codes');
select is(
  (select verification_code from public.missions where id = :'m'::uuid), null,
  'and nothing in the mission''s own row'
);
select ok(
  not has_table_privilege('anon', 'public.mission_codes', 'select'),
  'a visitor who is not signed in cannot read the table'
);
select ok(
  not has_table_privilege('authenticated', 'public.mission_codes', 'insert')
    and not has_table_privilege('authenticated', 'public.mission_codes', 'update')
    and not has_table_privilege('authenticated', 'public.mission_codes', 'delete'),
  'nobody writes a code through the API'
);
select ok(
  not has_function_privilege('authenticated', 'public.generate_mission_verification_code()', 'execute'),
  'the function that makes the code is not callable'
);
select throws_ok(
  format('update public.missions set verification_code = %L where id = %L', '1234', :'m'),
  '23514', null,
  'the mission''s row cannot be given a code again, by anyone'
);

-- ---------------------------------------------------------------------
-- Who reads it
-- ---------------------------------------------------------------------
select tests.authenticate_as(:'alice_id'::uuid);
select is(
  (select code::text from public.mission_codes where mission_id = :'m'::uuid), :'code',
  'the client reads the code of their own mission'
);
select tests.authenticate_as(:'mallory_id'::uuid);
select is(
  (select count(*)::integer from public.mission_codes), 0,
  'another client reads no code at all'
);
select tests.authenticate_as(:'dana_id'::uuid);
select is(
  (select code::text from public.mission_codes where mission_id = :'m'::uuid), :'code',
  'a dispatcher reads it'
);

-- The agent, while the offer waits for an answer.
select public.create_mission_offer(:'m'::uuid, :'bob_id'::uuid) as offer_id \gset
select tests.authenticate_as(:'bob_id'::uuid);
select is(
  (select count(*)::integer from public.mission_codes), 0,
  'an agent with an offer reads no code in the table'
);
select is(
  (select verification_code from public.agent_mission_briefs where offer_id = :'offer_id'::uuid), null,
  'and gets no digit with the offer'
);

-- The agent, once accepted.
select public.accept_mission_offer(:'offer_id'::uuid);
select is(
  (select count(*)::integer from public.mission_codes), 0,
  'accepted: still no code in the table for the agent'
);
select is(
  (select verification_code from public.missions where id = :'m'::uuid), null,
  'accepted: the mission''s row, which the agent may read, holds no code'
);
select is(
  (select verification_code::text from public.agent_mission_briefs where offer_id = :'offer_id'::uuid),
  left(:'code', 2),
  'accepted: the agent is given the first two digits, to say at the door'
);
select is(
  (select length(verification_code::text) from public.agent_mission_briefs where offer_id = :'offer_id'::uuid), 2,
  'and only those two'
);

-- ---------------------------------------------------------------------
-- Starting protection takes the client's two digits
-- ---------------------------------------------------------------------
update public.missions set status = 'enroute' where id = :'m'::uuid;
update public.missions set status = 'arrived' where id = :'m'::uuid;

select throws_ok(
  format('select public.start_mission_protection(%L, %L)', :'m', left(:'code', 2)),
  'P0001', 'verification code does not match',
  'the agent''s own two digits do not start protection'
);
-- Two digits the client did not say.
select throws_ok(
  format(
    'select public.start_mission_protection(%L, %L)', :'m',
    left(:'code', 2) || lpad(((right(:'code', 2)::integer + 1) % 100)::text, 2, '0')
  ),
  'P0001', 'verification code does not match',
  'nor do two digits the client did not say'
);
select throws_ok(
  format('select public.start_mission_protection(%L, null)', :'m'),
  'P0001', 'verification code does not match',
  'nor no code at all'
);
select is(
  (select status::text from public.missions where id = :'m'::uuid), 'arrived',
  'after three wrong tries the mission has not started'
);
select lives_ok(
  format('select public.start_mission_protection(%L, %L)', :'m', :'code'),
  'the agent''s two digits and the two the client said start protection'
);
select is(
  (select status::text from public.missions where id = :'m'::uuid), 'active',
  'and the mission is under protection'
);

-- The code goes with its mission.
select tests.clear_authentication();
select is(
  (select count(*)::integer from public.mission_codes c
   where not exists (select 1 from public.missions m where m.id = c.mission_id)),
  0,
  'no code is left without a mission'
);

select * from finish();
rollback;
