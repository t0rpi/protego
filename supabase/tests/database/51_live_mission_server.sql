-- The live mission screen's server side: migration
-- 20261218100001_live_mission_server.sql.
begin;

select plan(27);

select tests.create_test_user('alice-live') as alice_id \gset
select tests.create_test_user('zoe-live') as zoe_id \gset
select tests.create_test_user('bob-live') as bob_id \gset
select tests.create_test_user('dana-live') as dana_id \gset
select tests.create_test_user('adi-live') as adi_id \gset

update public.profiles set role = 'dispatcher' where id = :'dana_id'::uuid;
update public.profiles set role = 'admin' where id = :'adi_id'::uuid;
update public.profiles set role = 'agent', full_name = 'Bob Live' where id = :'bob_id'::uuid;
update public.profiles set verification_level = 2 where id in (:'alice_id'::uuid, :'zoe_id'::uuid);
insert into public.agents (id, status, is_available) values (:'bob_id'::uuid, 'active', true);

select
  (date_trunc('week', now() at time zone 'Europe/Bucharest') + interval '1 week 1 day 12 hours')
    at time zone 'Europe/Bucharest' as tuesday_noon
\gset

-- An escort booked by alice, paid and waiting for an agent.
select tests.authenticate_as(:'alice_id'::uuid);
insert into public.missions (client_id, service_id, city, mobility, agent_count, duration_hours, scheduled_at)
select :'alice_id'::uuid, id, 'Oradea', 'on_foot', 1, 0.5, :'tuesday_noon'::timestamptz
from public.services where key = 'escort'
returning id as mission_a \gset
update public.missions set status = 'quoted' where id = :'mission_a'::uuid;
select public.create_quote_for_mission(:'mission_a'::uuid);
select tests.clear_authentication();

set local role service_role;
select public.record_payment_event(:'mission_a'::uuid, 'auth', 'pi_live_a_own', '198.00', 'requires_capture');
reset role;
select tests.authenticate_as(:'alice_id'::uuid);
update public.missions set status = 'confirmed' where id = :'mission_a'::uuid;

-- ---------------------------------------------------------------------
-- "An offer has gone out to agents"
-- ---------------------------------------------------------------------

-- 1: paid, no offer yet
select is(
  public.client_mission_offer_sent(:'mission_a'::uuid), false,
  'before a dispatcher sends an offer, the client is told none has gone out'
);

-- 2: no alarm from a mission nobody has set off for
select throws_ok(
  format('select public.trigger_sos(%L)', :'mission_a'::text),
  'P0001', null,
  'the client cannot raise a mission SOS while the mission is still waiting for an agent'
);

select tests.authenticate_as(:'dana_id'::uuid);
select public.create_mission_offer(:'mission_a'::uuid, :'bob_id'::uuid) as offer_a_bob \gset

-- 3: the offer went out
select tests.authenticate_as(:'alice_id'::uuid);
select is(
  public.client_mission_offer_sent(:'mission_a'::uuid), true,
  'once a dispatcher sends an offer, the client is told it has gone out'
);

-- 4-6: it answers the mission's client and nobody else
select tests.authenticate_as(:'zoe_id'::uuid);
select is(
  public.client_mission_offer_sent(:'mission_a'::uuid), false,
  'another client learns nothing about this mission'
);

select tests.authenticate_as(:'bob_id'::uuid);
select is(
  public.client_mission_offer_sent(:'mission_a'::uuid), false,
  'the function is the client''s: the agent who got the offer learns nothing from it'
);

select is(
  public.client_mission_offer_sent(gen_random_uuid()), false,
  'a mission that does not exist: no'
);

-- 7-9: who may call it, and what it gives
select is(
  has_function_privilege('anon', 'public.client_mission_offer_sent(uuid)', 'execute'), false,
  'a visitor who is not signed in cannot call it'
);

select is(
  has_function_privilege('authenticated', 'public.client_mission_offer_sent(uuid)', 'execute'), true,
  'a signed-in user can call it'
);

select is(
  (select pg_get_function_result(p.oid) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'client_mission_offer_sent'),
  'boolean',
  'it answers yes or no and nothing else'
);

-- 10: the client still cannot read the offers themselves
select tests.authenticate_as(:'alice_id'::uuid);
select is_empty(
  format('select * from public.mission_offers where mission_id = %L', :'mission_a'::text),
  'the client still cannot read the offer rows'
);

-- ---------------------------------------------------------------------
-- SOS before protection starts
-- ---------------------------------------------------------------------

select tests.authenticate_as(:'bob_id'::uuid);
select public.accept_mission_offer(:'offer_a_bob'::uuid);

-- 11: once an agent has accepted, the mission is no longer "waiting"
select tests.authenticate_as(:'alice_id'::uuid);
select is(
  public.client_mission_offer_sent(:'mission_a'::uuid), false,
  'after an agent accepts, the question no longer applies'
);

-- 12: agent confirmed but not on the way yet: not from the client
select throws_ok(
  format('select public.trigger_sos(%L)', :'mission_a'::text),
  'P0001', null,
  'the client cannot raise a mission SOS before the agent has set off'
);

-- 13: the agent's side is as it was: from the moment they accepted
select tests.authenticate_as(:'bob_id'::uuid);
select lives_ok(
  format('select public.trigger_sos(%L, 46.9505, 21.9205)', :'mission_a'::text),
  'the assigned agent can raise the alarm from the moment they accepted, as before'
);

update public.missions set status = 'enroute' where id = :'mission_a'::uuid;

-- 14-17: the agent is on the way: the client can raise the alarm
select tests.authenticate_as(:'alice_id'::uuid);
select public.trigger_sos(:'mission_a'::uuid, 46.9501, 21.9202) as event_enroute \gset

select results_eq(
  format('select source::text, event_type::text, triggered_by, mission_id, status::text from public.shield_events where id = %L', :'event_enroute'::text),
  format('values (''mission''::text, ''sos''::text, %L::uuid, %L::uuid, ''open''::text)', :'alice_id'::text, :'mission_a'::text),
  'with the agent on the way, the client''s SOS is recorded as a mission SOS, open, in their name'
);

select is(
  (select lat::text || ',' || lng::text from public.shield_events where id = :'event_enroute'::uuid),
  '46.950100,21.920200',
  'with the position they sent'
);

select tests.authenticate_as(:'dana_id'::uuid);
select is(
  (select count(*)::int from public.shield_events where id = :'event_enroute'::uuid),
  1,
  'the dispatcher sees the alert'
);

select is(
  (select count(*)::int from public.audit_log
   where action = 'sos_triggered' and entity_id = :'event_enroute'::uuid and actor_id = :'alice_id'::uuid),
  1,
  'and it is in the audit log'
);

-- 18: still nobody else's button
select tests.authenticate_as(:'zoe_id'::uuid);
select throws_ok(
  format('select public.trigger_sos(%L)', :'mission_a'::text),
  'P0001', null,
  'another client cannot raise an SOS on this mission'
);

-- 19: the agent is at the door
select tests.authenticate_as(:'bob_id'::uuid);
update public.missions set status = 'arrived' where id = :'mission_a'::uuid;
select tests.authenticate_as(:'alice_id'::uuid);
select lives_ok(
  format('select public.trigger_sos(%L)', :'mission_a'::text),
  'with the agent arrived, the client can raise the alarm (the check at the door failed)'
);

-- 20: protection active, as before
select tests.authenticate_as(:'bob_id'::uuid);
select public.start_mission_protection(
  :'mission_a'::uuid, (select verification_code from public.missions where id = :'mission_a'::uuid)
);
select tests.authenticate_as(:'alice_id'::uuid);
select lives_ok(
  format('select public.trigger_sos(%L)', :'mission_a'::text),
  'during protection the client can raise the alarm, as before'
);

-- 21: over
select tests.authenticate_as(:'bob_id'::uuid);
select public.complete_mission(:'mission_a'::uuid, 'done, no incidents');
select tests.authenticate_as(:'alice_id'::uuid);
select throws_ok(
  format('select public.trigger_sos(%L)', :'mission_a'::text),
  'P0001', null,
  'after the mission is over, no mission SOS'
);

-- 22: who may call it
select is(
  has_function_privilege('anon', 'public.trigger_sos(uuid, numeric, numeric)', 'execute'), false,
  'a visitor who is not signed in still cannot call trigger_sos'
);

-- ---------------------------------------------------------------------
-- The dispatch phone number
-- ---------------------------------------------------------------------

-- 23: empty to begin with
select is(
  (select client_call_phone from public.dispatch_settings where city = 'Oradea'),
  null,
  'no dispatch number to begin with: the app shows no call button'
);

-- 24: a client cannot set it
update public.dispatch_settings set client_call_phone = '+40700000001' where city = 'Oradea';
select is(
  (select client_call_phone from public.dispatch_settings where city = 'Oradea'),
  null,
  'a client cannot set the dispatch number'
);

-- 25-26: an admin can, in international form only
select tests.authenticate_as(:'adi_id'::uuid);
select throws_ok(
  $$ update public.dispatch_settings set client_call_phone = '0259 123 456' where city = 'Oradea' $$,
  '23514', null,
  'a number that is not in international form is refused'
);

update public.dispatch_settings set client_call_phone = '+40259123456' where city = 'Oradea';
select is(
  (select client_call_phone from public.dispatch_settings where city = 'Oradea'),
  '+40259123456',
  'an admin sets the dispatch number'
);

-- 27: the client reads it
select tests.authenticate_as(:'alice_id'::uuid);
select is(
  (select client_call_phone from public.dispatch_settings where city = 'Oradea'),
  '+40259123456',
  'the client''s app can read the number to call'
);

select * from finish();
rollback;
