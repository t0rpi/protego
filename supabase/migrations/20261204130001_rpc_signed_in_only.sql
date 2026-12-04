-- Server functions answer only to a signed-in caller (B11, found
-- 2026-12-04 while checking privileges after migration 20261204120001).
--
-- What was wrong. Every SECURITY DEFINER function in `public` could be
-- executed by the `anon` role: Postgres grants EXECUTE to PUBLIC by
-- default and the hosted project's default privileges add `anon` on
-- top. The functions defend themselves with comparisons such as
--
--     if v_agent_id <> auth.uid() then raise ...
--     if public.current_user_role() <> 'admin' then raise ...
--     if public.current_user_role() not in ('dispatcher', 'admin') then raise ...
--
-- For a caller without a session auth.uid() and current_user_role() are
-- NULL, the comparison is NULL, and PL/pgSQL treats a NULL condition as
-- false: the guard does not fire. Reproduced on a local copy: with the
-- anon key alone, set_user_role(<any user>, 'admin') made that user an
-- admin, complete_mission() closed another person's active mission, and
-- log_audit_event() wrote a forged audit entry.
--
-- What this does.
--   1. Takes EXECUTE away from PUBLIC and `anon` on every SECURITY
--      DEFINER function in `public`, except the three that are open by
--      design: current_user_role() (row-level policies call it, also for
--      anonymous reads) and the two share-link readers, which take an
--      unguessable token.
--   2. Keeps exactly the access `authenticated` and `service_role`
--      already had, as explicit grants (it used to come through PUBLIC).
--   3. Takes EXECUTE away from `authenticated` too on the helpers that
--      are only ever called from inside other functions and triggers
--      (audit log, notifications, share-link creation, the two expiry
--      sweeps). A signed-in user could forge an audit entry with them.
--   4. Makes the admin check in set_user_role() NULL-safe, so the one
--      function that hands out roles refuses a caller whose role cannot
--      be read, whatever its grants are.
--
-- No table, policy, price or row is touched. Safe to run twice.
-- New functions must be covered too: test 33 fails when a SECURITY
-- DEFINER function in `public` is executable by `anon` and is not on the
-- open-by-design list.

create or replace function public.set_user_role(p_user_id uuid, p_new_role public.user_role)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_old_role public.user_role;
begin
  if public.current_user_role() is distinct from 'admin'::public.user_role then
    raise exception 'only admin can change user roles' using errcode = '42501';
  end if;

  select role into v_old_role from public.profiles where id = p_user_id;

  if v_old_role is null then
    raise exception 'user % not found', p_user_id;
  end if;

  update public.profiles set role = p_new_role where id = p_user_id;

  perform public.log_audit_event(
    auth.uid(), 'admin', 'role_change', 'profiles', p_user_id,
    jsonb_build_object('from', v_old_role, 'to', p_new_role)
  );
end;
$$;

do $$
declare
  f record;
  -- Callable without a session, by design.
  v_open constant text[] := array[
    'current_user_role',
    'get_shared_mission_status',
    'get_shared_shield_status'
  ];
  -- Called only from inside other functions and triggers.
  v_internal constant text[] := array[
    'log_audit_event',
    'notify_event',
    'ensure_shield_share_link',
    'expire_stale_mission_offers',
    'expire_stale_walk_with_me_sessions'
  ];
begin
  for f in
    select
      p.oid::regprocedure::text as signature,
      p.proname,
      has_function_privilege('authenticated', p.oid, 'execute') as signed_in_had,
      has_function_privilege('service_role', p.oid, 'execute') as service_had
    from pg_proc p
    where p.pronamespace = 'public'::regnamespace
      and p.prosecdef
      and p.prorettype <> 'trigger'::regtype
      and p.proname <> all (v_open)
  loop
    execute format('revoke execute on function %s from public, anon', f.signature);

    if f.proname = any (v_internal) then
      execute format('revoke execute on function %s from authenticated', f.signature);
    elsif f.signed_in_had then
      execute format('grant execute on function %s to authenticated', f.signature);
    end if;

    if f.service_had then
      execute format('grant execute on function %s to service_role', f.signature);
    end if;
  end loop;
end;
$$;
