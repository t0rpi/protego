-- A round trip on Protect Ride, chosen at booking: migration 20261206110001.
begin;

select plan(33);

-- ---------------------------------------------------------------------
-- The price of the way back
-- ---------------------------------------------------------------------
select is(
  (public.compute_quote('protect_ride', 'Oradea', 1, 0, 3, 'protego_vehicle', false, false, false, 0, 0, false, true) ->> 'total')::numeric,
  128::numeric,
  'a round trip in the city costs the mission plus a following leg: 79 + 49 lei'
);

select results_eq(
  $$
    select (line ->> 'amount')::numeric, line ->> 'zone'
    from jsonb_array_elements(
      public.compute_quote('protect_ride', 'Oradea', 1, 0, 3, 'protego_vehicle', false, false, false, 0, 0, false, true) -> 'lines'
    ) as line
    where line ->> 'label' = 'return_leg'
  $$,
  $$ values (49::numeric, 'city'::text) $$,
  'the way back is a line of its own on the offer, with its zone'
);

select is(
  (public.compute_quote('protect_ride', 'Oradea', 1, 0, 3, 'protego_vehicle', true, false, false, 0, 0, false, true) ->> 'total')::numeric,
  148::numeric,
  'at night only the mission price changes: 99 + 49'
);

select is(
  (public.compute_quote('protect_ride', 'Oradea', 1, 0, 20, 'protego_vehicle', false, false, false, 0, 0, false, true) ->> 'total')::numeric,
  208::numeric,
  'in the metropolitan zone both figures are the zone''s own: 129 + 79'
);

select is(
  (public.compute_quote('protect_ride', 'Oradea', 1, 0, 3, 'protego_vehicle', false, false, false, 30, 0, true, true) ->> 'total')::numeric,
  193::numeric,
  'with 30 minutes of waiting and a stop on the way: 79 + 49 + 50 + 15'
);

select is(
  (public.compute_quote('protect_ride', 'Oradea', 1, 0, 3, 'protego_vehicle', false, false, false, 0, 0, false, true) ->> 'labor_component')::numeric,
  105.79,
  'the agent''s share is taken from the whole mission, way back included (128 lei net of VAT)'
);

select is(
  (public.compute_quote('protect_ride', 'Oradea', 1, 0, 3, 'protego_vehicle', false, false, false, 0, 0, false, false) ->> 'total')::numeric,
  79::numeric,
  'without the way back the price is the mission price'
);

select is(
  (public.compute_quote('protect_ride', 'Oradea', 1, 0, 3, 'protego_vehicle', false, false, false, 0, 0, true) ->> 'total')::numeric,
  94::numeric,
  'calls that stop at the route-stop argument still work'
);

select is(
  (public.compute_quote('hourly', 'Oradea', 1, 2, null, 'on_foot', false, false, false, 0, 0, false, true) ->> 'total')::numeric,
  338.80,
  'a round trip does not exist for hourly protection'
);

select is(
  (public.compute_quote('escort', 'Oradea', 1, 0.5, null, 'on_foot', false, false, false, 0, 0, false, true) ->> 'total')::numeric,
  99::numeric,
  'nor for an escort'
);

select is(
  (select count(*)::int from pg_proc where pronamespace = 'public'::regnamespace and proname = 'compute_quote'),
  1,
  'there is one compute_quote(), so no call is ambiguous'
);

-- ---------------------------------------------------------------------
-- People and dates
-- ---------------------------------------------------------------------
select tests.create_test_user('alice-trip') as alice_id \gset
select tests.create_test_user('bob-trip') as bob_id \gset
select tests.create_test_user('carl-trip') as carl_id \gset
select tests.create_test_user('dana-trip') as dana_id \gset

update public.profiles set role = 'dispatcher' where id = :'dana_id'::uuid;
update public.profiles set role = 'agent' where id in (:'bob_id'::uuid, :'carl_id'::uuid);
update public.profiles set verification_level = 2 where id = :'alice_id'::uuid;
insert into public.agents (id, status, is_available)
values (:'bob_id'::uuid, 'active', true), (:'carl_id'::uuid, 'active', true);

select
  (date_trunc('week', now() at time zone 'Europe/Bucharest') + interval '1 week 1 day 12 hours')
    at time zone 'Europe/Bucharest' as tuesday_noon
\gset

-- ---------------------------------------------------------------------
-- Mission R: booked as a round trip with 20 minutes at the destination
-- ---------------------------------------------------------------------
select tests.authenticate_as(:'alice_id'::uuid);
insert into public.missions (client_id, service_id, city, mobility, agent_count, distance_km, scheduled_at)
select :'alice_id'::uuid, id, 'Oradea', 'protego_vehicle', 1, 4.2, :'tuesday_noon'::timestamptz
from public.services where key = 'protect_ride'
returning id as mission_r \gset

select lives_ok(
  format(
    'update public.missions set round_trip_requested = true, wait_at_destination_minutes = 20 where id = %L',
    :'mission_r'::text
  ),
  'the client can ask for the way back while booking'
);
select throws_ok(
  format('update public.missions set return_started_at = now() where id = %L', :'mission_r'::text),
  '42501',
  null,
  'but cannot write the moment the agent set off back'
);

update public.missions set status = 'quoted' where id = :'mission_r'::uuid;
select public.create_quote_for_mission(:'mission_r'::uuid);
select tests.clear_authentication();

select is(
  (select total_estimate from public.quotes where mission_id = :'mission_r'::uuid and kind = 'initial'),
  158.00,
  'the stored offer: 79 + 49 for the way back + 30 for 15 billable minutes of waiting'
);
select is(
  (select hold_amount from public.quotes where mission_id = :'mission_r'::uuid and kind = 'initial'),
  158.00,
  'and that is what is held on the card: a round trip has no spare interval'
);

set local role service_role;
select public.record_payment_event(:'mission_r'::uuid, 'auth', 'pi_trip_r_own', '158.00', 'requires_capture');
reset role;
select tests.authenticate_as(:'alice_id'::uuid);
update public.missions set status = 'confirmed' where id = :'mission_r'::uuid;
select tests.authenticate_as(:'dana_id'::uuid);
select public.create_mission_offer(:'mission_r'::uuid, :'bob_id'::uuid) as offer_r \gset

select results_eq(
  format(
    'select round_trip_requested, return_started_at is null from public.agent_mission_briefs where offer_id = %L',
    :'offer_r'::text
  ),
  $$ values (true, true) $$,
  'the dispatcher sees it is a round trip, not yet on the way back'
);

select tests.authenticate_as(:'bob_id'::uuid);
select results_eq(
  format(
    'select round_trip_requested, pickup_address from public.agent_mission_briefs where offer_id = %L',
    :'offer_r'::text
  ),
  $$ values (true, null::text) $$,
  'the agent sees the round trip already on the offer, while the address stays hidden'
);
select throws_ok(
  format('select public.start_mission_return(%L)', :'mission_r'::text),
  'P0001',
  null,
  'an agent who has not accepted the mission cannot start the way back'
);

select public.accept_mission_offer(:'offer_r'::uuid);
select throws_ok(
  format('update public.missions set round_trip_requested = false where id = %L', :'mission_r'::text),
  null,
  null,
  'the assigned agent cannot take the way back out of the booking'
);
select throws_ok(
  format('select public.start_mission_return(%L)', :'mission_r'::text),
  'P0001',
  null,
  'the way back cannot start before protection does'
);

update public.missions set status = 'enroute' where id = :'mission_r'::uuid;
update public.missions set status = 'arrived' where id = :'mission_r'::uuid;
select public.start_mission_protection(
  :'mission_r'::uuid,
  (select verification_code from public.missions where id = :'mission_r'::uuid)
);

select tests.authenticate_as(:'alice_id'::uuid);
select throws_ok(
  format('select public.start_mission_return(%L)', :'mission_r'::text),
  'P0001',
  null,
  'the client cannot start the way back'
);
select tests.authenticate_as(:'carl_id'::uuid);
select throws_ok(
  format('select public.start_mission_return(%L)', :'mission_r'::text),
  'P0001',
  null,
  'nor can another agent'
);

select tests.authenticate_as(:'bob_id'::uuid);
select public.start_mission_return(:'mission_r'::uuid) as return_first \gset
select isnt(:'return_first'::timestamptz, null, 'the assigned agent starts the way back and gets the moment');
select is(
  public.start_mission_return(:'mission_r'::uuid),
  :'return_first'::timestamptz,
  'pressing it again keeps the first moment'
);
select results_eq(
  format('select return_started_at from public.agent_mission_briefs where offer_id = %L', :'offer_r'::text),
  format('select %L::timestamptz', :'return_first'::text),
  'the brief shows it'
);
select is(
  (select status::text from public.missions where id = :'mission_r'::uuid),
  'active',
  'the mission stays active on the way back'
);

select tests.authenticate_as(:'alice_id'::uuid);
select is(
  (select return_started_at from public.missions where id = :'mission_r'::uuid),
  :'return_first'::timestamptz,
  'the client can read that the agent has set off back'
);

-- The end: Protect Ride is charged as quoted, way back included.
select tests.authenticate_as(:'bob_id'::uuid);
select public.complete_mission(:'mission_r'::uuid, 'Round trip done, client brought back to the pickup address.');
select tests.clear_authentication();

select is(
  (select total_estimate from public.quotes where mission_id = :'mission_r'::uuid and kind = 'final'),
  158.00,
  'the final price is the offer: 158 lei'
);
select is(
  (select amount from public.agent_earnings where mission_id = :'mission_r'::uuid),
  71.82,
  'the agent is paid 55% of the whole mission net of VAT: 71.82 lei'
);

-- ---------------------------------------------------------------------
-- Mission S: an ordinary mission has no way back to start
-- ---------------------------------------------------------------------
select tests.authenticate_as(:'alice_id'::uuid);
insert into public.missions (client_id, service_id, city, mobility, agent_count, distance_km, scheduled_at)
select :'alice_id'::uuid, id, 'Oradea', 'protego_vehicle', 1, 4.2, :'tuesday_noon'::timestamptz
from public.services where key = 'protect_ride'
returning id as mission_s \gset
update public.missions set status = 'quoted' where id = :'mission_s'::uuid;
select public.create_quote_for_mission(:'mission_s'::uuid);
select tests.clear_authentication();
select is(
  (select total_estimate from public.quotes where mission_id = :'mission_s'::uuid and kind = 'initial'),
  79.00,
  'a booking without the way back costs what it did'
);
set local role service_role;
select public.record_payment_event(:'mission_s'::uuid, 'auth', 'pi_trip_s_own', '79.00', 'requires_capture');
reset role;
select tests.authenticate_as(:'alice_id'::uuid);
update public.missions set status = 'confirmed' where id = :'mission_s'::uuid;
select tests.authenticate_as(:'dana_id'::uuid);
select public.create_mission_offer(:'mission_s'::uuid, :'bob_id'::uuid) as offer_s \gset
select tests.authenticate_as(:'bob_id'::uuid);
select public.accept_mission_offer(:'offer_s'::uuid);
update public.missions set status = 'enroute' where id = :'mission_s'::uuid;
update public.missions set status = 'arrived' where id = :'mission_s'::uuid;
select public.start_mission_protection(
  :'mission_s'::uuid,
  (select verification_code from public.missions where id = :'mission_s'::uuid)
);
select throws_ok(
  format('select public.start_mission_return(%L)', :'mission_s'::text),
  'P0001',
  null,
  'a mission that is not a round trip has no way back to start'
);
select tests.clear_authentication();

-- ---------------------------------------------------------------------
-- Who can call it
-- ---------------------------------------------------------------------
select is(
  has_function_privilege('anon', 'public.start_mission_return(uuid)', 'execute'), false,
  'the way back cannot be started without an account'
);
select is(
  has_column_privilege('authenticated', 'public.missions', 'return_started_at', 'update'), false,
  'nobody signed in can write the moment directly'
);

select * from finish();
rollback;
