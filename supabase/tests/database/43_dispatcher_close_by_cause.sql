-- A mission closed by a dispatcher: who pays follows why it was closed.
-- Migration 20261206100001.
begin;

select plan(50);

-- ---------------------------------------------------------------------
-- People and dates
-- ---------------------------------------------------------------------
select tests.create_test_user('alice-cause') as alice_id \gset
select tests.create_test_user('erin-cause') as erin_id \gset
select tests.create_test_user('bob-cause') as bob_id \gset
select tests.create_test_user('dana-cause') as dana_id \gset

update public.profiles set role = 'dispatcher' where id = :'dana_id'::uuid;
update public.profiles set role = 'agent' where id = :'bob_id'::uuid;
update public.profiles set verification_level = 2 where id in (:'alice_id'::uuid, :'erin_id'::uuid);
insert into public.agents (id, status, is_available) values (:'bob_id'::uuid, 'active', true);

-- A Tuesday at noon, next week: day rate, and far enough ahead for the
-- free-cancellation window to matter.
select
  (date_trunc('week', now() at time zone 'Europe/Bucharest') + interval '1 week 1 day 12 hours')
    at time zone 'Europe/Bucharest' as tuesday_noon
\gset

select tests.authenticate_as(:'dana_id'::uuid);
select public.missions_awaiting_charge() as awaiting_before \gset
select tests.clear_authentication();

-- ---------------------------------------------------------------------
-- Mission N: the agent arrived, the client did not show up
-- ---------------------------------------------------------------------
select tests.authenticate_as(:'alice_id'::uuid);
insert into public.missions (client_id, service_id, city, mobility, agent_count, duration_hours, scheduled_at)
select :'alice_id'::uuid, id, 'Oradea', 'on_foot', 1, 0.5, :'tuesday_noon'::timestamptz
from public.services where key = 'escort'
returning id as mission_n \gset
update public.missions set status = 'quoted' where id = :'mission_n'::uuid;
select public.create_quote_for_mission(:'mission_n'::uuid);
select tests.clear_authentication();
set local role service_role;
select public.record_payment_event(:'mission_n'::uuid, 'auth', 'pi_cause_n_own', '198.00', 'requires_capture');
reset role;
select tests.authenticate_as(:'alice_id'::uuid);
update public.missions set status = 'confirmed' where id = :'mission_n'::uuid;
select tests.authenticate_as(:'dana_id'::uuid);
select public.create_mission_offer(:'mission_n'::uuid, :'bob_id'::uuid) as offer_n \gset
select tests.authenticate_as(:'bob_id'::uuid);
select public.accept_mission_offer(:'offer_n'::uuid);
update public.missions set status = 'enroute' where id = :'mission_n'::uuid;
update public.missions set status = 'arrived' where id = :'mission_n'::uuid;

-- Who may ask what it would cost.
select throws_ok(
  format('select public.preview_dispatcher_close(%L, %L)', :'mission_n'::text, 'client'),
  'P0001',
  null,
  'an agent cannot ask what closing a mission would cost'
);
select tests.authenticate_as(:'alice_id'::uuid);
select throws_ok(
  format('select public.preview_dispatcher_close(%L, %L)', :'mission_n'::text, 'client'),
  'P0001',
  null,
  'nor can the client'
);
select throws_ok(
  format('select public.dispatcher_close_amounts(%L, %L)', :'mission_n'::text, 'client'),
  '42501',
  null,
  'the function that holds the rule cannot be called by anyone signed in'
);

select tests.authenticate_as(:'dana_id'::uuid);
select public.preview_dispatcher_close(:'mission_n'::uuid, 'client') as preview_n_client \gset
select public.preview_dispatcher_close(:'mission_n'::uuid, 'company') as preview_n_company \gset

select is(
  (:'preview_n_client'::jsonb ->> 'client_amount')::numeric, 30.00,
  'client did not show up on a 99 lei Escort: the late-cancellation fee, 30 lei (30% is under the minimum)'
);
select is(
  (:'preview_n_client'::jsonb ->> 'agent_amount')::numeric, 13.64,
  'the agent who drove there gets the usual share of the fee net of VAT: 13.64 lei'
);
select is(:'preview_n_client'::jsonb ->> 'from_status', 'arrived', 'the preview says where the mission stands');
select is(:'preview_n_client'::jsonb ? 'agent_id', false, 'and does not hand out the agent''s id');
select is(
  (:'preview_n_company'::jsonb ->> 'client_amount')::numeric, 0::numeric,
  'when the cause is ours, the client pays nothing'
);
select is(
  :'preview_n_company'::jsonb ->> 'agent_amount', null,
  'and before protection starts the agent is not paid'
);
select throws_ok(
  format('select public.preview_dispatcher_close(%L, %L)', :'mission_n'::text, 'weather'),
  'P0001',
  null,
  'a cause outside the list is refused'
);
select is(
  (select status::text from public.missions where id = :'mission_n'::uuid),
  'arrived',
  'asking changes nothing'
);

-- Nobody writes the fee by hand.
select throws_ok(
  format('update public.missions set close_fee = 0 where id = %L', :'mission_n'::text),
  '42501',
  null,
  'a dispatcher cannot write the fee directly'
);
select tests.authenticate_as(:'alice_id'::uuid);
select throws_ok(
  format('update public.missions set close_cause = %L where id = %L', 'company', :'mission_n'::text),
  '42501',
  null,
  'nor can the client rewrite the cause'
);

select tests.authenticate_as(:'dana_id'::uuid);
select public.dispatcher_close_mission(
  :'mission_n'::uuid, 'the client was not there and did not answer three calls', 'client'
) as closed_n \gset

select is(
  (select status::text from public.missions where id = :'mission_n'::uuid),
  'cancelled_dispatcher',
  'the mission is closed'
);
select is(
  (select close_cause from public.missions where id = :'mission_n'::uuid), 'client',
  'with the cause on it'
);
select is(
  (select close_fee from public.missions where id = :'mission_n'::uuid), 30.00,
  'and what the client owes'
);
select is((:'closed_n'::jsonb ->> 'client_amount')::numeric, 30.00, 'the answer carries the same fee');
select is(
  public.missions_awaiting_charge(), :'awaiting_before'::integer + 1,
  'until the fee is charged, the mission counts as awaiting a charge'
);

select tests.authenticate_as(:'alice_id'::uuid);
select is(
  (select close_fee from public.missions where id = :'mission_n'::uuid), 30.00,
  'the client can read what they owe'
);
select tests.authenticate_as(:'erin_id'::uuid);
select is(
  (select count(*) from public.missions where id = :'mission_n'::uuid), 0::bigint,
  'another client sees nothing of it'
);
select tests.clear_authentication();

select is(
  (select amount from public.agent_earnings where mission_id = :'mission_n'::uuid and agent_id = :'bob_id'::uuid),
  13.64,
  'the agent''s pay for the trip is written'
);
select is(
  (select payload ->> 'cause' from public.audit_log
   where action = 'mission_closed_by_dispatcher' and entity_id = :'mission_n'::uuid),
  'client',
  'the cause is in the audit log'
);
select is(
  (select (payload ->> 'client_amount')::numeric from public.audit_log
   where action = 'mission_closed_by_dispatcher' and entity_id = :'mission_n'::uuid),
  30.00,
  'with the fee'
);

-- The edge function charges the fee from the hold; the webhook records it.
set local role service_role;
select public.record_payment_event(:'mission_n'::uuid, 'capture', 'pi_cause_n_own', '30.00', 'succeeded');
reset role;
select tests.authenticate_as(:'dana_id'::uuid);
select is(
  public.missions_awaiting_charge(), :'awaiting_before'::integer,
  'once the fee is charged, nothing is awaiting'
);

-- ---------------------------------------------------------------------
-- Mission F: client gives up a week ahead, the agent has not left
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
select public.record_payment_event(:'mission_f'::uuid, 'auth', 'pi_cause_f_own', '198.00', 'requires_capture');
reset role;
select tests.authenticate_as(:'alice_id'::uuid);
update public.missions set status = 'confirmed' where id = :'mission_f'::uuid;
select tests.authenticate_as(:'dana_id'::uuid);
select public.create_mission_offer(:'mission_f'::uuid, :'bob_id'::uuid) as offer_f \gset
select tests.authenticate_as(:'bob_id'::uuid);
select public.accept_mission_offer(:'offer_f'::uuid);
select tests.authenticate_as(:'dana_id'::uuid);
select public.dispatcher_close_mission(:'mission_f'::uuid, 'the client phoned to cancel next week''s booking', 'client') as closed_f \gset
select tests.clear_authentication();

select is(
  (select close_fee from public.missions where id = :'mission_f'::uuid), 0.00,
  'inside the free-cancellation window, with the agent not yet on the way: no fee'
);
select is(
  (select close_cause from public.missions where id = :'mission_f'::uuid), 'client',
  'the cause is still recorded as the client''s'
);
select is(
  (select count(*) from public.agent_earnings where mission_id = :'mission_f'::uuid), 0::bigint,
  'and no pay is written'
);
select is(
  (select payload ->> 'free_window' from public.audit_log
   where action = 'mission_closed_by_dispatcher' and entity_id = :'mission_f'::uuid),
  'true',
  'the audit log says the free window applied'
);

-- ---------------------------------------------------------------------
-- Mission E: same booking a week ahead, but the agent is on the way
-- ---------------------------------------------------------------------
select tests.authenticate_as(:'alice_id'::uuid);
insert into public.missions (client_id, service_id, city, mobility, agent_count, duration_hours, scheduled_at)
select :'alice_id'::uuid, id, 'Oradea', 'on_foot', 1, 2, :'tuesday_noon'::timestamptz
from public.services where key = 'hourly'
returning id as mission_e \gset
update public.missions set status = 'quoted' where id = :'mission_e'::uuid;
select public.create_quote_for_mission(:'mission_e'::uuid);
select tests.clear_authentication();
set local role service_role;
select public.record_payment_event(:'mission_e'::uuid, 'auth', 'pi_cause_e_own', '496.10', 'requires_capture');
reset role;
select tests.authenticate_as(:'alice_id'::uuid);
update public.missions set status = 'confirmed' where id = :'mission_e'::uuid;
select tests.authenticate_as(:'dana_id'::uuid);
select public.create_mission_offer(:'mission_e'::uuid, :'bob_id'::uuid) as offer_e \gset
select tests.authenticate_as(:'bob_id'::uuid);
select public.accept_mission_offer(:'offer_e'::uuid);
update public.missions set status = 'enroute' where id = :'mission_e'::uuid;
select tests.authenticate_as(:'dana_id'::uuid);
select public.dispatcher_close_mission(:'mission_e'::uuid, 'the client wrote that they no longer need us', 'client') as closed_e \gset
select tests.clear_authentication();

select is(
  (select total_estimate from public.quotes where mission_id = :'mission_e'::uuid and kind = 'initial'),
  338.80,
  'two hours of Hourly Protection by day: 338.80 lei'
);
select is(
  (select close_fee from public.missions where id = :'mission_e'::uuid), 101.64,
  'once the agent is on the way the fee applies whatever the date: 30% of 338.80 = 101.64 lei'
);
select is(
  (select amount from public.agent_earnings where mission_id = :'mission_e'::uuid), 46.20,
  'the agent gets 55% of the fee net of VAT: 46.20 lei'
);

-- ---------------------------------------------------------------------
-- Missions W, X and Y: a booking for "now". Before an agent accepts,
-- the client cancels for free (20261206130001); after, the dispatcher
-- closing it for the client charges the late-cancellation fee
-- ---------------------------------------------------------------------
select tests.authenticate_as(:'alice_id'::uuid);
insert into public.missions (client_id, service_id, city, mobility, agent_count, duration_hours)
select :'alice_id'::uuid, id, 'Oradea', 'on_foot', 1, 0.5
from public.services where key = 'escort'
returning id as mission_w \gset
update public.missions set status = 'quoted' where id = :'mission_w'::uuid;
select public.create_quote_for_mission(:'mission_w'::uuid);
insert into public.missions (client_id, service_id, city, mobility, agent_count, duration_hours)
select :'alice_id'::uuid, id, 'Oradea', 'on_foot', 1, 0.5
from public.services where key = 'escort'
returning id as mission_x \gset
update public.missions set status = 'quoted' where id = :'mission_x'::uuid;
select public.create_quote_for_mission(:'mission_x'::uuid);
select tests.clear_authentication();
set local role service_role;
select public.record_payment_event(:'mission_w'::uuid, 'auth', 'pi_cause_w_own', '248.00', 'requires_capture');
select public.record_payment_event(:'mission_x'::uuid, 'auth', 'pi_cause_x_own', '248.00', 'requires_capture');
reset role;
select tests.authenticate_as(:'alice_id'::uuid);
update public.missions set status = 'confirmed' where id in (:'mission_w'::uuid, :'mission_x'::uuid);
select public.cancel_mission_by_client(:'mission_x'::uuid) as client_own_fee \gset

select tests.authenticate_as(:'dana_id'::uuid);
select public.create_mission_offer(:'mission_w'::uuid, :'bob_id'::uuid) as offer_w \gset
select tests.authenticate_as(:'bob_id'::uuid);
select public.accept_mission_offer(:'offer_w'::uuid);
select tests.authenticate_as(:'dana_id'::uuid);
select public.dispatcher_close_mission(:'mission_w'::uuid, 'the client phoned: plans changed') as closed_w_default \gset
select tests.clear_authentication();

select is(
  (select close_cause from public.missions where id = :'mission_w'::uuid), 'company',
  'a call without the cause, as the function already deployed makes it, means the cause is ours'
);
select is(
  (select close_fee from public.missions where id = :'mission_w'::uuid), 0.00,
  'and the client pays nothing'
);

-- The same booking again, this time closed as the client's doing.
select tests.authenticate_as(:'alice_id'::uuid);
insert into public.missions (client_id, service_id, city, mobility, agent_count, duration_hours)
select :'alice_id'::uuid, id, 'Oradea', 'on_foot', 1, 0.5
from public.services where key = 'escort'
returning id as mission_y \gset
update public.missions set status = 'quoted' where id = :'mission_y'::uuid;
select public.create_quote_for_mission(:'mission_y'::uuid);
select tests.clear_authentication();
set local role service_role;
select public.record_payment_event(:'mission_y'::uuid, 'auth', 'pi_cause_y_own', '248.00', 'requires_capture');
reset role;
select tests.authenticate_as(:'alice_id'::uuid);
update public.missions set status = 'confirmed' where id = :'mission_y'::uuid;
select tests.authenticate_as(:'dana_id'::uuid);
select public.create_mission_offer(:'mission_y'::uuid, :'bob_id'::uuid) as offer_y \gset
select tests.authenticate_as(:'bob_id'::uuid);
select public.accept_mission_offer(:'offer_y'::uuid);
select tests.authenticate_as(:'dana_id'::uuid);
select public.dispatcher_close_mission(:'mission_y'::uuid, 'the client phoned: plans changed', 'client') as closed_y \gset
select tests.clear_authentication();

select is(
  :'client_own_fee'::numeric, 0::numeric,
  'a booking for now cancelled by the client before any agent accepted costs nothing'
);
select is(
  (select close_fee from public.missions where id = :'mission_y'::uuid),
  (select round(greatest(q.total_estimate * pc.cancellation_fee_pct, pc.cancellation_fee_minimum), 2)
   from public.quotes q
   join public.missions m on m.id = q.mission_id
   join public.pricing_config pc on pc.service_id = m.service_id and pc.city = m.city
   where q.mission_id = :'mission_y'::uuid and q.kind = 'initial'),
  'once an agent has accepted, the dispatcher closing it for the client charges the late-cancellation fee'
);
select is(
  (select count(*) from public.agent_earnings where mission_id = :'mission_y'::uuid), 0::bigint,
  'the agent had not left: nothing is paid for a trip that did not happen'
);

-- ---------------------------------------------------------------------
-- Mission K: protection is active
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
select public.record_payment_event(:'mission_k'::uuid, 'auth', 'pi_cause_k_own', '198.00', 'requires_capture');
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
  format('select public.preview_dispatcher_close(%L, %L)', :'mission_k'::text, 'client'),
  'P0001',
  null,
  'once protection has started there is no fee to preview: the mission is ended, not closed'
);
select throws_ok(
  format(
    'select public.dispatcher_close_mission(%L, %L, %L)',
    :'mission_k'::text, 'the client asked to stop', 'client'
  ),
  'P0001',
  null,
  'and it cannot be closed as the client''s doing'
);
select is(
  (select status::text from public.missions where id = :'mission_k'::uuid),
  'active',
  'the refusal leaves the mission running'
);
select is(
  (public.preview_dispatcher_close(:'mission_k'::uuid, 'company') ->> 'agent_amount')::numeric, 45.00,
  'closed for a cause of ours, the agent is paid the interval started: 45 lei'
);
select public.dispatcher_close_mission(:'mission_k'::uuid, 'the agent felt ill and had to stop', 'company') as closed_k \gset
select tests.clear_authentication();

select is(
  (select close_cause from public.missions where id = :'mission_k'::uuid), 'company',
  'closed with the cause on our side'
);
select is(
  (select close_fee from public.missions where id = :'mission_k'::uuid), 0.00,
  'the client pays nothing'
);
select is(
  (select amount from public.agent_earnings where mission_id = :'mission_k'::uuid), 45.00,
  'the agent''s pay is what the preview said'
);

-- ---------------------------------------------------------------------
-- A closed mission, a mission that never existed
-- ---------------------------------------------------------------------
select tests.authenticate_as(:'dana_id'::uuid);
select throws_ok(
  format('select public.preview_dispatcher_close(%L, %L)', :'mission_k'::text, 'company'),
  'P0001',
  null,
  'a mission already closed has nothing to preview'
);
select throws_ok(
  format(
    'select public.dispatcher_close_mission(%L, %L, %L)',
    :'mission_n'::text, 'trying to add a fee afterwards', 'client'
  ),
  'P0001',
  null,
  'and cannot be closed a second time with another cause'
);
select throws_ok(
  format('select public.preview_dispatcher_close(%L, %L)', gen_random_uuid()::text, 'company'),
  'P0001',
  null,
  'an unknown mission is refused'
);
select tests.clear_authentication();

-- ---------------------------------------------------------------------
-- Who can call what
-- ---------------------------------------------------------------------
select is(
  has_function_privilege('anon', 'public.preview_dispatcher_close(uuid, text)', 'execute'), false,
  'the preview cannot be called without an account'
);
select is(
  has_function_privilege('anon', 'public.dispatcher_close_mission(uuid, text, text)', 'execute'), false,
  'nor can the close'
);
select is(
  has_function_privilege('authenticated', 'public.dispatcher_close_amounts(uuid, text)', 'execute'), false,
  'the rule itself is for the server only'
);
select is(
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'dispatcher_close_mission'),
  1::bigint,
  'one dispatcher_close_mission, so a call without the cause is not ambiguous'
);

select * from finish();
rollback;
