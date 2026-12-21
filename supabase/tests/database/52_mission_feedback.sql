-- What the client can say once a mission is over: migration
-- 20261222100001_mission_feedback.sql.
begin;

select plan(43);

select tests.create_test_user('alice-fb') as alice_id \gset
select tests.create_test_user('zoe-fb') as zoe_id \gset
select tests.create_test_user('bob-fb') as bob_id \gset
select tests.create_test_user('carl-fb') as carl_id \gset
select tests.create_test_user('dana-fb') as dana_id \gset
select tests.create_test_user('adi-fb') as adi_id \gset

update public.profiles set role = 'dispatcher' where id = :'dana_id'::uuid;
update public.profiles set role = 'admin' where id = :'adi_id'::uuid;
update public.profiles set role = 'agent' where id in (:'bob_id'::uuid, :'carl_id'::uuid);
insert into public.agents (id, status, is_available)
values (:'bob_id'::uuid, 'active', true), (:'carl_id'::uuid, 'active', true);

-- A mission in a given state, carried by the agents given. Built by
-- hand: the test is about what happens after a mission, not about how
-- it gets there.
create function tests.fb_mission(p_client uuid, p_status public.mission_status, p_agents uuid[])
returns uuid
language plpgsql
as $$
declare
  v_id uuid;
  v_agent uuid;
begin
  insert into public.missions (client_id, service_id, city, mobility, agent_count, duration_hours, status)
  select p_client, id, 'Oradea', 'on_foot', greatest(coalesce(array_length(p_agents, 1), 1), 1), 0.5, p_status
  from public.services where key = 'escort'
  returning id into v_id;
  foreach v_agent in array p_agents loop
    insert into public.mission_offers (mission_id, agent_id, status, responded_at)
    values (v_id, v_agent, 'accepted', now());
  end loop;
  return v_id;
end;
$$;

select tests.fb_mission(:'alice_id'::uuid, 'done', array[:'bob_id'::uuid]) as m_done \gset
select tests.fb_mission(:'alice_id'::uuid, 'active', array[:'bob_id'::uuid]) as m_live \gset
select tests.fb_mission(:'alice_id'::uuid, 'cancelled_dispatcher', array[]::uuid[]) as m_cancelled \gset
select tests.fb_mission(:'alice_id'::uuid, 'done', array[:'bob_id'::uuid, :'carl_id'::uuid]) as m_team \gset
select tests.fb_mission(:'zoe_id'::uuid, 'done', array[:'bob_id'::uuid]) as z1 \gset
select tests.fb_mission(:'zoe_id'::uuid, 'done', array[:'bob_id'::uuid]) as z2 \gset
select tests.fb_mission(:'zoe_id'::uuid, 'done', array[:'bob_id'::uuid]) as z3 \gset
select tests.fb_mission(:'zoe_id'::uuid, 'done', array[:'bob_id'::uuid]) as z4 \gset

-- ---------------------------------------------------------------------
-- What exists, and who may call it
-- ---------------------------------------------------------------------
select has_table('public', 'mission_ratings', 'ratings have a table');
select has_table('public', 'mission_feedback', 'messages to dispatch have a table');
select ok(not has_function_privilege('anon', 'public.rate_mission(uuid, integer)', 'execute'), 'nobody rates without an account');
select ok(not has_function_privilege('anon', 'public.send_mission_feedback(uuid, text)', 'execute'), 'nobody writes to dispatch without an account');
select ok(not has_function_privilege('anon', 'public.handle_mission_feedback(uuid)', 'execute'), 'nobody takes a message up without an account');
select ok(not has_function_privilege('anon', 'public.mission_feedback_waiting()', 'execute'), 'the count is not public');

select tests.authenticate_as(:'alice_id'::uuid);

-- 7-8: the tables are written only through the functions
select throws_ok(
  format('insert into public.mission_ratings (mission_id, client_id, stars) values (%L, %L, 5)', :'m_done'::text, :'alice_id'::text),
  '42501', null, 'a client cannot write a rating row directly'
);
select throws_ok(
  format('insert into public.mission_feedback (mission_id, client_id, body) values (%L, %L, %L)', :'m_done'::text, :'alice_id'::text, 'x'),
  '42501', null, 'a client cannot write a message row directly'
);

-- ---------------------------------------------------------------------
-- The rating
-- ---------------------------------------------------------------------
-- 9: only a finished mission
select throws_ok(
  format('select public.rate_mission(%L, 5)', :'m_live'::text),
  'PT006', null, 'a mission still under way cannot be rated'
);

-- 10: only its own client
select tests.authenticate_as(:'zoe_id'::uuid);
select throws_ok(
  format('select public.rate_mission(%L, 1)', :'m_done'::text),
  '42501', null, 'another client cannot rate this mission'
);

-- 11-12: one to five
select tests.authenticate_as(:'alice_id'::uuid);
select throws_ok(format('select public.rate_mission(%L, 0)', :'m_done'::text), '22023', null, 'zero is not a rating');
select throws_ok(format('select public.rate_mission(%L, 6)', :'m_done'::text), '22023', null, 'six is not a rating');

-- 13-15: once
select is(public.rate_mission(:'m_done'::uuid, 4), true, 'the client rates the finished mission');
select is(public.rate_mission(:'m_done'::uuid, 1), false, 'a second rating changes nothing and says so');
select is(
  (select stars::integer from public.mission_ratings where mission_id = :'m_done'::uuid), 4,
  'the first rating stands'
);

-- 16: one rating does not make an agent's rating
select tests.clear_authentication();
reset role;
select is(
  (select rating from public.agents where id = :'bob_id'::uuid), null::numeric,
  'with one rating the agent shows none'
);

-- 17-18: shown from the fifth rating on
select tests.authenticate_as(:'zoe_id'::uuid);
select public.rate_mission(:'z1'::uuid, 5);
select public.rate_mission(:'z2'::uuid, 5);
select public.rate_mission(:'z3'::uuid, 4);
select tests.clear_authentication();
reset role;
select is(
  (select rating from public.agents where id = :'bob_id'::uuid), null::numeric,
  'with four ratings the agent still shows none'
);
select tests.authenticate_as(:'zoe_id'::uuid);
select public.rate_mission(:'z4'::uuid, 5);
select tests.clear_authentication();
reset role;
select is(
  (select rating from public.agents where id = :'bob_id'::uuid), 4.6::numeric,
  'with five ratings the agent shows their average'
);

-- 19-20: a team mission counts for each agent who carried it out
select tests.authenticate_as(:'alice_id'::uuid);
select public.rate_mission(:'m_team'::uuid, 2);
select tests.clear_authentication();
reset role;
select is(
  (select rating from public.agents where id = :'bob_id'::uuid), 4.2::numeric,
  'the team mission enters the first agent''s average'
);
select is(
  (select rating from public.agents where id = :'carl_id'::uuid), null::numeric,
  'the second agent has one rating and shows none'
);

-- An agent still cannot write their own rating, and a client cannot
-- write an agent's.
select tests.authenticate_as(:'carl_id'::uuid);
select throws_ok(
  format('update public.agents set rating = 5 where id = %L', :'carl_id'::text),
  'P0001', null, 'an agent cannot give themselves a rating'
);
select tests.authenticate_as(:'alice_id'::uuid);
update public.agents set rating = 1 where id = :'bob_id'::uuid;
select tests.clear_authentication();
reset role;
select is(
  (select rating from public.agents where id = :'bob_id'::uuid), 4.2::numeric,
  'a client cannot change an agent''s rating by hand'
);

-- 21-23: who reads the ratings
select tests.authenticate_as(:'bob_id'::uuid);
select is((select count(*)::integer from public.mission_ratings), 0, 'an agent does not read who rated what');
select tests.authenticate_as(:'zoe_id'::uuid);
select is((select count(*)::integer from public.mission_ratings), 4, 'a client reads only their own ratings');
select tests.authenticate_as(:'dana_id'::uuid);
select is((select count(*)::integer from public.mission_ratings), 6, 'dispatch reads all ratings');

-- ---------------------------------------------------------------------
-- "Ceva n-a fost în regulă?"
-- ---------------------------------------------------------------------
-- 24: not while the mission is live
select tests.authenticate_as(:'alice_id'::uuid);
select throws_ok(
  format('select public.send_mission_feedback(%L, %L)', :'m_live'::text, 'agentul întârzie'),
  'PT007', null, 'a live mission has the conversation and SOS, not this'
);

-- 25: only its own client
select tests.authenticate_as(:'zoe_id'::uuid);
select throws_ok(
  format('select public.send_mission_feedback(%L, %L)', :'m_done'::text, 'nu e misiunea mea'),
  '42501', null, 'another client cannot write about this mission'
);

-- 26-27: something to read, and not a book
select tests.authenticate_as(:'alice_id'::uuid);
select throws_ok(
  format('select public.send_mission_feedback(%L, %L)', :'m_done'::text, '   '),
  '22023', null, 'an empty message is refused'
);
select throws_ok(
  format('select public.send_mission_feedback(%L, %L)', :'m_done'::text, repeat('a', 1001)),
  '22023', null, 'a message over a thousand characters is refused'
);

-- 28-29: about a finished mission, and about a cancelled one
select isnt(
  public.send_mission_feedback(:'m_done'::uuid, '  Agentul a întârziat.  '), null,
  'the client writes to dispatch about the finished mission'
);
select lives_ok(
  format('select public.send_mission_feedback(%L, %L)', :'m_cancelled'::text, 'De ce a fost închisă?'),
  'the client writes about a mission that was called off'
);

-- 30-33: who sees them
select tests.authenticate_as(:'dana_id'::uuid);
select is(public.mission_feedback_waiting(), 2, 'dispatch is told two messages wait');
select tests.authenticate_as(:'alice_id'::uuid);
select is(public.mission_feedback_waiting(), 0, 'a client is told nothing about the queue');
select is((select count(*)::integer from public.mission_feedback), 2, 'the client reads their own messages');
select tests.authenticate_as(:'bob_id'::uuid);
select is((select count(*)::integer from public.mission_feedback), 0, 'the agent of the mission does not read them');

-- 34-38: taken up by dispatch, once
select tests.authenticate_as(:'dana_id'::uuid);
select id as fb_first from public.mission_feedback where mission_id = :'m_done'::uuid \gset
select tests.authenticate_as(:'alice_id'::uuid);
select throws_ok(
  format('select public.handle_mission_feedback(%L)', :'fb_first'::text),
  '42501', null, 'a client cannot mark a message as taken up'
);
select tests.authenticate_as(:'dana_id'::uuid);
select is(public.handle_mission_feedback(:'fb_first'::uuid), true, 'a dispatcher takes the message up');
select tests.authenticate_as(:'adi_id'::uuid);
select is(public.handle_mission_feedback(:'fb_first'::uuid), false, 'a colleague who comes second is told it was taken');
select is(
  (select handled_by from public.mission_feedback where id = :'fb_first'::uuid), :'dana_id'::uuid,
  'the first one to take it up stays on record'
);
select is(public.mission_feedback_waiting(), 1, 'one message still waits');

-- 39-40: three messages a mission, no more
select tests.authenticate_as(:'alice_id'::uuid);
select public.send_mission_feedback(:'m_done'::uuid, 'Al doilea mesaj.');
select lives_ok(
  format('select public.send_mission_feedback(%L, %L)', :'m_done'::text, 'Al treilea mesaj.'),
  'a third message about the same mission goes through'
);
select throws_ok(
  format('select public.send_mission_feedback(%L, %L)', :'m_done'::text, 'Al patrulea.'),
  'PT008', null, 'a fourth one is refused'
);

-- 41: kept as written, without the spaces around it
select is(
  (select body from public.mission_feedback where id = :'fb_first'::uuid), 'Agentul a întârziat.',
  'the message is stored trimmed'
);

select * from finish();
rollback;
