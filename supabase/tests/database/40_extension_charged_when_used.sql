-- B15: an extension the client paid for is charged only for what was
-- used of it, and its price is what the final price grows by, at the
-- tariff of the booking: migration 20261205130001.
begin;

select plan(31);

-- ---------------------------------------------------------------------
-- People and dates
-- ---------------------------------------------------------------------
select tests.create_test_user('alice-used') as alice_id \gset
select tests.create_test_user('erin-used') as erin_id \gset
select tests.create_test_user('bob-used') as bob_id \gset
select tests.create_test_user('dana-used') as dana_id \gset

update public.profiles set role = 'dispatcher' where id = :'dana_id'::uuid;
update public.profiles set role = 'agent' where id = :'bob_id'::uuid;
update public.profiles set verification_level = 2 where id in (:'alice_id'::uuid, :'erin_id'::uuid);
insert into public.agents (id, status, is_available) values (:'bob_id'::uuid, 'active', true);

select
  (date_trunc('week', now() at time zone 'Europe/Bucharest') + interval '1 week 1 day 12 hours')
    at time zone 'Europe/Bucharest' as tuesday_noon,
  (date_trunc('week', now() at time zone 'Europe/Bucharest') + interval '1 week 1 day 23 hours')
    at time zone 'Europe/Bucharest' as tuesday_night
\gset

-- ---------------------------------------------------------------------
-- Mission U: an extension paid for and not used
-- ---------------------------------------------------------------------
-- Escort, 30 minutes by day: offer 99 lei, 198 held. The client extends
-- by 30 minutes and the mission ends after ten.
select tests.authenticate_as(:'alice_id'::uuid);
insert into public.missions (client_id, service_id, city, mobility, agent_count, duration_hours, scheduled_at)
select :'alice_id'::uuid, id, 'Oradea', 'on_foot', 1, 0.5, :'tuesday_noon'::timestamptz
from public.services where key = 'escort'
returning id as mission_u \gset
update public.missions set status = 'quoted' where id = :'mission_u'::uuid;
select public.create_quote_for_mission(:'mission_u'::uuid);
select tests.clear_authentication();
set local role service_role;
select public.record_payment_event(:'mission_u'::uuid, 'auth', 'pi_used_u_own', '198.00', 'requires_capture');
reset role;
select tests.authenticate_as(:'alice_id'::uuid);
update public.missions set status = 'confirmed' where id = :'mission_u'::uuid;

select throws_ok(
  format('select public.preview_mission_overage(%L, 0.5)', :'mission_u'::text),
  'P0001',
  null,
  'no price for an extension before the mission is active'
);

select tests.authenticate_as(:'dana_id'::uuid);
select public.create_mission_offer(:'mission_u'::uuid, :'bob_id'::uuid) as offer_u \gset
select tests.authenticate_as(:'bob_id'::uuid);
select public.accept_mission_offer(:'offer_u'::uuid);
update public.missions set status = 'enroute' where id = :'mission_u'::uuid;
update public.missions set status = 'arrived' where id = :'mission_u'::uuid;
select public.start_mission_protection(
  :'mission_u'::uuid,
  (select verification_code from public.missions where id = :'mission_u'::uuid)
);

-- The price is shown before anything is created.
select tests.authenticate_as(:'alice_id'::uuid);
select is(
  (public.preview_mission_overage(:'mission_u'::uuid, 0.5) ->> 'total')::numeric,
  99.00,
  'a booking made at the day tariff is shown 99 lei for 30 more minutes, whatever the hour it is asked at'
);
select is(
  (select count(*) from public.quotes where mission_id = :'mission_u'::uuid and kind = 'overage'),
  0::bigint,
  'looking at the price creates nothing'
);

select tests.authenticate_as(:'erin_id'::uuid);
select throws_ok(
  format('select public.preview_mission_overage(%L, 0.5)', :'mission_u'::text),
  'P0001',
  null,
  'the price of an extension is for the mission''s own client only'
);
select tests.authenticate_as(:'bob_id'::uuid);
select throws_ok(
  format('select public.preview_mission_overage(%L, 0.5)', :'mission_u'::text),
  'P0001',
  null,
  'not for the assigned agent either'
);

select tests.authenticate_as(:'alice_id'::uuid);
select (public.request_mission_overage(:'mission_u'::uuid, 0.5) ->> 'total')::numeric as ext_u \gset
select is(:'ext_u'::numeric, 99.00, 'the extension is sold at the price that was shown');
select is(
  (select array[is_night, is_weekend, is_urgent] from public.quotes
   where mission_id = :'mission_u'::uuid and kind = 'overage'),
  (select array[is_night, is_weekend, is_urgent] from public.quotes
   where mission_id = :'mission_u'::uuid and kind = 'initial'),
  'and is recorded at the tariff of the booking'
);

select tests.clear_authentication();
set local role service_role;
select public.record_payment_event(:'mission_u'::uuid, 'overage_auth', 'pi_used_u_ext', :'ext_u'::numeric, 'processing');
select public.record_payment_event(:'mission_u'::uuid, 'overage_auth', 'pi_used_u_ext', :'ext_u'::numeric, 'requires_capture');
reset role;

select tests.authenticate_as(:'alice_id'::uuid);
select is(
  (public.preview_mission_overage(:'mission_u'::uuid, 0.5) ->> 'total')::numeric,
  99.00,
  'a second extension costs one more block, counted from the time already bought'
);
select tests.clear_authentication();

update public.missions set started_at = now() - interval '10 minutes' where id = :'mission_u'::uuid;
select tests.authenticate_as(:'bob_id'::uuid);
select public.complete_mission(:'mission_u'::uuid, 'ten minutes, extension not used') as done_u \gset
select tests.clear_authentication();

select is(
  (select total_estimate from public.quotes where mission_id = :'mission_u'::uuid and kind = 'final'),
  99.00,
  'ten minutes of a 30-minute Escort: the final price is one block, 99 lei'
);

set local role service_role;
select is(
  (select array_agg(kind || ':' || stripe_payment_intent_id || ':' || amount::text order by kind)
   from public.mission_capture_plan(:'mission_u'::uuid)),
  array['extension:pi_used_u_ext:0.00', 'mission:pi_used_u_own:99.00'],
  'the mission is charged its 99 lei and the unused extension nothing: it is in the plan to be released'
);
select is(
  (select sum(amount) from public.mission_capture_plan(:'mission_u'::uuid)),
  99.00,
  'the client pays the final price and nothing else (it used to be 198)'
);

-- The hold released, as the webhook records it.
select public.record_payment_event(:'mission_u'::uuid, 'overage_auth', 'pi_used_u_ext', :'ext_u'::numeric, 'canceled');
select is(
  (select array_agg(kind || ':' || amount::text) from public.mission_capture_plan(:'mission_u'::uuid)),
  array['mission:99.00'],
  'once released, the extension is out of the plan'
);
reset role;

-- ---------------------------------------------------------------------
-- Mission T: two extensions paid, one reached
-- ---------------------------------------------------------------------
-- Booked 30 minutes, extended twice, lasted 50: two blocks, 198 lei.
select tests.authenticate_as(:'alice_id'::uuid);
insert into public.missions (client_id, service_id, city, mobility, agent_count, duration_hours, scheduled_at)
select :'alice_id'::uuid, id, 'Oradea', 'on_foot', 1, 0.5, :'tuesday_noon'::timestamptz
from public.services where key = 'escort'
returning id as mission_t \gset
update public.missions set status = 'quoted' where id = :'mission_t'::uuid;
select public.create_quote_for_mission(:'mission_t'::uuid);
select tests.clear_authentication();
set local role service_role;
select public.record_payment_event(:'mission_t'::uuid, 'auth', 'pi_used_t_own', '198.00', 'requires_capture');
reset role;
select tests.authenticate_as(:'alice_id'::uuid);
update public.missions set status = 'confirmed' where id = :'mission_t'::uuid;
select tests.authenticate_as(:'dana_id'::uuid);
select public.create_mission_offer(:'mission_t'::uuid, :'bob_id'::uuid) as offer_t \gset
select tests.authenticate_as(:'bob_id'::uuid);
select public.accept_mission_offer(:'offer_t'::uuid);
update public.missions set status = 'enroute' where id = :'mission_t'::uuid;
update public.missions set status = 'arrived' where id = :'mission_t'::uuid;
select public.start_mission_protection(
  :'mission_t'::uuid,
  (select verification_code from public.missions where id = :'mission_t'::uuid)
);
select tests.authenticate_as(:'alice_id'::uuid);
select public.request_mission_overage(:'mission_t'::uuid, 0.5);
select tests.clear_authentication();
set local role service_role;
select public.record_payment_event(:'mission_t'::uuid, 'overage_auth', 'pi_used_t_ext1', '99.00', 'requires_capture');
reset role;
select tests.authenticate_as(:'alice_id'::uuid);
select public.request_mission_overage(:'mission_t'::uuid, 0.5);
select tests.clear_authentication();
set local role service_role;
select public.record_payment_event(:'mission_t'::uuid, 'overage_auth', 'pi_used_t_ext2', '99.00', 'requires_capture');
reset role;

update public.missions set started_at = now() - interval '50 minutes' where id = :'mission_t'::uuid;
select tests.authenticate_as(:'bob_id'::uuid);
select public.complete_mission(:'mission_t'::uuid, 'fifty minutes, two extensions paid') as done_t \gset
select tests.clear_authentication();

select is(
  (:'done_t'::jsonb ->> 'capture_amount')::numeric,
  99.00,
  'the mission''s own hold is charged the offer; the reserve is not touched'
);

set local role service_role;
select is(
  (select array_agg(stripe_payment_intent_id || ':' || amount::text order by stripe_payment_intent_id)
   from public.mission_capture_plan(:'mission_t'::uuid)),
  array['pi_used_t_ext1:99.00', 'pi_used_t_ext2:0.00', 'pi_used_t_own:99.00'],
  'the first extension was reached and is charged, the second was not and is released'
);
select is(
  (select sum(amount) from public.mission_capture_plan(:'mission_t'::uuid)),
  198.00,
  'in all, the two blocks worked'
);

-- Half-way through: the first extension charged, the second still held.
select public.record_payment_event(:'mission_t'::uuid, 'overage_auth', 'pi_used_t_ext1', '99.00', 'succeeded');
select is(
  (select array_agg(stripe_payment_intent_id || ':' || amount::text order by stripe_payment_intent_id)
   from public.mission_capture_plan(:'mission_t'::uuid)),
  array['pi_used_t_ext2:0.00', 'pi_used_t_own:99.00'],
  'asking again does not move the charge onto the extension still held'
);
reset role;

-- ---------------------------------------------------------------------
-- Mission V: with a PROTEGO vehicle, the extension includes the vehicle
-- ---------------------------------------------------------------------
select tests.authenticate_as(:'alice_id'::uuid);
insert into public.missions (client_id, service_id, city, mobility, agent_count, duration_hours, scheduled_at)
select :'alice_id'::uuid, id, 'Oradea', 'protego_vehicle', 1, 0.5, :'tuesday_noon'::timestamptz
from public.services where key = 'escort'
returning id as mission_v \gset
update public.missions set status = 'quoted' where id = :'mission_v'::uuid;
select public.create_quote_for_mission(:'mission_v'::uuid);
select
  (select total_estimate from public.quotes where mission_id = :'mission_v'::uuid and kind = 'initial') as offer_v,
  (select hold_amount from public.quotes where mission_id = :'mission_v'::uuid and kind = 'initial') as hold_v
\gset
select tests.clear_authentication();
set local role service_role;
select public.record_payment_event(:'mission_v'::uuid, 'auth', 'pi_used_v_own', :'hold_v'::numeric, 'requires_capture');
reset role;
select tests.authenticate_as(:'alice_id'::uuid);
update public.missions set status = 'confirmed' where id = :'mission_v'::uuid;
select tests.authenticate_as(:'dana_id'::uuid);
select public.create_mission_offer(:'mission_v'::uuid, :'bob_id'::uuid) as offer_row_v \gset
select tests.authenticate_as(:'bob_id'::uuid);
select public.accept_mission_offer(:'offer_row_v'::uuid);
update public.missions set status = 'enroute' where id = :'mission_v'::uuid;
update public.missions set status = 'arrived' where id = :'mission_v'::uuid;
select public.start_mission_protection(
  :'mission_v'::uuid,
  (select verification_code from public.missions where id = :'mission_v'::uuid)
);

select tests.authenticate_as(:'alice_id'::uuid);
select is(:'offer_v'::numeric, 129.00, 'an Escort with a PROTEGO vehicle: 99 + 30 lei a block');
select (public.request_mission_overage(:'mission_v'::uuid, 0.5) ->> 'total')::numeric as ext_v \gset
select is(
  :'ext_v'::numeric,
  129.00,
  'its extension is one more block with the vehicle (it used to be shown without: 99)'
);
select tests.clear_authentication();
set local role service_role;
select public.record_payment_event(:'mission_v'::uuid, 'overage_auth', 'pi_used_v_ext', :'ext_v'::numeric, 'requires_capture');
reset role;

update public.missions set started_at = now() - interval '50 minutes' where id = :'mission_v'::uuid;
select tests.authenticate_as(:'bob_id'::uuid);
select public.complete_mission(:'mission_v'::uuid, 'fifty minutes with the car') as done_v \gset
select tests.clear_authentication();

set local role service_role;
select is(
  (select array_agg(kind || ':' || amount::text order by kind) from public.mission_capture_plan(:'mission_v'::uuid)),
  array['extension:129.00', 'mission:129.00'],
  'used in full: the offer from the mission''s hold, the extension from its own, nothing from the reserve'
);
reset role;

-- ---------------------------------------------------------------------
-- Mission N: booked at the night tariff
-- ---------------------------------------------------------------------
select tests.authenticate_as(:'alice_id'::uuid);
insert into public.missions (client_id, service_id, city, mobility, agent_count, duration_hours, scheduled_at)
select :'alice_id'::uuid, id, 'Oradea', 'on_foot', 1, 0.5, :'tuesday_night'::timestamptz
from public.services where key = 'escort'
returning id as mission_n \gset
update public.missions set status = 'quoted' where id = :'mission_n'::uuid;
select public.create_quote_for_mission(:'mission_n'::uuid);
select tests.clear_authentication();
set local role service_role;
select public.record_payment_event(:'mission_n'::uuid, 'auth', 'pi_used_n_own', '248.00', 'requires_capture');
reset role;
select tests.authenticate_as(:'alice_id'::uuid);
update public.missions set status = 'confirmed' where id = :'mission_n'::uuid;
select tests.authenticate_as(:'dana_id'::uuid);
select public.create_mission_offer(:'mission_n'::uuid, :'bob_id'::uuid) as offer_n \gset
select tests.authenticate_as(:'bob_id'::uuid);
select public.accept_mission_offer(:'offer_n'::uuid);
update public.missions set status = 'enroute' where id = :'mission_n'::uuid;
update public.missions set status = 'arrived' where id = :'mission_n'::uuid;
select public.start_mission_protection(
  :'mission_n'::uuid,
  (select verification_code from public.missions where id = :'mission_n'::uuid)
);
select tests.authenticate_as(:'alice_id'::uuid);
select is(
  (select total_estimate from public.quotes where mission_id = :'mission_n'::uuid and kind = 'initial'),
  124.00,
  'an Escort booked for the night: 124 lei a block'
);
select is(
  (public.preview_mission_overage(:'mission_n'::uuid, 0.5) ->> 'total')::numeric,
  124.00,
  'and 124 lei for 30 more minutes, whatever the hour it is asked at: one tariff for the whole mission'
);
select tests.clear_authentication();

-- ---------------------------------------------------------------------
-- Mission H: Hourly, an extension reached in part
-- ---------------------------------------------------------------------
-- Two hours by day: offer 338,80 lei, 496,10 held. One more hour paid
-- for; the mission lasts two and a half.
select tests.authenticate_as(:'alice_id'::uuid);
insert into public.missions (client_id, service_id, city, mobility, agent_count, duration_hours, scheduled_at)
select :'alice_id'::uuid, id, 'Oradea', 'on_foot', 1, 2, :'tuesday_noon'::timestamptz
from public.services where key = 'hourly'
returning id as mission_h \gset
update public.missions set status = 'quoted' where id = :'mission_h'::uuid;
select public.create_quote_for_mission(:'mission_h'::uuid);
select tests.clear_authentication();
set local role service_role;
select public.record_payment_event(:'mission_h'::uuid, 'auth', 'pi_used_h_own', '496.10', 'requires_capture');
reset role;
select tests.authenticate_as(:'alice_id'::uuid);
update public.missions set status = 'confirmed' where id = :'mission_h'::uuid;
select tests.authenticate_as(:'dana_id'::uuid);
select public.create_mission_offer(:'mission_h'::uuid, :'bob_id'::uuid) as offer_h \gset
select tests.authenticate_as(:'bob_id'::uuid);
select public.accept_mission_offer(:'offer_h'::uuid);
update public.missions set status = 'enroute' where id = :'mission_h'::uuid;
update public.missions set status = 'arrived' where id = :'mission_h'::uuid;
select public.start_mission_protection(
  :'mission_h'::uuid,
  (select verification_code from public.missions where id = :'mission_h'::uuid)
);
select tests.authenticate_as(:'alice_id'::uuid);
select (public.request_mission_overage(:'mission_h'::uuid, 1) ->> 'total')::numeric as ext_h \gset
select is(:'ext_h'::numeric, 157.30, 'one more hour of Hourly protection: 130 lei plus VAT');
select tests.clear_authentication();
set local role service_role;
select public.record_payment_event(:'mission_h'::uuid, 'overage_auth', 'pi_used_h_ext', :'ext_h'::numeric, 'requires_capture');
reset role;

update public.missions set started_at = now() - interval '150 minutes' where id = :'mission_h'::uuid;
select tests.authenticate_as(:'bob_id'::uuid);
select public.complete_mission(:'mission_h'::uuid, 'two and a half hours') as done_h \gset
select tests.clear_authentication();

select (select total_estimate from public.quotes where mission_id = :'mission_h'::uuid and kind = 'final') as final_h \gset

select ok(
  :'final_h'::numeric > 338.80 and :'final_h'::numeric < 338.80 + :'ext_h'::numeric,
  'two and a half hours cost more than two and less than three'
);

set local role service_role;
select is(
  (select amount from public.mission_capture_plan(:'mission_h'::uuid) where kind = 'extension'),
  :'final_h'::numeric - 338.80,
  'the extension is charged the half hour used of it, not the whole hour'
);
select is(
  (select amount from public.mission_capture_plan(:'mission_h'::uuid) where kind = 'mission'),
  338.80,
  'the mission''s own hold is charged the offer'
);
select is(
  (select sum(amount) from public.mission_capture_plan(:'mission_h'::uuid)),
  :'final_h'::numeric,
  'in all, the final price'
);
reset role;

-- ---------------------------------------------------------------------
-- Who may call what
-- ---------------------------------------------------------------------
select is(
  has_function_privilege('anon', 'public.preview_mission_overage(uuid, numeric)', 'execute'),
  false,
  'the price of an extension is not callable without an account'
);
select is(
  has_function_privilege('authenticated', 'public.preview_mission_overage(uuid, numeric)', 'execute'),
  true,
  'a signed-in user may ask for it (and is refused for a mission that is not theirs)'
);
select is(
  has_function_privilege('authenticated', 'public.mission_extension_quote(uuid, numeric)', 'execute'),
  false,
  'the function behind it is for the server only'
);
select is(
  has_function_privilege('anon', 'public.request_mission_overage(uuid, numeric)', 'execute'),
  false,
  'request_mission_overage() is still not callable without an account'
);
select is(
  has_function_privilege('authenticated', 'public.mission_capture_plan(uuid)', 'execute'),
  false,
  'the plan of what to charge is still for the server only'
);

select * from finish();
rollback;
