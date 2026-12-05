-- The agent's brief carries when protection started and how many
-- extensions the client has paid for: migration 20261205100001.
begin;

select plan(9);

select has_column('public', 'agent_mission_briefs', 'started_at', 'the brief says when protection started');
select has_column('public', 'agent_mission_briefs', 'paid_extensions', 'the brief says how many extensions are paid for');

select tests.create_test_user('alice-time') as alice_id \gset
select tests.create_test_user('bob-time') as bob_id \gset
select tests.create_test_user('carl-time') as carl_id \gset
select tests.create_test_user('dana-time') as dana_id \gset

update public.profiles set role = 'dispatcher' where id = :'dana_id'::uuid;
update public.profiles set role = 'agent' where id in (:'bob_id'::uuid, :'carl_id'::uuid);
update public.profiles set verification_level = 2 where id = :'alice_id'::uuid;
insert into public.agents (id, status, is_available) values (:'bob_id'::uuid, 'active', true);
insert into public.agents (id, status, is_available) values (:'carl_id'::uuid, 'active', true);

select
  (date_trunc('week', now() at time zone 'Europe/Bucharest') + interval '1 week 1 day 12 hours')
    at time zone 'Europe/Bucharest' as tuesday_noon
\gset

-- An Escort, 30 minutes, taken by Bob.
select tests.authenticate_as(:'alice_id'::uuid);
insert into public.missions (client_id, service_id, city, mobility, agent_count, duration_hours, scheduled_at)
select :'alice_id'::uuid, id, 'Oradea', 'on_foot', 1, 0.5, :'tuesday_noon'::timestamptz
from public.services where key = 'escort'
returning id as mission_id \gset
update public.missions set status = 'quoted' where id = :'mission_id'::uuid;
select public.create_quote_for_mission(:'mission_id'::uuid);
select tests.clear_authentication();
set local role service_role;
select public.record_payment_event(:'mission_id'::uuid, 'auth', 'pi_fixture_time', '198.00', 'requires_capture');
reset role;
select tests.authenticate_as(:'alice_id'::uuid);
update public.missions set status = 'confirmed' where id = :'mission_id'::uuid;
select tests.authenticate_as(:'dana_id'::uuid);
select public.create_mission_offer(:'mission_id'::uuid, :'bob_id'::uuid) as offer_id \gset
select tests.authenticate_as(:'bob_id'::uuid);
select public.accept_mission_offer(:'offer_id'::uuid);

select is(
  (select array[(started_at is null)::int, paid_extensions]
   from public.agent_mission_briefs where mission_id = :'mission_id'::uuid),
  array[1, 0],
  'before protection starts there is no start time and no extension'
);

update public.missions set status = 'enroute' where id = :'mission_id'::uuid;
update public.missions set status = 'arrived' where id = :'mission_id'::uuid;
select public.start_mission_protection(
  :'mission_id'::uuid,
  (select verification_code from public.missions where id = :'mission_id'::uuid)
);

select isnt(
  (select started_at from public.agent_mission_briefs where mission_id = :'mission_id'::uuid),
  null,
  'once protection starts, the agent sees when it started'
);

-- The client asks for two extensions and pays for one.
select tests.authenticate_as(:'alice_id'::uuid);
select public.request_mission_overage(:'mission_id'::uuid, 0.5);
select public.request_mission_overage(:'mission_id'::uuid, 0.5);
select tests.clear_authentication();
set local role service_role;
select public.record_payment_event(:'mission_id'::uuid, 'overage_auth', 'pi_fixture_time_paid', '99.00', 'requires_capture');
select public.record_payment_event(:'mission_id'::uuid, 'overage_auth', 'pi_fixture_time_unpaid', '99.00', 'processing');
reset role;

select tests.authenticate_as(:'bob_id'::uuid);
select is(
  (select paid_extensions from public.agent_mission_briefs where mission_id = :'mission_id'::uuid),
  1,
  'the agent sees the one extension the client paid for; the one never paid does not count'
);

select is(
  (select count(*) from public.payments where mission_id = :'mission_id'::uuid),
  0::bigint,
  'and still cannot read the payments themselves'
);

select is(
  (select duration_hours from public.agent_mission_briefs where mission_id = :'mission_id'::uuid),
  0.5,
  'the booked time is there as before'
);

-- Another agent sees nothing of this mission.
select tests.authenticate_as(:'carl_id'::uuid);
select is(
  (select count(*) from public.agent_mission_briefs where mission_id = :'mission_id'::uuid),
  0::bigint,
  'an agent who was not offered the mission sees no row for it'
);

-- The dispatcher sees the same figures.
select tests.authenticate_as(:'dana_id'::uuid);
select is(
  (select array[(started_at is not null)::int, paid_extensions]
   from public.agent_mission_briefs where mission_id = :'mission_id'::uuid),
  array[1, 1],
  'the dispatcher sees the start time and the paid extension too'
);
select tests.clear_authentication();

select * from finish();
rollback;
