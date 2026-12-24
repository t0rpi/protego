-- Names and roles (2026-12-24).
--
-- What was wrong:
--   * Nobody could write a name through the application, yet everybody
--     could change their own through the API: profiles.full_name was
--     writable by its owner, whoever the owner was. For an agent that is
--     a safety matter: the client recognises the agent by the name, and
--     the name has to be the one on the certificate.
--   * The dispatch office had no way to write an agent's name, nor an
--     admin a way to find the account that is to become a dispatcher.
--
-- What this does:
--   1. profiles.full_name keeps to rules, checked on every change:
--        - a client whose identity has not been checked yet (level 1)
--          writes their own name;
--        - once a dispatcher has checked the identity (level 2), and for
--          every agent and dispatcher, the name is written by the office;
--        - an admin writes any name, their own included;
--        - a name is tidied (spaces) and has 2 to 80 characters.
--   2. set_person_name(): the office writes somebody's name. A dispatcher
--      for an agent or a client; an admin for anyone. Logged without the
--      name itself.
--   3. staff_directory() and account_lookup(): an admin sees the office's
--      accounts and finds the account that is to receive a role, by the
--      e-mail or the phone it signs in with. Every lookup is logged,
--      without what was typed.
--
-- No row is changed. No column is added. Safe to run twice.

-- ---------------------------------------------------------------------
-- 1. Who may write a name
-- ---------------------------------------------------------------------
create or replace function public.enforce_profile_name_rules()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_caller uuid := auth.uid();
  v_caller_role public.user_role;
  v_clean text;
begin
  if new.full_name is not distinct from old.full_name then
    return new;
  end if;

  if new.full_name is not null then
    v_clean := btrim(regexp_replace(new.full_name, '\s+', ' ', 'g'));
    if char_length(v_clean) < 2 or char_length(v_clean) > 80 or v_clean ~ '[[:cntrl:]]' then
      raise exception 'a name has between 2 and 80 characters' using errcode = '23514';
    end if;
    new.full_name := v_clean;
  end if;

  -- No session: the service role, a migration, the SQL editor.
  if v_caller is null then
    return new;
  end if;

  v_caller_role := public.current_user_role();

  if v_caller_role = 'admin'::public.user_role then
    return new;
  end if;

  if v_caller = old.id then
    -- One's own name: only a client, and only until the office has
    -- checked who they are.
    if old.role = 'client'::public.user_role and old.verification_level < 2 then
      return new;
    end if;
    raise exception 'this name is written by the dispatch office' using errcode = '42501';
  end if;

  -- Somebody else's name (reached only through set_person_name()).
  if v_caller_role = 'dispatcher'::public.user_role
     and old.role in ('agent'::public.user_role, 'client'::public.user_role) then
    return new;
  end if;

  raise exception 'this name is written by the dispatch office' using errcode = '42501';
end;
$$;

revoke all on function public.enforce_profile_name_rules() from public, anon, authenticated;

drop trigger if exists profiles_enforce_name_rules on public.profiles;
create trigger profiles_enforce_name_rules
  before update of full_name on public.profiles
  for each row execute function public.enforce_profile_name_rules();

comment on function public.enforce_profile_name_rules() is
  'Who may write profiles.full_name: a client not yet identity-checked writes their own; the office writes the rest (set_person_name).';

-- ---------------------------------------------------------------------
-- 2. The office writes somebody's name
-- ---------------------------------------------------------------------
create or replace function public.set_person_name(p_user_id uuid, p_full_name text)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_caller_role public.user_role := public.current_user_role();
  v_target public.profiles%rowtype;
  v_name text;
begin
  if v_caller_role is null or v_caller_role not in ('dispatcher'::public.user_role, 'admin'::public.user_role) then
    raise exception 'only the dispatch office writes a name for someone else' using errcode = '42501';
  end if;

  select * into v_target from public.profiles where id = p_user_id;
  if not found then
    raise exception 'account % not found', p_user_id using errcode = 'P0002';
  end if;

  if v_caller_role = 'dispatcher'::public.user_role
     and v_target.role not in ('agent'::public.user_role, 'client'::public.user_role) then
    raise exception 'only an admin writes the name of a dispatcher or of an admin' using errcode = '42501';
  end if;

  if p_full_name is null or btrim(p_full_name) = '' then
    raise exception 'a name is needed' using errcode = '23514';
  end if;

  update public.profiles set full_name = p_full_name where id = p_user_id returning full_name into v_name;

  -- Who wrote it and for whom; never the name itself.
  perform public.log_audit_event(
    auth.uid(), v_caller_role::text, 'person_name_set', 'profiles', p_user_id,
    jsonb_build_object('target_role', v_target.role, 'had_name', v_target.full_name is not null)
  );

  return v_name;
end;
$$;

revoke all on function public.set_person_name(uuid, text) from public, anon;
grant execute on function public.set_person_name(uuid, text) to authenticated;

comment on function public.set_person_name(uuid, text) is
  'The office writes a name: a dispatcher for an agent or a client, an admin for anyone. Returns the name as kept. Logged without the name.';

-- ---------------------------------------------------------------------
-- 3. An admin sees the office's accounts and finds one by how it signs in
-- ---------------------------------------------------------------------
create or replace function public.staff_directory()
returns table (id uuid, full_name text, role public.user_role, email text, phone text)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if public.current_user_role() is distinct from 'admin'::public.user_role then
    raise exception 'only an admin reads the office accounts' using errcode = '42501';
  end if;

  return query
    select p.id, p.full_name, p.role, u.email::text, u.phone::text
    from public.profiles p
    join auth.users u on u.id = p.id
    where p.role in ('dispatcher'::public.user_role, 'admin'::public.user_role)
    order by p.role, p.full_name nulls last, p.created_at;
end;
$$;

revoke all on function public.staff_directory() from public, anon;
grant execute on function public.staff_directory() to authenticated;

comment on function public.staff_directory() is
  'Admin only: the accounts with the dispatcher or admin role, with what they sign in with.';

create or replace function public.account_lookup(p_contact text)
returns table (id uuid, full_name text, role public.user_role, email text, phone text)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_contact text := lower(btrim(coalesce(p_contact, '')));
  v_by text;
  v_digits text;
  v_found uuid;
begin
  if public.current_user_role() is distinct from 'admin'::public.user_role then
    raise exception 'only an admin looks an account up' using errcode = '42501';
  end if;

  if v_contact = '' then
    return;
  end if;

  if position('@' in v_contact) > 0 then
    v_by := 'email';
    select u.id into v_found from auth.users u where lower(u.email) = v_contact limit 1;
  else
    v_by := 'phone';
    v_digits := regexp_replace(v_contact, '[^0-9]', '', 'g');
    -- "0712 345 678" and "0040 712 345 678" are "+40 712 345 678".
    if v_digits like '00%' then
      v_digits := substr(v_digits, 3);
    elsif v_digits like '0%' then
      v_digits := '40' || substr(v_digits, 2);
    end if;
    if char_length(v_digits) < 8 then
      return;
    end if;
    select u.id into v_found
    from auth.users u
    where regexp_replace(coalesce(u.phone, ''), '[^0-9]', '', 'g') = v_digits
    limit 1;
  end if;

  -- Who looked and whether an account answered; never what was typed.
  perform public.log_audit_event(
    auth.uid(), 'admin', 'account_lookup', 'profiles', v_found,
    jsonb_build_object('by', v_by, 'found', v_found is not null)
  );

  if v_found is null then
    return;
  end if;

  return query
    select p.id, p.full_name, p.role, u.email::text, u.phone::text
    from public.profiles p
    join auth.users u on u.id = p.id
    where p.id = v_found;
end;
$$;

revoke all on function public.account_lookup(text) from public, anon;
grant execute on function public.account_lookup(text) to authenticated;

comment on function public.account_lookup(text) is
  'Admin only: the one account that signs in with exactly this e-mail or phone, or nothing. Every lookup is logged, without what was typed.';
