-- Giving up a booking is free until an agent has accepted it.
-- Migration 20261206130001.
begin;

select plan(31);

-- ---------------------------------------------------------------------
-- People and dates
-- ---------------------------------------------------------------------
select tests.create_test_user('alice-free') as alice_id \gset
select tests.create_test_user('bob-free') as bob_id \gset
select tests.create_test_user('carl-free') as carl_id \gset
select tests.create_test_user('dana-free') as dana_id \gset

update public.profiles set role = 'dispatcher' where id = :'dana_id'::uuid;
update public.profiles set role = 'agent' where id in (:'bob_id'::uuid, :'carl_id'::uuid);
update public.profiles set verification_level = 2 where id = :'alice_id'::uuid;
insert into public.agents (id, status, is_available)
values (:'bob_id'::uuid, 'active', true), (:'carl_id'::uuid, 'active', true);

-- A Tuesday at noon, next week: far outside the free-cancellation
-- interval. Ten minutes from now: well inside it.
select
  (date_trunc('week', now() at time zone 'Europe/Bucharest') + interval '1 week 1 day 12 hours')
    at time zone 'Europe/Bucharest' as tuesday_noon,
  now() + interval '10 minutes' as in_ten
\gset

-- The fee a late cancellation costs, from the stored offer and the
-- configuration: nothing is written down here as a figure, because the
-- offer of a booking for "now" depends on the hour the test runs at.
create function pg_temp.late_fee(p_mission_id uuid) returns numeric
language sql as $$
  select round(
    least(greatest(q.total_estimate * pc.cancellation_fee_pct, pc.cancellation_fee_minimum), q.total_estimate),
    2
  )
  from public.quotes q
  join public.missions m on m.id = q.mission_id
  join public.pricing_config pc on pc.service_id = m.service_id and pc.city = m.city
  where q.mission_id = p_mission_id and q.kind = 'initial'
$$;

-- ---------------------------------------------------------------------
-- Mission A: for "now", paid, offered to two agents, nobody has accepted
-- ---------------------------------------------------------------------
select tests.authenticate_as(:'alice_id'::uuid);
insert into public.missions (client_id, service_id, city, mobility, agent_count, duration_hours)
select :'alice_id'::uuid, id, 'Oradea', 'on_foot', 1, 0.5
from public.services where key = 'escort'
returning id as mission_a \gset
update public.missions set status = 'quoted' where id = :'mission_a'::uuid;
select public.create_quote_for_mission(:'mission_a'::uuid);
select tests.clear_authentication();
set local role service_role;
select public.record_payment_event(:'mission_a'::uuid, 'auth', 'pi_free_a_own', '248.00', 'requires_capture');
reset role;
select tests.authenticate_as(:'alice_id'::uuid);
update public.missions set status = 'confirmed' where id = :'mission_a'::uuid;
select tests.authenticate_as(:'dana_id'::uuid);
select public.create_mission_offer(:'mission_a'::uuid, :'bob_id'::uuid) as offer_a_bob \gset
select public.create_mission_offer(:'mission_a'::uuid, :'carl_id'::uuid) as offer_a_carl \gset

-- What the dispatcher is told before closing it for the client.
select public.preview_dispatcher_close(:'mission_a'::uuid, 'client') as preview_a \gset
select is(
  (:'preview_a'::jsonb ->> 'client_amount')::numeric, 0::numeric,
  'a booking for now that no agent has accepted: the dispatcher is told the client pays nothing'
);
select is(
  :'preview_a'::jsonb ->> 'before_acceptance', 'true',
  'and why: no agent had accepted'
);
select is(
  :'preview_a'::jsonb ->> 'agent_amount', null,
  'no agent is paid either'
);

-- The client cancels from the app.
select tests.authenticate_as(:'alice_id'::uuid);
select public.cancel_mission_by_client(:'mission_a'::uuid) as fee_a \gset
select tests.clear_authentication();

select is(:'fee_a'::numeric, 0::numeric, 'cancelled by the client before any agent accepted: no fee');
select is(
  (select status::text from public.missions where id = :'mission_a'::uuid), 'cancelled_client',
  'the mission is cancelled'
);
select is(
  (select count(*) from public.mission_offers where mission_id = :'mission_a'::uuid and status = 'expired'),
  2::bigint,
  'both offers still waiting for an answer are withdrawn'
);
select is(
  (select payload ->> 'agent_accepted' from public.audit_log
   where action = 'mission_cancelled' and entity_id = :'mission_a'::uuid),
  'false',
  'the audit log says no agent had accepted'
);
select is(
  (select (payload ->> 'fee')::numeric from public.audit_log
   where action = 'mission_cancelled' and entity_id = :'mission_a'::uuid),
  0::numeric,
  'and that nothing was charged'
);

select tests.authenticate_as(:'bob_id'::uuid);
select throws_ok(
  format('select public.accept_mission_offer(%L)', :'offer_a_bob'::text),
  null,
  null,
  'an agent can no longer accept the cancelled mission'
);
select tests.clear_authentication();

-- ---------------------------------------------------------------------
-- Mission B: booked for ten minutes from now, nobody has accepted
-- ---------------------------------------------------------------------
select tests.authenticate_as(:'alice_id'::uuid);
insert into public.missions (client_id, service_id, city, mobility, agent_count, duration_hours, scheduled_at)
select :'alice_id'::uuid, id, 'Oradea', 'on_foot', 1, 0.5, :'in_ten'::timestamptz
from public.services where key = 'escort'
returning id as mission_b \gset
update public.missions set status = 'quoted' where id = :'mission_b'::uuid;
select public.create_quote_for_mission(:'mission_b'::uuid);
select tests.clear_authentication();
set local role service_role;
select public.record_payment_event(:'mission_b'::uuid, 'auth', 'pi_free_b_own', '248.00', 'requires_capture');
reset role;
select tests.authenticate_as(:'alice_id'::uuid);
update public.missions set status = 'confirmed' where id = :'mission_b'::uuid;
select public.cancel_mission_by_client(:'mission_b'::uuid) as fee_b \gset
select tests.clear_authentication();

select is(
  :'fee_b'::numeric, 0::numeric,
  'a booking ten minutes ahead, cancelled before any agent accepted: no fee either'
);
select ok(
  pg_temp.late_fee(:'mission_b'::uuid) > 0,
  'although after acceptance the same cancellation would have cost the fee'
);

-- ---------------------------------------------------------------------
-- Mission C: for "now", nobody accepted, the client phones dispatch
-- ---------------------------------------------------------------------
select tests.authenticate_as(:'alice_id'::uuid);
insert into public.missions (client_id, service_id, city, mobility, agent_count, duration_hours)
select :'alice_id'::uuid, id, 'Oradea', 'on_foot', 1, 0.5
from public.services where key = 'escort'
returning id as mission_c \gset
update public.missions set status = 'quoted' where id = :'mission_c'::uuid;
select public.create_quote_for_mission(:'mission_c'::uuid);
select tests.clear_authentication();
set local role service_role;
select public.record_payment_event(:'mission_c'::uuid, 'auth', 'pi_free_c_own', '248.00', 'requires_capture');
reset role;
select tests.authenticate_as(:'alice_id'::uuid);
update public.missions set status = 'confirmed' where id = :'mission_c'::uuid;
select tests.authenticate_as(:'dana_id'::uuid);
select public.create_mission_offer(:'mission_c'::uuid, :'bob_id'::uuid) as offer_c \gset
select public.dispatcher_close_mission(:'mission_c'::uuid, 'the client phoned: no longer needed', 'client') as closed_c \gset
select tests.clear_authentication();

select is(
  (select close_fee from public.missions where id = :'mission_c'::uuid), 0.00,
  'closed by the dispatcher for the client before any agent accepted: no fee'
);
select is(
  (select close_cause from public.missions where id = :'mission_c'::uuid), 'client',
  'the cause is still recorded as the client''s'
);
select is(
  (select payload ->> 'before_acceptance' from public.audit_log
   where action = 'mission_closed_by_dispatcher' and entity_id = :'mission_c'::uuid),
  'true',
  'the audit log says why nothing was charged'
);
select is(
  (select status::text from public.mission_offers where id = :'offer_c'::uuid), 'expired',
  'the offer still waiting is withdrawn, as before'
);

-- ---------------------------------------------------------------------
-- Mission D: ten minutes ahead, nobody accepted, closed for the client
-- ---------------------------------------------------------------------
select tests.authenticate_as(:'alice_id'::uuid);
insert into public.missions (client_id, service_id, city, mobility, agent_count, duration_hours, scheduled_at)
select :'alice_id'::uuid, id, 'Oradea', 'on_foot', 1, 0.5, :'in_ten'::timestamptz
from public.services where key = 'escort'
returning id as mission_d \gset
update public.missions set status = 'quoted' where id = :'mission_d'::uuid;
select public.create_quote_for_mission(:'mission_d'::uuid);
select tests.clear_authentication();
set local role service_role;
select public.record_payment_event(:'mission_d'::uuid, 'auth', 'pi_free_d_own', '248.00', 'requires_capture');
reset role;
select tests.authenticate_as(:'alice_id'::uuid);
update public.missions set status = 'confirmed' where id = :'mission_d'::uuid;
select tests.authenticate_as(:'dana_id'::uuid);
select public.dispatcher_close_mission(:'mission_d'::uuid, 'the client wrote: plans changed', 'client') as closed_d \gset
select tests.clear_authentication();

select is(
  (select close_fee from public.missions where id = :'mission_d'::uuid), 0.00,
  'the same for a booking ten minutes ahead that no agent had accepted'
);

-- ---------------------------------------------------------------------
-- Mission E: for "now", an agent HAS accepted
-- ---------------------------------------------------------------------
select tests.authenticate_as(:'alice_id'::uuid);
insert into public.missions (client_id, service_id, city, mobility, agent_count, duration_hours)
select :'alice_id'::uuid, id, 'Oradea', 'on_foot', 1, 0.5
from public.services where key = 'escort'
returning id as mission_e \gset
update public.missions set status = 'quoted' where id = :'mission_e'::uuid;
select public.create_quote_for_mission(:'mission_e'::uuid);
select tests.clear_authentication();
set local role service_role;
select public.record_payment_event(:'mission_e'::uuid, 'auth', 'pi_free_e_own', '248.00', 'requires_capture');
reset role;
select tests.authenticate_as(:'alice_id'::uuid);
update public.missions set status = 'confirmed' where id = :'mission_e'::uuid;
select tests.authenticate_as(:'dana_id'::uuid);
select public.create_mission_offer(:'mission_e'::uuid, :'bob_id'::uuid) as offer_e \gset
select tests.authenticate_as(:'bob_id'::uuid);
select public.accept_mission_offer(:'offer_e'::uuid);

select tests.authenticate_as(:'alice_id'::uuid);
select throws_ok(
  format('select public.cancel_mission_by_client(%L)', :'mission_e'::text),
  'P0001',
  null,
  'once an agent has accepted, the client no longer cancels from the app: dispatch closes the mission'
);

select tests.authenticate_as(:'dana_id'::uuid);
select public.preview_dispatcher_close(:'mission_e'::uuid, 'client') as preview_e \gset
select is(
  :'preview_e'::jsonb ->> 'before_acceptance', 'false',
  'after acceptance the dispatcher is not told it is free'
);
select is(
  (:'preview_e'::jsonb ->> 'client_amount')::numeric,
  pg_temp.late_fee(:'mission_e'::uuid),
  'the client owes the late-cancellation fee, as before'
);
select ok(
  (:'preview_e'::jsonb ->> 'client_amount')::numeric >= 30,
  'which is at least the configured minimum'
);
select public.dispatcher_close_mission(:'mission_e'::uuid, 'the client phoned: plans changed', 'client') as closed_e \gset
select tests.clear_authentication();

select is(
  (select close_fee from public.missions where id = :'mission_e'::uuid),
  pg_temp.late_fee(:'mission_e'::uuid),
  'and that fee is written on the mission'
);
select is(
  (select payload ->> 'before_acceptance' from public.audit_log
   where action = 'mission_closed_by_dispatcher' and entity_id = :'mission_e'::uuid),
  'false',
  'the audit log says an agent had accepted'
);
select is(
  (select count(*) from public.agent_earnings where mission_id = :'mission_e'::uuid), 0::bigint,
  'the agent had not left, so nothing is paid for a trip that did not happen'
);

-- ---------------------------------------------------------------------
-- Mission F: a week ahead, accepted: the free interval still applies
-- ---------------------------------------------------------------------
select tests.authenticate_as(:'alice_id'::uuid);
insert into public.missions (client_id, service_id, city, mobility, agent_count, duration_hours, scheduled_at)
select :'alice_id'::uuid, id, 'Oradea', 'on_foot', 1, 0.5, :'tuesday_noon'::timestamptz
from public.services where key = 'escort'
returning id as mission_f \gset
update public.missions set status = 'quoted' where id = :'mission_f'::uuid;
select public.create_quote_for_mission(:'mission_f'::uuid);
select tests.clear_authentication();
set local role service_role;
select public.record_payment_event(:'mission_f'::uuid, 'auth', 'pi_free_f_own', '198.00', 'requires_capture');
reset role;
select tests.authenticate_as(:'alice_id'::uuid);
update public.missions set status = 'confirmed' where id = :'mission_f'::uuid;
select tests.authenticate_as(:'dana_id'::uuid);
select public.create_mission_offer(:'mission_f'::uuid, :'bob_id'::uuid) as offer_f \gset
select tests.authenticate_as(:'bob_id'::uuid);
select public.accept_mission_offer(:'offer_f'::uuid);
select tests.authenticate_as(:'dana_id'::uuid);
select public.preview_dispatcher_close(:'mission_f'::uuid, 'client') as preview_f \gset
select public.dispatcher_close_mission(:'mission_f'::uuid, 'the client cancelled next week''s booking', 'client') as closed_f \gset
select tests.clear_authentication();

select is(
  :'preview_f'::jsonb ->> 'free_window', 'true',
  'a week ahead, after acceptance: free because of the time left, as before'
);
select is(
  :'preview_f'::jsonb ->> 'before_acceptance', 'false',
  'not because nobody had accepted'
);
select is(
  (select close_fee from public.missions where id = :'mission_f'::uuid), 0.00,
  'no fee'
);

-- ---------------------------------------------------------------------
-- Mission G: ten minutes ahead, accepted: the fee
-- ---------------------------------------------------------------------
select tests.authenticate_as(:'alice_id'::uuid);
insert into public.missions (client_id, service_id, city, mobility, agent_count, duration_hours, scheduled_at)
select :'alice_id'::uuid, id, 'Oradea', 'on_foot', 1, 0.5, :'in_ten'::timestamptz
from public.services where key = 'escort'
returning id as mission_g \gset
update public.missions set status = 'quoted' where id = :'mission_g'::uuid;
select public.create_quote_for_mission(:'mission_g'::uuid);
select tests.clear_authentication();
set local role service_role;
select public.record_payment_event(:'mission_g'::uuid, 'auth', 'pi_free_g_own', '248.00', 'requires_capture');
reset role;
select tests.authenticate_as(:'alice_id'::uuid);
update public.missions set status = 'confirmed' where id = :'mission_g'::uuid;
select tests.authenticate_as(:'dana_id'::uuid);
select public.create_mission_offer(:'mission_g'::uuid, :'bob_id'::uuid) as offer_g \gset
select tests.authenticate_as(:'bob_id'::uuid);
select public.accept_mission_offer(:'offer_g'::uuid);
select tests.authenticate_as(:'dana_id'::uuid);
select public.dispatcher_close_mission(:'mission_g'::uuid, 'the client did not answer and was not there', 'client') as closed_g \gset
select tests.clear_authentication();

select is(
  (select close_fee from public.missions where id = :'mission_g'::uuid),
  pg_temp.late_fee(:'mission_g'::uuid),
  'ten minutes ahead, after acceptance: the late-cancellation fee, as before'
);

-- ---------------------------------------------------------------------
-- Mission H: closed for our own reasons before anyone accepted
-- ---------------------------------------------------------------------
select tests.authenticate_as(:'alice_id'::uuid);
insert into public.missions (client_id, service_id, city, mobility, agent_count, duration_hours)
select :'alice_id'::uuid, id, 'Oradea', 'on_foot', 1, 0.5
from public.services where key = 'escort'
returning id as mission_h \gset
update public.missions set status = 'quoted' where id = :'mission_h'::uuid;
select public.create_quote_for_mission(:'mission_h'::uuid);
select tests.clear_authentication();
set local role service_role;
select public.record_payment_event(:'mission_h'::uuid, 'auth', 'pi_free_h_own', '248.00', 'requires_capture');
reset role;
select tests.authenticate_as(:'alice_id'::uuid);
update public.missions set status = 'confirmed' where id = :'mission_h'::uuid;
select tests.authenticate_as(:'dana_id'::uuid);
select public.preview_dispatcher_close(:'mission_h'::uuid, 'company') as preview_h \gset
select tests.clear_authentication();

select is(
  (:'preview_h'::jsonb ->> 'client_amount')::numeric, 0::numeric,
  'a mission we cannot honour costs the client nothing, as before'
);
select is(
  :'preview_h'::jsonb ->> 'before_acceptance', 'false',
  'and the new flag is only about a client giving up'
);

-- ---------------------------------------------------------------------
-- Who can call what: unchanged by the replacement
-- ---------------------------------------------------------------------
select is(
  has_function_privilege('authenticated', 'public.dispatcher_close_amounts(uuid, text)', 'execute'), false,
  'the amounts function is still server-only'
);
select is(
  has_function_privilege('authenticated', 'public.cancel_mission_by_client(uuid)', 'execute'), true,
  'a signed-in client can still cancel their own mission'
);

select * from finish();
rollback;
