-- Closing a client's account (2026-12-27)
--
-- Google Play asks that an app with accounts lets a person delete
-- theirs from inside the app, and the GDPR gives them that right. A
-- plain delete of the account is not possible here and would be wrong
-- if it were: the missions of a client hang from the client's row, so
-- deleting the row would take the missions and their payments with it
-- (records the company must keep), and several other tables would
-- simply refuse the delete.
--
-- So an account is CLOSED: what is personal and serves only the
-- person is erased, the account is marked closed, and the records of
-- missions and payments stay, attached to an account that no longer
-- has a name. The second half happens outside the database, in the
-- edge function `close-account`, which holds the service key: it
-- removes the identity photos from storage, the card kept at the
-- payment provider, and the sign-in itself (the phone number and the
-- e-mail are scrambled for good; the person can no longer sign in, and
-- the same number can open a new account later).
--
-- What stays untouched, until the lawyer says how long each is kept:
-- missions (with their addresses), payments, the mission conversation,
-- ratings, feedback, incident reports, alerts, the audit log.

-- ---------------------------------------------------------------------
-- 1. When the account was closed
-- ---------------------------------------------------------------------
alter table public.profiles add column if not exists closed_at timestamptz;

comment on column public.profiles.closed_at is
  'Set once, by close_client_account(), when the person closed their account. Never written by the person: no update grant.';

-- Read like the rest of the row (the row-level rules still decide whose row).
grant select (closed_at) on public.profiles to authenticated;

-- ---------------------------------------------------------------------
-- 2. close_client_account()
-- ---------------------------------------------------------------------
-- Called only by the edge function, with the service key, for the
-- person whose sign-in the function has just checked. Not callable by
-- a signed-in person directly: the two halves belong together, and a
-- closed account that can still be signed into is not a closed account.
--
-- It refuses, with a reason the app can show, while something is still
-- going on: a mission under way, money held or being taken, an alert
-- nobody has closed. Draft and merely priced bookings do not count.
--
-- Called again for an account that is already closed it changes nothing
-- and answers the same way, so the edge function can be retried.
create or replace function public.close_client_account(p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_profile public.profiles%rowtype;
  v_closed_at timestamptz;
begin
  select * into v_profile from public.profiles where id = p_user_id for update;
  if not found then
    raise exception 'no such account' using errcode = 'P0002', detail = 'no_account';
  end if;

  if v_profile.closed_at is not null then
    return jsonb_build_object(
      'closed_at', v_profile.closed_at,
      'already_closed', true,
      'stripe_customer_id', v_profile.stripe_customer_id
    );
  end if;

  if v_profile.role <> 'client'::public.user_role then
    raise exception 'only a client account is closed from the app' using errcode = 'P0001', detail = 'not_client';
  end if;

  if exists (
    select 1 from public.missions
    where client_id = p_user_id
      and status in ('review', 'confirmed', 'assigned', 'enroute', 'arrived', 'active')
  ) then
    raise exception 'the account has a mission under way' using errcode = 'P0001', detail = 'open_mission';
  end if;

  if exists (
    select 1
    from public.payments p
    join public.missions m on m.id = p.mission_id
    where m.client_id = p_user_id
      and p.status in ('requires_capture', 'processing')
  ) then
    raise exception 'the account has money held or being taken' using errcode = 'P0001', detail = 'pending_payment';
  end if;

  if exists (
    select 1 from public.shield_events
    where triggered_by = p_user_id and status in ('open', 'acknowledged')
  ) then
    raise exception 'the account has an alert that is not closed' using errcode = 'P0001', detail = 'open_alert';
  end if;

  -- What served only the person.
  delete from public.push_tokens where user_id = p_user_id;
  delete from public.notification_preferences where user_id = p_user_id;
  delete from public.saved_places where owner_id = p_user_id;
  delete from public.shield_contacts where owner_id = p_user_id;
  delete from public.shield_locations where owner_id = p_user_id;
  delete from public.shield_share_links where owner_id = p_user_id;
  delete from public.walk_with_me_sessions where user_id = p_user_id;
  -- The requests for the identity check: the photos they point to are
  -- removed from storage by the edge function right after this.
  delete from public.identity_verifications where user_id = p_user_id;

  -- Other people's trusted circles may name this person as an app
  -- user: the link to the account goes, their own entry stays theirs.
  update public.shield_contacts set app_user_id = null where app_user_id = p_user_id;

  -- The people the client booked for. One who was never on a mission
  -- is removed. One who was stays as a row a mission points to, with
  -- no name and no date of birth.
  delete from public.protected_persons pp
  where pp.owner_id = p_user_id
    and not exists (select 1 from public.missions m where m.protected_person_id = pp.id);
  update public.protected_persons
  set full_name = 'Persoană ștearsă', date_of_birth = null
  where owner_id = p_user_id;

  -- The account itself: no name, no approved identity (its photos are
  -- gone), marked closed.
  update public.profiles
  set full_name = null, verification_level = 1, closed_at = now()
  where id = p_user_id
  returning closed_at into v_closed_at;

  perform public.log_audit_event(p_user_id, 'client', 'account_closed', 'profiles', p_user_id, '{}'::jsonb);

  return jsonb_build_object(
    'closed_at', v_closed_at,
    'already_closed', false,
    'stripe_customer_id', v_profile.stripe_customer_id
  );
end;
$$;

revoke all on function public.close_client_account(uuid) from public, anon, authenticated;
grant execute on function public.close_client_account(uuid) to service_role;
