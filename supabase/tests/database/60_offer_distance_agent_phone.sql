-- About where the meeting place is, on an agent's offer; and the
-- agent's work phone: migration 20261224100001_offer_distance_agent_phone.sql.
begin;

select plan(24);

select tests.create_test_user('alice-near') as alice_id \gset
select tests.create_test_user('dana-near') as dana_id \gset
select tests.create_test_user('bob-near') as bob_id \gset
select tests.create_test_user('carl-near') as carl_id \gset

update public.profiles set role = 'dispatcher' where id = :'dana_id'::uuid;
update public.profiles set role = 'agent' where id in (:'bob_id'::uuid, :'carl_id'::uuid);
update public.profiles set verification_level = 2 where id = :'alice_id'::uuid;
insert into public.agents (id, status, is_available)
values (:'bob_id'::uuid, 'active', true), (:'carl_id'::uuid, 'active', true);

-- ---------------------------------------------------------------------
-- The agent's work phone
-- ---------------------------------------------------------------------
select has_column('public', 'agents', 'work_phone', 'an agent has a place for the number the company calls them on');

select tests.authenticate_as(:'dana_id'::uuid);
select lives_ok(
  format('update public.agents set work_phone = %L where id = %L', '+40700000001', :'bob_id'),
  'a dispatcher writes it'
);
select is(
  (select work_phone from public.agents where id = :'bob_id'::uuid), '+40700000001',
  'and reads it back'
);
select throws_ok(
  format('update public.agents set work_phone = %L where id = %L', '0700 000 001', :'bob_id'),
  '23514', null,
  'only in international form: a number as it is said aloud is refused'
);
select throws_ok(
  format('update public.agents set work_phone = %L where id = %L', '+40 700 000 001', :'bob_id'),
  '23514', null,
  'spaces are refused too: the console tidies the number before it sends it'
);

select tests.authenticate_as(:'bob_id'::uuid);
select is(
  (select work_phone from public.agents where id = :'bob_id'::uuid), '+40700000001',
  'the agent reads their own number'
);
select throws_ok(
  format('update public.agents set work_phone = %L where id = %L', '+40700000009', :'bob_id'),
  'P0001', null,
  'but cannot change it'
);
select throws_ok(
  format('update public.agents set work_phone = null where id = %L', :'bob_id'),
  'P0001', null,
  'nor take it away'
);
select lives_ok(
  format('update public.agents set is_available = false where id = %L', :'bob_id'),
  'what an agent could change before, they still can'
);
update public.agents set is_available = true where id = :'bob_id'::uuid;

select tests.authenticate_as(:'carl_id'::uuid);
select is(
  (select count(*)::integer from public.agents where id = :'bob_id'::uuid), 0,
  'another agent does not see the row, so not the number either'
);
select tests.authenticate_as(:'alice_id'::uuid);
select is(
  (select count(*)::integer from public.agents where id = :'bob_id'::uuid), 0,
  'nor does a client'
);

select tests.clear_authentication();
select is(
  (select array_agg(action order by created_at, action) from public.audit_log
   where entity = 'agents' and entity_id = :'bob_id'::uuid and action like 'agent_work_phone%'),
  array['agent_work_phone_set'],
  'the change is written down once, by what it was'
);
select is(
  (select actor_id from public.audit_log
   where entity = 'agents' and entity_id = :'bob_id'::uuid and action = 'agent_work_phone_set'),
  :'dana_id'::uuid,
  'with who made it'
);
select ok(
  (select payload::text not like '%40700000001%' from public.audit_log
   where entity = 'agents' and entity_id = :'bob_id'::uuid and action = 'agent_work_phone_set'),
  'and without the number itself'
);
select tests.authenticate_as(:'dana_id'::uuid);
update public.agents set work_phone = null where id = :'bob_id'::uuid;
select tests.clear_authentication();
select is(
  (select count(*)::integer from public.audit_log
   where entity = 'agents' and entity_id = :'bob_id'::uuid and action = 'agent_work_phone_cleared'),
  1,
  'taking the number away is written down too'
);

-- ---------------------------------------------------------------------
-- About where the meeting place is, on an offer
-- ---------------------------------------------------------------------
select tests.authenticate_as(:'alice_id'::uuid);
insert into public.missions (client_id, service_id, city, mobility, agent_count, duration_hours, pickup_address, pickup_lat, pickup_lng)
select :'alice_id'::uuid, id, 'Oradea', 'on_foot', 1, 1, 'Strada Apropiată 7 (TEST)', 47.056123, 21.929987 from public.services where key = 'escort'
returning id as m \gset
insert into public.missions (client_id, service_id, city, mobility, agent_count, duration_hours, pickup_address)
select :'alice_id'::uuid, id, 'Oradea', 'on_foot', 1, 1, 'Strada Fără Punct 1 (TEST)' from public.services where key = 'escort'
returning id as m_nopoint \gset
update public.missions set context_threat_known = false where id in (:'m'::uuid, :'m_nopoint'::uuid);
update public.missions set status = 'quoted' where id in (:'m'::uuid, :'m_nopoint'::uuid);
select tests.clear_authentication();
set local role service_role;
select public.record_payment_event(:'m'::uuid, 'auth', 'pi_near_m', '1.00', 'requires_capture');
select public.record_payment_event(:'m_nopoint'::uuid, 'auth', 'pi_near_n', '1.00', 'requires_capture');
reset role;
select tests.authenticate_as(:'alice_id'::uuid);
update public.missions set status = 'confirmed' where id in (:'m'::uuid, :'m_nopoint'::uuid);
select tests.authenticate_as(:'dana_id'::uuid);
select public.create_mission_offer(:'m'::uuid, :'bob_id'::uuid) as offer_id \gset
select public.create_mission_offer(:'m_nopoint'::uuid, :'carl_id'::uuid) as offer_nopoint \gset

select tests.authenticate_as(:'bob_id'::uuid);
select is(
  (select array[pickup_area_lat, pickup_area_lng] from public.agent_mission_briefs where offer_id = :'offer_id'::uuid),
  array[47.06, 21.93]::numeric[],
  'an offer says about where the meeting place is: the point rounded to two decimals'
);
select is(
  (select array[pickup_lat, pickup_lng] from public.agent_mission_briefs where offer_id = :'offer_id'::uuid),
  array[null, null]::numeric[],
  'never the point itself'
);
select is(
  (select pickup_address from public.agent_mission_briefs where offer_id = :'offer_id'::uuid), null,
  'nor the address'
);
select is(
  (select client_full_name from public.agent_mission_briefs where offer_id = :'offer_id'::uuid), null,
  'nor who the client is'
);
select ok(
  (select abs(pickup_area_lat - 47.056123) <= 0.005 and abs(pickup_area_lng - 21.929987) <= 0.005
   from public.agent_mission_briefs where offer_id = :'offer_id'::uuid),
  'the rounded point is within half a cell of the real one, and no closer than the cell allows'
);

select tests.authenticate_as(:'carl_id'::uuid);
select is(
  (select array[pickup_area_lat, pickup_area_lng] from public.agent_mission_briefs where offer_id = :'offer_nopoint'::uuid),
  array[null, null]::numeric[],
  'a mission with no point confirmed on the map gives no area'
);
select is(
  (select count(*)::integer from public.agent_mission_briefs where offer_id = :'offer_id'::uuid), 0,
  'an agent the offer was not sent to sees nothing of it'
);

select tests.authenticate_as(:'bob_id'::uuid);
select public.accept_mission_offer(:'offer_id'::uuid);
select is(
  (select array[pickup_lat, pickup_lng] from public.agent_mission_briefs where offer_id = :'offer_id'::uuid),
  array[47.056123, 21.929987]::numeric[],
  'once accepted, the agent has the point itself, as before'
);
select is(
  (select pickup_address from public.agent_mission_briefs where offer_id = :'offer_id'::uuid),
  'Strada Apropiată 7 (TEST)',
  'and the address'
);

select * from finish();
rollback;
