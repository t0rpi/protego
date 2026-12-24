-- Who may write a name, and how an admin finds the account that is to
-- receive a role: migration 20261224120001_names_and_roles.sql.
begin;

select plan(34);

select tests.create_test_user('alice-name') as alice_id \gset
select tests.create_test_user('vera-name') as vera_id \gset
select tests.create_test_user('bob-name') as bob_id \gset
select tests.create_test_user('dana-name') as dana_id \gset
select tests.create_test_user('dan-name') as dan_id \gset
select tests.create_test_user('adam-name') as adam_id \gset
select tests.create_test_user('nora-name', '+40711222333') as nora_id \gset

update public.profiles set full_name = null where id = :'alice_id'::uuid;
update public.profiles set verification_level = 2 where id = :'vera_id'::uuid;
update public.profiles set role = 'agent' where id = :'bob_id'::uuid;
update public.profiles set role = 'dispatcher' where id in (:'dana_id'::uuid, :'dan_id'::uuid);
update public.profiles set role = 'admin' where id = :'adam_id'::uuid;

-- ---------------------------------------------------------------------
-- A client writes their own name, until the office has checked who they are
-- ---------------------------------------------------------------------
select tests.authenticate_as(:'alice_id'::uuid);
select lives_ok(
  format('update public.profiles set full_name = %L where id = %L', '  Alice   Popescu ', :'alice_id'),
  'a client whose identity has not been checked writes their own name'
);
select is(
  (select full_name from public.profiles where id = :'alice_id'::uuid), 'Alice Popescu',
  'the name is kept tidy: no spaces around it, one space between words'
);
select throws_ok(
  format('update public.profiles set full_name = %L where id = %L', 'A', :'alice_id'),
  '23514', null,
  'one letter is not a name'
);
select throws_ok(
  format('update public.profiles set full_name = %L where id = %L', repeat('a', 81), :'alice_id'),
  '23514', null,
  'nor are 81 characters'
);
select lives_ok(
  format('update public.profiles set full_name = %L where id = %L', 'Alice Ionescu', :'alice_id'),
  'and may correct it'
);

select tests.authenticate_as(:'vera_id'::uuid);
select throws_ok(
  format('update public.profiles set full_name = %L where id = %L', 'Somebody Else', :'vera_id'),
  '42501', null,
  'a client whose identity the office has checked can no longer change it'
);

-- ---------------------------------------------------------------------
-- An agent and a dispatcher do not write their own name
-- ---------------------------------------------------------------------
select tests.authenticate_as(:'bob_id'::uuid);
select throws_ok(
  format('update public.profiles set full_name = %L where id = %L', 'A Better Name', :'bob_id'),
  '42501', null,
  'an agent cannot change the name the client recognises them by'
);
select throws_ok(
  format('select public.set_person_name(%L::uuid, %L)', :'bob_id', 'A Better Name'),
  '42501', null,
  'nor through the office''s function'
);

select tests.authenticate_as(:'dana_id'::uuid);
select throws_ok(
  format('update public.profiles set full_name = %L where id = %L', 'Dana Renamed', :'dana_id'),
  '42501', null,
  'a dispatcher cannot change their own name: an admin writes it'
);

-- ---------------------------------------------------------------------
-- The office writes the name of an agent and of a client
-- ---------------------------------------------------------------------
select is(
  public.set_person_name(:'bob_id'::uuid, '  Bogdan   Agentu '),
  'Bogdan Agentu',
  'a dispatcher writes an agent''s name, as it is on the certificate; it comes back tidy'
);
select is(
  (select full_name from public.profiles where id = :'bob_id'::uuid), 'Bogdan Agentu',
  'and it is the name kept'
);
select lives_ok(
  format('select public.set_person_name(%L::uuid, %L)', :'vera_id', 'Vera Client'),
  'a dispatcher corrects the name of a client whose identity was checked'
);
select throws_ok(
  format('select public.set_person_name(%L::uuid, %L)', :'dan_id', 'Dan Coleg'),
  '42501', null,
  'a dispatcher does not write a colleague''s name'
);
select throws_ok(
  format('select public.set_person_name(%L::uuid, %L)', :'adam_id', 'Adam Altul'),
  '42501', null,
  'nor an admin''s'
);
select throws_ok(
  format('select public.set_person_name(%L::uuid, %L)', :'bob_id', '   '),
  '23514', null,
  'an empty name is refused'
);
select throws_ok(
  format('select public.set_person_name(%L::uuid, %L)', gen_random_uuid(), 'Nimeni Nicaieri'),
  'P0002', null,
  'an account that does not exist is said so'
);

select tests.authenticate_as(:'alice_id'::uuid);
select throws_ok(
  format('select public.set_person_name(%L::uuid, %L)', :'bob_id', 'Scris De Client'),
  '42501', null,
  'a client cannot write anybody''s name through the office''s function'
);

-- ---------------------------------------------------------------------
-- An admin writes any name
-- ---------------------------------------------------------------------
select tests.authenticate_as(:'adam_id'::uuid);
select is(
  public.set_person_name(:'dan_id'::uuid, 'Dan Dispecer'), 'Dan Dispecer',
  'an admin writes a dispatcher''s name'
);
select lives_ok(
  format('update public.profiles set full_name = %L where id = %L', 'Adam Admin', :'adam_id'),
  'and their own'
);

-- ---------------------------------------------------------------------
-- The log says who wrote a name, never the name
-- ---------------------------------------------------------------------
select tests.clear_authentication();
select is(
  (select count(*)::int from public.audit_log where action = 'person_name_set' and entity_id = :'bob_id'::uuid),
  1,
  'writing an agent''s name leaves one line in the log'
);
select is(
  (select actor_id from public.audit_log where action = 'person_name_set' and entity_id = :'bob_id'::uuid),
  :'dana_id'::uuid,
  'with who wrote it'
);
select is(
  (select payload from public.audit_log where action = 'person_name_set' and entity_id = :'bob_id'::uuid),
  '{"had_name": true, "target_role": "agent"}'::jsonb,
  'and for what kind of account'
);
select ok(
  not exists (
    select 1 from public.audit_log
    where action = 'person_name_set' and payload::text ilike '%bogdan%'
  ),
  'the name itself is not in the log'
);

-- ---------------------------------------------------------------------
-- An admin sees the office's accounts and finds one by how it signs in
-- ---------------------------------------------------------------------
select tests.authenticate_as(:'adam_id'::uuid);
select is(
  (select count(*)::int from public.staff_directory() where id in (:'dana_id'::uuid, :'dan_id'::uuid, :'adam_id'::uuid)),
  3,
  'the office''s accounts are the dispatchers and the admins'
);
select is(
  (select count(*)::int from public.staff_directory() where id in (:'alice_id'::uuid, :'bob_id'::uuid, :'nora_id'::uuid)),
  0,
  'clients and agents are not among them'
);
select is(
  (select email from public.staff_directory() where id = :'dan_id'::uuid),
  'dan-name@test.protego.local',
  'each with what it signs in with'
);
select is(
  (select id from public.account_lookup('  NORA-name@test.protego.local ')),
  :'nora_id'::uuid,
  'an account is found by its e-mail, however it is typed'
);
select is(
  (select id from public.account_lookup('0711 222 333')),
  :'nora_id'::uuid,
  'or by its phone, as it is said aloud'
);
select is(
  (select role::text from public.account_lookup('+40 711 222 333')),
  'client',
  'the answer says what the account is today'
);
select is(
  (select count(*)::int from public.account_lookup('nobody-here@test.protego.local')),
  0,
  'an e-mail no account signs in with finds nothing'
);
select is(
  (select count(*)::int from public.account_lookup('nora')),
  0,
  'a piece of an e-mail or of a number finds nothing: no browsing through accounts'
);

select tests.authenticate_as(:'dana_id'::uuid);
select throws_ok(
  'select * from public.staff_directory()',
  '42501', null,
  'a dispatcher does not read the office''s accounts'
);
select throws_ok(
  format('select * from public.account_lookup(%L)', 'nora-name@test.protego.local'),
  '42501', null,
  'nor looks an account up'
);

select tests.clear_authentication();
select ok(
  (select count(*) from public.audit_log where action = 'account_lookup' and actor_id = :'adam_id'::uuid) >= 4
  and not exists (select 1 from public.audit_log where action = 'account_lookup' and payload::text ilike '%nora%'),
  'every lookup is in the log, without what was typed'
);

select * from finish();
rollback;
