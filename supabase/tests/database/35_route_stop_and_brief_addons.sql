-- A stop on the way for Protect Ride, and the paid add-ons shown to the
-- agent: migration 20261204150001.
begin;

select plan(17);

-- ---------------------------------------------------------------------
-- The price of a stop
-- ---------------------------------------------------------------------
select is(
  (public.compute_quote('protect_ride', 'Oradea', 1, 0, 3, 'protego_vehicle', false, false, false, 0, 0, true) ->> 'total')::numeric,
  94::numeric,
  'a city mission with one stop on the way costs 79 + 15 lei'
);

select is(
  (
    select (line ->> 'amount')::numeric
    from jsonb_array_elements(
      public.compute_quote('protect_ride', 'Oradea', 1, 0, 3, 'protego_vehicle', false, false, false, 0, 0, true) -> 'lines'
    ) as line
    where line ->> 'label' = 'route_stop'
  ),
  15::numeric,
  'the stop is a line of its own on the offer'
);

select is(
  (public.compute_quote('protect_ride', 'Oradea', 1, 0, 3, 'protego_vehicle', true, false, false, 0, 0, true) ->> 'total')::numeric,
  114::numeric,
  'at night the stop costs the same; only the mission price changes (99 + 15)'
);

select is(
  (public.compute_quote('protect_ride', 'Oradea', 1, 0, 3, 'protego_vehicle', false, false, false, 0, 0, false) ->> 'total')::numeric,
  79::numeric,
  'without a stop the price is the mission price'
);

select is(
  (public.compute_quote('protect_ride', 'Oradea', 1, 0, 3, 'protego_vehicle') ->> 'total')::numeric,
  79::numeric,
  'older calls that do not pass the stop at all still work'
);

select is(
  (public.compute_quote('hourly', 'Oradea', 1, 2, null, 'on_foot', false, false, false, 0, 0, true) ->> 'total')::numeric,
  338.80,
  'the stop does not exist for hourly protection'
);

select is(
  (select count(*)::int from pg_proc where pronamespace = 'public'::regnamespace and proname = 'compute_quote'),
  1,
  'there is one compute_quote(), so no call is ambiguous'
);

-- A city where the option is not offered simply ignores the request.
update public.pricing_config pc set route_stop_fee = null
from public.services s
where s.id = pc.service_id and s.key = 'protect_ride' and pc.city = 'Oradea';

select is(
  (public.compute_quote('protect_ride', 'Oradea', 1, 0, 3, 'protego_vehicle', false, false, false, 0, 0, true) ->> 'total')::numeric,
  79::numeric,
  'with no price configured for it, a requested stop adds nothing'
);

update public.pricing_config pc set route_stop_fee = 15
from public.services s
where s.id = pc.service_id and s.key = 'protect_ride' and pc.city = 'Oradea';

-- ---------------------------------------------------------------------
-- A booking with all three add-ons, and what the agent is told
-- ---------------------------------------------------------------------
select tests.create_test_user('alice-stop') as alice_id \gset
select tests.create_test_user('bob-stop') as bob_id \gset
select tests.create_test_user('carl-stop') as carl_id \gset
select tests.create_test_user('dana-stop') as dana_id \gset

update public.profiles set role = 'dispatcher' where id = :'dana_id'::uuid;
update public.profiles set role = 'agent' where id in (:'bob_id'::uuid, :'carl_id'::uuid);
update public.profiles set verification_level = 2 where id = :'alice_id'::uuid;
insert into public.agents (id, status, is_available)
values (:'bob_id'::uuid, 'active', true), (:'carl_id'::uuid, 'active', true);

select
  (date_trunc('week', now() at time zone 'Europe/Bucharest') + interval '1 week 1 day 12 hours')
    at time zone 'Europe/Bucharest' as tuesday_noon
\gset

select tests.authenticate_as(:'alice_id'::uuid);
insert into public.missions (client_id, service_id, city, mobility, agent_count, distance_km, scheduled_at)
select :'alice_id'::uuid, id, 'Oradea', 'protego_vehicle', 1, 4.2, :'tuesday_noon'::timestamptz
from public.services where key = 'protect_ride'
returning id as mission_s \gset

select lives_ok(
  format(
    'update public.missions set wait_at_destination_minutes = 15, accompany_inside_minutes = 15, route_stop_requested = true where id = %L',
    :'mission_s'::text
  ),
  'the client can ask for a stop on the way while booking'
);

update public.missions set status = 'quoted' where id = :'mission_s'::uuid;
select public.create_quote_for_mission(:'mission_s'::uuid);
select tests.clear_authentication();

select is(
  (select total_estimate from public.quotes where mission_id = :'mission_s'::uuid and kind = 'initial'),
  144.00,
  'the stored offer adds the three add-ons to the mission price: 79 + 20 + 30 + 15'
);

set local role service_role;
select public.record_payment_event(:'mission_s'::uuid, 'auth', 'pi_fixture_stop_s', '1.00', 'requires_capture');
reset role;
select tests.authenticate_as(:'alice_id'::uuid);
update public.missions set status = 'confirmed' where id = :'mission_s'::uuid;
select tests.authenticate_as(:'dana_id'::uuid);
select public.create_mission_offer(:'mission_s'::uuid, :'bob_id'::uuid) as offer_s \gset

select results_eq(
  format(
    'select wait_at_destination_minutes, accompany_inside_minutes, route_stop_requested from public.agent_mission_briefs where offer_id = %L',
    :'offer_s'::text
  ),
  $$ values (15, 15, true) $$,
  'the dispatcher sees what was bought'
);

select tests.authenticate_as(:'bob_id'::uuid);

select results_eq(
  format(
    'select wait_at_destination_minutes, accompany_inside_minutes, route_stop_requested, pickup_address from public.agent_mission_briefs where offer_id = %L',
    :'offer_s'::text
  ),
  $$ values (15, 15, true, null::text) $$,
  'the agent sees the add-ons already on the offer, while the address stays hidden'
);

select public.accept_mission_offer(:'offer_s'::uuid);

select results_eq(
  format(
    'select wait_at_destination_minutes, accompany_inside_minutes, route_stop_requested from public.agent_mission_briefs where offer_id = %L',
    :'offer_s'::text
  ),
  $$ values (15, 15, true) $$,
  'and in the brief, after accepting'
);

select throws_ok(
  format('update public.missions set route_stop_requested = false where id = %L', :'mission_s'::text),
  'P0001',
  'an assigned agent may only update mission status, not booking fields',
  'the assigned agent cannot remove the stop the client paid for'
);

select throws_ok(
  format('update public.missions set accompany_inside_minutes = 0 where id = %L', :'mission_s'::text),
  'P0001',
  'an assigned agent may only update mission status, not booking fields',
  'nor the time inside'
);

select tests.authenticate_as(:'carl_id'::uuid);

select is_empty(
  format('select 1 from public.agent_mission_briefs where mission_id = %L', :'mission_s'::text),
  'another agent sees nothing of this mission'
);

select tests.clear_authentication();

select is(
  (select route_stop_requested from public.missions where id = :'mission_s'::uuid),
  true,
  'the stop is still on the mission'
);

select * from finish();
rollback;
