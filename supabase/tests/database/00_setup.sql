-- Shared pgTAP test helpers. Not wrapped in begin/rollback — the
-- functions defined here need to persist across the other numbered test
-- files in this directory, which each run in their own transaction.
-- Local/dev-only: never applied outside `supabase test db`.
--
-- pg_prove treats every .sql file under supabase/tests/database as a TAP
-- source, so this file needs a valid plan/finish too, even though its
-- real job is defining shared fixtures, not asserting anything.

create extension if not exists pgtap with schema extensions;

select plan(1);

create schema if not exists tests;

-- Minimal auth.users row good enough to satisfy the profiles FK and to
-- drive RLS via auth.uid() — these users never actually authenticate
-- through GoTrue, so the password is a placeholder, never a real hash.
create or replace function tests.create_test_user(identifier text, phone text default null)
returns uuid
language plpgsql
security definer
set search_path = auth, public
as $$
declare
  v_user_id uuid := gen_random_uuid();
begin
  insert into auth.users (
    id, instance_id, aud, role, email, phone, encrypted_password,
    email_confirmed_at, phone_confirmed_at, raw_app_meta_data, raw_user_meta_data,
    created_at, updated_at
  ) values (
    v_user_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
    identifier || '@test.protego.local',
    phone,
    'test-not-a-real-hash',
    now(), case when phone is not null then now() else null end,
    '{}'::jsonb, jsonb_build_object('full_name', identifier),
    now(), now()
  );

  return v_user_id;
end;
$$;

-- Switches the current session to look like an authenticated request from
-- the given user (mirrors what PostgREST sets up per-request in prod).
create or replace function tests.authenticate_as(p_user_id uuid)
returns void
language plpgsql
as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user_id, 'role', 'authenticated')::text, true);
  set local role authenticated;
end;
$$;

create or replace function tests.clear_authentication()
returns void
language plpgsql
as $$
begin
  perform set_config('request.jwt.claims', '', true);
  reset role;
end;
$$;

-- An agent with no professional certificate verified by the company
-- receives no offers (20261211100001_agent_certificate.sql). The test
-- files written before that rule create agents to test other things, so
-- every agent a test creates gets a certificate visibly marked TEST. A
-- test about the rule itself asks for an agent without one:
--   select set_config('tests.agent_without_certificate', 'on', true);
create or replace function tests.default_agent_certificate()
returns trigger
language plpgsql
as $$
begin
  if coalesce(current_setting('tests.agent_without_certificate', true), '') = 'on' then
    return NEW;
  end if;
  if NEW.certificate_series is null and NEW.certificate_number is null then
    NEW.certificate_series := 'TEST';
    NEW.certificate_number := '000000';
  end if;
  return NEW;
end;
$$;

-- Named to run before agents_stamp_certificate, which then stamps it.
drop trigger if exists agents_default_test_certificate on public.agents;
create trigger agents_default_test_certificate
  before insert on public.agents
  for each row execute function tests.default_agent_certificate();

-- A mission on which the agent drives goes only to an agent whose
-- driving licence the company has verified
-- (20261223100001_agents_who_drive.sql). The test files written before
-- that rule send agents on missions with a car to test other things, so
-- every agent a test creates gets a licence valid for years. A test
-- about the rule itself asks for an agent without one:
--   select set_config('tests.agent_without_driving_licence', 'on', true);
create or replace function tests.default_agent_driving_licence()
returns trigger
language plpgsql
as $$
begin
  if coalesce(current_setting('tests.agent_without_driving_licence', true), '') = 'on' then
    return NEW;
  end if;
  if NEW.driving_licence_valid_until is null then
    NEW.driving_licence_valid_until := (current_date + interval '5 years')::date;
  end if;
  return NEW;
end;
$$;

-- Named to run before agents_stamp_driving_licence, which then stamps it.
drop trigger if exists agents_default_test_driving_licence on public.agents;
create trigger agents_default_test_driving_licence
  before insert on public.agents
  for each row execute function tests.default_agent_driving_licence();

-- The mission's code lives in mission_codes, where an agent cannot read
-- it (20261223110001_mission_code_lock.sql). The test files written
-- before that rule start protection as the agent with the code read from
-- the mission's row, to test other things; they ask for it here instead,
-- as the client would say it at the meeting.
create or replace function tests.mission_code(p_mission_id uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select c.code::text from public.mission_codes c where c.mission_id = p_mission_id;
$$;

grant execute on function tests.mission_code(uuid) to anon, authenticated, service_role;

-- A mission starts with no answer to the question about a known threat,
-- and a mission without an answer cannot be quoted
-- (20261217100001_threat_answer_required.sql). The test files written
-- before that rule create missions to test other things, so every
-- mission a test creates without an answer gets "no known threat". A
-- test about the rule itself asks for a mission left unanswered:
--   select set_config('tests.mission_without_threat_answer', 'on', true);
create or replace function tests.default_mission_threat_answer()
returns trigger
language plpgsql
as $$
begin
  if coalesce(current_setting('tests.mission_without_threat_answer', true), '') = 'on' then
    return NEW;
  end if;
  if NEW.context_threat_known is null then
    NEW.context_threat_known := false;
  end if;
  return NEW;
end;
$$;

-- Named to run before missions_derive_risk_level, which reads the answer.
drop trigger if exists missions_default_test_threat_answer on public.missions;
create trigger missions_default_test_threat_answer
  before insert on public.missions
  for each row execute function tests.default_mission_threat_answer();

-- Once a test file calls tests.authenticate_as() the first time, the
-- session's active role becomes 'authenticated' for the rest of the
-- transaction (that's the point — it's simulating a real request). Any
-- *subsequent* call to a tests.* function in that same file (e.g.
-- switching to a second persona) is then made AS 'authenticated', not
-- postgres — and schema-qualified calls require USAGE on the schema
-- itself, which is not granted to any role by default. Without this,
-- only the first tests.* call in a file (made while still superuser)
-- succeeds; every later one fails with "permission denied for schema tests".
grant usage on schema tests to authenticated, anon;
grant execute on all functions in schema tests to authenticated, anon;

select ok(true, 'shared test helpers (tests.*) loaded');

select * from finish();
