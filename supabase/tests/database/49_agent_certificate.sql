-- The agent's professional certificate, verified by the company:
-- migration 20261211100001_agent_certificate.sql.
begin;

select plan(46);

select tests.create_test_user('alice-cert') as alice_id \gset
select tests.create_test_user('dana-cert') as dana_id \gset
select tests.create_test_user('dora-cert') as dora_id \gset
select tests.create_test_user('bob-cert') as bob_id \gset
select tests.create_test_user('carl-cert') as carl_id \gset
select tests.create_test_user('eve-cert') as eve_id \gset
select tests.create_test_user('frank-cert') as frank_id \gset
select tests.create_test_user('gina-cert') as gina_id \gset

update public.profiles set role = 'dispatcher' where id in (:'dana_id'::uuid, :'dora_id'::uuid);
update public.profiles set role = 'agent', full_name = 'Bob Cert' where id = :'bob_id'::uuid;
update public.profiles set role = 'agent', full_name = 'Carl Cert' where id = :'carl_id'::uuid;
update public.profiles set role = 'agent', full_name = 'Eve Cert' where id = :'eve_id'::uuid;
update public.profiles set role = 'agent', full_name = 'Frank Cert' where id = :'frank_id'::uuid;
update public.profiles set role = 'agent', full_name = 'Gina Cert' where id = :'gina_id'::uuid;
update public.profiles set verification_level = 2 where id = :'alice_id'::uuid;

-- Carl is created the way every other test file creates an agent.
insert into public.agents (id, status, is_available) values (:'carl_id'::uuid, 'active', true);

-- The others are created the way a real agent is: with no certificate.
select set_config('tests.agent_without_certificate', 'on', true);
insert into public.agents (id, status, is_available) values
  (:'bob_id'::uuid, 'active', true),
  (:'eve_id'::uuid, 'active', true),
  (:'frank_id'::uuid, 'active', true),
  (:'gina_id'::uuid, 'active', true);
select set_config('tests.agent_without_certificate', '', true);

-- 1-2: the starting point
select is(
  (select certificate_series || ' ' || certificate_number from public.agents where id = :'carl_id'::uuid),
  'TEST 000000',
  'an agent created by a test gets a certificate marked TEST'
);

select is(
  (select count(*)::integer from public.agents
   where id in (:'bob_id'::uuid, :'eve_id'::uuid, :'frank_id'::uuid, :'gina_id'::uuid)
     and certificate_series is null and certificate_number is null
     and certificate_verified_at is null and certificate_verified_by is null),
  4,
  'a new agent has no certificate on record'
);

-- 3-7: who may call what
select is(
  has_function_privilege('authenticated', 'public.agent_has_verified_certificate(uuid)', 'execute'), false,
  'the check the offer functions use cannot be called through the API'
);
select is(
  has_function_privilege('anon', 'public.verify_agent_certificate(uuid, text, text)', 'execute'), false,
  'a visitor who is not signed in cannot record a certificate'
);
select is(
  has_function_privilege('anon', 'public.clear_agent_certificate(uuid, text)', 'execute'), false,
  'nor withdraw one'
);
select is(
  has_function_privilege('authenticated', 'public.stamp_agent_certificate()', 'execute'), false,
  'the stamping function is not callable'
);
select is(
  has_function_privilege('authenticated', 'public.audit_agent_certificate()', 'execute'), false,
  'nor is the one that writes the audit log'
);

-- Three escorts booked by alice, paid and waiting for an agent.
select
  (date_trunc('week', now() at time zone 'Europe/Bucharest') + interval '1 week 1 day 12 hours')
    at time zone 'Europe/Bucharest' as tuesday_noon
\gset

select tests.authenticate_as(:'alice_id'::uuid);
insert into public.missions (client_id, service_id, city, mobility, agent_count, duration_hours, scheduled_at)
select :'alice_id'::uuid, id, 'Oradea', 'on_foot', 1, 0.5, :'tuesday_noon'::timestamptz
from public.services where key = 'escort'
returning id as mission_a \gset
insert into public.missions (client_id, service_id, city, mobility, agent_count, duration_hours, scheduled_at)
select :'alice_id'::uuid, id, 'Oradea', 'on_foot', 1, 0.5, :'tuesday_noon'::timestamptz
from public.services where key = 'escort'
returning id as mission_b \gset
insert into public.missions (client_id, service_id, city, mobility, agent_count, duration_hours, scheduled_at)
select :'alice_id'::uuid, id, 'Oradea', 'on_foot', 1, 0.5, :'tuesday_noon'::timestamptz
from public.services where key = 'escort'
returning id as mission_c \gset
update public.missions set status = 'quoted'
where id in (:'mission_a'::uuid, :'mission_b'::uuid, :'mission_c'::uuid);
select public.create_quote_for_mission(:'mission_a'::uuid);
select public.create_quote_for_mission(:'mission_b'::uuid);
select public.create_quote_for_mission(:'mission_c'::uuid);
select tests.clear_authentication();

set local role service_role;
select public.record_payment_event(:'mission_a'::uuid, 'auth', 'pi_cert_a', '198.00', 'requires_capture');
select public.record_payment_event(:'mission_b'::uuid, 'auth', 'pi_cert_b', '198.00', 'requires_capture');
select public.record_payment_event(:'mission_c'::uuid, 'auth', 'pi_cert_c', '198.00', 'requires_capture');
reset role;
select tests.authenticate_as(:'alice_id'::uuid);
update public.missions set status = 'confirmed'
where id in (:'mission_a'::uuid, :'mission_b'::uuid, :'mission_c'::uuid);

-- 8-10: no verified certificate, no offer
select tests.authenticate_as(:'dana_id'::uuid);
select throws_ok(
  format('select public.create_mission_offer(%L, %L)', :'mission_a'::text, :'bob_id'::text),
  'PT004',
  null,
  'the dispatcher cannot send an offer to an agent whose certificate is not verified'
);

select is(
  public.offer_mission_to_available_agents(:'mission_c'::uuid),
  1,
  'an offer to all available agents reaches only the one with a verified certificate'
);

select results_eq(
  format('select agent_id from public.mission_offers where mission_id = %L', :'mission_c'::text),
  format('values (%L::uuid)', :'carl_id'::text),
  'and that one is Carl'
);

-- 11-16: who may record it
select tests.authenticate_as(:'bob_id'::uuid);
select throws_ok(
  format('select public.verify_agent_certificate(%L, %L, %L)', :'bob_id'::text, 'AB', '123456'),
  'P0001',
  'only a dispatcher or admin can record an agent''s professional certificate',
  'an agent cannot verify his own certificate'
);

select throws_ok(
  format('update public.agents set certificate_series = %L, certificate_number = %L where id = %L', 'AB', '123456', :'bob_id'::text),
  'P0001',
  'an agent may only update their own is_available/iban columns',
  'nor write it straight into his row'
);

select tests.authenticate_as(:'alice_id'::uuid);
select throws_ok(
  format('select public.verify_agent_certificate(%L, %L, %L)', :'bob_id'::text, 'AB', '123456'),
  'P0001',
  'only a dispatcher or admin can record an agent''s professional certificate',
  'a client cannot record a certificate'
);

select tests.authenticate_as(:'dana_id'::uuid);
select throws_ok(
  format('select public.verify_agent_certificate(%L, %L, %L)', :'bob_id'::text, 'AB', '   '),
  'P0001',
  'a professional certificate needs both its series and its number',
  'a series without a number is refused'
);

select throws_ok(
  format('select public.verify_agent_certificate(%L, %L, %L)', :'alice_id'::text, 'AB', '123456'),
  'P0001',
  null,
  'someone who is not an agent cannot be given a certificate'
);

select lives_ok(
  format('select public.verify_agent_certificate(%L, %L, %L)', :'bob_id'::text, '  AB ', ' 123456  '),
  'the dispatcher records the series and number read on the original'
);

-- 17-19: what is kept
select results_eq(
  format('select certificate_series, certificate_number, certificate_verified_by, certificate_verified_at is not null from public.agents where id = %L', :'bob_id'::text),
  format('values (%L::text, %L::text, %L::uuid, true)', 'AB', '123456', :'dana_id'::text),
  'the row keeps the series and number without stray spaces, who verified it, and when'
);

update public.agents
set certificate_verified_at = now() - interval '5 years', certificate_verified_by = :'dora_id'::uuid
where id = :'bob_id'::uuid;
select results_eq(
  format('select certificate_verified_by, certificate_verified_at = now() from public.agents where id = %L', :'bob_id'::text),
  format('values (%L::uuid, true)', :'dana_id'::text),
  'nobody, not even a dispatcher, can rewrite who verified it or when'
);

select tests.clear_authentication();
select results_eq(
  format($$select actor_id, actor_role, payload ->> 'series', payload ->> 'number'
           from public.audit_log
           where action = 'agent_certificate_verified' and entity = 'agents' and entity_id = %L$$, :'bob_id'::text),
  format('values (%L::uuid, %L::text, %L::text, %L::text)', :'dana_id'::text, 'dispatcher', 'AB', '123456'),
  'the audit log holds who verified which certificate'
);

-- 20-21: who can read it
select tests.authenticate_as(:'bob_id'::uuid);
select is(
  (select certificate_series || ' ' || certificate_number from public.agents where id = :'bob_id'::uuid),
  'AB 123456',
  'the agent sees his own certificate as recorded'
);

select tests.authenticate_as(:'carl_id'::uuid);
select is_empty(
  format('select certificate_number from public.agents where id = %L', :'bob_id'::text),
  'another agent does not'
);

-- 22-24: with it verified, the offer goes out and the client sees it
select tests.authenticate_as(:'dana_id'::uuid);
select lives_ok(
  format('select public.create_mission_offer(%L, %L)', :'mission_a'::text, :'bob_id'::text),
  'once the certificate is verified, the offer goes out'
);

select tests.authenticate_as(:'bob_id'::uuid);
select lives_ok(
  format($$select public.accept_mission_offer(
           (select id from public.mission_offers where mission_id = %L and agent_id = %L and status = 'pending'))$$,
         :'mission_a'::text, :'bob_id'::text),
  'and the agent accepts'
);

select tests.authenticate_as(:'alice_id'::uuid);
select results_eq(
  format('select agent_name, certificate_series, certificate_number from public.client_mission_agents(%L)', :'mission_a'::text),
  $$ values ('Bob Cert'::text, 'AB'::text, '123456'::text) $$,
  'the client sees the series and number of the certificate of the agent who is coming'
);

-- 25-27: a correction is a new verification
select tests.authenticate_as(:'dana_id'::uuid);
select lives_ok(
  format('select public.verify_agent_certificate(%L, %L, %L)', :'bob_id'::text, 'AB', '123457'),
  'a wrong digit can be corrected'
);

select tests.clear_authentication();
select is(
  (select payload ->> 'previous_number' from public.audit_log
   where action = 'agent_certificate_verified' and entity_id = :'bob_id'::uuid
     and payload ->> 'number' = '123457'),
  '123456',
  'and the audit log keeps the number it replaced'
);

select tests.authenticate_as(:'alice_id'::uuid);
select is(
  (select certificate_number from public.client_mission_agents(:'mission_a'::uuid)),
  '123457',
  'the client sees the corrected number'
);

-- 28-33: withdrawing the verification
select tests.authenticate_as(:'bob_id'::uuid);
select throws_ok(
  format('select public.clear_agent_certificate(%L, %L)', :'bob_id'::text, 'because'),
  'P0001',
  'only a dispatcher or admin can withdraw the verification of a certificate',
  'an agent cannot withdraw a verification'
);

select tests.authenticate_as(:'dana_id'::uuid);
select throws_ok(
  format('select public.clear_agent_certificate(%L, %L)', :'bob_id'::text, '  '),
  'P0001',
  'a reason is needed to withdraw the verification of a certificate',
  'a withdrawal without a reason is refused'
);

select throws_ok(
  format('update public.agents set certificate_series = null, certificate_number = null where id = %L', :'bob_id'::text),
  'P0001',
  'withdraw the verification of a certificate with clear_agent_certificate(), which asks for a reason',
  'and it cannot be done by emptying the row, which would skip the reason'
);

-- Frank is verified and has an offer waiting for his answer.
select public.verify_agent_certificate(:'frank_id'::uuid, 'CD', '777001');
select public.create_mission_offer(:'mission_b'::uuid, :'frank_id'::uuid) as offer_b_frank \gset

select is(
  public.clear_agent_certificate(:'frank_id'::uuid, 'the original could not be shown'),
  0,
  'the dispatcher withdraws the verification, with a reason; Frank has no mission in progress'
);

select is(
  (select status::text from public.mission_offers where id = :'offer_b_frank'::uuid),
  'expired',
  'the offer that was waiting for his answer is taken back'
);

select tests.clear_authentication();
select results_eq(
  format($$select actor_id, payload ->> 'reason', payload ->> 'previous_series', payload ->> 'previous_number', payload ? 'series'
           from public.audit_log
           where action = 'agent_certificate_cleared' and entity_id = %L$$, :'frank_id'::text),
  format('values (%L::uuid, %L::text, %L::text, %L::text, false)', :'dana_id'::text, 'the original could not be shown', 'CD', '777001'),
  'the audit log holds who withdrew it, why, and which certificate it was'
);

-- 34-35: no new offers afterwards
select tests.authenticate_as(:'dana_id'::uuid);
select throws_ok(
  format('select public.create_mission_offer(%L, %L)', :'mission_b'::text, :'frank_id'::text),
  'PT004',
  null,
  'after the withdrawal no new offer can be sent to him'
);

-- Eve is verified, gets an offer, and then loses the verification by a
-- path that does not take the offer back (a server-side change): the
-- acceptance itself must still refuse her.
select public.verify_agent_certificate(:'eve_id'::uuid, 'EF', '555001');
select public.create_mission_offer(:'mission_b'::uuid, :'eve_id'::uuid) as offer_b_eve \gset
reset role;
update public.agents set certificate_series = null, certificate_number = null where id = :'eve_id'::uuid;

select tests.authenticate_as(:'eve_id'::uuid);
select throws_ok(
  format('select public.accept_mission_offer(%L)', :'offer_b_eve'::text),
  'PT004',
  null,
  'an agent whose verification is gone cannot accept an offer she still holds'
);

-- 36-40: a mission already accepted
select tests.authenticate_as(:'bob_id'::uuid);
update public.missions set status = 'enroute' where id = :'mission_a'::uuid;
update public.missions set status = 'arrived' where id = :'mission_a'::uuid;

select tests.authenticate_as(:'dana_id'::uuid);
select is(
  public.clear_agent_certificate(:'bob_id'::uuid, 'withdrawn by the police'),
  1,
  'withdrawing the verification of an agent at work tells the dispatcher he has one mission in progress'
);

select is(
  (select status::text from public.missions where id = :'mission_a'::uuid),
  'arrived',
  'the mission itself is not touched: the dispatcher decides'
);

select tests.authenticate_as(:'alice_id'::uuid);
select results_eq(
  format('select agent_name, certificate_series, certificate_number from public.client_mission_agents(%L)', :'mission_a'::text),
  $$ values ('Bob Cert'::text, null::text, null::text) $$,
  'the client is no longer shown a certificate for him'
);

select tests.authenticate_as(:'bob_id'::uuid);
select throws_ok(
  format('select public.start_mission_protection(%L, (select verification_code from public.missions where id = %L))',
         :'mission_a'::text, :'mission_a'::text),
  'PT004',
  null,
  'and he cannot start protection, even with the right code'
);

select tests.authenticate_as(:'dana_id'::uuid);
select public.verify_agent_certificate(:'bob_id'::uuid, 'AB', '123457');
select tests.authenticate_as(:'bob_id'::uuid);
select lives_ok(
  format('select public.start_mission_protection(%L, (select verification_code from public.missions where id = %L))',
         :'mission_a'::text, :'mission_a'::text),
  'verified again, he starts protection'
);

-- 41-43: the record is all or nothing
select tests.clear_authentication();
select set_config('request.jwt.claims', json_build_object('sub', :'dana_id', 'role', 'authenticated')::text, true);
select throws_ok(
  format('update public.agents set certificate_series = %L where id = %L', 'ZZ', :'gina_id'::text),
  'P0001',
  'a professional certificate needs both its series and its number',
  'a series alone is not a certificate'
);

select throws_ok(
  format('update public.agents set certificate_series = %L, certificate_number = %L where id = %L',
         repeat('S', 21), '1', :'gina_id'::text),
  '23514',
  null,
  'a series longer than a certificate could carry is refused'
);
select set_config('request.jwt.claims', '', true);

select is(
  (select count(*)::integer from public.agents where id = :'gina_id'::uuid and certificate_verified_at is null),
  1,
  'and nothing was recorded for her'
);

-- 44-46: the verifier's account is deleted
select tests.authenticate_as(:'dora_id'::uuid);
select public.verify_agent_certificate(:'gina_id'::uuid, 'GH', '900100');
select tests.clear_authentication();

select lives_ok(
  format('delete from auth.users where id = %L', :'dora_id'::text),
  'the account of the dispatcher who verified a certificate can be deleted'
);

select results_eq(
  format('select certificate_series, certificate_number, certificate_verified_at is not null, certificate_verified_by from public.agents where id = %L', :'gina_id'::text),
  $$ values ('GH'::text, '900100'::text, true, null::uuid) $$,
  'the certificate stays verified; only the name of the verifier is gone from the row'
);

select tests.authenticate_as(:'dana_id'::uuid);
select lives_ok(
  format('select public.create_mission_offer(%L, %L)', :'mission_b'::text, :'gina_id'::text),
  'and the agent can still be sent offers'
);

select * from finish();
rollback;
