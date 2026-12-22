-- A mission with a team of two or three agents: migration
-- 20261222120001_mission_team.sql (registry B8).
begin;

select plan(57);

-- ---------------------------------------------------------------------
-- People
-- ---------------------------------------------------------------------
select tests.create_test_user('alice-team') as alice_id \gset
select tests.create_test_user('bob-team') as bob_id \gset
select tests.create_test_user('carl-team') as carl_id \gset
select tests.create_test_user('emil-team') as emil_id \gset
select tests.create_test_user('fana-team') as fana_id \gset
select tests.create_test_user('dana-team') as dana_id \gset

update public.profiles set role = 'dispatcher' where id = :'dana_id'::uuid;
update public.profiles set role = 'agent'
where id in (:'bob_id'::uuid, :'carl_id'::uuid, :'emil_id'::uuid, :'fana_id'::uuid);
update public.profiles set verification_level = 2 where id = :'alice_id'::uuid;
insert into public.agents (id, status, is_available)
values
  (:'bob_id'::uuid, 'active', true), (:'carl_id'::uuid, 'active', true),
  (:'emil_id'::uuid, 'active', true), (:'fana_id'::uuid, 'active', true);

-- A booking by alice, paid and waiting for agents. Goes through the
-- real functions: the offer and the hold are the ones the server makes.
create function pg_temp.paid_mission(p_client uuid, p_service text, p_agents integer, p_hours numeric)
returns uuid
language plpgsql
as $$
declare
  v_id uuid;
  v_hold numeric;
begin
  perform tests.authenticate_as(p_client);
  insert into public.missions (client_id, service_id, city, mobility, agent_count, duration_hours)
  select p_client, id, 'Oradea', 'on_foot', p_agents, p_hours
  from public.services where key = p_service
  returning id into v_id;
  update public.missions set status = 'quoted' where id = v_id;
  perform public.create_quote_for_mission(v_id);
  perform tests.clear_authentication();
  select coalesce(q.hold_amount, q.total_estimate) into v_hold
  from public.quotes q where q.mission_id = v_id and q.kind = 'initial';
  set local role service_role;
  perform public.record_payment_event(
    v_id, 'auth'::public.payment_type, 'pi_team_' || v_id::text, v_hold, 'requires_capture'::public.payment_status
  );
  reset role;
  perform tests.authenticate_as(p_client);
  update public.missions set status = 'confirmed' where id = v_id;
  perform tests.clear_authentication();
  return v_id;
end;
$$;

-- ---------------------------------------------------------------------
-- What exists, and who may call it
-- ---------------------------------------------------------------------
select ok(not has_function_privilege('anon', 'public.mission_team(uuid)', 'execute'), 'nobody reads a team without an account');
select ok(has_function_privilege('authenticated', 'public.mission_team(uuid)', 'execute'), 'a signed-in user may ask for a team (and gets only their own)');
select ok(
  not has_function_privilege('authenticated', 'public.mission_lead_agent(uuid)', 'execute')
    and not has_function_privilege('authenticated', 'public.mission_accepted_count(uuid)', 'execute'),
  'the two helpers are internal'
);

-- ---------------------------------------------------------------------
-- Two agents: Escort, 30 minutes
-- ---------------------------------------------------------------------
select pg_temp.paid_mission(:'alice_id'::uuid, 'escort', 2, 0.5) as m2 \gset

select tests.authenticate_as(:'dana_id'::uuid);
select public.create_mission_offer(:'m2'::uuid, :'bob_id'::uuid) as o2_bob \gset
select public.create_mission_offer(:'m2'::uuid, :'carl_id'::uuid) as o2_carl \gset
select public.create_mission_offer(:'m2'::uuid, :'emil_id'::uuid) as o2_emil \gset

-- 4-9: the first agent accepts; the mission waits for the second
select tests.authenticate_as(:'bob_id'::uuid);
select lives_ok(format('select public.accept_mission_offer(%L)', :'o2_bob'::text), 'the first agent accepts');
select tests.clear_authentication();
select is(
  (select status::text from public.missions where id = :'m2'::uuid), 'confirmed',
  'with one of two agents the mission stays in the queue'
);
select is(
  (select status::text from public.mission_offers where id = :'o2_carl'::uuid), 'pending',
  'the other offers stay open'
);
select tests.authenticate_as(:'bob_id'::uuid);
select is(
  (select team_accepted::integer from public.agent_mission_briefs where offer_id = :'o2_bob'::uuid), 1,
  'the agent who accepted is told how far the team is'
);
select is(
  (select is_team_lead from public.agent_mission_briefs where offer_id = :'o2_bob'::uuid), true,
  'the first to accept leads the team'
);
select throws_ok(
  format('update public.missions set status = %L where id = %L', 'enroute', :'m2'::text),
  'P0001', null, 'nobody sets off before the team is complete'
);

-- 10-11: the dispatcher goes on offering, but not to the same agent
select tests.authenticate_as(:'dana_id'::uuid);
select throws_ok(
  format('select public.create_mission_offer(%L, %L)', :'m2'::text, :'bob_id'::text),
  'P0001', null, 'an agent already on the team is not offered the mission again'
);
select is(
  (select count(*)::integer from public.client_mission_agents(:'m2'::uuid)), 1,
  'dispatch sees who has accepted so far'
);

-- 12: the client sees the agent who accepted, as before, only after acceptance
select tests.authenticate_as(:'alice_id'::uuid);
select is(
  (select count(*)::integer from public.client_mission_agents(:'m2'::uuid)), 1,
  'the client sees the first agent while the team fills'
);

-- 13-16: the second agent completes the team
select tests.authenticate_as(:'carl_id'::uuid);
select lives_ok(format('select public.accept_mission_offer(%L)', :'o2_carl'::text), 'the second agent accepts');
select is(
  (select is_team_lead from public.agent_mission_briefs where offer_id = :'o2_carl'::uuid), false,
  'the second agent does not lead'
);
select tests.clear_authentication();
select is(
  (select status::text from public.missions where id = :'m2'::uuid), 'assigned',
  'with both agents the mission is assigned'
);
select is(
  (select status::text from public.mission_offers where id = :'o2_emil'::uuid), 'declined',
  'the offer still out is closed'
);

-- 17: a third agent is too late
select tests.authenticate_as(:'emil_id'::uuid);
select throws_ok(
  format('select public.accept_mission_offer(%L)', :'o2_emil'::text),
  'PT003', null, 'a third agent is told the team is complete'
);

-- 18-21: who sees the team
select is(
  (select count(*)::integer from public.mission_team(:'m2'::uuid)), 0,
  'an agent outside the team sees nobody'
);
select tests.authenticate_as(:'alice_id'::uuid);
select is(
  (select count(*)::integer from public.mission_team(:'m2'::uuid)), 0,
  'the client does not use this function (theirs is client_mission_agents)'
);
select tests.authenticate_as(:'carl_id'::uuid);
select results_eq(
  format('select is_lead, is_me from public.mission_team(%L)', :'m2'::text),
  $$ values (true, false), (false, true) $$,
  'a member sees the team, lead first, and which one they are'
);
select tests.authenticate_as(:'dana_id'::uuid);
select is(
  (select count(*)::integer from public.mission_team(:'m2'::uuid)), 2,
  'dispatch sees the team'
);

-- 22-25: the lead moves the mission; the other member cannot
select tests.authenticate_as(:'carl_id'::uuid);
select throws_ok(
  format('update public.missions set status = %L where id = %L', 'enroute', :'m2'::text),
  'PT009', null, 'a member who is not the lead cannot say the team has set off'
);
select tests.authenticate_as(:'bob_id'::uuid);
select lives_ok(
  format('update public.missions set status = %L where id = %L', 'enroute', :'m2'::text),
  'the lead says the team has set off'
);
select tests.authenticate_as(:'carl_id'::uuid);
select throws_ok(
  format('update public.missions set status = %L where id = %L', 'arrived', :'m2'::text),
  'PT009', null, 'nor that it has arrived'
);
select tests.authenticate_as(:'bob_id'::uuid);
select lives_ok(
  format('update public.missions set status = %L where id = %L', 'arrived', :'m2'::text),
  'the lead marks the arrival'
);

-- 26-27: the code is taken by the lead
select tests.clear_authentication();
select verification_code as code2 from public.missions where id = :'m2'::uuid \gset
select tests.authenticate_as(:'carl_id'::uuid);
select throws_ok(
  format('select public.start_mission_protection(%L, %L)', :'m2'::text, :'code2'),
  'PT009', null, 'a member who is not the lead cannot start the protection'
);
select tests.authenticate_as(:'bob_id'::uuid);
select lives_ok(
  format('select public.start_mission_protection(%L, %L)', :'m2'::text, :'code2'),
  'the lead starts it with the client''s code'
);

-- 28-29: the end
select tests.authenticate_as(:'carl_id'::uuid);
select throws_ok(
  format('select public.complete_mission(%L, %L)', :'m2'::text, 'gata'),
  'PT009', null, 'a member who is not the lead cannot end the mission'
);
select tests.authenticate_as(:'bob_id'::uuid);
select lives_ok(
  format('select public.complete_mission(%L, %L)', :'m2'::text, 'Misiune fara incidente.'),
  'the lead ends it'
);

-- 30-33: both agents are paid, each their half
select tests.clear_authentication();
select is(
  (select count(*)::integer from public.agent_earnings where mission_id = :'m2'::uuid), 2,
  'one earnings row for each agent of the team'
);
select is(
  (select count(distinct amount)::integer from public.agent_earnings where mission_id = :'m2'::uuid), 1,
  'the two are paid the same'
);
select is(
  (select amount from public.agent_earnings where mission_id = :'m2'::uuid and agent_id = :'carl_id'::uuid),
  (
    select round(q.labor_component * pc.agent_share_pct / 2, 2)
    from public.quotes q
    join public.missions m on m.id = q.mission_id
    join public.pricing_config pc on pc.service_id = m.service_id and pc.city = m.city
    where q.mission_id = :'m2'::uuid and q.kind = 'final'
  ),
  'each gets half of the agents'' share of the labour (not all of it, as one agent used to)'
);
select is(
  (select agent_id from public.mission_reports where mission_id = :'m2'::uuid), :'bob_id'::uuid,
  'the report is the lead''s'
);

-- ---------------------------------------------------------------------
-- Three agents: Dedicated agent, 2 hours; people step out and come in
-- ---------------------------------------------------------------------
select pg_temp.paid_mission(:'alice_id'::uuid, 'hourly', 3, 2) as m3 \gset
select tests.authenticate_as(:'dana_id'::uuid);
select public.create_mission_offer(:'m3'::uuid, :'bob_id'::uuid) as o3_bob \gset
select public.create_mission_offer(:'m3'::uuid, :'carl_id'::uuid) as o3_carl \gset
select public.create_mission_offer(:'m3'::uuid, :'emil_id'::uuid) as o3_emil \gset

select tests.authenticate_as(:'bob_id'::uuid);
select public.accept_mission_offer(:'o3_bob'::uuid);
select tests.authenticate_as(:'carl_id'::uuid);
select public.accept_mission_offer(:'o3_carl'::uuid);

-- 34: two of three is not a team yet
select tests.clear_authentication();
select is(
  (select status::text from public.missions where id = :'m3'::uuid), 'confirmed',
  'two of three agents: still in the queue'
);

-- 35-36: an agent who waits may step out; the mission stays where it is
select tests.authenticate_as(:'carl_id'::uuid);
select lives_ok(format('select public.agent_cancel_mission(%L)', :'m3'::text), 'an agent who has accepted and waits can step out');
select tests.clear_authentication();
select is(
  (select public.mission_accepted_count(:'m3'::uuid)), 1,
  'and is no longer counted'
);

-- 37-38: emil and fana complete it
select tests.authenticate_as(:'emil_id'::uuid);
select public.accept_mission_offer(:'o3_emil'::uuid);
select tests.authenticate_as(:'dana_id'::uuid);
select public.create_mission_offer(:'m3'::uuid, :'fana_id'::uuid) as o3_fana \gset
select tests.authenticate_as(:'fana_id'::uuid);
select lives_ok(format('select public.accept_mission_offer(%L)', :'o3_fana'::text), 'the third agent accepts');
select tests.clear_authentication();
select is(
  (select status::text from public.missions where id = :'m3'::uuid), 'assigned',
  'three of three: assigned'
);

-- 39-41: a member steps out after that: back to the queue, the others stay
select tests.authenticate_as(:'fana_id'::uuid);
select lives_ok(format('select public.agent_cancel_mission(%L)', :'m3'::text), 'a member steps out of a complete team');
select tests.clear_authentication();
select is(
  (select status::text || ' / ' || elevated_priority::text from public.missions where id = :'m3'::uuid), 'confirmed / true',
  'the mission goes back to the queue, at the front'
);
select is(
  (select public.mission_accepted_count(:'m3'::uuid)), 2,
  'the two who remain are still on it'
);

-- 42-43: the lead steps out: the next one leads
select tests.authenticate_as(:'bob_id'::uuid);
select public.agent_cancel_mission(:'m3'::uuid);
select tests.clear_authentication();
select is(
  (select public.mission_lead_agent(:'m3'::uuid)), :'emil_id'::uuid,
  'when the lead steps out, the next to have accepted leads'
);

-- bob and carl come back; the team is complete again, emil leads
select tests.authenticate_as(:'dana_id'::uuid);
select public.create_mission_offer(:'m3'::uuid, :'bob_id'::uuid) as o3_bob2 \gset
select public.create_mission_offer(:'m3'::uuid, :'carl_id'::uuid) as o3_carl2 \gset
select tests.authenticate_as(:'bob_id'::uuid);
select public.accept_mission_offer(:'o3_bob2'::uuid);
select tests.authenticate_as(:'carl_id'::uuid);
select public.accept_mission_offer(:'o3_carl2'::uuid);
select tests.authenticate_as(:'bob_id'::uuid);
select throws_ok(
  format('update public.missions set status = %L where id = %L', 'enroute', :'m3'::text),
  'PT009', null, 'the former lead, back on the team, does not lead any more'
);

-- 44-48: the team is on its way and the client gives up: dispatch closes
-- it for the client; the fee is the client's, each agent gets a third
select tests.authenticate_as(:'emil_id'::uuid);
update public.missions set status = 'enroute' where id = :'m3'::uuid;
select tests.authenticate_as(:'dana_id'::uuid);
select public.preview_dispatcher_close(:'m3'::uuid, 'client') as preview3 \gset
select is(
  (:'preview3'::jsonb ->> 'team_size')::integer, 3,
  'the dispatcher is told how many agents are on the mission'
);
select ok(
  (:'preview3'::jsonb ->> 'client_amount')::numeric > 0,
  'with the team on its way, giving up costs the client the fee'
);
select lives_ok(
  format('select public.dispatcher_close_mission(%L, %L, %L)', :'m3'::text, 'Clientul a renuntat, echipa era pe drum.', 'client'),
  'dispatch closes it'
);
select tests.clear_authentication();
select is(
  (select count(*)::integer from public.agent_earnings where mission_id = :'m3'::uuid), 3,
  'each of the three agents has an earnings row'
);
select is(
  (select max(amount) from public.agent_earnings where mission_id = :'m3'::uuid),
  (
    select round(m.close_fee / (1 + pc.vat_rate) * pc.agent_share_pct / 3, 2)
    from public.missions m
    join public.pricing_config pc on pc.service_id = m.service_id and pc.city = m.city
    where m.id = :'m3'::uuid
  ),
  'each a third of the agents'' share of the fee'
);

-- ---------------------------------------------------------------------
-- Giving up while the team fills is free
-- ---------------------------------------------------------------------
select pg_temp.paid_mission(:'alice_id'::uuid, 'escort', 2, 0.5) as m_free \gset
select tests.authenticate_as(:'dana_id'::uuid);
select public.create_mission_offer(:'m_free'::uuid, :'fana_id'::uuid) as o_free \gset
select tests.authenticate_as(:'fana_id'::uuid);
select public.accept_mission_offer(:'o_free'::uuid);

-- 49-50
select tests.authenticate_as(:'dana_id'::uuid);
select is(
  public.preview_dispatcher_close(:'m_free'::uuid, 'client') ->> 'before_acceptance', 'true',
  'one of two agents: for the fee, the team has not accepted yet'
);
select tests.authenticate_as(:'alice_id'::uuid);
select is(
  public.cancel_mission_by_client(:'m_free'::uuid), 0::numeric,
  'the client gives up while the team fills: nothing to pay'
);

-- ---------------------------------------------------------------------
-- "Offer to all available agents" leaves out who is already taken
-- ---------------------------------------------------------------------
select pg_temp.paid_mission(:'alice_id'::uuid, 'escort', 2, 0.5) as m_all \gset
select pg_temp.paid_mission(:'alice_id'::uuid, 'escort', 1, 0.5) as m_other \gset
select tests.authenticate_as(:'dana_id'::uuid);
select public.create_mission_offer(:'m_all'::uuid, :'fana_id'::uuid) as o_all_fana \gset
select tests.authenticate_as(:'fana_id'::uuid);
select public.accept_mission_offer(:'o_all_fana'::uuid);

-- 51-53
select tests.authenticate_as(:'dana_id'::uuid);
select lives_ok(format('select public.offer_mission_to_available_agents(%L)', :'m_all'::text), 'the mission is offered to everyone free');
select is(
  (select count(*)::integer from public.mission_offers where mission_id = :'m_all'::uuid and agent_id = :'fana_id'::uuid),
  1,
  'the agent already on the team gets no second offer'
);
select public.offer_mission_to_available_agents(:'m_other'::uuid);
select is(
  (select count(*)::integer from public.mission_offers where mission_id = :'m_other'::uuid and agent_id = :'fana_id'::uuid),
  0,
  'and is not offered another mission while waiting on this one'
);

-- ---------------------------------------------------------------------
-- One agent: exactly as before
-- ---------------------------------------------------------------------
-- 54-57
select tests.clear_authentication();
select agent_id as first_agent, id as o_one from public.mission_offers
where mission_id = :'m_other'::uuid and status = 'pending' order by agent_id limit 1 \gset
select id as o_two from public.mission_offers
where mission_id = :'m_other'::uuid and status = 'pending' and agent_id <> :'first_agent'::uuid order by agent_id limit 1 \gset
select agent_id as second_agent from public.mission_offers where id = :'o_two'::uuid \gset
select tests.authenticate_as(:'first_agent'::uuid);
select lives_ok(format('select public.accept_mission_offer(%L)', :'o_one'::text), 'a mission with one agent: the first acceptance takes it');
select is(
  (select is_team_lead from public.agent_mission_briefs where offer_id = :'o_one'::uuid), true,
  'its one agent is the lead'
);
select tests.clear_authentication();
select is(
  (select status::text from public.missions where id = :'m_other'::uuid), 'assigned',
  'and it is assigned at once'
);
select tests.authenticate_as(:'second_agent'::uuid);
select throws_ok(
  format('select public.accept_mission_offer(%L)', :'o_two'::text),
  'PT003', null, 'the colleague who presses a moment later is told it is taken'
);

select * from finish();
rollback;
