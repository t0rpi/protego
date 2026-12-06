-- The dispatcher can close a mission that cannot go on, may end one in
-- the agent's place, and no agent is offered a mission whose money is
-- no longer held: migration 20261205140001.
begin;

select plan(39);

-- ---------------------------------------------------------------------
-- People and dates
-- ---------------------------------------------------------------------
select tests.create_test_user('alice-close') as alice_id \gset
select tests.create_test_user('erin-close') as erin_id \gset
select tests.create_test_user('bob-close') as bob_id \gset
select tests.create_test_user('dana-close') as dana_id \gset

update public.profiles set role = 'dispatcher' where id = :'dana_id'::uuid;
update public.profiles set role = 'agent' where id = :'bob_id'::uuid;
update public.profiles set verification_level = 2 where id in (:'alice_id'::uuid, :'erin_id'::uuid);
insert into public.agents (id, status, is_available) values (:'bob_id'::uuid, 'active', true);

select
  (date_trunc('week', now() at time zone 'Europe/Bucharest') + interval '1 week 1 day 12 hours')
    at time zone 'Europe/Bucharest' as tuesday_noon
\gset

-- ---------------------------------------------------------------------
-- Mission G: confirmed, then the bank releases the hold
-- ---------------------------------------------------------------------
select tests.authenticate_as(:'alice_id'::uuid);
insert into public.missions (client_id, service_id, city, mobility, agent_count, duration_hours, scheduled_at)
select :'alice_id'::uuid, id, 'Oradea', 'on_foot', 1, 0.5, :'tuesday_noon'::timestamptz
from public.services where key = 'escort'
returning id as mission_g \gset
update public.missions set status = 'quoted' where id = :'mission_g'::uuid;
select public.create_quote_for_mission(:'mission_g'::uuid);
select tests.clear_authentication();
set local role service_role;
select public.record_payment_event(:'mission_g'::uuid, 'auth', 'pi_close_g_own', '198.00', 'requires_capture');
reset role;
select tests.authenticate_as(:'alice_id'::uuid);
update public.missions set status = 'confirmed' where id = :'mission_g'::uuid;

select is(public.mission_has_valid_hold(:'mission_g'::uuid), true, 'the client is told the amount is held');
select tests.authenticate_as(:'dana_id'::uuid);
select is(public.mission_has_valid_hold(:'mission_g'::uuid), true, 'so is the dispatcher');
select tests.authenticate_as(:'erin_id'::uuid);
select is(public.mission_has_valid_hold(:'mission_g'::uuid), false, 'someone who is not part of the mission is told false');

-- The hold released, as the webhook records it.
select tests.clear_authentication();
set local role service_role;
select public.record_payment_event(:'mission_g'::uuid, 'auth', 'pi_close_g_own', '198.00', 'canceled');
reset role;

select tests.authenticate_as(:'dana_id'::uuid);
select is(public.mission_has_valid_hold(:'mission_g'::uuid), false, 'once the bank released it, the dispatcher is told it is not held');
select throws_ok(
  format('select public.create_mission_offer(%L, %L)', :'mission_g'::text, :'bob_id'::text),
  'PT002',
  null,
  'no agent is offered a mission whose amount is no longer held on the card'
);

-- Closing it. Not the client, not an agent, not without a reason.
select tests.authenticate_as(:'alice_id'::uuid);
select throws_ok(
  format('select public.dispatcher_close_mission(%L, %L)', :'mission_g'::text, 'the hold expired'),
  'P0001',
  null,
  'a client cannot close a mission this way'
);
select tests.authenticate_as(:'bob_id'::uuid);
select throws_ok(
  format('select public.dispatcher_close_mission(%L, %L)', :'mission_g'::text, 'the hold expired'),
  'P0001',
  null,
  'nor can an agent'
);
select tests.authenticate_as(:'dana_id'::uuid);
select throws_ok(
  format('select public.dispatcher_close_mission(%L, %L)', :'mission_g'::text, '  '),
  'P0001',
  null,
  'a dispatcher cannot close a mission without a reason'
);
select throws_ok(
  format('update public.missions set status = %L where id = %L', 'cancelled_dispatcher', :'mission_g'::text),
  'P0001',
  null,
  'nor by writing the status directly'
);

select public.dispatcher_close_mission(:'mission_g'::uuid, 'the hold expired, the client did not answer') as closed_g \gset
select is(
  (select status::text from public.missions where id = :'mission_g'::uuid),
  'cancelled_dispatcher',
  'with a reason, the dispatcher closes the confirmed mission'
);
select is(:'closed_g'::jsonb ->> 'from_status', 'confirmed', 'the answer says where it was closed from');
select is(:'closed_g'::jsonb ->> 'agent_amount', null, 'no agent was involved: nobody is paid');

select throws_ok(
  format('select public.dispatcher_close_mission(%L, %L)', :'mission_g'::text, 'a second time'),
  'P0001',
  null,
  'a mission already closed cannot be closed again'
);
select tests.clear_authentication();

select is(
  (select payload ->> 'reason' from public.audit_log
   where action = 'mission_closed_by_dispatcher' and entity_id = :'mission_g'::uuid),
  'the hold expired, the client did not answer',
  'the reason is in the audit log'
);
select is(
  (select actor_id from public.audit_log
   where action = 'mission_closed_by_dispatcher' and entity_id = :'mission_g'::uuid),
  :'dana_id'::uuid,
  'with who closed it'
);

-- ---------------------------------------------------------------------
-- Mission P: an offer still waiting is withdrawn
-- ---------------------------------------------------------------------
select tests.authenticate_as(:'alice_id'::uuid);
insert into public.missions (client_id, service_id, city, mobility, agent_count, duration_hours, scheduled_at)
select :'alice_id'::uuid, id, 'Oradea', 'on_foot', 1, 0.5, :'tuesday_noon'::timestamptz
from public.services where key = 'escort'
returning id as mission_p \gset
update public.missions set status = 'quoted' where id = :'mission_p'::uuid;
select public.create_quote_for_mission(:'mission_p'::uuid);
select tests.clear_authentication();
set local role service_role;
select public.record_payment_event(:'mission_p'::uuid, 'auth', 'pi_close_p_own', '198.00', 'requires_capture');
reset role;
select tests.authenticate_as(:'alice_id'::uuid);
update public.missions set status = 'confirmed' where id = :'mission_p'::uuid;
select tests.authenticate_as(:'dana_id'::uuid);
select lives_ok(
  format('select public.create_mission_offer(%L, %L)', :'mission_p'::text, :'bob_id'::text),
  'with the amount held, the offer goes out as before'
);
select public.dispatcher_close_mission(:'mission_p'::uuid, 'the client asked us by phone to stop');
select tests.clear_authentication();
select is(
  (select status::text from public.mission_offers where mission_id = :'mission_p'::uuid),
  'expired',
  'the offer the agent had not answered yet is withdrawn'
);

-- ---------------------------------------------------------------------
-- Mission A: closed after an agent was assigned, before protection
-- ---------------------------------------------------------------------
select tests.authenticate_as(:'alice_id'::uuid);
insert into public.missions (client_id, service_id, city, mobility, agent_count, duration_hours, scheduled_at)
select :'alice_id'::uuid, id, 'Oradea', 'on_foot', 1, 0.5, :'tuesday_noon'::timestamptz
from public.services where key = 'escort'
returning id as mission_a \gset
update public.missions set status = 'quoted' where id = :'mission_a'::uuid;
select public.create_quote_for_mission(:'mission_a'::uuid);
select tests.clear_authentication();
set local role service_role;
select public.record_payment_event(:'mission_a'::uuid, 'auth', 'pi_close_a_own', '198.00', 'requires_capture');
reset role;
select tests.authenticate_as(:'alice_id'::uuid);
update public.missions set status = 'confirmed' where id = :'mission_a'::uuid;
select tests.authenticate_as(:'dana_id'::uuid);
select public.create_mission_offer(:'mission_a'::uuid, :'bob_id'::uuid) as offer_a \gset
select tests.authenticate_as(:'bob_id'::uuid);
select public.accept_mission_offer(:'offer_a'::uuid);
update public.missions set status = 'enroute' where id = :'mission_a'::uuid;
select tests.authenticate_as(:'dana_id'::uuid);
select public.dispatcher_close_mission(:'mission_a'::uuid, 'the agent had a flat tyre') as closed_a \gset
select tests.clear_authentication();

select is(
  (select status::text from public.missions where id = :'mission_a'::uuid),
  'cancelled_dispatcher',
  'a mission with the agent on the way can be closed'
);
select is(
  (select count(*) from public.agent_earnings where mission_id = :'mission_a'::uuid),
  0::bigint,
  'protection had not started: no pay is written'
);

-- ---------------------------------------------------------------------
-- Mission K: closed while protection was active
-- ---------------------------------------------------------------------
select tests.authenticate_as(:'alice_id'::uuid);
insert into public.missions (client_id, service_id, city, mobility, agent_count, duration_hours, scheduled_at)
select :'alice_id'::uuid, id, 'Oradea', 'on_foot', 1, 0.5, :'tuesday_noon'::timestamptz
from public.services where key = 'escort'
returning id as mission_k \gset
update public.missions set status = 'quoted' where id = :'mission_k'::uuid;
select public.create_quote_for_mission(:'mission_k'::uuid);
select tests.clear_authentication();
set local role service_role;
select public.record_payment_event(:'mission_k'::uuid, 'auth', 'pi_close_k_own', '198.00', 'requires_capture');
reset role;
select tests.authenticate_as(:'alice_id'::uuid);
update public.missions set status = 'confirmed' where id = :'mission_k'::uuid;
select tests.authenticate_as(:'dana_id'::uuid);
select public.create_mission_offer(:'mission_k'::uuid, :'bob_id'::uuid) as offer_k \gset
select tests.authenticate_as(:'bob_id'::uuid);
select public.accept_mission_offer(:'offer_k'::uuid);
update public.missions set status = 'enroute' where id = :'mission_k'::uuid;
update public.missions set status = 'arrived' where id = :'mission_k'::uuid;
select public.start_mission_protection(
  :'mission_k'::uuid,
  (select verification_code from public.missions where id = :'mission_k'::uuid)
);
select tests.clear_authentication();
update public.missions set started_at = now() - interval '20 minutes' where id = :'mission_k'::uuid;

select tests.authenticate_as(:'dana_id'::uuid);
select throws_ok(
  format('update public.missions set status = %L where id = %L', 'cancelled_dispatcher', :'mission_k'::text),
  'P0001',
  null,
  'an active mission cannot be closed by writing the status directly'
);
select public.dispatcher_close_mission(:'mission_k'::uuid, 'the client''s phone died, the agent reported it') as closed_k \gset
select tests.clear_authentication();

select is(
  (select status::text from public.missions where id = :'mission_k'::uuid),
  'cancelled_dispatcher',
  'an active mission can be closed'
);
select is(
  (select amount from public.agent_earnings where mission_id = :'mission_k'::uuid),
  45.00,
  'the agent is paid for the twenty minutes worked: one block'
);
select is(
  (:'closed_k'::jsonb ->> 'agent_amount')::numeric,
  45.00,
  'and the answer tells the dispatcher so'
);

set local role service_role;
select is(
  (select count(*) from public.mission_capture_plan(:'mission_k'::uuid)),
  0::bigint,
  'the client is charged nothing: a closed mission has no plan of what to charge'
);
select is(
  (select count(*) from public.mission_payment_holds(:'mission_k'::uuid)),
  1::bigint,
  'the hold is still listed, for the edge function to release'
);
reset role;

-- ---------------------------------------------------------------------
-- Mission D: the dispatcher ends it in the agent's place
-- ---------------------------------------------------------------------
select tests.authenticate_as(:'alice_id'::uuid);
insert into public.missions (client_id, service_id, city, mobility, agent_count, duration_hours, scheduled_at)
select :'alice_id'::uuid, id, 'Oradea', 'on_foot', 1, 0.5, :'tuesday_noon'::timestamptz
from public.services where key = 'escort'
returning id as mission_d \gset
update public.missions set status = 'quoted' where id = :'mission_d'::uuid;
select public.create_quote_for_mission(:'mission_d'::uuid);
select tests.clear_authentication();
set local role service_role;
select public.record_payment_event(:'mission_d'::uuid, 'auth', 'pi_close_d_own', '198.00', 'requires_capture');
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

select tests.authenticate_as(:'erin_id'::uuid);
select throws_ok(
  format('select public.complete_mission(%L, %L)', :'mission_d'::text, 'not my mission'),
  'P0001',
  null,
  'someone who is neither the agent nor a dispatcher cannot end a mission'
);
select tests.authenticate_as(:'alice_id'::uuid);
select throws_ok(
  format('select public.complete_mission(%L, %L)', :'mission_d'::text, 'I am the client'),
  'P0001',
  null,
  'not even its client'
);
select tests.authenticate_as(:'dana_id'::uuid);
select throws_ok(
  format('select public.complete_mission(%L, null)', :'mission_d'::text),
  'P0001',
  null,
  'a dispatcher needs a reason to end a mission in the agent''s place'
);

select public.complete_mission(:'mission_d'::uuid, 'the agent''s phone died; he confirmed the end by radio') as done_d \gset
select tests.clear_authentication();

select is(
  (select status::text from public.missions where id = :'mission_d'::uuid),
  'done',
  'with a reason, the dispatcher ends the mission the normal way'
);
select is(
  (:'done_d'::jsonb ->> 'capture_amount')::numeric,
  99.00,
  'the client is charged the time used, as when the agent ends it'
);
select is(
  (select amount from public.agent_earnings where mission_id = :'mission_d'::uuid),
  45.00,
  'the agent is paid as when he ends it himself'
);
select is(
  (select summary from public.mission_reports where mission_id = :'mission_d'::uuid),
  'the agent''s phone died; he confirmed the end by radio',
  'the reason is the mission report'
);
select is(
  (select count(*) from public.audit_log
   where action = 'mission_completed_by_dispatcher' and entity_id = :'mission_d'::uuid and actor_id = :'dana_id'::uuid),
  1::bigint,
  'and the audit log says a dispatcher ended it'
);

-- ---------------------------------------------------------------------
-- Finished missions with money still to be charged
-- ---------------------------------------------------------------------
select tests.authenticate_as(:'dana_id'::uuid);
select is(public.missions_awaiting_charge(), 1, 'one finished mission has money still to be charged');
select tests.authenticate_as(:'alice_id'::uuid);
select is(public.missions_awaiting_charge(), 0, 'a client is told 0');
select tests.clear_authentication();
set local role service_role;
select public.record_payment_event(:'mission_d'::uuid, 'capture', 'pi_close_d_own', '99.00', 'succeeded');
reset role;
select tests.authenticate_as(:'dana_id'::uuid);
select is(public.missions_awaiting_charge(), 0, 'once the charge went through, none');
select tests.clear_authentication();

-- ---------------------------------------------------------------------
-- Who may call what
-- ---------------------------------------------------------------------
select is(
  has_function_privilege('anon', 'public.dispatcher_close_mission(uuid, text, text)', 'execute'),
  false,
  'closing a mission is not callable without an account'
);
select is(
  has_function_privilege('anon', 'public.mission_has_valid_hold(uuid)', 'execute')
    or has_function_privilege('anon', 'public.missions_awaiting_charge()', 'execute'),
  false,
  'nor are the two questions about money'
);
select is(
  has_function_privilege('anon', 'public.complete_mission(uuid, text)', 'execute')
    or has_function_privilege('anon', 'public.create_mission_offer(uuid, uuid)', 'execute'),
  false,
  'complete_mission() and create_mission_offer() are still not callable without an account'
);

select * from finish();
rollback;
