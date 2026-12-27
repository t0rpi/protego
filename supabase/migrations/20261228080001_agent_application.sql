-- A person asks to work as an agent (2026-12-28)
--
-- Until now nothing in the product could make an agent: the table had
-- its stages (in_review -> approved -> active) but an agent's row was
-- written by hand in the database. The founder's rule (2026-12-27): the
-- account of an agent is started by the agent, from the app, and the
-- company approves it.
--
-- How it goes:
--   1. a signed-in person (an ordinary account, with a name) sends the
--      request from the app: a work phone and, if they want, a few
--      words. A row appears in `agents`, in review. The account is
--      still an ordinary account: it gets no offer and sees nothing an
--      agent sees.
--   2. the dispatch office sees the request in "Agenți", checks the
--      professional certificate from the original (as for every agent),
--      the name, the phone;
--   3. an ADMIN approves or declines. Only an admin: an agent is a
--      contracted collaborator of the licensed company, and who works
--      for the company is the company's decision (Legea 333/2003).
--      Approving needs the certificate verified, a name and a phone,
--      and only then does the account become an agent's.
--   4. declined, the person reads the reason and may ask again.

-- ---------------------------------------------------------------------
-- 1. What a request carries
-- ---------------------------------------------------------------------
alter table public.agents
  add column if not exists applied_at timestamptz,
  add column if not exists application_note text,
  add column if not exists declined_at timestamptz,
  add column if not exists declined_reason text;

comment on column public.agents.applied_at is
  'When the person asked, from the app, to work as an agent. Null for agents entered by the office before 2026-12-28.';
comment on column public.agents.declined_reason is
  'Why an admin declined the request. The person reads it in the app.';

alter table public.agents
  drop constraint if exists agents_application_note_length,
  add constraint agents_application_note_length check (application_note is null or char_length(application_note) <= 500),
  drop constraint if exists agents_declined_reason_length,
  add constraint agents_declined_reason_length check (declined_reason is null or char_length(declined_reason) between 10 and 300);

-- The four fields are written only by the two functions below. A
-- signed-in person may change a few fields of their own agent row
-- directly (availability, IBAN); these are not among them, whoever asks.
create or replace function public.enforce_agent_application_columns()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if current_user in ('authenticated', 'anon')
     and (new.applied_at is distinct from old.applied_at
          or new.application_note is distinct from old.application_note
          or new.declined_at is distinct from old.declined_at
          or new.declined_reason is distinct from old.declined_reason) then
    raise exception 'a request to work as an agent is written only through apply_as_agent() and review_agent_application()'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists agents_enforce_application_columns on public.agents;
create trigger agents_enforce_application_columns
  before update on public.agents
  for each row execute function public.enforce_agent_application_columns();

-- ---------------------------------------------------------------------
-- 2. apply_as_agent(): the person asks
-- ---------------------------------------------------------------------
create or replace function public.apply_as_agent(p_work_phone text, p_note text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_profile public.profiles%rowtype;
  v_agent public.agents%rowtype;
  v_phone text := btrim(coalesce(p_work_phone, ''));
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if v_user is null then
    raise exception 'not signed in' using errcode = '28000';
  end if;

  select * into v_profile from public.profiles where id = v_user;
  if not found or v_profile.closed_at is not null then
    raise exception 'no such account' using errcode = 'P0002', detail = 'no_account';
  end if;
  if v_profile.role <> 'client'::public.user_role then
    raise exception 'this account already works for PROTEGO' using errcode = 'P0001', detail = 'not_client';
  end if;
  if v_profile.full_name is null or btrim(v_profile.full_name) = '' then
    raise exception 'the account has no name' using errcode = 'P0001', detail = 'no_name';
  end if;
  if v_phone !~ '^\+[0-9]{8,15}$' then
    raise exception 'the work phone is written with the country code, digits only' using errcode = 'P0001', detail = 'bad_phone';
  end if;
  if v_note is not null and char_length(v_note) > 500 then
    raise exception 'the note is too long' using errcode = 'P0001', detail = 'note_too_long';
  end if;

  select * into v_agent from public.agents where id = v_user;

  if not found then
    insert into public.agents (id, work_phone, applied_at, application_note)
    values (v_user, v_phone, now(), v_note);
  elsif v_agent.status = 'in_review'::public.agent_status and v_agent.declined_at is not null then
    -- Asking again after a refusal. The phone stays the one on record:
    -- from here on it is the office that writes it.
    update public.agents
    set applied_at = now(), application_note = v_note, declined_at = null, declined_reason = null
    where id = v_user;
  elsif v_agent.status = 'in_review'::public.agent_status then
    raise exception 'the request was already sent' using errcode = 'P0001', detail = 'already_applied';
  else
    raise exception 'this account is already an agent''s' using errcode = 'P0001', detail = 'not_client';
  end if;

  perform public.log_audit_event(v_user, 'client', 'agent_application_sent', 'agents', v_user, '{}'::jsonb);
end;
$$;

revoke all on function public.apply_as_agent(text, text) from public, anon;
grant execute on function public.apply_as_agent(text, text) to authenticated;

-- ---------------------------------------------------------------------
-- 3. review_agent_application(): an admin decides
-- ---------------------------------------------------------------------
create or replace function public.review_agent_application(
  p_agent_id uuid,
  p_approve boolean,
  p_reason text default null
) returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_agent public.agents%rowtype;
  v_name text;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  if public.current_user_role() is distinct from 'admin'::public.user_role then
    raise exception 'only an admin decides who works as an agent' using errcode = '42501';
  end if;

  select * into v_agent from public.agents where id = p_agent_id for update;
  if not found
     or v_agent.applied_at is null
     or v_agent.status <> 'in_review'::public.agent_status
     or v_agent.declined_at is not null then
    raise exception 'there is no request waiting for this account' using errcode = 'P0001', detail = 'no_request';
  end if;

  if not p_approve then
    if v_reason is null or char_length(v_reason) < 10 or char_length(v_reason) > 300 then
      raise exception 'a refusal needs a reason the person can read' using errcode = 'P0001', detail = 'no_reason';
    end if;
    update public.agents set declined_at = now(), declined_reason = v_reason where id = p_agent_id;
    perform public.log_audit_event(auth.uid(), 'admin', 'agent_application_declined', 'agents', p_agent_id, '{}'::jsonb);
    return;
  end if;

  select full_name into v_name from public.profiles where id = p_agent_id;
  if v_name is null or btrim(v_name) = '' then
    raise exception 'the agent has no name on record' using errcode = 'P0001', detail = 'no_name';
  end if;
  if v_agent.certificate_verified_at is null then
    raise exception 'the professional certificate was not verified' using errcode = 'P0001', detail = 'no_certificate';
  end if;
  if v_agent.work_phone is null then
    raise exception 'the agent has no work phone on record' using errcode = 'P0001', detail = 'no_phone';
  end if;

  -- The stages are walked one by one: the rule that guards them knows no shortcut.
  update public.agents set status = 'approved' where id = p_agent_id;
  update public.agents set status = 'active' where id = p_agent_id;
  update public.profiles set role = 'agent' where id = p_agent_id;

  perform public.log_audit_event(auth.uid(), 'admin', 'agent_application_approved', 'agents', p_agent_id, '{}'::jsonb);
end;
$$;

revoke all on function public.review_agent_application(uuid, boolean, text) from public, anon;
grant execute on function public.review_agent_application(uuid, boolean, text) to authenticated;
