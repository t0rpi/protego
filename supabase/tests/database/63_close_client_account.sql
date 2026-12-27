-- Closing a client's account: migration 20261227200001_close_client_account.sql.
begin;

select plan(30);

select tests.create_test_user('carla-close') as carla_id \gset
select tests.create_test_user('olga-close') as olga_id \gset
select tests.create_test_user('paul-close') as paul_id \gset
select tests.create_test_user('sara-close') as sara_id \gset
select tests.create_test_user('bob-close') as bob_id \gset
select tests.create_test_user('dana-close') as dana_id \gset
select tests.create_test_user('nelu-close') as nelu_id \gset

update public.profiles set full_name = 'Carla Client', verification_level = 2, stripe_customer_id = 'cus_fixture_carla' where id = :'carla_id'::uuid;
update public.profiles set role = 'agent' where id = :'bob_id'::uuid;
update public.profiles set role = 'dispatcher' where id = :'dana_id'::uuid;

-- The fixtures are placed as they would stand after real use, without
-- walking every mission through its stages: the rules that guard those
-- stages are tested in their own files.
set local session_replication_role = replica;

-- Carla: something in every table that serves only her, and two finished missions.
insert into public.push_tokens (user_id, expo_push_token) values (:'carla_id'::uuid, 'ExponentPushToken[carla]');
insert into public.notification_preferences (user_id, push_enabled, sms_enabled) values (:'carla_id'::uuid, true, false);
insert into public.saved_places (owner_id, kind, address, place_id, precision) values (:'carla_id'::uuid, 'home', 'Strada Republicii 10, Oradea', 'p-carla', 'exact');
insert into public.shield_contacts (owner_id, name, phone) values (:'carla_id'::uuid, 'Sora Carlei', '+40711000111');
insert into public.shield_locations (owner_id, lat, lng) values (:'carla_id'::uuid, 47.06, 21.93);
insert into public.shield_share_links (owner_id, created_by) values (:'carla_id'::uuid, :'carla_id'::uuid);
insert into public.walk_with_me_sessions (user_id, destination_text, estimated_minutes, grace_minutes, expires_at)
values (:'carla_id'::uuid, 'Acasă', 10, 5, now() - interval '1 day');
insert into public.identity_verifications (user_id, id_card_path, selfie_path, status)
values (:'carla_id'::uuid, :'carla_id' || '/id-card-1.jpg', :'carla_id' || '/selfie-1.jpg', 'approved');
insert into public.shield_events (source, triggered_by, status) values ('shield', :'carla_id'::uuid, 'resolved');

insert into public.protected_persons (owner_id, full_name, relation, date_of_birth)
values (:'carla_id'::uuid, 'Copilul Carlei', 'child', '2015-05-05') returning id as used_person \gset
insert into public.protected_persons (owner_id, full_name, relation)
values (:'carla_id'::uuid, 'Mama Carlei', 'parent') returning id as unused_person \gset

insert into public.missions (client_id, service_id, city, status, protected_person_id)
select :'carla_id'::uuid, id, 'Oradea', 'done', :'used_person'::uuid from public.services where key = 'hourly'
returning id as carla_done \gset
insert into public.missions (client_id, service_id, city, status)
select :'carla_id'::uuid, id, 'Oradea', 'quoted' from public.services where key = 'hourly'
returning id as carla_quoted \gset
insert into public.payments (mission_id, stripe_payment_intent_id, type, amount, status)
values (:'carla_done'::uuid, 'pi_carla_done', 'capture', 100, 'succeeded');

-- Nelu named Carla in his own trusted circle.
insert into public.shield_contacts (owner_id, name, phone, app_user_id)
values (:'nelu_id'::uuid, 'Carla', '+40711000222', :'carla_id'::uuid);
insert into public.saved_places (owner_id, kind, address, place_id, precision)
values (:'nelu_id'::uuid, 'home', 'Strada Nelu 1, Oradea', 'p-nelu', 'exact');

-- Olga has a mission under way, Paul has money held, Sara has an open alert.
insert into public.missions (client_id, service_id, city, status)
select :'olga_id'::uuid, id, 'Oradea', 'active' from public.services where key = 'hourly';
insert into public.missions (client_id, service_id, city, status)
select :'paul_id'::uuid, id, 'Oradea', 'done' from public.services where key = 'hourly'
returning id as paul_done \gset
insert into public.payments (mission_id, stripe_payment_intent_id, type, amount, status)
values (:'paul_done'::uuid, 'pi_paul_hold', 'overage_auth', 50, 'requires_capture');
insert into public.shield_events (source, triggered_by, status) values ('shield', :'sara_id'::uuid, 'open');

set local session_replication_role = origin;

-- ---------------------------------------------------------------------
-- Who may call it
-- ---------------------------------------------------------------------
select ok(not has_function_privilege('anon', 'public.close_client_account(uuid)', 'execute'), 'a visitor cannot call it');
select ok(not has_function_privilege('authenticated', 'public.close_client_account(uuid)', 'execute'), 'a signed-in person cannot call it directly');
select ok(has_function_privilege('service_role', 'public.close_client_account(uuid)', 'execute'), 'the edge function (service key) can');

select tests.authenticate_as(:'carla_id'::uuid);
select throws_ok(
  format('update public.profiles set closed_at = now() where id = %L', :'carla_id'),
  '42501', null, 'a person cannot mark their own account closed'
);
select tests.clear_authentication();

-- ---------------------------------------------------------------------
-- What stops it
-- ---------------------------------------------------------------------
create function pg_temp.reason(p_user uuid) returns text language plpgsql as $$
declare v_detail text;
begin
  perform public.close_client_account(p_user);
  return 'closed';
exception when others then
  get stacked diagnostics v_detail = pg_exception_detail;
  return v_detail;
end;
$$;

select is(pg_temp.reason(:'olga_id'::uuid), 'open_mission', 'a mission under way stops it');
select is(pg_temp.reason(:'paul_id'::uuid), 'pending_payment', 'money held stops it');
select is(pg_temp.reason(:'sara_id'::uuid), 'open_alert', 'an alert that is not closed stops it');
select is(pg_temp.reason(:'bob_id'::uuid), 'not_client', 'an agent''s account is not closed from the app');
select is(pg_temp.reason(:'dana_id'::uuid), 'not_client', 'nor a dispatcher''s');
select is(pg_temp.reason(gen_random_uuid()), 'no_account', 'an account that does not exist is said so');
select is(
  (select count(*)::int from public.profiles where id in (:'olga_id'::uuid, :'paul_id'::uuid, :'sara_id'::uuid, :'bob_id'::uuid, :'dana_id'::uuid) and closed_at is not null),
  0, 'and none of them was touched'
);

-- ---------------------------------------------------------------------
-- Carla closes her account
-- ---------------------------------------------------------------------
select public.close_client_account(:'carla_id'::uuid) as answer \gset

select is((:'answer'::jsonb ->> 'already_closed')::boolean, false, 'the first call closes it');
select is(:'answer'::jsonb ->> 'stripe_customer_id', 'cus_fixture_carla', 'and hands back the card account to be removed at the payment provider');

select is(
  (select row(full_name, verification_level, closed_at is not null)::text from public.profiles where id = :'carla_id'::uuid),
  row(null::text, 1::smallint, true)::text,
  'the account has no name, no approved identity, and is marked closed'
);
select is((select role::text from public.profiles where id = :'carla_id'::uuid), 'client', 'it stays a client''s row, so what points to it still stands');

select is(
  (select (select count(*) from public.push_tokens where user_id = :'carla_id'::uuid)
        + (select count(*) from public.notification_preferences where user_id = :'carla_id'::uuid)
        + (select count(*) from public.saved_places where owner_id = :'carla_id'::uuid)
        + (select count(*) from public.shield_contacts where owner_id = :'carla_id'::uuid)
        + (select count(*) from public.shield_locations where owner_id = :'carla_id'::uuid)
        + (select count(*) from public.shield_share_links where owner_id = :'carla_id'::uuid)
        + (select count(*) from public.walk_with_me_sessions where user_id = :'carla_id'::uuid)
        + (select count(*) from public.identity_verifications where user_id = :'carla_id'::uuid))::int,
  0, 'everything that served only her is gone'
);

select is((select count(*)::int from public.protected_persons where id = :'unused_person'::uuid), 0, 'a person she never booked for is removed');
select is(
  (select row(full_name, date_of_birth)::text from public.protected_persons where id = :'used_person'::uuid),
  row('Persoană ștearsă'::text, null::date)::text,
  'a person who was on a mission stays as a row with no name and no date of birth'
);
select is((select protected_person_id from public.missions where id = :'carla_done'::uuid), :'used_person'::uuid, 'and the mission still points to it');

select is((select count(*)::int from public.missions where client_id = :'carla_id'::uuid), 2, 'her missions stay');
select is((select count(*)::int from public.payments where mission_id = :'carla_done'::uuid), 1, 'and their payments');
select is((select count(*)::int from public.shield_events where triggered_by = :'carla_id'::uuid), 1, 'and the alert that was closed');

select is(
  (select row(name, phone, app_user_id)::text from public.shield_contacts where owner_id = :'nelu_id'::uuid),
  row('Carla'::text, '+40711000222'::text, null::uuid)::text,
  'someone else''s circle keeps its own entry, no longer tied to her account'
);
select is((select count(*)::int from public.saved_places where owner_id = :'nelu_id'::uuid), 1, 'and nothing of anyone else''s was removed');

select is(
  (select count(*)::int from public.audit_log where action = 'account_closed' and entity_id = :'carla_id'::uuid and actor_id = :'carla_id'::uuid),
  1, 'the closing is in the audit log, once'
);
select is(
  (select payload::text from public.audit_log where action = 'account_closed' and entity_id = :'carla_id'::uuid),
  '{}', 'and the log line carries no name and no other personal detail'
);

-- ---------------------------------------------------------------------
-- Asked again: nothing changes
-- ---------------------------------------------------------------------
select closed_at as first_closed_at from public.profiles where id = :'carla_id'::uuid \gset
select public.close_client_account(:'carla_id'::uuid) as again \gset

select is((:'again'::jsonb ->> 'already_closed')::boolean, true, 'a second call says it was already closed');
select is((:'again'::jsonb ->> 'closed_at')::timestamptz, :'first_closed_at'::timestamptz, 'with the same moment');
select is((select count(*)::int from public.audit_log where action = 'account_closed' and entity_id = :'carla_id'::uuid), 1, 'and writes nothing new');

-- A closed account that somehow still has a session reads its own row, closed.
select tests.authenticate_as(:'carla_id'::uuid);
select is((select closed_at is not null from public.profiles where id = :'carla_id'::uuid), true, 'her own row says closed');
select tests.clear_authentication();

select * from finish();
rollback;
