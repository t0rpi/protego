-- Agents who drive: migration 20261223100001_agents_who_drive.sql.
-- A mission on which the agent drives goes only to an agent whose
-- driving licence the company has verified; on a team one driver is
-- enough; with the client's own car the client may be the one driving.
begin;

select plan(47);

select tests.create_test_user('alice-drive') as alice_id \gset
select tests.create_test_user('dana-drive') as dana_id \gset
select tests.create_test_user('dan-drive') as dan_id \gset
select tests.create_test_user('leo-drive') as leo_id \gset
select tests.create_test_user('tom-drive') as tom_id \gset
select tests.create_test_user('nora-drive') as nora_id \gset
select tests.create_test_user('ned-drive') as ned_id \gset
select tests.create_test_user('nina-drive') as nina_id \gset
select tests.create_test_user('ema-drive') as ema_id \gset

update public.profiles set role = 'dispatcher' where id = :'dana_id'::uuid;
update public.profiles set role = 'agent'
where id in (:'dan_id'::uuid, :'leo_id'::uuid, :'tom_id'::uuid, :'nora_id'::uuid, :'ned_id'::uuid, :'nina_id'::uuid, :'ema_id'::uuid);
update public.profiles set verification_level = 2 where id = :'alice_id'::uuid;

-- Dan, Leo and Tom are created the way every other test file creates an
-- agent: with a licence. The others the way a real agent is: with none.
insert into public.agents (id, status, is_available) values
  (:'dan_id'::uuid, 'active', true), (:'leo_id'::uuid, 'active', true), (:'tom_id'::uuid, 'active', true);
select set_config('tests.agent_without_driving_licence', 'on', true);
insert into public.agents (id, status, is_available) values
  (:'nora_id'::uuid, 'active', true), (:'ned_id'::uuid, 'active', true),
  (:'nina_id'::uuid, 'active', true), (:'ema_id'::uuid, 'active', true);
select set_config('tests.agent_without_driving_licence', '', true);

-- A booking by a client, paid and waiting for agents, through the real
-- functions. With the client's own car driven by the agent, the client
-- gives the consent the server asks for.
create function pg_temp.paid_mission(p_client uuid, p_mobility text, p_client_drives boolean, p_agents integer)
returns uuid
language plpgsql
as $$
declare
  v_id uuid;
  v_hold numeric;
begin
  perform tests.authenticate_as(p_client);
  insert into public.missions (client_id, service_id, city, mobility, client_drives, agent_count, duration_hours)
  select p_client, id, 'Oradea', p_mobility::public.mission_mobility, p_client_drives, p_agents, 1
  from public.services where key = 'hourly'
  returning id into v_id;
  update public.missions set status = 'quoted' where id = v_id;
  perform public.create_quote_for_mission(v_id);
  if p_mobility = 'client_vehicle' and not p_client_drives then
    insert into public.mission_vehicle_checklists (mission_id, consent_signed_at, insurance_confirmed, client_signature_at)
    values (v_id, now(), true, now());
  end if;
  perform tests.clear_authentication();
  select coalesce(q.hold_amount, q.total_estimate) into v_hold
  from public.quotes q where q.mission_id = v_id and q.kind = 'initial';
  set local role service_role;
  perform public.record_payment_event(
    v_id, 'auth'::public.payment_type, 'pi_drive_' || v_id::text, v_hold, 'requires_capture'::public.payment_status
  );
  reset role;
  perform tests.authenticate_as(p_client);
  update public.missions set status = 'confirmed' where id = v_id;
  perform tests.clear_authentication();
  return v_id;
end;
$$;

-- ---------------------------------------------------------------------
-- The starting point, and who may call what
-- ---------------------------------------------------------------------
select ok(public.agent_can_drive(:'dan_id'::uuid), 'an agent created by a test has a licence on record');
select is(
  (select count(*)::integer from public.agents
   where id in (:'nora_id'::uuid, :'ned_id'::uuid, :'nina_id'::uuid, :'ema_id'::uuid)
     and driving_licence_valid_until is null
     and driving_licence_verified_at is null and driving_licence_verified_by is null),
  4,
  'a new agent has no driving licence on record'
);
select ok(not public.agent_can_drive(:'nora_id'::uuid), 'and may not drive');
select ok(
  not has_function_privilege('authenticated', 'public.agent_can_drive(uuid)', 'execute'),
  'the check the offer functions use cannot be called through the API'
);
select ok(
  not has_function_privilege('anon', 'public.verify_agent_driving_licence(uuid, date)', 'execute')
    and not has_function_privilege('anon', 'public.clear_agent_driving_licence(uuid, text)', 'execute'),
  'a visitor who is not signed in can neither record a licence nor withdraw one'
);
select ok(
  not has_function_privilege('authenticated', 'public.stamp_agent_driving_licence()', 'execute')
    and not has_function_privilege('authenticated', 'public.audit_agent_driving_licence()', 'execute'),
  'the stamping and the audit functions are not callable'
);
select is(
  array[
    public.mission_needs_driver('protego_vehicle', false),
    public.mission_needs_driver('client_vehicle', false),
    public.mission_needs_driver('client_vehicle', true),
    public.mission_needs_driver('on_foot', false)
  ],
  array[true, true, false, false],
  'an agent drives with a PROTEGO vehicle, and with the client''s car unless the client drives'
);

-- ---------------------------------------------------------------------
-- Who drives the client's car
-- ---------------------------------------------------------------------
select tests.authenticate_as(:'alice_id'::uuid);
select throws_ok(
  format(
    $q$insert into public.missions (client_id, service_id, city, mobility, client_drives, agent_count, duration_hours)
       select %L::uuid, id, 'Oradea', 'on_foot', true, 1, 1 from public.services where key = 'hourly'$q$,
    :'alice_id'
  ),
  '23514', null,
  '"the client drives" is only for the client''s own car'
);
insert into public.missions (client_id, service_id, city, mobility, agent_count, duration_hours)
select :'alice_id'::uuid, id, 'Oradea', 'client_vehicle', 1, 1 from public.services where key = 'hourly'
returning id as m_draft \gset
select lives_ok(
  format('update public.missions set client_drives = true where id = %L', :'m_draft'),
  'the client says who drives while booking'
);
-- With the agent at the wheel of the client's car, the consent is still asked for.
update public.missions set client_drives = false, status = 'quoted' where id = :'m_draft'::uuid;
select public.create_quote_for_mission(:'m_draft'::uuid);
select tests.clear_authentication();
set local role service_role;
select public.record_payment_event(:'m_draft'::uuid, 'auth', 'pi_drive_draft', '1.00', 'requires_capture');
reset role;
select tests.authenticate_as(:'alice_id'::uuid);
select throws_ok(
  format('update public.missions set status = ''confirmed'' where id = %L', :'m_draft'),
  'P0001', null,
  'the agent drives the client''s car: no confirming without consent, insurance and signature'
);
select tests.clear_authentication();

-- The client drives: nothing to consent to, nothing to photograph.
select pg_temp.paid_mission(:'alice_id'::uuid, 'client_vehicle', true, 1) as m_client_drives \gset
select is(
  (select status::text from public.missions where id = :'m_client_drives'::uuid), 'confirmed',
  'the client drives their own car: the mission is confirmed without the consent for the car'
);

-- ---------------------------------------------------------------------
-- One agent: a mission with a car goes only to an agent who drives
-- ---------------------------------------------------------------------
select pg_temp.paid_mission(:'alice_id'::uuid, 'protego_vehicle', false, 1) as m_car \gset
select pg_temp.paid_mission(:'alice_id'::uuid, 'on_foot', false, 1) as m_foot \gset
select pg_temp.paid_mission(:'alice_id'::uuid, 'client_vehicle', false, 1) as m_client_car \gset

select tests.authenticate_as(:'dana_id'::uuid);
select throws_ok(
  format('select public.create_mission_offer(%L, %L)', :'m_car', :'nora_id'),
  'PT010', null,
  'PROTEGO vehicle: no offer to an agent without a verified licence'
);
select throws_ok(
  format('select public.create_mission_offer(%L, %L)', :'m_client_car', :'nora_id'),
  'PT010', null,
  'the client''s car, driven by the agent: no offer either'
);
select lives_ok(
  format('select public.create_mission_offer(%L, %L)', :'m_foot', :'nora_id'),
  'on foot: the same agent is offered the mission'
);
select lives_ok(
  format('select public.create_mission_offer(%L, %L)', :'m_client_drives', :'ned_id'),
  'the client drives: an agent without a licence is offered the mission'
);
select public.offer_mission_to_available_agents(:'m_car'::uuid);
select is(
  (select array_agg(a order by a) from (
     select case mo.agent_id
              when :'dan_id'::uuid then 'dan' when :'leo_id'::uuid then 'leo' when :'tom_id'::uuid then 'tom'
              when :'nina_id'::uuid then 'nina' when :'ema_id'::uuid then 'ema' when :'ned_id'::uuid then 'ned'
              when :'nora_id'::uuid then 'nora' end as a
     from public.mission_offers mo
     where mo.mission_id = :'m_car'::uuid and mo.status = 'pending'
       and mo.agent_id in (:'dan_id'::uuid, :'leo_id'::uuid, :'tom_id'::uuid, :'nina_id'::uuid, :'ema_id'::uuid, :'ned_id'::uuid, :'nora_id'::uuid)
   ) x),
  array['dan', 'leo', 'tom'],
  '"send to all available agents" reaches only the ones who drive'
);

-- What each agent sees before accepting.
select tests.authenticate_as(:'dan_id'::uuid);
select is(
  (select array[agent_drives, client_drives, can_drive] from public.agent_mission_briefs
   where mission_id = :'m_car'::uuid and agent_id = :'dan_id'::uuid),
  array[true, false, true],
  'the offer says the agent drives, and that this agent may'
);
select lives_ok(
  format(
    'select public.accept_mission_offer((select id from public.mission_offers where mission_id = %L and agent_id = %L))',
    :'m_car', :'dan_id'
  ),
  'an agent who drives accepts the mission with a car'
);

select tests.authenticate_as(:'ned_id'::uuid);
select is(
  (select array[agent_drives, client_drives, can_drive] from public.agent_mission_briefs
   where mission_id = :'m_client_drives'::uuid and agent_id = :'ned_id'::uuid),
  array[false, true, false],
  'the offer says the client drives'
);
select public.accept_mission_offer(
  (select id from public.mission_offers where mission_id = :'m_client_drives'::uuid and agent_id = :'ned_id'::uuid)
);
update public.missions set status = 'enroute' where id = :'m_client_drives'::uuid;
update public.missions set status = 'arrived' where id = :'m_client_drives'::uuid;
select throws_ok(
  format('update public.missions set client_drives = false where id = %L', :'m_client_drives'),
  'P0001', null,
  'the agent on the mission cannot change who drives'
);
select lives_ok(
  format(
    'select public.start_mission_protection(%L, (select verification_code from public.missions where id = %L))',
    :'m_client_drives', :'m_client_drives'
  ),
  'the client drives: protection starts with no photos of the car and no licence'
);

-- ---------------------------------------------------------------------
-- Recording and withdrawing a licence
-- ---------------------------------------------------------------------
select tests.authenticate_as(:'ema_id'::uuid);
select throws_ok(
  format('select public.verify_agent_driving_licence(%L, %L)', :'ema_id', (current_date + 400)::text),
  'P0001', null,
  'an agent cannot record their own licence'
);
select throws_ok(
  format('update public.agents set driving_licence_valid_until = %L where id = %L', (current_date + 400)::text, :'ema_id'),
  'P0001', null,
  'nor write the date straight into their row'
);

select tests.authenticate_as(:'dana_id'::uuid);
select throws_ok(
  format('select public.verify_agent_driving_licence(%L, %L)', :'ema_id', (current_date - 1)::text),
  'PT012', null,
  'a licence that has already expired cannot be recorded'
);
select throws_ok(
  format('select public.verify_agent_driving_licence(%L, null)', :'ema_id'),
  'P0001', null,
  'a licence needs the date until which it is valid'
);
select lives_ok(
  format('select public.verify_agent_driving_licence(%L, %L)', :'ema_id', (current_date + 400)::text),
  'a dispatcher records the licence seen on the original'
);
select is(
  (select array[driving_licence_verified_by = :'dana_id'::uuid, driving_licence_verified_at is not null,
                driving_licence_valid_until = current_date + 400]
   from public.agents where id = :'ema_id'::uuid),
  array[true, true, true],
  'the database stamps who verified it and when'
);
select lives_ok(
  format('select public.create_mission_offer(%L, %L)', :'m_client_car', :'ema_id'),
  'from then on the agent is offered missions with a car'
);
select lives_ok(
  format('select public.create_mission_offer(%L, %L)', :'m_foot', :'ema_id'),
  'and missions on foot, as before'
);
select throws_ok(
  format('update public.agents set driving_licence_valid_until = null where id = %L', :'ema_id'),
  'P0001', null,
  'withdrawing is not done by emptying the date: it asks for a reason'
);
select throws_ok(
  format('select public.clear_agent_driving_licence(%L, %L)', :'ema_id', '  '),
  'P0001', null,
  'no reason, no withdrawal'
);
select is(
  public.clear_agent_driving_licence(:'ema_id'::uuid, 'permis suspendat (TEST)'), 0,
  'withdrawn with a reason; the agent has no mission with a car in progress'
);
select is(
  (select array_agg(mo.status::text order by m.mobility::text)
   from public.mission_offers mo join public.missions m on m.id = mo.mission_id
   where mo.agent_id = :'ema_id'::uuid),
  array['expired', 'pending'],
  'the waiting offer for the mission with a car is taken back, the one on foot stays'
);
select tests.clear_authentication();
select is(
  (select array_agg(action order by action) from public.audit_log
   where entity_id = :'ema_id'::uuid and action like 'agent_driving_licence%'),
  array['agent_driving_licence_cleared', 'agent_driving_licence_verified'],
  'both changes are in the audit log'
);
select is(
  (select payload ->> 'reason' from public.audit_log
   where entity_id = :'ema_id'::uuid and action = 'agent_driving_licence_cleared'),
  'permis suspendat (TEST)',
  'with the reason of the withdrawal'
);

-- Withdrawn, or expired, after the agent accepted: protection does not start.
select tests.authenticate_as(:'dan_id'::uuid);
update public.missions set status = 'enroute' where id = :'m_car'::uuid;
update public.missions set status = 'arrived' where id = :'m_car'::uuid;
select tests.authenticate_as(:'dana_id'::uuid);
select is(
  public.clear_agent_driving_licence(:'dan_id'::uuid, 'verificare (TEST)'), 1,
  'withdrawing tells the dispatcher how many missions with a car the agent has in progress'
);
select tests.authenticate_as(:'dan_id'::uuid);
select throws_ok(
  format(
    'select public.start_mission_protection(%L, (select verification_code from public.missions where id = %L))',
    :'m_car', :'m_car'
  ),
  'PT010', null,
  'licence withdrawn after accepting: protection does not start'
);
select tests.authenticate_as(:'dana_id'::uuid);
select public.verify_agent_driving_licence(:'dan_id'::uuid, current_date + 30);
select tests.clear_authentication();
-- Time passes: the date on the licence is now in the past.
set local session_replication_role = replica;
update public.agents set driving_licence_valid_until = current_date - 1 where id = :'dan_id'::uuid;
set local session_replication_role = origin;
select ok(not public.agent_can_drive(:'dan_id'::uuid), 'a licence past its date no longer counts');
select tests.authenticate_as(:'dan_id'::uuid);
select throws_ok(
  format(
    'select public.start_mission_protection(%L, (select verification_code from public.missions where id = %L))',
    :'m_car', :'m_car'
  ),
  'PT010', null,
  'licence expired after accepting: protection does not start'
);
select tests.authenticate_as(:'dana_id'::uuid);
select public.verify_agent_driving_licence(:'dan_id'::uuid, current_date + 900);
select tests.authenticate_as(:'dan_id'::uuid);
select lives_ok(
  format(
    'select public.start_mission_protection(%L, (select verification_code from public.missions where id = %L))',
    :'m_car', :'m_car'
  ),
  'verified again: protection starts'
);

-- ---------------------------------------------------------------------
-- A team: one driver is enough, and a place is kept for one
-- ---------------------------------------------------------------------
select pg_temp.paid_mission(:'alice_id'::uuid, 'protego_vehicle', false, 2) as m_team \gset
select pg_temp.paid_mission(:'alice_id'::uuid, 'protego_vehicle', false, 2) as m_team2 \gset

select tests.authenticate_as(:'dana_id'::uuid);
select lives_ok(
  format('select public.create_mission_offer(%L, %L)', :'m_team', :'nora_id'),
  'a team of two with a car: an agent without a licence is offered a place'
);
select public.create_mission_offer(:'m_team'::uuid, :'nina_id'::uuid) as o_team_nina \gset
select public.create_mission_offer(:'m_team'::uuid, :'leo_id'::uuid) as o_team_leo \gset
select public.create_mission_offer(:'m_team2'::uuid, :'tom_id'::uuid) as o_team2_tom \gset
select public.create_mission_offer(:'m_team2'::uuid, :'nina_id'::uuid) as o_team2_nina \gset

select tests.authenticate_as(:'nora_id'::uuid);
select lives_ok(
  format(
    'select public.accept_mission_offer((select id from public.mission_offers where mission_id = %L and agent_id = %L and status = ''pending''))',
    :'m_team', :'nora_id'
  ),
  'and takes the first place'
);
select tests.authenticate_as(:'nina_id'::uuid);
select throws_ok(
  format('select public.accept_mission_offer(%L)', :'o_team_nina'),
  'PT011', null,
  'the last place is kept for an agent who drives'
);
select tests.authenticate_as(:'leo_id'::uuid);
select lives_ok(
  format('select public.accept_mission_offer(%L)', :'o_team_leo'),
  'an agent who drives takes it'
);
select tests.clear_authentication();
select is(
  (select status::text from public.missions where id = :'m_team'::uuid), 'assigned',
  'and the team is complete'
);

select tests.authenticate_as(:'tom_id'::uuid);
select public.accept_mission_offer(:'o_team2_tom'::uuid);
select tests.authenticate_as(:'nina_id'::uuid);
select lives_ok(
  format('select public.accept_mission_offer(%L)', :'o_team2_nina'),
  'with a driver already on the team, the last place goes to anyone'
);

-- The lead has no licence; the teammate drives.
select tests.authenticate_as(:'nora_id'::uuid);
update public.missions set status = 'enroute' where id = :'m_team'::uuid;
update public.missions set status = 'arrived' where id = :'m_team'::uuid;
select lives_ok(
  format(
    'select public.start_mission_protection(%L, (select verification_code from public.missions where id = %L))',
    :'m_team', :'m_team'
  ),
  'a team with one driver starts protection, whoever leads it'
);

select * from finish();
rollback;
