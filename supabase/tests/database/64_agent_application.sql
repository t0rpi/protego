-- A person asks to work as an agent, an admin decides: migration 20261228080001_agent_application.sql.
begin;

select plan(33);

select tests.create_test_user('ana-apply') as ana_id \gset
select tests.create_test_user('nona-apply') as nona_id \gset
select tests.create_test_user('bob-apply') as bob_id \gset
select tests.create_test_user('dana-apply') as dana_id \gset
select tests.create_test_user('adam-apply') as adam_id \gset
select tests.create_test_user('zed-apply') as zed_id \gset

update public.profiles set full_name = 'Ana Aplicant' where id = :'ana_id'::uuid;
update public.profiles set full_name = null where id = :'nona_id'::uuid;
update public.profiles set full_name = 'Bob Agent', role = 'agent' where id = :'bob_id'::uuid;
update public.profiles set full_name = 'Dana Dispecer', role = 'dispatcher' where id = :'dana_id'::uuid;
update public.profiles set full_name = 'Adam Admin', role = 'admin' where id = :'adam_id'::uuid;
update public.profiles set full_name = 'Zed Sters', closed_at = now() where id = :'zed_id'::uuid;
insert into public.agents (id, status) values (:'bob_id'::uuid, 'in_review');

create function pg_temp.why(p_sql text) returns text language plpgsql as $$
declare v_detail text; v_state text;
begin
  execute p_sql;
  return 'ok';
exception when others then
  get stacked diagnostics v_detail = pg_exception_detail, v_state = returned_sqlstate;
  return coalesce(nullif(v_detail, ''), v_state);
end;
$$;

-- ---------------------------------------------------------------------
-- Who may call what
-- ---------------------------------------------------------------------
select ok(not has_function_privilege('anon', 'public.apply_as_agent(text, text)', 'execute'), 'a visitor cannot ask');
select ok(not has_function_privilege('anon', 'public.review_agent_application(uuid, boolean, text)', 'execute'), 'nor decide');

-- ---------------------------------------------------------------------
-- Asking
-- ---------------------------------------------------------------------
select tests.authenticate_as(:'nona_id'::uuid);
select is(pg_temp.why($$select public.apply_as_agent('+40711222333')$$), 'no_name', 'an account with no name is asked for one first');
select tests.authenticate_as(:'zed_id'::uuid);
select is(pg_temp.why($$select public.apply_as_agent('+40711222333')$$), 'no_account', 'a closed account cannot ask');
select tests.authenticate_as(:'dana_id'::uuid);
select is(pg_temp.why($$select public.apply_as_agent('+40711222333')$$), 'not_client', 'a dispatcher is not an applicant');
select tests.authenticate_as(:'bob_id'::uuid);
select is(pg_temp.why($$select public.apply_as_agent('+40711222333')$$), 'not_client', 'nor is someone who is already an agent');

select tests.authenticate_as(:'ana_id'::uuid);
select is(pg_temp.why($$select public.apply_as_agent('0711 222 333')$$), 'bad_phone', 'the phone is asked with its country code');
select is(pg_temp.why(format('select public.apply_as_agent(%L, %L)', '+40711222333', repeat('x', 501))), 'note_too_long', 'a note has a limit');
select is(pg_temp.why($$select public.apply_as_agent('  +40711222333 ', '  Atestat din 2021, Oradea.  ')$$), 'ok', 'a client with a name sends the request');

select is(
  (select row(status, work_phone, application_note, applied_at is not null, declined_at, is_available)::text from public.agents where id = :'ana_id'::uuid),
  row('in_review'::public.agent_status, '+40711222333'::text, 'Atestat din 2021, Oradea.'::text, true, null::timestamptz, false)::text,
  'a row in review, with the phone and the words, tidy, and not available for anything'
);
select is((select role::text from public.profiles where id = :'ana_id'::uuid), 'client', 'the account is still an ordinary account');
select is(pg_temp.why($$select public.apply_as_agent('+40711222333')$$), 'already_applied', 'asking twice says the request was already sent');
select tests.clear_authentication();
select is(
  (select count(*)::int from public.audit_log where action = 'agent_application_sent' and entity_id = :'ana_id'::uuid and payload = '{}'::jsonb),
  1, 'the request is in the audit log, once, with no personal detail'
);
select tests.authenticate_as(:'ana_id'::uuid);

-- The applicant cannot write the request's fields, nor her stage, by hand.
select is(
  pg_temp.why(format('update public.agents set declined_reason = %L where id = %L', 'I decline myself, why not', :'ana_id')),
  '42501', 'the request''s fields are not written directly'
);
select isnt(
  pg_temp.why(format('update public.agents set status = %L where id = %L', 'approved', :'ana_id')),
  'ok', 'and she cannot approve herself'
);

-- ---------------------------------------------------------------------
-- Deciding
-- ---------------------------------------------------------------------
select tests.authenticate_as(:'dana_id'::uuid);
select is(
  pg_temp.why(format('select public.review_agent_application(%L, true)', :'ana_id')),
  '42501', 'a dispatcher does not decide who works as an agent'
);
select tests.authenticate_as(:'ana_id'::uuid);
select is(
  pg_temp.why(format('select public.review_agent_application(%L, true)', :'ana_id')),
  '42501', 'nor does the applicant'
);

-- The local test helpers give every new agent a certificate; a real applicant has none yet.
select tests.clear_authentication();
set local session_replication_role = replica;
update public.agents set certificate_series = null, certificate_number = null, certificate_verified_at = null, certificate_verified_by = null where id = :'ana_id'::uuid;
set local session_replication_role = origin;

select tests.authenticate_as(:'adam_id'::uuid);
select is(
  pg_temp.why(format('select public.review_agent_application(%L, true)', :'ana_id')),
  'no_certificate', 'an admin cannot approve before the certificate was verified'
);
select is(
  pg_temp.why(format('select public.review_agent_application(%L, true)', :'bob_id')),
  'no_request', 'an agent entered by the office has no request to decide'
);
select is(
  pg_temp.why(format('select public.review_agent_application(%L, false)', :'ana_id')),
  'no_reason', 'a refusal needs a reason'
);
select is(
  pg_temp.why(format('select public.review_agent_application(%L, false, %L)', :'ana_id', 'scurt')),
  'no_reason', 'and a few letters are not one'
);
select is(
  pg_temp.why(format('select public.review_agent_application(%L, false, %L)', :'ana_id', '  Atestatul nu mai este valabil.  ')),
  'ok', 'an admin declines, with a reason'
);
select is(
  (select row(status, declined_at is not null, declined_reason)::text from public.agents where id = :'ana_id'::uuid),
  row('in_review'::public.agent_status, true, 'Atestatul nu mai este valabil.'::text)::text,
  'the row says declined, with the reason, tidy'
);
select is(
  pg_temp.why(format('select public.review_agent_application(%L, true)', :'ana_id')),
  'no_request', 'a declined request is no longer waiting'
);

-- She reads the reason and asks again.
select tests.authenticate_as(:'ana_id'::uuid);
select is((select declined_reason from public.agents where id = :'ana_id'::uuid), 'Atestatul nu mai este valabil.', 'the applicant reads the reason');
select is(pg_temp.why($$select public.apply_as_agent('+40799000111', 'Am reînnoit atestatul.')$$), 'ok', 'and asks again');
select is(
  (select row(work_phone, application_note, declined_at, declined_reason)::text from public.agents where id = :'ana_id'::uuid),
  row('+40711222333'::text, 'Am reînnoit atestatul.'::text, null::timestamptz, null::text)::text,
  'the request waits again; the phone on record is the office''s to change'
);

-- The dispatcher verifies the certificate from the original, as for every agent.
select tests.authenticate_as(:'dana_id'::uuid);
select lives_ok(
  format('update public.agents set certificate_series = %L, certificate_number = %L where id = %L', 'BH', '123456', :'ana_id'),
  'the dispatcher records the certificate'
);
select isnt((select certificate_verified_at from public.agents where id = :'ana_id'::uuid), null, 'which stamps it as verified');

select tests.authenticate_as(:'adam_id'::uuid);
select is(
  pg_temp.why(format('select public.review_agent_application(%L, true)', :'ana_id')),
  'ok', 'now the admin approves'
);
select is(
  (select row(a.status, p.role)::text from public.agents a join public.profiles p on p.id = a.id where a.id = :'ana_id'::uuid),
  row('active'::public.agent_status, 'agent'::public.user_role)::text,
  'the row is active and the account is an agent''s'
);
select is(
  (select count(*)::int from public.audit_log where action in ('agent_application_declined', 'agent_application_approved') and entity_id = :'ana_id'::uuid and actor_id = :'adam_id'::uuid and payload = '{}'::jsonb),
  2, 'both decisions are in the audit log, under the admin''s name, with no personal detail'
);
select is(
  pg_temp.why(format('select public.review_agent_application(%L, true)', :'ana_id')),
  'no_request', 'and there is nothing left to decide'
);

select * from finish();
rollback;
