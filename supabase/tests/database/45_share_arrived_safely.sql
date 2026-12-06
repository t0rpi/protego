-- The mission share link after the mission ends: migration 20261206120001.
begin;

select plan(17);

select tests.create_test_user('alice-arr') as alice_id \gset
select tests.create_test_user('bob-arr') as bob_id \gset
select tests.create_test_user('dana-arr') as dana_id \gset

update public.profiles set role = 'dispatcher' where id = :'dana_id'::uuid;
update public.profiles set role = 'agent' where id = :'bob_id'::uuid;
update public.profiles set verification_level = 2, full_name = 'Alice Arr' where id = :'alice_id'::uuid;
insert into public.agents (id, status, is_available) values (:'bob_id'::uuid, 'active', true);

select
  (date_trunc('week', now() at time zone 'Europe/Bucharest') + interval '1 week 1 day 12 hours')
    at time zone 'Europe/Bucharest' as tuesday_noon
\gset

-- Three escorts taken to the point where protection is active, each with
-- a share link: A ends well, B ends with an incident report, C is
-- cancelled by the dispatcher.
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
update public.missions set status = 'quoted' where id in (:'mission_a'::uuid, :'mission_b'::uuid, :'mission_c'::uuid);
select public.create_quote_for_mission(:'mission_a'::uuid);
select public.create_quote_for_mission(:'mission_b'::uuid);
select public.create_quote_for_mission(:'mission_c'::uuid);
insert into public.mission_share_links (mission_id, created_by) values
  (:'mission_a'::uuid, :'alice_id'::uuid),
  (:'mission_b'::uuid, :'alice_id'::uuid),
  (:'mission_c'::uuid, :'alice_id'::uuid);
select token as token_a from public.mission_share_links where mission_id = :'mission_a'::uuid \gset
select token as token_b from public.mission_share_links where mission_id = :'mission_b'::uuid \gset
select token as token_c from public.mission_share_links where mission_id = :'mission_c'::uuid \gset
select tests.clear_authentication();

set local role service_role;
select public.record_payment_event(:'mission_a'::uuid, 'auth', 'pi_arr_a_own', '198.00', 'requires_capture');
select public.record_payment_event(:'mission_b'::uuid, 'auth', 'pi_arr_b_own', '198.00', 'requires_capture');
select public.record_payment_event(:'mission_c'::uuid, 'auth', 'pi_arr_c_own', '198.00', 'requires_capture');
reset role;
select tests.authenticate_as(:'alice_id'::uuid);
update public.missions set status = 'confirmed' where id in (:'mission_a'::uuid, :'mission_b'::uuid, :'mission_c'::uuid);

-- Mission A: to the end, nothing wrong.
select tests.authenticate_as(:'dana_id'::uuid);
select public.create_mission_offer(:'mission_a'::uuid, :'bob_id'::uuid) as offer_a \gset
select tests.authenticate_as(:'bob_id'::uuid);
select public.accept_mission_offer(:'offer_a'::uuid);
update public.missions set status = 'enroute' where id = :'mission_a'::uuid;
select public.record_mission_location(:'mission_a'::uuid, 47.05, 21.93);
update public.missions set status = 'arrived' where id = :'mission_a'::uuid;
select public.start_mission_protection(
  :'mission_a'::uuid, (select verification_code from public.missions where id = :'mission_a'::uuid)
);

set local role anon;
select set_config('request.jwt.claims', '', true);
select is(
  public.get_shared_mission_status(:'token_a') ->> 'status', 'active',
  'while the mission runs the link shows its status, as before'
);
select isnt(
  public.get_shared_mission_status(:'token_a') ->> 'position', null,
  'with the last position'
);
reset role;

select tests.authenticate_as(:'bob_id'::uuid);
select public.complete_mission(:'mission_a'::uuid, 'done, no incidents');
select tests.clear_authentication();
select completed_at as done_a from public.missions where id = :'mission_a'::uuid \gset

set local role anon;
select set_config('request.jwt.claims', '', true);
select public.get_shared_mission_status(:'token_a') as shared_a \gset
select is(:'shared_a'::jsonb ->> 'status', 'arrived', 'once the mission is done with nothing wrong, the link says arrived');
select is(:'shared_a'::jsonb ->> 'client_name', 'Alice Arr', 'with the client''s name');
select is(
  (:'shared_a'::jsonb ->> 'ended_at')::timestamptz,
  :'done_a'::timestamptz,
  'and when it ended'
);
select is(:'shared_a'::jsonb ? 'position', false, 'no position is given once the mission has ended');
select is(:'shared_a'::jsonb ? 'agent_name', false, 'nor the agent''s name');
reset role;

-- The window passes.
update public.missions set completed_at = now() - interval '13 hours' where id = :'mission_a'::uuid;
set local role anon;
select set_config('request.jwt.claims', '', true);
select is(
  public.get_shared_mission_status(:'token_a') ->> 'status', 'expired',
  'after the window (12 hours) the link reports expired'
);
reset role;
update public.missions set completed_at = now() - interval '2 hours' where id = :'mission_a'::uuid;
update public.platform_settings set value = '1'::jsonb where key = 'share_arrived_hours';
set local role anon;
select set_config('request.jwt.claims', '', true);
select is(
  public.get_shared_mission_status(:'token_a') ->> 'status', 'expired',
  'the window is a setting: at 1 hour, a mission done 2 hours ago has expired'
);
reset role;
update public.platform_settings set value = '12'::jsonb where key = 'share_arrived_hours';
set local role anon;
select set_config('request.jwt.claims', '', true);
select is(
  public.get_shared_mission_status(:'token_a') ->> 'status', 'arrived',
  'and back at 12 hours it shows again'
);
reset role;

-- Mission B: ends, but the agent filed an incident report.
select tests.authenticate_as(:'dana_id'::uuid);
select public.create_mission_offer(:'mission_b'::uuid, :'bob_id'::uuid) as offer_b \gset
select tests.authenticate_as(:'bob_id'::uuid);
select public.accept_mission_offer(:'offer_b'::uuid);
update public.missions set status = 'enroute' where id = :'mission_b'::uuid;
update public.missions set status = 'arrived' where id = :'mission_b'::uuid;
select public.start_mission_protection(
  :'mission_b'::uuid, (select verification_code from public.missions where id = :'mission_b'::uuid)
);
select tests.clear_authentication();
insert into public.incident_reports (mission_id, agent_id, incident_type, severity, description)
values (:'mission_b'::uuid, :'bob_id'::uuid, 'verbal_threat', 'medium', 'A stranger followed us for two streets.');
select tests.authenticate_as(:'bob_id'::uuid);
select public.complete_mission(:'mission_b'::uuid, 'done, one incident reported');

set local role anon;
select set_config('request.jwt.claims', '', true);
select public.get_shared_mission_status(:'token_b') as shared_b \gset
select is(
  :'shared_b'::jsonb ->> 'status', 'ended',
  'a mission that ended with an incident report says ended, not arrived safely'
);
select isnt(:'shared_b'::jsonb ->> 'ended_at', null, 'still with the time it ended');
select is(:'shared_b'::jsonb ? 'position', false, 'and still with no position');
reset role;

-- Mission C: closed by the dispatcher.
select tests.authenticate_as(:'dana_id'::uuid);
select public.dispatcher_close_mission(:'mission_c'::uuid, 'the agent could not get there', 'company');
set local role anon;
select set_config('request.jwt.claims', '', true);
select public.get_shared_mission_status(:'token_c') as shared_c \gset
select is(:'shared_c'::jsonb ->> 'status', 'cancelled', 'a cancelled mission says cancelled');
select is(:'shared_c'::jsonb ? 'client_name', false, 'and nothing else');
select is(
  public.get_shared_mission_status('not-a-real-token') ->> 'status', 'invalid',
  'an unknown token is still invalid'
);
reset role;

select is(
  has_function_privilege('anon', 'public.get_shared_mission_status(text)', 'execute'), true,
  'the link still opens without an account'
);

select * from finish();
rollback;
