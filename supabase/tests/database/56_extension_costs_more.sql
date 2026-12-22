-- Time added during a mission costs more than time booked from the
-- start (pricing_config.coef_extension; founder decision 2026-12-22),
-- and an extension is sold in more than one size: migration
-- 20261222140001.
begin;

select plan(50);

-- ---------------------------------------------------------------------
-- People, dates and the pilot's steps
-- ---------------------------------------------------------------------
select tests.create_test_user('alice-ext') as alice_id \gset
select tests.create_test_user('erin-ext') as erin_id \gset
select tests.create_test_user('bob-ext') as bob_id \gset
select tests.create_test_user('dana-ext') as dana_id \gset

update public.profiles set role = 'dispatcher' where id = :'dana_id'::uuid;
update public.profiles set role = 'agent' where id = :'bob_id'::uuid;
update public.profiles set verification_level = 2 where id in (:'alice_id'::uuid, :'erin_id'::uuid);
insert into public.agents (id, status, is_available) values (:'bob_id'::uuid, 'active', true);

select
  (date_trunc('week', now() at time zone 'Europe/Bucharest') + interval '1 week 1 day 12 hours')
    at time zone 'Europe/Bucharest' as tuesday_noon
\gset

-- The steps of the pilot (written by hand on the test project): an
-- Escort from one hour to two, a Dedicated agent from three.
update public.pricing_config pc
set min_billing_hours = 1, max_booking_hours = 2
from public.services s
where s.id = pc.service_id and s.key = 'escort' and pc.city = 'Oradea';

update public.pricing_config pc
set min_billing_hours = 3
from public.services s
where s.id = pc.service_id and s.key = 'hourly' and pc.city = 'Oradea';

select is(
  (select count(*) from public.pricing_config where coef_extension <> 1.00),
  0::bigint,
  'the migration sets no coefficient: until one is written, added time costs what booked time costs'
);
select throws_ok(
  $$update public.pricing_config set coef_extension = 0.90 where city = 'Oradea'$$,
  '23514', null, 'added time is never cheaper than booked time'
);
select throws_ok(
  $$update public.pricing_config set coef_extension = 2.50 where city = 'Oradea'$$,
  '23514', null, 'and never more than double'
);

set local role service_role;
select is(
  public.mission_time_quote('escort', 'Oradea', 1, 2, 3, null, 'on_foot'),
  public.compute_quote('escort', 'Oradea', 1, 3, null, 'on_foot'),
  'with the coefficient at 1.00, time past the booking is priced as before, to the letter'
);
reset role;

-- ---------------------------------------------------------------------
-- Mission L: two hours of Escort, extended by an hour, then by half
-- ---------------------------------------------------------------------
-- Booked before the coefficient is written: offer 396 lei, 495 held.
select tests.authenticate_as(:'alice_id'::uuid);
insert into public.missions (client_id, service_id, city, mobility, agent_count, duration_hours, scheduled_at)
select :'alice_id'::uuid, id, 'Oradea', 'on_foot', 1, 2, :'tuesday_noon'::timestamptz
from public.services where key = 'escort'
returning id as mission_l \gset
update public.missions set status = 'quoted' where id = :'mission_l'::uuid;
select public.create_quote_for_mission(:'mission_l'::uuid);
select tests.clear_authentication();
select hold_amount as hold_l from public.quotes where mission_id = :'mission_l'::uuid and kind = 'initial' \gset
set local role service_role;
select public.record_payment_event(:'mission_l'::uuid, 'auth', 'pi_ext_l_own', :'hold_l'::numeric, 'requires_capture');
reset role;
select tests.authenticate_as(:'alice_id'::uuid);
update public.missions set status = 'confirmed' where id = :'mission_l'::uuid;
select tests.authenticate_as(:'dana_id'::uuid);
select public.create_mission_offer(:'mission_l'::uuid, :'bob_id'::uuid) as offer_l \gset
select tests.authenticate_as(:'bob_id'::uuid);
select public.accept_mission_offer(:'offer_l'::uuid);
update public.missions set status = 'enroute' where id = :'mission_l'::uuid;
update public.missions set status = 'arrived' where id = :'mission_l'::uuid;
select public.start_mission_protection(
  :'mission_l'::uuid,
  (select verification_code from public.missions where id = :'mission_l'::uuid)
);
select tests.clear_authentication();
select is(:'hold_l'::numeric, 495.00, 'before the coefficient, the reserve is one block at the price of the booking');

select tests.authenticate_as(:'alice_id'::uuid);
select is(
  public.mission_extension_offer(:'mission_l'::uuid),
  jsonb_build_object(
    'steps', jsonb_build_array(
      jsonb_build_object('hours', 0.5, 'total', 99.00),
      jsonb_build_object('hours', 1, 'total', 198.00)
    ),
    'currency', 'RON', 'bought_hours', 2, 'surcharge_pct', 0.00
  ),
  'an Escort is offered 30 minutes or a whole hour, at the price of the booking while the coefficient is 1.00'
);
select tests.clear_authentication();

-- The founder's 15%.
update public.pricing_config pc
set coef_extension = 1.15
from public.services s
where s.id = pc.service_id and s.key in ('escort', 'hourly') and pc.city = 'Oradea';

select tests.authenticate_as(:'alice_id'::uuid);
select is(
  public.mission_extension_offer(:'mission_l'::uuid),
  jsonb_build_object(
    'steps', jsonb_build_array(
      jsonb_build_object('hours', 0.5, 'total', 113.85),
      jsonb_build_object('hours', 1, 'total', 227.70)
    ),
    'currency', 'RON', 'bought_hours', 2, 'surcharge_pct', 15.00
  ),
  'with 15%: 30 more minutes cost 113.85 lei (99 + 15%), an hour 227.70'
);
select is(
  (select count(*) from public.quotes where mission_id = :'mission_l'::uuid and kind = 'overage'),
  0::bigint,
  'looking at the offer creates nothing'
);

select tests.authenticate_as(:'erin_id'::uuid);
select throws_ok(
  format('select public.mission_extension_offer(%L)', :'mission_l'::text),
  'P0001', null, 'the offer is for the mission''s own client only'
);
select tests.authenticate_as(:'bob_id'::uuid);
select throws_ok(
  format('select public.mission_extension_offer(%L)', :'mission_l'::text),
  'P0001', null, 'not for the assigned agent either'
);

select tests.authenticate_as(:'alice_id'::uuid);
select (public.request_mission_overage(:'mission_l'::uuid, 1) ->> 'total')::numeric as ext_l1 \gset
select is(:'ext_l1'::numeric, 227.70, 'the hour is sold at the price that was shown');
select is(
  public.mission_paid_extension_hours(:'mission_l'::uuid),
  0::numeric,
  'an extension asked for and not yet paid adds no time'
);
select tests.clear_authentication();
set local role service_role;
select public.record_payment_event(:'mission_l'::uuid, 'overage_auth', 'pi_ext_l_1', :'ext_l1'::numeric, 'processing');
select public.record_payment_event(:'mission_l'::uuid, 'overage_auth', 'pi_ext_l_1', :'ext_l1'::numeric, 'requires_capture');
reset role;
select tests.authenticate_as(:'alice_id'::uuid);
select is(public.mission_paid_extension_hours(:'mission_l'::uuid), 1::numeric, 'once paid, the client sees one hour added');
select tests.authenticate_as(:'bob_id'::uuid);
select is(
  public.mission_paid_extension_hours(:'mission_l'::uuid),
  1::numeric,
  'and so does the agent (one extension is no longer always 30 minutes)'
);
select tests.authenticate_as(:'dana_id'::uuid);
select is(public.mission_paid_extension_hours(:'mission_l'::uuid), 1::numeric, 'and the dispatch');
select tests.authenticate_as(:'erin_id'::uuid);
select is(public.mission_paid_extension_hours(:'mission_l'::uuid), 0::numeric, 'anyone else is told nothing');

select tests.authenticate_as(:'alice_id'::uuid);
select is(
  public.mission_extension_offer(:'mission_l'::uuid),
  jsonb_build_object(
    'steps', jsonb_build_array(
      jsonb_build_object('hours', 0.5, 'total', 113.85),
      jsonb_build_object('hours', 1, 'total', 227.70)
    ),
    'currency', 'RON', 'bought_hours', 3, 'surcharge_pct', 15.00
  ),
  'the next extension is priced from the three hours now bought'
);
select (public.request_mission_overage(:'mission_l'::uuid, 0.5) ->> 'total')::numeric as ext_l2 \gset
select is(:'ext_l2'::numeric, 113.85, 'and can be the other size');
select tests.clear_authentication();
set local role service_role;
select public.record_payment_event(:'mission_l'::uuid, 'overage_auth', 'pi_ext_l_2', :'ext_l2'::numeric, 'processing');
select public.record_payment_event(:'mission_l'::uuid, 'overage_auth', 'pi_ext_l_2', :'ext_l2'::numeric, 'requires_capture');
reset role;
select tests.authenticate_as(:'alice_id'::uuid);
select is(
  public.mission_paid_extension_hours(:'mission_l'::uuid),
  1.5::numeric,
  'an hour and a half hour paid: an hour and a half added'
);
select is(
  (public.preview_mission_overage(:'mission_l'::uuid, 0.5) ->> 'total')::numeric,
  113.85,
  'a build that still asks the old way is answered at the same price'
);
select tests.clear_authentication();

-- It ends after three hours and twenty minutes: seven blocks, of which
-- three past the booking.
update public.missions set started_at = now() - interval '3 hours 20 minutes' where id = :'mission_l'::uuid;
select tests.authenticate_as(:'bob_id'::uuid);
select public.complete_mission(:'mission_l'::uuid, 'three hours twenty, two extensions paid') as done_l \gset
select tests.clear_authentication();

select is(
  (select total_estimate from public.quotes where mission_id = :'mission_l'::uuid and kind = 'final'),
  737.55,
  'the final price: four blocks booked (396) and three added, 15% dearer (297 + 44.55)'
);
select is(
  (
    select (l ->> 'amount')::numeric from public.quotes q, jsonb_array_elements(q.breakdown) l
    where q.mission_id = :'mission_l'::uuid and q.kind = 'final' and l ->> 'label' = 'extension_surcharge'
  ),
  44.55,
  'the receipt has the surcharge on a line of its own'
);
select is(
  (
    select sum((l ->> 'amount')::numeric) from public.quotes q, jsonb_array_elements(q.breakdown) l
    where q.mission_id = :'mission_l'::uuid and q.kind = 'final' and l ->> 'label' <> 'vat_included'
  ),
  737.55,
  'and its lines add up to the total'
);
select is(
  (:'done_l'::jsonb ->> 'capture_amount')::numeric,
  396.00,
  'the mission''s own hold is charged the offer; the reserve is not touched'
);
set local role service_role;
select is(
  (select array_agg(stripe_payment_intent_id || ':' || amount::text order by stripe_payment_intent_id)
   from public.mission_capture_plan(:'mission_l'::uuid)),
  array['pi_ext_l_1:227.70', 'pi_ext_l_2:113.85', 'pi_ext_l_own:396.00'],
  'each extension is charged what was used of it'
);
select is(
  (select sum(amount) from public.mission_capture_plan(:'mission_l'::uuid)),
  737.55,
  'the client pays the final price and nothing else'
);
select is(
  (select amount from public.agent_earnings where mission_id = :'mission_l'::uuid and agent_id = :'bob_id'::uuid),
  round(
    (public.mission_time_quote('escort', 'Oradea', 1, 2, 200 / 60.0, null, 'on_foot') ->> 'labor_component')::numeric
      * 0.55,
    2
  ),
  'the agent is paid the usual share of the labour, surcharge included'
);
select cmp_ok(
  (select amount from public.agent_earnings where mission_id = :'mission_l'::uuid and agent_id = :'bob_id'::uuid),
  '>',
  round((public.compute_quote('escort', 'Oradea', 1, 200 / 60.0, null, 'on_foot') ->> 'labor_component')::numeric * 0.55, 2),
  'which is more than for the same time booked from the start'
);
reset role;

-- ---------------------------------------------------------------------
-- Mission S: an hour of Escort that ran twenty minutes over, no tap
-- ---------------------------------------------------------------------
-- Booked with the coefficient written: the reserve is one block at the
-- price of an extension.
select tests.authenticate_as(:'alice_id'::uuid);
insert into public.missions (client_id, service_id, city, mobility, agent_count, duration_hours, scheduled_at)
select :'alice_id'::uuid, id, 'Oradea', 'on_foot', 1, 1, :'tuesday_noon'::timestamptz
from public.services where key = 'escort'
returning id as mission_s \gset
update public.missions set status = 'quoted' where id = :'mission_s'::uuid;
select public.create_quote_for_mission(:'mission_s'::uuid);
select tests.clear_authentication();
select hold_amount as hold_s from public.quotes where mission_id = :'mission_s'::uuid and kind = 'initial' \gset
set local role service_role;
select public.record_payment_event(:'mission_s'::uuid, 'auth', 'pi_ext_s_own', :'hold_s'::numeric, 'requires_capture');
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
select tests.clear_authentication();
select is(
  (select total_estimate from public.quotes where mission_id = :'mission_s'::uuid and kind = 'initial'),
  198.00,
  'the price of the booking itself does not change'
);
select is(:'hold_s'::numeric, 311.85, 'the reserve held on the card is one block at the price of an extension (198 + 113.85)');

update public.missions set started_at = now() - interval '1 hour 20 minutes' where id = :'mission_s'::uuid;
select tests.authenticate_as(:'bob_id'::uuid);
select public.complete_mission(:'mission_s'::uuid, 'an hour twenty, no extension') as done_s \gset
select tests.clear_authentication();

select is(
  (select total_estimate from public.quotes where mission_id = :'mission_s'::uuid and kind = 'final'),
  311.85,
  'time used past the booking with no extension bought costs what the extension would have cost'
);
select is(
  (:'done_s'::jsonb ->> 'capture_amount')::numeric,
  311.85,
  'and the reserve covers it'
);

-- ---------------------------------------------------------------------
-- Mission H: a Dedicated agent of three hours, extended by one
-- ---------------------------------------------------------------------
select tests.authenticate_as(:'alice_id'::uuid);
insert into public.missions (client_id, service_id, city, mobility, agent_count, duration_hours, scheduled_at)
select :'alice_id'::uuid, id, 'Oradea', 'on_foot', 1, 3, :'tuesday_noon'::timestamptz
from public.services where key = 'hourly'
returning id as mission_h \gset
update public.missions set status = 'quoted' where id = :'mission_h'::uuid;
select public.create_quote_for_mission(:'mission_h'::uuid);
select tests.clear_authentication();
select hold_amount as hold_h from public.quotes where mission_id = :'mission_h'::uuid and kind = 'initial' \gset
set local role service_role;
select public.record_payment_event(:'mission_h'::uuid, 'auth', 'pi_ext_h_own', :'hold_h'::numeric, 'requires_capture');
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
select tests.clear_authentication();
select is(:'hold_h'::numeric, 677.00, 'three hours (496.10) and one hour in reserve at the price of an extension (180.90)');

select tests.authenticate_as(:'alice_id'::uuid);
select is(
  public.mission_extension_offer(:'mission_h'::uuid),
  jsonb_build_object(
    'steps', jsonb_build_array(jsonb_build_object('hours', 1, 'total', 180.90)),
    'currency', 'RON', 'bought_hours', 3, 'surcharge_pct', 15.00
  ),
  'a Dedicated agent is offered one hour: 157.30 + 15% = 180.90 lei'
);
select (public.request_mission_overage(:'mission_h'::uuid, 1) ->> 'total')::numeric as ext_h1 \gset
select tests.clear_authentication();
set local role service_role;
select public.record_payment_event(:'mission_h'::uuid, 'overage_auth', 'pi_ext_h_1', :'ext_h1'::numeric, 'processing');
select public.record_payment_event(:'mission_h'::uuid, 'overage_auth', 'pi_ext_h_1', :'ext_h1'::numeric, 'requires_capture');
reset role;
select tests.authenticate_as(:'alice_id'::uuid);
select is(
  (public.mission_extension_offer(:'mission_h'::uuid) -> 'steps' -> 0 ->> 'total')::numeric,
  187.85,
  'the fifth hour: 163.35 + 15%'
);
select tests.clear_authentication();

update public.missions set started_at = now() - interval '3 hours 30 minutes' where id = :'mission_h'::uuid;
set local role service_role;
select is(
  (public.dispatcher_close_amounts(:'mission_h'::uuid, 'company') ->> 'agent_amount')::numeric,
  255.61,
  'closed by the company at three and a half hours: the agent''s share of the time worked, surcharge included (464.75 x 55%)'
);
reset role;

select tests.authenticate_as(:'bob_id'::uuid);
select public.complete_mission(:'mission_h'::uuid, 'three and a half hours, one extension paid') as done_h \gset
select tests.clear_authentication();

select is(
  (select total_estimate from public.quotes where mission_id = :'mission_h'::uuid and kind = 'final'),
  586.55,
  'three and a half hours: 496.10 booked and half an hour added, 15% dearer (78.65 + 11.80)'
);
select is(
  (
    select sum((l ->> 'amount')::numeric) from public.quotes q, jsonb_array_elements(q.breakdown) l
    where q.mission_id = :'mission_h'::uuid and q.kind = 'final'
  ),
  586.55,
  'the lines of a price with VAT on top add up to the total too'
);
set local role service_role;
select is(
  (select array_agg(stripe_payment_intent_id || ':' || amount::text order by stripe_payment_intent_id)
   from public.mission_capture_plan(:'mission_h'::uuid)),
  array['pi_ext_h_1:90.45', 'pi_ext_h_own:496.10'],
  'of the hour held at 180.90 lei only the half that was used is charged'
);

-- ---------------------------------------------------------------------
-- The rule itself
-- ---------------------------------------------------------------------
select is(
  (public.mission_time_quote('escort', 'Oradea', 1, 2, 3, null, 'on_foot') ->> 'total')::numeric,
  623.70,
  'Escort, two hours and one more: 396 + 198 x 1.15'
);
select is(
  (public.mission_time_quote('escort', 'Oradea', 1, 1, 1.5, null, 'on_foot') ->> 'total')::numeric,
  311.85,
  'Escort, one hour and 30 more minutes: 198 + 99 x 1.15'
);
select is(
  (public.mission_time_quote('escort', 'Oradea', 1, 2, 3, null, 'protego_vehicle') ->> 'total')::numeric,
  812.70,
  'with the PROTEGO vehicle, on the vehicle''s part too: 516 + 258 x 1.15'
);
select is(
  (public.mission_time_quote('escort', 'Oradea', 1, 2, 2.5, null, 'on_foot', true) ->> 'total')::numeric,
  638.60,
  'at night, on the night price: 496 + 124 x 1.15'
);
select is(
  (public.mission_time_quote('hourly', 'Oradea', 1, 3, 4, null, 'on_foot') ->> 'total')::numeric,
  677.00,
  'Dedicated agent, three hours and one more: 496.10 + 157.30 x 1.15'
);
select is(
  public.mission_time_quote('escort', 'Oradea', 1, 2, 1.5, null, 'on_foot'),
  public.compute_quote('escort', 'Oradea', 1, 1.5, null, 'on_foot'),
  'time within the booking is priced as before, to the letter'
);
select is(
  public.mission_time_quote('escort', 'Oradea', 1, 2, 2, null, 'on_foot'),
  public.compute_quote('escort', 'Oradea', 1, 2, null, 'on_foot'),
  'so is exactly the time booked'
);
select is(
  public.mission_time_quote('escort', 'Oradea', 1, null, 3, null, 'on_foot'),
  public.compute_quote('escort', 'Oradea', 1, 3, null, 'on_foot'),
  'and a time with nothing booked to measure it against'
);
select is(
  public.mission_time_quote('escort', 'Oradea', 1, 2, 2 + 4 / 60.0, null, 'on_foot'),
  public.compute_quote('escort', 'Oradea', 1, 2, null, 'on_foot'),
  'four minutes over are inside the grace of a block: nothing added, nothing surcharged'
);
select is(
  public.service_extension_step_hours('escort', 'Oradea'),
  0.5::numeric,
  'an Escort''s own step is one block'
);
select is(
  public.service_extension_step_hours('hourly', 'Oradea'),
  1::numeric,
  'a Dedicated agent''s is one hour'
);
reset role;

select * from finish();
rollback;
