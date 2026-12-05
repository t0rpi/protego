-- B14: a mission with a paid extension or a continued ride is charged
-- in full, once: migration 20261205120001. The card holds of a mission
-- are read by payment intent, so rows written by the old webhook (the
-- same intent under two types) are read correctly too.
begin;

select plan(24);

-- ---------------------------------------------------------------------
-- People and dates
-- ---------------------------------------------------------------------
select tests.create_test_user('alice-plan') as alice_id \gset
select tests.create_test_user('erin-plan') as erin_id \gset
select tests.create_test_user('bob-plan') as bob_id \gset
select tests.create_test_user('dana-plan') as dana_id \gset

update public.profiles set role = 'dispatcher' where id = :'dana_id'::uuid;
update public.profiles set role = 'agent' where id = :'bob_id'::uuid;
update public.profiles set verification_level = 2 where id in (:'alice_id'::uuid, :'erin_id'::uuid);
insert into public.agents (id, status, is_available) values (:'bob_id'::uuid, 'active', true);

select
  (date_trunc('week', now() at time zone 'Europe/Bucharest') + interval '1 week 1 day 12 hours')
    at time zone 'Europe/Bucharest' as tuesday_noon
\gset

-- ---------------------------------------------------------------------
-- Mission L: an Escort with a paid extension, recorded the OLD way
-- ---------------------------------------------------------------------
-- 30 minutes booked, 198 lei held. The client asks for two extensions
-- and pays for one. The old webhook recorded the confirmed hold of the
-- extension a second time, as a plain "auth" on the mission, and left
-- the extension's own row at "processing".
select tests.authenticate_as(:'alice_id'::uuid);
insert into public.missions (client_id, service_id, city, mobility, agent_count, duration_hours, scheduled_at)
select :'alice_id'::uuid, id, 'Oradea', 'on_foot', 1, 0.5, :'tuesday_noon'::timestamptz
from public.services where key = 'escort'
returning id as mission_l \gset
update public.missions set status = 'quoted' where id = :'mission_l'::uuid;
select public.create_quote_for_mission(:'mission_l'::uuid);
select tests.clear_authentication();
set local role service_role;
select public.record_payment_event(:'mission_l'::uuid, 'auth', 'pi_plan_l_own', '198.00', 'requires_capture');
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
select tests.authenticate_as(:'alice_id'::uuid);
select (public.request_mission_overage(:'mission_l'::uuid, 0.5) ->> 'total')::numeric as ext_l \gset
select public.request_mission_overage(:'mission_l'::uuid, 0.5);
select tests.clear_authentication();
set local role service_role;
-- The paid extension, as the old code wrote it: its own row stuck at
-- "processing", plus a twin "auth" row once the bank confirmed.
select public.record_payment_event(:'mission_l'::uuid, 'overage_auth', 'pi_plan_l_ext', :'ext_l'::numeric, 'processing');
select public.record_payment_event(:'mission_l'::uuid, 'auth', 'pi_plan_l_ext', :'ext_l'::numeric, 'requires_capture');
-- The extension never paid: a card form opened and closed.
select public.record_payment_event(:'mission_l'::uuid, 'overage_auth', 'pi_plan_l_ext_unpaid', :'ext_l'::numeric, 'processing');

select is(
  (select array_agg(kind || ':' || stripe_payment_intent_id order by kind)
   from public.mission_payment_holds(:'mission_l'::uuid)),
  array['extension:pi_plan_l_ext', 'mission:pi_plan_l_own'],
  'the two holds are told apart by their payment intent: the mission''s own and the paid extension; the unpaid one is no hold'
);

select is(
  (select amount from public.mission_payment_holds(:'mission_l'::uuid) where kind = 'mission'),
  198.00,
  'the mission''s own hold is the 198 lei, not the extension'
);

select is(
  (select count(*) from public.mission_capture_plan(:'mission_l'::uuid)),
  0::bigint,
  'a mission that is not done has nothing to charge yet'
);
reset role;

-- What the app is told.
select tests.authenticate_as(:'alice_id'::uuid);
select is(public.mission_paid_extension_count(:'mission_l'::uuid), 1, 'the client sees one paid extension');
select tests.authenticate_as(:'bob_id'::uuid);
select is(public.mission_paid_extension_count(:'mission_l'::uuid), 1, 'the assigned agent sees one paid extension');
select is(
  (select paid_extensions from public.agent_mission_briefs where mission_id = :'mission_l'::uuid),
  1,
  'and so does the agent''s brief'
);
select tests.authenticate_as(:'dana_id'::uuid);
select is(public.mission_paid_extension_count(:'mission_l'::uuid), 1, 'the dispatcher sees it');
select tests.authenticate_as(:'erin_id'::uuid);
select is(public.mission_paid_extension_count(:'mission_l'::uuid), 0, 'someone who is not part of the mission is told 0');
select tests.clear_authentication();

-- 80 minutes: three blocks, 297 lei.
update public.missions set started_at = now() - interval '80 minutes' where id = :'mission_l'::uuid;
select tests.authenticate_as(:'bob_id'::uuid);
select public.complete_mission(:'mission_l'::uuid, 'eighty minutes, one extension paid') as done_l \gset
select tests.clear_authentication();

select is(
  (:'done_l'::jsonb ->> 'held_amount')::numeric,
  198.00,
  'the reserve is measured against the mission''s own hold'
);

select is(
  (:'done_l'::jsonb ->> 'capture_amount')::numeric,
  297.00 - :'ext_l'::numeric,
  'the mission''s own hold is charged what the paid extension does not cover'
);

set local role service_role;
select is(
  (select array_agg(kind || ':' || stripe_payment_intent_id || ':' || amount::text order by kind)
   from public.mission_capture_plan(:'mission_l'::uuid)),
  array[
    'extension:pi_plan_l_ext:' || :'ext_l'::numeric::text,
    'mission:pi_plan_l_own:' || (297.00 - :'ext_l'::numeric)::text
  ],
  'the plan charges both holds, each once'
);

select is(
  (select sum(amount) from public.mission_capture_plan(:'mission_l'::uuid)),
  297.00,
  'and the client pays 297 lei in all: the three blocks worked'
);

-- Once the charges went through, there is nothing left to charge.
select public.record_payment_event(
  :'mission_l'::uuid, 'capture', 'pi_plan_l_own', 297.00 - :'ext_l'::numeric, 'succeeded'
);
select public.record_payment_event(:'mission_l'::uuid, 'overage_auth', 'pi_plan_l_ext', :'ext_l'::numeric, 'succeeded');

select is(
  (select count(*) from public.mission_capture_plan(:'mission_l'::uuid)),
  0::bigint,
  'asking again after the charges returns nothing: no hold is charged twice'
);
reset role;

-- ---------------------------------------------------------------------
-- Mission N: the same, recorded the NEW way
-- ---------------------------------------------------------------------
select tests.authenticate_as(:'alice_id'::uuid);
insert into public.missions (client_id, service_id, city, mobility, agent_count, duration_hours, scheduled_at)
select :'alice_id'::uuid, id, 'Oradea', 'on_foot', 1, 0.5, :'tuesday_noon'::timestamptz
from public.services where key = 'escort'
returning id as mission_n \gset
update public.missions set status = 'quoted' where id = :'mission_n'::uuid;
select public.create_quote_for_mission(:'mission_n'::uuid);
select tests.clear_authentication();
set local role service_role;
select public.record_payment_event(:'mission_n'::uuid, 'auth', 'pi_plan_n_own', '198.00', 'requires_capture');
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
select (public.request_mission_overage(:'mission_n'::uuid, 0.5) ->> 'total')::numeric as ext_n \gset
select tests.clear_authentication();
set local role service_role;
select public.record_payment_event(:'mission_n'::uuid, 'overage_auth', 'pi_plan_n_ext', :'ext_n'::numeric, 'processing');
select public.record_payment_event(:'mission_n'::uuid, 'overage_auth', 'pi_plan_n_ext', :'ext_n'::numeric, 'requires_capture');
reset role;
update public.missions set started_at = now() - interval '55 minutes' where id = :'mission_n'::uuid;
select tests.authenticate_as(:'bob_id'::uuid);
select public.complete_mission(:'mission_n'::uuid, 'fifty-five minutes, one extension paid') as done_n \gset
select tests.clear_authentication();

set local role service_role;
select is(
  (select array_agg(kind || ':' || amount::text order by kind) from public.mission_capture_plan(:'mission_n'::uuid)),
  array['extension:' || :'ext_n'::numeric::text, 'mission:99.00'],
  'booked 30, extended by 30, lasted 55: the offer from the mission''s hold, the extension from its own, the reserve untouched'
);
reset role;

-- ---------------------------------------------------------------------
-- Mission R: Protect Ride continued to another address
-- ---------------------------------------------------------------------
select tests.authenticate_as(:'alice_id'::uuid);
insert into public.missions (client_id, service_id, city, mobility, agent_count, distance_km, scheduled_at)
select :'alice_id'::uuid, id, 'Oradea', 'protego_vehicle', 1, 4.2, :'tuesday_noon'::timestamptz
from public.services where key = 'protect_ride'
returning id as mission_r \gset
update public.missions set status = 'quoted' where id = :'mission_r'::uuid;
select public.create_quote_for_mission(:'mission_r'::uuid);
select tests.clear_authentication();
set local role service_role;
select public.record_payment_event(:'mission_r'::uuid, 'auth', 'pi_plan_r_own', '79.00', 'requires_capture');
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
select tests.clear_authentication();
set local role service_role;
-- The next leg, paid: recorded the old way (its own row at "processing",
-- a twin "auth" row once the bank confirmed).
select public.record_payment_event(:'mission_r'::uuid, 'segment_auth', 'pi_plan_r_leg', '49.00', 'processing');
select public.record_payment_event(:'mission_r'::uuid, 'auth', 'pi_plan_r_leg', '49.00', 'requires_capture');
reset role;
select tests.authenticate_as(:'bob_id'::uuid);
select public.complete_mission(:'mission_r'::uuid, 'two legs') as done_r \gset
select tests.clear_authentication();

select is(
  (:'done_r'::jsonb ->> 'capture_amount')::numeric,
  79.00,
  'the mission itself is charged its 79 lei'
);

set local role service_role;
select is(
  (select array_agg(kind || ':' || stripe_payment_intent_id || ':' || amount::text order by kind)
   from public.mission_capture_plan(:'mission_r'::uuid)),
  array['mission:pi_plan_r_own:79.00', 'segment:pi_plan_r_leg:49.00'],
  'and the paid next leg is charged from its own hold: it used to be charged by nothing'
);
reset role;

-- ---------------------------------------------------------------------
-- A hold that the bank released is no hold
-- ---------------------------------------------------------------------
select tests.authenticate_as(:'alice_id'::uuid);
insert into public.missions (client_id, service_id, city, mobility, agent_count, duration_hours, scheduled_at)
select :'alice_id'::uuid, id, 'Oradea', 'on_foot', 1, 0.5, :'tuesday_noon'::timestamptz
from public.services where key = 'escort'
returning id as mission_x \gset
update public.missions set status = 'quoted' where id = :'mission_x'::uuid;
select public.create_quote_for_mission(:'mission_x'::uuid);
select tests.clear_authentication();
set local role service_role;
select public.record_payment_event(:'mission_x'::uuid, 'auth', 'pi_plan_x_own', '198.00', 'requires_capture');

select is(
  (select count(*) from public.mission_payment_holds(:'mission_x'::uuid)),
  1::bigint,
  'a hold confirmed by the bank is a hold'
);

-- Released, as the new webhook records it (the authorisation itself is marked).
select public.record_payment_event(:'mission_x'::uuid, 'auth', 'pi_plan_x_own', '198.00', 'canceled');
select is(
  (select count(*) from public.mission_payment_holds(:'mission_x'::uuid)),
  0::bigint,
  'once the bank released it, it is no longer one'
);

-- Released, as the old webhook recorded it (a separate "refund" row).
select public.record_payment_event(:'mission_x'::uuid, 'auth', 'pi_plan_x_second', '198.00', 'requires_capture');
select public.record_payment_event(:'mission_x'::uuid, 'refund', 'pi_plan_x_second', '0', 'canceled');
select is(
  (select count(*) from public.mission_payment_holds(:'mission_x'::uuid)),
  0::bigint,
  'the same when the release was recorded the old way'
);
reset role;

-- ---------------------------------------------------------------------
-- Who may call what
-- ---------------------------------------------------------------------
select is(
  has_function_privilege('authenticated', 'public.mission_payment_holds(uuid)', 'execute'),
  false,
  'the holds of a mission are for the server only'
);
select is(
  has_function_privilege('authenticated', 'public.mission_capture_plan(uuid)', 'execute'),
  false,
  'the plan of what to charge is for the server only'
);
select is(
  has_function_privilege('anon', 'public.mission_paid_extension_count(uuid)', 'execute'),
  false,
  'the count of paid extensions is not callable without an account'
);
select is(
  has_function_privilege('authenticated', 'public.mission_paid_extension_count(uuid)', 'execute'),
  true,
  'a signed-in user may ask for it (and gets 0 for a mission that is not theirs)'
);
select is(
  has_function_privilege('anon', 'public.complete_mission(uuid, text)', 'execute'),
  false,
  'complete_mission() is still not callable without an account'
);

select * from finish();
rollback;
