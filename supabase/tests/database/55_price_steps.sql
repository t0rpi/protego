-- The limits that keep the three services in steps: migration
-- 20261222130001_price_steps.sql (price audit P13).
begin;

select plan(13);

select tests.create_test_user('alice-steps') as alice_id \gset
select tests.create_test_user('dana-steps') as dana_id \gset
update public.profiles set role = 'dispatcher' where id = :'dana_id'::uuid;
update public.profiles set verification_level = 2 where id = :'alice_id'::uuid;

-- 1-2: the three limits exist and are empty until someone sets them
select has_column('public', 'pricing_config', 'wait_max_minutes', 'the longest wait has a setting');
select is(
  (select count(*)::integer from public.pricing_config
   where wait_max_minutes is not null or accompany_inside_max_minutes is not null or max_booking_hours is not null),
  0,
  'the migration sets no limit by itself'
);

-- A draft by alice, ready to be priced.
create function pg_temp.draft(p_service text, p_hours numeric, p_wait integer, p_inside integer)
returns uuid
language sql
as $$
  insert into public.missions (
    client_id, service_id, city, mobility, agent_count, duration_hours, distance_km,
    pickup_address, destination_address, wait_at_destination_minutes, accompany_inside_minutes
  )
  select auth.uid(), s.id, 'Oradea', case when p_service = 'protect_ride' then 'protego_vehicle' else 'on_foot' end::public.mission_mobility,
         1, p_hours, case when p_service = 'protect_ride' then 4 else null end,
         'Strada Republicii 10, Oradea', case when p_service = 'protect_ride' then 'Gara Oradea' else null end,
         p_wait, p_inside
  from public.services s where s.key = p_service
  returning id
$$;

-- 3-4: with no limit set, a long option and a long Escort are priced as before
select tests.authenticate_as(:'alice_id'::uuid);
select pg_temp.draft('protect_ride', null, 120, 90) as ride_free \gset
select lives_ok(
  format('update public.missions set status = %L where id = %L', 'quoted', :'ride_free'::text),
  'no limit set: a long wait and a long stay inside are accepted'
);
select pg_temp.draft('escort', 2, null, null) as escort_free \gset
select lives_ok(
  format('update public.missions set status = %L where id = %L', 'quoted', :'escort_free'::text),
  'no limit set: a two-hour Escort is accepted'
);

-- The pilot's limits, as they are written by hand on the test project.
select tests.clear_authentication();
update public.pricing_config pc set wait_max_minutes = 30, accompany_inside_max_minutes = 30
from public.services s where s.id = pc.service_id and s.key = 'protect_ride' and pc.city = 'Oradea';
update public.pricing_config pc set min_billing_hours = 1, max_booking_hours = 1.5
from public.services s where s.id = pc.service_id and s.key = 'escort' and pc.city = 'Oradea';

-- 5-8: Protect Ride: the options that buy time stop at the ceiling
select tests.authenticate_as(:'alice_id'::uuid);
select pg_temp.draft('protect_ride', null, 35, 15) as ride_wait \gset
select throws_ok(
  format('update public.missions set status = %L where id = %L', 'quoted', :'ride_wait'::text),
  'PT010', null, 'a wait longer than the ceiling is refused'
);
select pg_temp.draft('protect_ride', null, 10, 45) as ride_inside \gset
select throws_ok(
  format('update public.missions set status = %L where id = %L', 'quoted', :'ride_inside'::text),
  'PT010', null, 'a stay inside longer than the ceiling is refused'
);
select pg_temp.draft('protect_ride', null, 30, 30) as ride_ok \gset
select lives_ok(
  format('update public.missions set status = %L where id = %L', 'quoted', :'ride_ok'::text),
  'both at the ceiling are accepted'
);
select pg_temp.draft('protect_ride', null, null, null) as ride_plain \gset
select lives_ok(
  format('update public.missions set status = %L where id = %L', 'quoted', :'ride_plain'::text),
  'a ride with no option is accepted'
);

-- 9-11: Escort: an hour, an hour and a half, and no more
select pg_temp.draft('escort', 2, null, null) as escort_long \gset
select throws_ok(
  format('update public.missions set status = %L where id = %L', 'quoted', :'escort_long'::text),
  'PT011', null, 'a two-hour Escort is refused: that is a Dedicated agent'
);
select pg_temp.draft('escort', 1.5, null, null) as escort_top \gset
select lives_ok(
  format('update public.missions set status = %L where id = %L', 'quoted', :'escort_top'::text),
  'an hour and a half is accepted'
);
select pg_temp.draft('escort', 1, null, null) as escort_hour \gset
update public.missions set status = 'quoted' where id = :'escort_hour'::uuid;
select public.create_quote_for_mission(:'escort_hour'::uuid);
select pg_temp.draft('escort', 0.5, null, null) as escort_half \gset
update public.missions set status = 'quoted' where id = :'escort_half'::uuid;
select public.create_quote_for_mission(:'escort_half'::uuid);
select is(
  (select total_estimate from public.quotes where mission_id = :'escort_half'::uuid and kind = 'initial'),
  (select total_estimate from public.quotes where mission_id = :'escort_hour'::uuid and kind = 'initial'),
  'half an hour is no cheaper than the hour: the hour is the least that is billed'
);

-- 12: Dedicated agent is not touched
select pg_temp.draft('hourly', 4, null, null) as hourly_four \gset
select lives_ok(
  format('update public.missions set status = %L where id = %L', 'quoted', :'hourly_four'::text),
  'a Dedicated agent for four hours is accepted'
);

-- 13: a dispatcher is not held by the limits, as with the other ones
select tests.authenticate_as(:'dana_id'::uuid);
select lives_ok(
  format('update public.missions set wait_at_destination_minutes = 90 where id = %L', :'ride_ok'::text),
  'a dispatcher can still set what a booking by a client could not'
);

select * from finish();
rollback;
