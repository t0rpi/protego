-- Server functions answer only to a signed-in caller (B11).
--
-- Before migration 20261204130001 a caller with the anon key and no
-- session could run every SECURITY DEFINER function, and their guards
-- (`x <> auth.uid()`, `current_user_role() <> 'admin'`) are NULL for
-- such a caller, so they did not fire.
begin;

select plan(12);

select tests.create_test_user('mallory-rpc') as mallory_id \gset
select tests.create_test_user('carol-rpc') as carol_id \gset
select tests.create_test_user('adam-rpc') as adam_id \gset
update public.profiles set role = 'admin' where id = :'adam_id'::uuid;

-- 1. The rule, for every function that exists now or is added later.
select is_empty(
  $$
    select p.proname::text
    from pg_proc p
    where p.pronamespace = 'public'::regnamespace
      and p.prosecdef
      and p.prorettype <> 'trigger'::regtype
      and has_function_privilege('anon', p.oid, 'execute')
      and p.proname not in ('current_user_role', 'get_shared_mission_status', 'get_shared_shield_status')
  $$,
  'no SECURITY DEFINER function is executable without a session, except the three that are open by design'
);

select is_empty(
  $$
    select p.proname::text
    from pg_proc p
    where p.pronamespace = 'public'::regnamespace
      and p.proname in ('log_audit_event', 'notify_event', 'ensure_shield_share_link',
                        'expire_stale_mission_offers', 'expire_stale_walk_with_me_sessions')
      and has_function_privilege('authenticated', p.oid, 'execute')
  $$,
  'the internal helpers are not callable by a signed-in user either'
);

select ok(
  has_function_privilege('anon', 'public.get_shared_mission_status(text)', 'execute')
    and has_function_privilege('anon', 'public.get_shared_shield_status(text)', 'execute')
    and has_function_privilege('anon', 'public.current_user_role()', 'execute'),
  'the share-link readers and the role lookup stay open'
);

select ok(
  has_function_privilege('authenticated', 'public.complete_mission(uuid, text)', 'execute')
    and has_function_privilege('authenticated', 'public.create_quote_for_mission(uuid)', 'execute')
    and has_function_privilege('authenticated', 'public.trigger_sos(uuid, numeric, numeric)', 'execute')
    and has_function_privilege('authenticated', 'public.set_user_role(uuid, public.user_role)', 'execute'),
  'a signed-in user can still call the functions the apps use'
);

select ok(
  has_function_privilege('service_role', 'public.record_payment_event(uuid, public.payment_type, text, numeric, public.payment_status)', 'execute')
    and not has_function_privilege('authenticated', 'public.record_payment_event(uuid, public.payment_type, text, numeric, public.payment_status)', 'execute'),
  'the payment recorder stays with the service role only'
);

-- 2. The same thing as a caller would meet it.
select tests.clear_authentication();
set local role anon;

select throws_ok(
  format('select public.set_user_role(%L::uuid, %L)', :'mallory_id'::text, 'admin'),
  '42501',
  null,
  'without a session nobody can hand out a role'
);

select throws_ok(
  format('select public.complete_mission(%L::uuid, %L)', gen_random_uuid()::text, 'x'),
  '42501',
  null,
  'without a session nobody can complete a mission'
);

select throws_ok(
  $$ select public.log_audit_event(null, 'admin', 'forged', 'missions', null, '{}'::jsonb) $$,
  '42501',
  null,
  'without a session nobody can write to the audit log'
);

reset role;

-- 3. A signed-in client is refused by the function itself.
select tests.authenticate_as(:'mallory_id'::uuid);

select throws_ok(
  format('select public.set_user_role(%L::uuid, %L)', :'mallory_id'::text, 'admin'),
  '42501',
  'only admin can change user roles',
  'a client cannot make themselves admin'
);

select throws_ok(
  $$ select public.log_audit_event(null, 'admin', 'forged', 'missions', null, '{}'::jsonb) $$,
  '42501',
  null,
  'a signed-in user cannot write to the audit log directly'
);

-- 4. The admin path still works, and still audits.
select tests.authenticate_as(:'adam_id'::uuid);
select lives_ok(
  format('select public.set_user_role(%L::uuid, %L)', :'carol_id'::text, 'dispatcher'),
  'an admin can change a role'
);
select tests.clear_authentication();

select is(
  (select role::text from public.profiles where id = :'carol_id'::uuid),
  'dispatcher',
  'the role change was applied'
);

select * from finish();
rollback;
