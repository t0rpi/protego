-- Prices by zone (Protect Ride) and by 30-minute block (Escort), VAT
-- included: migration 20261204140001. Hourly protection keeps the net
-- pricing it had.
begin;

select plan(41);

-- ---------------------------------------------------------------------
-- Protect Ride: one price per mission, by zone
-- ---------------------------------------------------------------------
select is(
  (public.compute_quote('protect_ride', 'Oradea', 1, 0, 2.3, 'protego_vehicle') ->> 'total')::numeric,
  79::numeric,
  'a mission inside the city costs 79 lei, whatever the distance inside it'
);

select is(
  (
    select array_agg(line ->> 'label' order by line ->> 'label')
    from jsonb_array_elements(public.compute_quote('protect_ride', 'Oradea', 1, 0, 2.3, 'protego_vehicle') -> 'lines') as line
  ),
  array['door_to_door_included', 'protection_mission', 'vat_included'],
  'the offer has one line for the mission: no start fee, no kilometres, no minimum adjustment, no platform fee'
);

select is(
  (
    select (line ->> 'amount')::numeric
    from jsonb_array_elements(public.compute_quote('protect_ride', 'Oradea', 1, 0, 2.3, 'protego_vehicle') -> 'lines') as line
    where line ->> 'label' = 'vat_included'
  ),
  13.71,
  'the VAT is taken out of the 79 lei, not added on top'
);

select is(
  (public.compute_quote('protect_ride', 'Oradea', 1, 0, 2.3, 'protego_vehicle') ->> 'labor_component')::numeric,
  65.29,
  'the amount without VAT is what the agent''s share is taken from'
);

select is(
  (public.compute_quote('protect_ride', 'Oradea', 1, 0, 2.3, 'protego_vehicle') ->> 'prices_include_vat')::boolean,
  true,
  'the offer says that its prices include VAT'
);

select is(
  (public.compute_quote('protect_ride', 'Oradea', 1, 0, 2.3, 'protego_vehicle', true) ->> 'total')::numeric,
  99::numeric,
  'at night the same mission costs 99 lei'
);

select is(
  (public.compute_quote('protect_ride', 'Oradea', 1, 0, 12, 'protego_vehicle') ->> 'total')::numeric,
  79::numeric,
  'a 12 km route is still the city zone'
);

select is(
  (public.compute_quote('protect_ride', 'Oradea', 1, 0, 12.1, 'protego_vehicle') ->> 'total')::numeric,
  129::numeric,
  'a longer route is the metropolitan zone: 129 lei'
);

select is(
  (public.compute_quote('protect_ride', 'Oradea', 1, 0, 25, 'protego_vehicle', true) ->> 'total')::numeric,
  159::numeric,
  'the metropolitan zone at night: 159 lei'
);

select throws_ok(
  $$ select public.compute_quote('protect_ride', 'Oradea', 1, 0, 25.1, 'protego_vehicle') $$,
  'PT001',
  null,
  'a route beyond the last zone cannot be priced: it is outside the service area'
);

select is(
  (public.compute_quote('protect_ride', 'Oradea', 1, 0, null, 'protego_vehicle') ->> 'total')::numeric,
  79::numeric,
  'without a measured distance the default estimate picks the zone'
);

select is(
  (public.compute_quote('protect_ride', 'Oradea', 1, 0, 3, 'protego_vehicle', false, true, true) ->> 'total')::numeric,
  79::numeric,
  'weekend and urgency do not change the price during the pilot'
);

-- Add-ons, at round prices.
select is(
  (
    select (line ->> 'amount')::numeric
    from jsonb_array_elements(
      public.compute_quote('protect_ride', 'Oradea', 1, 0, 3, 'protego_vehicle', false, false, false, 5, 0) -> 'lines'
    ) as line
    where line ->> 'label' = 'wait_at_destination'
  ),
  0::numeric,
  'the first 5 minutes of waiting are included'
);

select is(
  (public.compute_quote('protect_ride', 'Oradea', 1, 0, 3, 'protego_vehicle', false, false, false, 15, 0) ->> 'total')::numeric,
  99::numeric,
  '15 minutes of waiting: 10 billed minutes at 2 lei, on top of 79'
);

select is(
  (public.compute_quote('protect_ride', 'Oradea', 1, 0, 3, 'protego_vehicle', false, false, false, 0, 10) ->> 'total')::numeric,
  109::numeric,
  'the agent comes inside for up to 15 minutes: 30 lei'
);

select is(
  (
    select (line ->> 'amount')::numeric
    from jsonb_array_elements(
      public.compute_quote('protect_ride', 'Oradea', 1, 0, 3, 'protego_vehicle', false, false, false, 0, 45) -> 'lines'
    ) as line
    where line ->> 'label' = 'accompany_inside'
  ),
  90::numeric,
  '45 minutes inside: 30 lei plus 30 more minutes at 2 lei'
);

select is(
  (public.compute_quote('protect_ride', 'Oradea', 1, 0, 3, 'protego_vehicle', true, false, false, 15, 15) ->> 'total')::numeric,
  149::numeric,
  'at night only the mission price changes (99); the add-ons cost the same (20 + 30)'
);

select is(
  (public.compute_quote('protect_ride', 'Oradea', 1, 0, 3, 'protego_vehicle', false, false, false, 15, 15) ->> 'labor_component')::numeric,
  106.61,
  'the agent''s share is taken from the whole mission, add-ons included'
);

-- The next leg, when the agent has waited.
select is(
  (public.compute_segment_quote('Oradea', 12, 3) ->> 'total')::numeric,
  63::numeric,
  'the next leg in the city: 49 lei, plus 7 billed minutes of waiting'
);

select is(
  (
    select array_agg(line ->> 'label' order by line ->> 'label')
    from jsonb_array_elements(public.compute_segment_quote('Oradea', 12, 3) -> 'lines') as line
  ),
  array['next_leg', 'vat_included', 'wait_at_destination'],
  'the next leg is one line, with the waiting and the VAT that is inside the total'
);

select is(
  (public.compute_segment_quote('Oradea', 0, 20) ->> 'total')::numeric,
  79::numeric,
  'the next leg into the metropolitan zone: 79 lei'
);

select throws_ok(
  $$ select public.compute_segment_quote('Oradea', 0, 40) $$,
  'PT001',
  null,
  'a next leg beyond the last zone is refused the same way'
);

-- ---------------------------------------------------------------------
-- Escort: 30-minute blocks
-- ---------------------------------------------------------------------
select results_eq(
  $$
    select h, (public.compute_quote('escort', 'Oradea', 1, h, null, 'on_foot') ->> 'total')::numeric
    from unnest(array[0.5, 1, 1.5, 2]::numeric[]) as h
  $$,
  $$ values (0.5::numeric, 99::numeric), (1, 198), (1.5, 297), (2, 396) $$,
  'an escort costs 99 lei for every 30 minutes'
);

select is(
  (
    select array_agg(line ->> 'label' order by line ->> 'label')
    from jsonb_array_elements(public.compute_quote('escort', 'Oradea', 1, 1, null, 'on_foot') -> 'lines') as line
  ),
  array['agent', 'vat_included'],
  'an escort offer has the agent line and the VAT inside it: no platform fee line'
);

select is(
  (public.compute_quote('escort', 'Oradea', 1, 0.5, null, 'on_foot') ->> 'labor_component')::numeric,
  81.82,
  'the amount without VAT of one block'
);

select is(
  (public.compute_quote('escort', 'Oradea', 2, 1, null, 'on_foot') ->> 'total')::numeric,
  396::numeric,
  'two agents for an hour: 2 x 2 blocks x 99'
);

select is(
  (public.compute_quote('escort', 'Oradea', 1, 0.5, null, 'on_foot', true) ->> 'total')::numeric,
  124::numeric,
  'a night block costs 124 lei'
);

select is(
  (public.compute_quote('escort', 'Oradea', 1, 1, null, 'protego_vehicle') ->> 'total')::numeric,
  258::numeric,
  'with the PROTEGO vehicle: 30 lei more for each block'
);

select is(
  (public.compute_quote('escort', 'Oradea', 1, 0, null, 'on_foot') ->> 'total')::numeric,
  99::numeric,
  'the least an escort is billed is one block'
);

select is(
  (public.compute_quote('escort', 'Oradea', 1, 34 / 60.0, null, 'on_foot') ->> 'total')::numeric,
  99::numeric,
  '34 real minutes are one block: the first 5 minutes past a block do not start the next'
);

select is(
  (public.compute_quote('escort', 'Oradea', 1, 36 / 60.0, null, 'on_foot') ->> 'total')::numeric,
  198::numeric,
  '36 real minutes are two blocks'
);

select is(
  (public.compute_overage_quote('escort', 'Oradea', 1, 0.5, false, false, false) ->> 'total')::numeric,
  99::numeric,
  'extending an escort by 30 minutes costs one more block'
);

-- ---------------------------------------------------------------------
-- Hourly protection is priced as before
-- ---------------------------------------------------------------------
select is(
  (public.compute_quote('hourly', 'Oradea', 1, 2, null, 'on_foot') ->> 'total')::numeric,
  338.80,
  'two hours of hourly protection still cost 338,80 lei'
);

select is(
  (public.compute_overage_quote('hourly', 'Oradea', 1, 1, false, false, false) ->> 'total')::numeric,
  157.30,
  'one more hour of hourly protection still costs 157,30 lei'
);

-- A switched-on weekend coefficient rounds up to a whole leu.
update public.pricing_config pc set coef_weekend = 1.15
from public.services s
where s.id = pc.service_id and s.key = 'protect_ride' and pc.city = 'Oradea';

select is(
  (public.compute_quote('protect_ride', 'Oradea', 1, 0, 3, 'protego_vehicle', false, true, false) ->> 'total')::numeric,
  91::numeric,
  'if the weekend coefficient is ever switched on, the price is rounded up to a whole leu (79 x 1.15 = 90.85)'
);

update public.pricing_config pc set coef_weekend = 1.00
from public.services s
where s.id = pc.service_id and s.key = 'protect_ride' and pc.city = 'Oradea';

-- ---------------------------------------------------------------------
-- End to end: what the client pays and what the agent earns
-- ---------------------------------------------------------------------
select tests.create_test_user('alice-zone') as alice_id \gset
select tests.create_test_user('bob-zone') as bob_id \gset
select tests.create_test_user('dana-zone') as dana_id \gset

update public.profiles set role = 'dispatcher' where id = :'dana_id'::uuid;
update public.profiles set role = 'agent' where id = :'bob_id'::uuid;
update public.profiles set verification_level = 2 where id = :'alice_id'::uuid;
insert into public.agents (id, status, is_available) values (:'bob_id'::uuid, 'active', true);

select
  (date_trunc('week', now() at time zone 'Europe/Bucharest') + interval '1 week 1 day 12 hours')
    at time zone 'Europe/Bucharest' as tuesday_noon
\gset

-- Mission R: Protect Ride in the city, the agent comes inside for 15 minutes.
select tests.authenticate_as(:'alice_id'::uuid);
insert into public.missions (
  client_id, service_id, city, mobility, agent_count, distance_km, accompany_inside_minutes, scheduled_at
)
select :'alice_id'::uuid, id, 'Oradea', 'protego_vehicle', 1, 4.2, 15, :'tuesday_noon'::timestamptz
from public.services where key = 'protect_ride'
returning id as mission_r \gset
update public.missions set status = 'quoted' where id = :'mission_r'::uuid;
select public.create_quote_for_mission(:'mission_r'::uuid);
select tests.clear_authentication();

select is(
  (select total_estimate from public.quotes where mission_id = :'mission_r'::uuid and kind = 'initial'),
  109.00,
  'the stored offer for a city mission with the agent coming inside is 109 lei'
);

set local role service_role;
select public.record_payment_event(:'mission_r'::uuid, 'auth', 'pi_fixture_zone_r', '1.00', 'requires_capture');
reset role;
select tests.authenticate_as(:'alice_id'::uuid);
update public.missions set status = 'confirmed' where id = :'mission_r'::uuid;
select tests.authenticate_as(:'dana_id'::uuid);
select public.create_mission_offer(:'mission_r'::uuid, :'bob_id'::uuid) as offer_r \gset
select tests.authenticate_as(:'bob_id'::uuid);
select public.accept_mission_offer(:'offer_r'::uuid);
update public.missions set status = 'enroute' where id = :'mission_r'::uuid;
update public.missions set status = 'arrived' where id = :'mission_r'::uuid;
select public.start_mission_protection(
  :'mission_r'::uuid,
  (select verification_code from public.missions where id = :'mission_r'::uuid)
);
select public.complete_mission(:'mission_r'::uuid, 'city mission') as done_r \gset
select tests.clear_authentication();

select is(
  (:'done_r'::jsonb ->> 'capture_amount')::numeric,
  109.00,
  'the client is charged the 109 lei of the offer'
);

select is(
  (select amount from public.agent_earnings where mission_id = :'mission_r'::uuid),
  49.54,
  'the agent earns 55% of the amount without VAT (90,08 lei), add-on included'
);

-- Mission E: Escort booked for 30 minutes, lasts 50.
select tests.authenticate_as(:'alice_id'::uuid);
insert into public.missions (client_id, service_id, city, mobility, agent_count, duration_hours, scheduled_at)
select :'alice_id'::uuid, id, 'Oradea', 'on_foot', 1, 0.5, :'tuesday_noon'::timestamptz
from public.services where key = 'escort'
returning id as mission_e \gset
update public.missions set status = 'quoted' where id = :'mission_e'::uuid;
select public.create_quote_for_mission(:'mission_e'::uuid);
select tests.clear_authentication();
set local role service_role;
select public.record_payment_event(:'mission_e'::uuid, 'auth', 'pi_fixture_zone_e', '1.00', 'requires_capture');
reset role;
select tests.authenticate_as(:'alice_id'::uuid);
update public.missions set status = 'confirmed' where id = :'mission_e'::uuid;
select tests.authenticate_as(:'dana_id'::uuid);
select public.create_mission_offer(:'mission_e'::uuid, :'bob_id'::uuid) as offer_e \gset
select tests.authenticate_as(:'bob_id'::uuid);
select public.accept_mission_offer(:'offer_e'::uuid);
update public.missions set status = 'enroute' where id = :'mission_e'::uuid;
update public.missions set status = 'arrived' where id = :'mission_e'::uuid;
select public.start_mission_protection(
  :'mission_e'::uuid,
  (select verification_code from public.missions where id = :'mission_e'::uuid)
);
select tests.clear_authentication();
update public.missions set started_at = now() - interval '50 minutes' where id = :'mission_e'::uuid;
select tests.authenticate_as(:'bob_id'::uuid);
select public.complete_mission(:'mission_e'::uuid, 'fifty minutes of a thirty-minute escort') as done_e \gset
select tests.clear_authentication();

select is(
  (select total_estimate from public.quotes where mission_id = :'mission_e'::uuid and kind = 'final'),
  198.00,
  '50 real minutes are two blocks: the final price is 198 lei'
);

select is(
  (:'done_e'::jsonb ->> 'capture_amount')::numeric,
  99.00,
  'but the client is charged only what was authorised for the 30 minutes booked: 99 lei'
);

select is(
  (select amount from public.agent_earnings where mission_id = :'mission_e'::uuid),
  90.00,
  'the agent is paid for the two blocks worked'
);

select * from finish();
rollback;
