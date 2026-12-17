-- The question about a known threat must be answered:
-- migration 20261217100001_threat_answer_required.sql.
begin;

select plan(20);

select tests.create_test_user('alice-threat') as alice_id \gset
select tests.create_test_user('zoe-threat') as zoe_id \gset
select tests.create_test_user('dana-threat') as dana_id \gset
update public.profiles set role = 'dispatcher' where id = :'dana_id'::uuid;
update public.profiles set verification_level = 2 where id in (:'alice_id'::uuid, :'zoe_id'::uuid);

-- 1-2: the column
select is(
  (select column_default from information_schema.columns
   where table_schema = 'public' and table_name = 'missions' and column_name = 'context_threat_known'),
  null,
  'the answer has no value given in advance'
);
select is(
  (select is_nullable from information_schema.columns
   where table_schema = 'public' and table_name = 'missions' and column_name = 'context_threat_known'),
  'YES',
  'and can be empty'
);

-- A mission created the way the app creates it: client, service, city.
select set_config('tests.mission_without_threat_answer', 'on', true);
select tests.authenticate_as(:'alice_id'::uuid);
insert into public.missions (client_id, service_id, city, mobility, agent_count, duration_hours)
select :'alice_id'::uuid, id, 'Oradea', 'on_foot', 1, 0.5
from public.services where key = 'escort'
returning id as mission_a \gset
insert into public.missions (client_id, service_id, city, mobility, agent_count, duration_hours)
select :'alice_id'::uuid, id, 'Oradea', 'on_foot', 1, 0.5
from public.services where key = 'escort'
returning id as mission_b \gset

-- 3-4: it starts unanswered
select is(
  (select context_threat_known from public.missions where id = :'mission_a'::uuid),
  null,
  'a new mission has no answer to the question about a known threat'
);
select is(
  (select risk_level from public.missions where id = :'mission_a'::uuid),
  'normal',
  'and reads as normal risk until it has one'
);

-- 5-7: no answer, no offer
update public.missions set status = 'quoted' where id = :'mission_a'::uuid;
select throws_ok(
  format('select public.create_quote_for_mission(%L)', :'mission_a'::text),
  'PT005',
  null,
  'the client gets no offer for a mission with the question unanswered'
);

select tests.authenticate_as(:'dana_id'::uuid);
select throws_ok(
  format('select public.create_quote_for_mission(%L)', :'mission_a'::text),
  'PT005',
  null,
  'nor does a dispatcher asking on the client''s behalf'
);

select tests.clear_authentication();
select is(
  (select count(*)::integer from public.quotes where mission_id = :'mission_a'::uuid),
  0,
  'no offer was recorded'
);

-- 8-11: answering "no"
select tests.authenticate_as(:'alice_id'::uuid);
select lives_ok(
  format('update public.missions set context_threat_known = false where id = %L', :'mission_a'::text),
  'the client answers "no"'
);
select is(
  (select risk_level from public.missions where id = :'mission_a'::uuid),
  'normal',
  'which is normal risk'
);
select lives_ok(
  format('select public.create_quote_for_mission(%L)', :'mission_a'::text),
  'and the offer is made'
);
select is(
  (select count(*)::integer from public.quotes where mission_id = :'mission_a'::uuid),
  1,
  'one offer is on record'
);

-- 12-15: answering "yes"
select lives_ok(
  format('update public.missions set context_threat_known = true where id = %L', :'mission_b'::text),
  'on another mission the client answers "yes"'
);
select is(
  (select risk_level from public.missions where id = :'mission_b'::uuid),
  'high',
  'which is high risk, as before'
);
update public.missions set status = 'quoted' where id = :'mission_b'::uuid;
select lives_ok(
  format('select public.create_quote_for_mission(%L)', :'mission_b'::text),
  'an answered mission gets its offer whatever the answer'
);
select throws_ok(
  format('update public.missions set risk_level = %L where id = %L', 'normal', :'mission_b'::text),
  null,
  null,
  'the client still cannot write the risk level directly'
);

-- 16-18: an answer is never emptied
select throws_ok(
  format('update public.missions set context_threat_known = null where id = %L', :'mission_a'::text),
  'P0001',
  'the answer about a known threat cannot be removed once given',
  'an answer cannot be emptied again'
);
select throws_ok(
  format('update public.missions set context_threat_known = null where id = %L', :'mission_b'::text),
  'P0001',
  'the answer about a known threat cannot be removed once given',
  'not a "yes" either'
);
select lives_ok(
  format('update public.missions set context_threat_known = true where id = %L', :'mission_a'::text),
  'but it can still be changed from "no" to "yes" before payment'
);

-- 19: someone else's mission
select tests.authenticate_as(:'zoe_id'::uuid);
select throws_ok(
  format('select public.create_quote_for_mission(%L)', :'mission_a'::text),
  'P0001',
  null,
  'another client still cannot ask for an offer on a mission that is not theirs'
);

-- 20: the other test files
select tests.clear_authentication();
select set_config('tests.mission_without_threat_answer', '', true);
select tests.authenticate_as(:'zoe_id'::uuid);
insert into public.missions (client_id, service_id, city, mobility, agent_count, duration_hours)
select :'zoe_id'::uuid, id, 'Oradea', 'on_foot', 1, 0.5
from public.services where key = 'escort'
returning id as mission_z \gset
select is(
  (select context_threat_known from public.missions where id = :'mission_z'::uuid),
  false,
  'a mission created by any other test file is given "no known threat", so those files keep testing what they were written for'
);

select * from finish();
rollback;
