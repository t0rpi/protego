-- An offer goes to every available agent at once, the first to accept
-- gets the mission, and an agent has three minutes to answer:
-- migration 20261205150001 (founder decision of 2026-12-05).
begin;

select plan(27);

-- ---------------------------------------------------------------------
-- People
-- ---------------------------------------------------------------------
select tests.create_test_user('alice-offer') as alice_id \gset
select tests.create_test_user('bob-offer') as bob_id \gset
select tests.create_test_user('carl-offer') as carl_id \gset
select tests.create_test_user('erin-offer') as erin_id \gset
select tests.create_test_user('frank-offer') as frank_id \gset
select tests.create_test_user('dana-offer') as dana_id \gset

update public.profiles set role = 'dispatcher' where id = :'dana_id'::uuid;
update public.profiles set role = 'agent'
where id in (:'bob_id'::uuid, :'carl_id'::uuid, :'erin_id'::uuid, :'frank_id'::uuid);
update public.profiles set verification_level = 2 where id = :'alice_id'::uuid;
insert into public.agents (id, status, is_available) values
  (:'bob_id'::uuid, 'active', true),
  (:'carl_id'::uuid, 'active', true),
  (:'erin_id'::uuid, 'active', false),   -- off shift
  (:'frank_id'::uuid, 'active', true);   -- will be on another mission

select
  (date_trunc('week', now() at time zone 'Europe/Bucharest') + interval '1 week 1 day 12 hours')
    at time zone 'Europe/Bucharest' as tuesday_noon
\gset

-- ---------------------------------------------------------------------
-- The setting
-- ---------------------------------------------------------------------
select is(
  (select offer_seconds from public.dispatch_settings where city = 'Oradea'),
  180,
  'in Oradea an agent has three minutes to answer an offer'
);
select is(public.offer_window_seconds('Oradea'), 180, 'the function reads it');
select is(public.offer_window_seconds('A city with no row'), 180, 'a city with no row of its own gets three minutes too');
select throws_ok(
  $$update public.dispatch_settings set offer_seconds = 10 where city = 'Oradea'$$,
  '23514',
  null,
  'ten seconds is refused: the window is between 30 seconds and 15 minutes'
);

-- ---------------------------------------------------------------------
-- Three confirmed missions with the amount held, and one without
-- ---------------------------------------------------------------------
select tests.authenticate_as(:'alice_id'::uuid);
insert into public.missions (client_id, service_id, city, mobility, agent_count, duration_hours, scheduled_at)
select :'alice_id'::uuid, id, 'Oradea', 'on_foot', 1, 0.5, :'tuesday_noon'::timestamptz
from public.services where key = 'escort'
returning id as mission_f \gset
insert into public.missions (client_id, service_id, city, mobility, agent_count, duration_hours, scheduled_at)
select :'alice_id'::uuid, id, 'Oradea', 'on_foot', 1, 0.5, :'tuesday_noon'::timestamptz
from public.services where key = 'escort'
returning id as mission_1 \gset
insert into public.missions (client_id, service_id, city, mobility, agent_count, duration_hours, scheduled_at)
select :'alice_id'::uuid, id, 'Oradea', 'on_foot', 1, 0.5, :'tuesday_noon'::timestamptz
from public.services where key = 'escort'
returning id as mission_2 \gset
insert into public.missions (client_id, service_id, city, mobility, agent_count, duration_hours, scheduled_at)
select :'alice_id'::uuid, id, 'Oradea', 'on_foot', 1, 0.5, :'tuesday_noon'::timestamptz
from public.services where key = 'escort'
returning id as mission_x \gset
update public.missions set status = 'quoted'
where id in (:'mission_f'::uuid, :'mission_1'::uuid, :'mission_2'::uuid, :'mission_x'::uuid);
select public.create_quote_for_mission(:'mission_f'::uuid);
select public.create_quote_for_mission(:'mission_1'::uuid);
select public.create_quote_for_mission(:'mission_2'::uuid);
select public.create_quote_for_mission(:'mission_x'::uuid);
select tests.clear_authentication();
set local role service_role;
select public.record_payment_event(:'mission_f'::uuid, 'auth', 'pi_offer_f', '198.00', 'requires_capture');
select public.record_payment_event(:'mission_1'::uuid, 'auth', 'pi_offer_1', '198.00', 'requires_capture');
select public.record_payment_event(:'mission_2'::uuid, 'auth', 'pi_offer_2', '198.00', 'requires_capture');
select public.record_payment_event(:'mission_x'::uuid, 'auth', 'pi_offer_x', '198.00', 'requires_capture');
reset role;
select tests.authenticate_as(:'alice_id'::uuid);
update public.missions set status = 'confirmed'
where id in (:'mission_f'::uuid, :'mission_1'::uuid, :'mission_2'::uuid, :'mission_x'::uuid);
select tests.clear_authentication();
-- Mission X: the bank released the hold after confirmation.
set local role service_role;
select public.record_payment_event(:'mission_x'::uuid, 'auth', 'pi_offer_x', '198.00', 'canceled');
reset role;

-- Frank takes mission F: from here on he is on a mission under way.
select tests.authenticate_as(:'dana_id'::uuid);
select public.create_mission_offer(:'mission_f'::uuid, :'frank_id'::uuid) as offer_f \gset
select tests.authenticate_as(:'frank_id'::uuid);
select public.accept_mission_offer(:'offer_f'::uuid);

-- ---------------------------------------------------------------------
-- An offer to an agent the dispatcher picks
-- ---------------------------------------------------------------------
select tests.authenticate_as(:'dana_id'::uuid);
select public.create_mission_offer(:'mission_1'::uuid, :'bob_id'::uuid) as offer_1_bob \gset
select is(
  (select round(extract(epoch from expires_at - offered_at))::integer
   from public.mission_offers where id = :'offer_1_bob'::uuid),
  180,
  'the offer is open for three minutes'
);
select lives_ok(
  format('select public.create_mission_offer(%L, %L)', :'mission_1'::text, :'carl_id'::text),
  'a second agent can be offered the same mission while the first has not answered'
);
select throws_ok(
  format('select public.create_mission_offer(%L, %L)', :'mission_1'::text, :'bob_id'::text),
  'P0001',
  null,
  'but not the same agent twice'
);
select id as offer_1_carl from public.mission_offers
where mission_id = :'mission_1'::uuid and agent_id = :'carl_id'::uuid \gset

-- The first to accept gets it.
select tests.authenticate_as(:'bob_id'::uuid);
select lives_ok(
  format('select public.accept_mission_offer(%L)', :'offer_1_bob'::text),
  'the first agent accepts'
);
select tests.clear_authentication();
select is(
  (select status::text from public.missions where id = :'mission_1'::uuid),
  'assigned',
  'the mission is his'
);
select is(
  (select status::text from public.mission_offers where id = :'offer_1_carl'::uuid),
  'declined',
  'the other agent''s offer is closed'
);
select tests.authenticate_as(:'carl_id'::uuid);
select throws_ok(
  format('select public.accept_mission_offer(%L)', :'offer_1_carl'::text),
  'PT003',
  null,
  'and if he taps Accept a moment later, he is told the mission was taken'
);
select tests.clear_authentication();
select is(
  (select count(*) from public.mission_offers where mission_id = :'mission_1'::uuid and status = 'accepted'),
  1::bigint,
  'one accepted offer on the mission, never two'
);

-- ---------------------------------------------------------------------
-- An offer to everyone who can take the mission now
-- ---------------------------------------------------------------------
select tests.authenticate_as(:'alice_id'::uuid);
select throws_ok(
  format('select public.offer_mission_to_available_agents(%L)', :'mission_2'::text),
  'P0001',
  null,
  'a client cannot send offers'
);
select tests.authenticate_as(:'carl_id'::uuid);
select throws_ok(
  format('select public.offer_mission_to_available_agents(%L)', :'mission_2'::text),
  'P0001',
  null,
  'nor can an agent'
);

select tests.authenticate_as(:'dana_id'::uuid);
select throws_ok(
  format('select public.offer_mission_to_available_agents(%L)', :'mission_x'::text),
  'PT002',
  null,
  'no offer goes out for a mission whose amount is no longer held on the card'
);

select public.offer_mission_to_available_agents(:'mission_2'::uuid) as sent_2 \gset
select tests.clear_authentication();

select is(
  :'sent_2'::integer,
  (select count(*)::integer from public.mission_offers where mission_id = :'mission_2'::uuid and status = 'pending'),
  'the answer is how many offers went out'
);
select is(
  (select count(*) from public.mission_offers
   where mission_id = :'mission_2'::uuid and agent_id = :'carl_id'::uuid and status = 'pending'),
  1::bigint,
  'an available agent gets the offer'
);
select is(
  (select count(*) from public.mission_offers
   where mission_id = :'mission_2'::uuid and agent_id = :'erin_id'::uuid),
  0::bigint,
  'an agent who is off shift does not'
);
select is(
  (select count(*) from public.mission_offers
   where mission_id = :'mission_2'::uuid and agent_id = :'frank_id'::uuid),
  0::bigint,
  'nor one who is on another mission under way'
);
select is(
  (select count(*) from public.mission_offers
   where mission_id = :'mission_2'::uuid and agent_id = :'bob_id'::uuid),
  0::bigint,
  'nor the one who has just taken mission 1'
);
select is(
  (select count(distinct expires_at) from public.mission_offers where mission_id = :'mission_2'::uuid),
  1::bigint,
  'everyone has the same three minutes'
);

select tests.authenticate_as(:'dana_id'::uuid);
select is(
  public.offer_mission_to_available_agents(:'mission_2'::uuid),
  0,
  'sending again while the offers are still waiting sends nothing twice'
);
select tests.clear_authentication();

-- ---------------------------------------------------------------------
-- The window can be changed without new code
-- ---------------------------------------------------------------------
select tests.authenticate_as(:'alice_id'::uuid);
update public.dispatch_settings set offer_seconds = 30 where city = 'Oradea';
select tests.clear_authentication();
select is(
  (select offer_seconds from public.dispatch_settings where city = 'Oradea'),
  180,
  'a client cannot change the setting'
);

update public.dispatch_settings set offer_seconds = 60 where city = 'Oradea';
select tests.authenticate_as(:'dana_id'::uuid);
select public.create_mission_offer(:'mission_2'::uuid, :'bob_id'::uuid) as offer_2_bob \gset
select tests.clear_authentication();
select is(
  (select round(extract(epoch from expires_at - offered_at))::integer
   from public.mission_offers where id = :'offer_2_bob'::uuid),
  60,
  'after the setting is changed, the next offer follows it'
);

-- ---------------------------------------------------------------------
-- Who may call what
-- ---------------------------------------------------------------------
select is(
  has_function_privilege('anon', 'public.offer_mission_to_available_agents(uuid)', 'execute')
    or has_function_privilege('anon', 'public.offer_window_seconds(text)', 'execute')
    or has_function_privilege('anon', 'public.accept_mission_offer(uuid)', 'execute'),
  false,
  'none of this is callable without an account'
);
select is(
  has_table_privilege('anon', 'public.dispatch_settings', 'select'),
  false,
  'nor is the setting readable without one'
);
select is(
  has_function_privilege('authenticated', 'public.offer_mission_to_available_agents(uuid)', 'execute'),
  true,
  'a signed-in user may call it (and is refused unless a dispatcher or an admin)'
);

select * from finish();
rollback;
