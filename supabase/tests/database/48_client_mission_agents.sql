-- Who is coming: migration 20261210100001_client_mission_agents.sql.
begin;

select plan(19);

select tests.create_test_user('alice-seen') as alice_id \gset
select tests.create_test_user('zoe-seen') as zoe_id \gset
select tests.create_test_user('bob-seen') as bob_id \gset
select tests.create_test_user('carl-seen') as carl_id \gset
select tests.create_test_user('dana-seen') as dana_id \gset

update public.profiles set role = 'dispatcher' where id = :'dana_id'::uuid;
update public.profiles set role = 'agent', full_name = 'Bob Seen' where id = :'bob_id'::uuid;
update public.profiles set role = 'agent', full_name = 'Carl Seen' where id = :'carl_id'::uuid;
update public.profiles set verification_level = 2 where id in (:'alice_id'::uuid, :'zoe_id'::uuid);
insert into public.agents (id, status, is_available) values
  (:'bob_id'::uuid, 'active', true),
  (:'carl_id'::uuid, 'active', true);

select
  (date_trunc('week', now() at time zone 'Europe/Bucharest') + interval '1 week 1 day 12 hours')
    at time zone 'Europe/Bucharest' as tuesday_noon
\gset

-- Two escorts booked by alice, paid and waiting for an agent.
select tests.authenticate_as(:'alice_id'::uuid);
insert into public.missions (client_id, service_id, city, mobility, agent_count, duration_hours, scheduled_at)
select :'alice_id'::uuid, id, 'Oradea', 'on_foot', 1, 0.5, :'tuesday_noon'::timestamptz
from public.services where key = 'escort'
returning id as mission_a \gset
insert into public.missions (client_id, service_id, city, mobility, agent_count, duration_hours, scheduled_at)
select :'alice_id'::uuid, id, 'Oradea', 'on_foot', 1, 0.5, :'tuesday_noon'::timestamptz
from public.services where key = 'escort'
returning id as mission_b \gset
update public.missions set status = 'quoted' where id in (:'mission_a'::uuid, :'mission_b'::uuid);
select public.create_quote_for_mission(:'mission_a'::uuid);
select public.create_quote_for_mission(:'mission_b'::uuid);
select tests.clear_authentication();

set local role service_role;
select public.record_payment_event(:'mission_a'::uuid, 'auth', 'pi_seen_a_own', '198.00', 'requires_capture');
select public.record_payment_event(:'mission_b'::uuid, 'auth', 'pi_seen_b_own', '198.00', 'requires_capture');
reset role;
select tests.authenticate_as(:'alice_id'::uuid);
update public.missions set status = 'confirmed' where id in (:'mission_a'::uuid, :'mission_b'::uuid);

-- 1: paid, nobody has accepted
select is_empty(
  format('select * from public.client_mission_agents(%L)', :'mission_a'::text),
  'before an agent accepts, the client is shown nobody'
);

select tests.authenticate_as(:'dana_id'::uuid);
select public.create_mission_offer(:'mission_a'::uuid, :'bob_id'::uuid) as offer_a_bob \gset

-- 2: an offer that is only sent names nobody
select tests.authenticate_as(:'alice_id'::uuid);
select is_empty(
  format('select * from public.client_mission_agents(%L)', :'mission_a'::text),
  'an offer that was sent but not accepted shows nobody'
);

select tests.authenticate_as(:'bob_id'::uuid);
select public.accept_mission_offer(:'offer_a_bob'::uuid);

-- 3-4: the client sees who accepted
select tests.authenticate_as(:'alice_id'::uuid);
select results_eq(
  format('select agent_name, rating, missions_done from public.client_mission_agents(%L)', :'mission_a'::text),
  $$ values ('Bob Seen'::text, null::numeric, 0) $$,
  'the client sees the agent who accepted: the name, no rating yet, no mission carried out yet'
);

select isnt(
  (select accepted_at from public.client_mission_agents(:'mission_a'::uuid)),
  null,
  'with the time the agent accepted'
);

-- 5-7: nobody else learns it from here
select tests.authenticate_as(:'zoe_id'::uuid);
select is_empty(
  format('select * from public.client_mission_agents(%L)', :'mission_a'::text),
  'another client is shown nobody'
);

select tests.authenticate_as(:'bob_id'::uuid);
select is_empty(
  format('select * from public.client_mission_agents(%L)', :'mission_a'::text),
  'the function is the client''s: the agent gets nothing from it'
);

select tests.authenticate_as(:'carl_id'::uuid);
select is_empty(
  format('select * from public.client_mission_agents(%L)', :'mission_a'::text),
  'another agent is shown nobody'
);

-- 8: the dispatcher sees what the client sees
select tests.authenticate_as(:'dana_id'::uuid);
select results_eq(
  format('select agent_name from public.client_mission_agents(%L)', :'mission_a'::text),
  $$ values ('Bob Seen'::text) $$,
  'the dispatcher sees the same card'
);

-- 9-11: who may call it, and what it can ever give
select is(
  has_function_privilege('anon', 'public.client_mission_agents(uuid)', 'execute'), false,
  'a visitor who is not signed in cannot call it'
);

select is(
  has_function_privilege('authenticated', 'public.client_mission_agents(uuid)', 'execute'), true,
  'a signed-in user can call it'
);

select is(
  (select proargnames::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'client_mission_agents'),
  '{p_mission_id,agent_name,rating,missions_done,accepted_at,certificate_series,certificate_number}',
  'it gives the name, the rating, the missions carried out, the time of acceptance and the verified certificate, and nothing else about the agent'
);

-- 12: a rating set by the dispatcher reaches the client
update public.agents set rating = 4.6 where id = :'bob_id'::uuid;
select tests.authenticate_as(:'alice_id'::uuid);
select is(
  (select rating from public.client_mission_agents(:'mission_a'::uuid)),
  4.6::numeric,
  'the agent''s rating is shown once they have one'
);

-- 13: the agent gives the mission up
select tests.authenticate_as(:'bob_id'::uuid);
select public.agent_cancel_mission(:'mission_a'::uuid);
select tests.authenticate_as(:'alice_id'::uuid);
select is_empty(
  format('select * from public.client_mission_agents(%L)', :'mission_a'::text),
  'when the agent gives the mission up, the client is shown nobody again'
);

-- 14: another agent takes it
select tests.authenticate_as(:'dana_id'::uuid);
select public.create_mission_offer(:'mission_a'::uuid, :'carl_id'::uuid) as offer_a_carl \gset
select tests.authenticate_as(:'carl_id'::uuid);
select public.accept_mission_offer(:'offer_a_carl'::uuid);
select tests.authenticate_as(:'alice_id'::uuid);
select results_eq(
  format('select agent_name from public.client_mission_agents(%L)', :'mission_a'::text),
  $$ values ('Carl Seen'::text) $$,
  'the client sees the agent who took over, and only them'
);

-- 15-16: through the mission and after it
select tests.authenticate_as(:'carl_id'::uuid);
update public.missions set status = 'enroute' where id = :'mission_a'::uuid;
update public.missions set status = 'arrived' where id = :'mission_a'::uuid;
select public.start_mission_protection(
  :'mission_a'::uuid, (select verification_code from public.missions where id = :'mission_a'::uuid)
);
select tests.authenticate_as(:'alice_id'::uuid);
select results_eq(
  format('select agent_name from public.client_mission_agents(%L)', :'mission_a'::text),
  $$ values ('Carl Seen'::text) $$,
  'the agent is still shown while protection is active'
);

select tests.authenticate_as(:'carl_id'::uuid);
select public.complete_mission(:'mission_a'::uuid, 'done, no incidents');
select tests.authenticate_as(:'alice_id'::uuid);
select results_eq(
  format('select agent_name, rating, missions_done from public.client_mission_agents(%L)', :'mission_a'::text),
  $$ values ('Carl Seen'::text, null::numeric, 1) $$,
  'after the mission the client still sees who it was, and the mission counts as carried out'
);

-- 17-18: a mission that is cancelled shows nobody
select tests.authenticate_as(:'dana_id'::uuid);
select public.create_mission_offer(:'mission_b'::uuid, :'carl_id'::uuid) as offer_b_carl \gset
select tests.authenticate_as(:'carl_id'::uuid);
select public.accept_mission_offer(:'offer_b_carl'::uuid);
select tests.authenticate_as(:'alice_id'::uuid);
select results_eq(
  format('select agent_name, missions_done from public.client_mission_agents(%L)', :'mission_b'::text),
  $$ values ('Carl Seen'::text, 1) $$,
  'the next client sees the mission the agent has carried out'
);

select tests.authenticate_as(:'dana_id'::uuid);
select public.dispatcher_close_mission(:'mission_b'::uuid, 'the agent could not get there', 'company');
select tests.authenticate_as(:'alice_id'::uuid);
select is_empty(
  format('select * from public.client_mission_agents(%L)', :'mission_b'::text),
  'a cancelled mission shows nobody, though an agent had accepted it'
);

-- 19: a mission that does not exist
select is_empty(
  format('select * from public.client_mission_agents(%L)', gen_random_uuid()::text),
  'an unknown mission shows nobody'
);

select * from finish();
rollback;
