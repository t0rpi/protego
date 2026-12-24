-- The way back to another address:
-- migration 20261223120001_return_elsewhere.sql.
begin;

select plan(23);

select tests.create_test_user('alice-back') as alice_id \gset
select tests.create_test_user('dana-back') as dana_id \gset
select tests.create_test_user('bob-back') as bob_id \gset

update public.profiles set role = 'dispatcher' where id = :'dana_id'::uuid;
update public.profiles set role = 'agent' where id = :'bob_id'::uuid;
update public.profiles set verification_level = 2 where id = :'alice_id'::uuid;
insert into public.agents (id, status, is_available) values (:'bob_id'::uuid, 'active', true);

-- The price list of Drum protejat in Oradea, as configured: the test
-- reads it, it never writes a price down.
select
  (select (z ->> 'price_day')::numeric from jsonb_array_elements(pc.zones) z where z ->> 'key' = 'city') as city_day,
  (select (z ->> 'next_leg_price')::numeric from jsonb_array_elements(pc.zones) z where z ->> 'key' = 'city') as city_next,
  (select (z ->> 'price_day')::numeric from jsonb_array_elements(pc.zones) z where z ->> 'key' = 'metro') as metro_day,
  (select (z ->> 'next_leg_price')::numeric from jsonb_array_elements(pc.zones) z where z ->> 'key' = 'metro') as metro_next,
  (select (z ->> 'max_km')::numeric from jsonb_array_elements(pc.zones) z where z ->> 'key' = 'city') as city_max,
  (select max((z ->> 'max_km')::numeric) from jsonb_array_elements(pc.zones) z) as far_max
from public.pricing_config pc
join public.services s on s.id = pc.service_id
where s.key = 'protect_ride' and pc.city = 'Oradea'
\gset

create function pg_temp.back(p_quote jsonb)
returns jsonb
language sql
as $$
  select l from jsonb_array_elements(p_quote -> 'lines') l where l ->> 'label' = 'return_leg';
$$;

-- ---------------------------------------------------------------------
-- The price function
-- ---------------------------------------------------------------------
select is(
  to_regprocedure('public.compute_quote(text, text, integer, numeric, numeric, text, boolean, boolean, boolean, integer, integer, boolean, boolean)'),
  null,
  'the price function without the length of the way back is gone'
);
select ok(
  not has_function_privilege('anon', 'public.compute_quote(text, text, integer, numeric, numeric, text, boolean, boolean, boolean, integer, integer, boolean, boolean, numeric)', 'execute')
    and has_function_privilege('authenticated', 'public.compute_quote(text, text, integer, numeric, numeric, text, boolean, boolean, boolean, integer, integer, boolean, boolean, numeric)', 'execute'),
  'a signed-in user may ask for a price, a visitor may not'
);

-- A way out inside the city, 2 km.
select is(
  pg_temp.back(public.compute_quote('protect_ride', 'Oradea', 1, 0, 2, 'protego_vehicle', false, false, false, 0, 0, false, true)),
  jsonb_build_object('label', 'return_leg', 'amount', :'city_next'::numeric, 'zone', 'city'),
  'back to the pickup place: the following leg of the zone of the way out, as before'
);
select is(
  pg_temp.back(public.compute_quote('protect_ride', 'Oradea', 1, 0, 2, 'protego_vehicle', false, false, false, 0, 0, false, true, 3)),
  jsonb_build_object('label', 'return_leg', 'amount', :'city_next'::numeric, 'zone', 'city'),
  'back to another address in the same zone: the same price'
);
select is(
  pg_temp.back(public.compute_quote('protect_ride', 'Oradea', 1, 0, 2, 'protego_vehicle', false, false, false, 0, 0, false, true, :'city_max'::numeric + 3)),
  jsonb_build_object('label', 'return_leg', 'amount', :'metro_next'::numeric, 'zone', 'metro'),
  'back to an address farther away: the following leg of the zone of the way back'
);
select is(
  (public.compute_quote('protect_ride', 'Oradea', 1, 0, 2, 'protego_vehicle', false, false, false, 0, 0, false, true, :'city_max'::numeric + 3) ->> 'total')::numeric,
  :'city_day'::numeric + :'metro_next'::numeric,
  'the total is the way out in its zone and the way back in its own'
);
-- A way out to the edge of the area, back to an address in the city.
select is(
  pg_temp.back(public.compute_quote('protect_ride', 'Oradea', 1, 0, :'city_max'::numeric + 3, 'protego_vehicle', false, false, false, 0, 0, false, true, 2)),
  jsonb_build_object('label', 'return_leg', 'amount', :'city_next'::numeric, 'zone', 'city'),
  'a short way back after a long way out costs the short one'
);
select throws_ok(
  format(
    $q$select public.compute_quote('protect_ride', 'Oradea', 1, 0, 2, 'protego_vehicle', false, false, false, 0, 0, false, true, %s)$q$,
    :'far_max'::numeric + 5
  ),
  'PT001', null,
  'a way back longer than the zones served is refused, like a way out'
);
select is(
  pg_temp.back(public.compute_quote('protect_ride', 'Oradea', 1, 0, 2, 'protego_vehicle', false, false, false, 0, 0, false, false, :'city_max'::numeric + 3)),
  null,
  'no way back asked for: none is priced, whatever length is given'
);

-- ---------------------------------------------------------------------
-- The booking fields
-- ---------------------------------------------------------------------
select tests.authenticate_as(:'alice_id'::uuid);
select throws_ok(
  format(
    $q$insert into public.missions (client_id, service_id, city, mobility, agent_count, distance_km, return_address, return_distance_km)
       select %L::uuid, id, 'Oradea', 'protego_vehicle', 1, 2, 'Strada Întoarcerii 1 (TEST)', 3 from public.services where key = 'protect_ride'$q$,
    :'alice_id'
  ),
  '23514', null,
  'an address for the way back needs the way back to be asked for'
);
select throws_ok(
  format(
    $q$insert into public.missions (client_id, service_id, city, mobility, agent_count, distance_km, round_trip_requested, return_address)
       select %L::uuid, id, 'Oradea', 'protego_vehicle', 1, 2, true, 'Strada Întoarcerii 1 (TEST)' from public.services where key = 'protect_ride'$q$,
    :'alice_id'
  ),
  '23514', null,
  'and its length, so that it can be priced'
);

-- A way out of 2 km, back to an address 3 km past the city zone.
insert into public.missions (client_id, service_id, city, mobility, agent_count, distance_km, round_trip_requested)
select :'alice_id'::uuid, id, 'Oradea', 'protego_vehicle', 1, 2, true from public.services where key = 'protect_ride'
returning id as m \gset
select lives_ok(
  format(
    'update public.missions set return_address = %L, return_lat = 47.05, return_lng = 21.93, return_distance_km = %s where id = %L',
    'Strada Întoarcerii 1 (TEST)', :'city_max'::numeric + 3, :'m'
  ),
  'the client says where the way back ends while booking'
);
update public.missions set status = 'quoted' where id = :'m'::uuid;
select public.create_quote_for_mission(:'m'::uuid) as quote_id \gset
select is(
  (select l from public.quotes q, jsonb_array_elements(q.breakdown) l where q.id = :'quote_id'::uuid and l ->> 'label' = 'return_leg'),
  jsonb_build_object('label', 'return_leg', 'amount', :'metro_next'::numeric, 'zone', 'metro'),
  'the offer prices the way back by its own length'
);
select is(
  (select q.total_estimate from public.quotes q where q.id = :'quote_id'::uuid),
  (select sum((l ->> 'amount')::numeric) from public.quotes q, jsonb_array_elements(q.breakdown) l
   where q.id = :'quote_id'::uuid and l ->> 'label' in ('protection_mission', 'return_leg')),
  'and the total is the way out plus that way back'
);

-- The same booking, back to the pickup place.
insert into public.missions (client_id, service_id, city, mobility, agent_count, distance_km, round_trip_requested)
select :'alice_id'::uuid, id, 'Oradea', 'protego_vehicle', 1, 2, true from public.services where key = 'protect_ride'
returning id as m_same \gset
update public.missions set status = 'quoted' where id = :'m_same'::uuid;
select public.create_quote_for_mission(:'m_same'::uuid) as quote_same \gset
select is(
  (select l from public.quotes q, jsonb_array_elements(q.breakdown) l where q.id = :'quote_same'::uuid and l ->> 'label' = 'return_leg'),
  jsonb_build_object('label', 'return_leg', 'amount', :'city_next'::numeric, 'zone', 'city'),
  'back to the pickup place: the offer is what it was'
);

-- ---------------------------------------------------------------------
-- What the agent sees, and cannot change
-- ---------------------------------------------------------------------
select tests.clear_authentication();
set local role service_role;
select public.record_payment_event(:'m'::uuid, 'auth', 'pi_back_m', '1.00', 'requires_capture');
reset role;
select tests.authenticate_as(:'alice_id'::uuid);
update public.missions set status = 'confirmed' where id = :'m'::uuid;
select tests.authenticate_as(:'dana_id'::uuid);
select public.create_mission_offer(:'m'::uuid, :'bob_id'::uuid) as offer_id \gset

select tests.authenticate_as(:'bob_id'::uuid);
select is(
  (select return_address from public.agent_mission_briefs where offer_id = :'offer_id'::uuid), null,
  'an offer does not say where the way back ends'
);
select is(
  (select array[return_lat, return_lng] from public.agent_mission_briefs where offer_id = :'offer_id'::uuid),
  array[null, null]::numeric[],
  'nor its point'
);
select ok(
  (select return_distance_km > 0 from public.agent_mission_briefs where offer_id = :'offer_id'::uuid),
  'but it says how long the way back is: the agent agrees to the whole mission'
);
select public.accept_mission_offer(:'offer_id'::uuid);
select is(
  (select return_address from public.agent_mission_briefs where offer_id = :'offer_id'::uuid),
  'Strada Întoarcerii 1 (TEST)',
  'once accepted, the agent sees it'
);
select is(
  (select array[return_lat, return_lng] from public.agent_mission_briefs where offer_id = :'offer_id'::uuid),
  array[47.05, 21.93]::numeric[],
  'with its point'
);
select throws_ok(
  format('update public.missions set return_address = %L where id = %L', 'Altundeva (TEST)', :'m'),
  'P0001', null,
  'the agent cannot change where the way back ends'
);
select throws_ok(
  format('update public.missions set return_distance_km = 1 where id = %L', :'m'),
  'P0001', null,
  'nor its length'
);

select tests.authenticate_as(:'dana_id'::uuid);
select is(
  (select return_address from public.missions where id = :'m'::uuid), 'Strada Întoarcerii 1 (TEST)',
  'a dispatcher reads it on the mission'
);

select * from finish();
rollback;
