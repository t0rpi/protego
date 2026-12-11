-- The agent's professional certificate ("atestat"), verified by the
-- company and shown to the client.
--
-- Until now the app knew nothing it could stand behind about an agent's
-- certificate: agent_documents holds files the agent uploads, marked
-- 'valid' by default, and the offer gate only refused an agent with an
-- EXPIRED document, so an agent with no certificate on record at all
-- could be sent on a mission. The founder asked (2026-12-10) for the
-- client to see the agent's certificate; that is only honest once the
-- company has checked it.
--
-- This migration:
--   1. records, on the agent, the series and number of the certificate
--      and who verified it and when;
--   2. lets only a dispatcher or admin record or withdraw it, stamps who
--      and when by itself, and writes each change to the audit log;
--   3. stops offers to an agent whose certificate is not verified, and
--      stops such an agent from accepting an offer or starting
--      protection;
--   4. gives the client the series and number in client_mission_agents,
--      the same two things the agent wears on the identification badge
--      (norms to Legea 333/2003, HG 301/2012).
--
-- After it is applied, an agent with no verified certificate receives no
-- offers and cannot start protection. Existing agents start unverified.

-- ---------------------------------------------------------------------
-- 1. The record
-- ---------------------------------------------------------------------
-- The verifier points at auth.users, like audit_log.actor_id, and not at
-- profiles: a second link from agents to profiles would make every
-- existing read of an agent together with their profile ambiguous for
-- the API.
alter table public.agents
  add column if not exists certificate_series text,
  add column if not exists certificate_number text,
  add column if not exists certificate_verified_at timestamptz,
  add column if not exists certificate_verified_by uuid references auth.users (id) on delete set null;

alter table public.agents
  drop constraint if exists agents_certificate_complete;

-- All of it or none of it: a series without a number, or either without
-- the moment it was verified, is not a verified certificate.
alter table public.agents
  add constraint agents_certificate_complete
    check (
      (
        certificate_series is null
        and certificate_number is null
        and certificate_verified_at is null
        and certificate_verified_by is null
      )
      or (
        btrim(certificate_series) <> ''
        and btrim(certificate_number) <> ''
        and char_length(certificate_series) <= 20
        and char_length(certificate_number) <= 30
        and certificate_verified_at is not null
      )
    );

comment on column public.agents.certificate_series is
  'Series of the agent''s professional certificate (atestat), as the dispatcher or admin read it on the original. Null until the company has verified the certificate. Shown to the client of a mission the agent accepted (client_mission_agents).';
comment on column public.agents.certificate_number is
  'Number of the professional certificate; set and cleared together with certificate_series.';
comment on column public.agents.certificate_verified_at is
  'When the company verified the certificate. Stamped by the database when the series or number is recorded; cannot be written by hand. Not null = the agent may receive offers.';
comment on column public.agents.certificate_verified_by is
  'The dispatcher or admin who verified it. Stamped by the database. Null when recorded by a server job or a seed, or when that person''s account has been deleted.';

-- ---------------------------------------------------------------------
-- 2. Who may write it, and the stamp
-- ---------------------------------------------------------------------
-- The agent cannot change the series or the number (same guard as status
-- and rating). The two stamps are not listed here: the trigger below
-- puts them back whenever anyone tries to write them.
create or replace function public.enforce_agent_column_ownership()
returns trigger
language plpgsql
as $$
begin
  if public.current_user_role() in ('dispatcher', 'admin') then
    return NEW;
  end if;

  if NEW.status is distinct from OLD.status
     or NEW.rating is distinct from OLD.rating
     or NEW.badges is distinct from OLD.badges
     or NEW.source is distinct from OLD.source
     or NEW.certificate_series is distinct from OLD.certificate_series
     or NEW.certificate_number is distinct from OLD.certificate_number
  then
    raise exception 'an agent may only update their own is_available/iban columns';
  end if;

  return NEW;
end;
$$;

-- Whoever records the series and number, by whatever path, the database
-- writes who and when. The two stamps cannot be set or edited directly:
-- they follow the series and number.
create or replace function public.stamp_agent_certificate()
returns trigger
language plpgsql
as $$
declare
  v_changed boolean;
begin
  NEW.certificate_series := nullif(btrim(NEW.certificate_series), '');
  NEW.certificate_number := nullif(btrim(NEW.certificate_number), '');

  if TG_OP = 'UPDATE' then
    v_changed := NEW.certificate_series is distinct from OLD.certificate_series
              or NEW.certificate_number is distinct from OLD.certificate_number;
    if not v_changed then
      NEW.certificate_verified_at := OLD.certificate_verified_at;
      -- The one change let through: the verifier's account was deleted
      -- and the foreign key empties this column. That update does not
      -- come through the API, so nobody can use it to erase the name.
      if not (NEW.certificate_verified_by is null and current_user not in ('authenticated', 'anon')) then
        NEW.certificate_verified_by := OLD.certificate_verified_by;
      end if;
      return NEW;
    end if;
  else
    v_changed := NEW.certificate_series is not null or NEW.certificate_number is not null;
    if not v_changed then
      NEW.certificate_verified_at := null;
      NEW.certificate_verified_by := null;
      return NEW;
    end if;
  end if;

  -- A request that comes through the API must be a dispatcher's or an
  -- admin's. (Not through the API: a migration, a seed, or one of the
  -- functions below, which check the role themselves.)
  if current_user in ('authenticated', 'anon')
     and not coalesce(public.current_user_role() in ('dispatcher', 'admin'), false) then
    raise exception 'only a dispatcher or admin can record an agent''s professional certificate';
  end if;

  if NEW.certificate_series is null and NEW.certificate_number is null then
    -- Withdrawing goes through clear_agent_certificate(), so that a
    -- reason is always written down and waiting offers are taken back.
    if current_user in ('authenticated', 'anon') then
      raise exception 'withdraw the verification of a certificate with clear_agent_certificate(), which asks for a reason';
    end if;
    NEW.certificate_verified_at := null;
    NEW.certificate_verified_by := null;
  elsif NEW.certificate_series is null or NEW.certificate_number is null then
    raise exception 'a professional certificate needs both its series and its number';
  else
    NEW.certificate_verified_at := now();
    NEW.certificate_verified_by := auth.uid();
  end if;

  return NEW;
end;
$$;

drop trigger if exists agents_stamp_certificate on public.agents;
create trigger agents_stamp_certificate
  before insert or update on public.agents
  for each row execute function public.stamp_agent_certificate();

-- Every change is written down: who, what, and why when it is withdrawn.
create or replace function public.audit_agent_certificate()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if TG_OP = 'UPDATE'
     and NEW.certificate_series is not distinct from OLD.certificate_series
     and NEW.certificate_number is not distinct from OLD.certificate_number then
    return null;
  end if;
  if TG_OP = 'INSERT' and NEW.certificate_series is null then
    return null;
  end if;

  perform public.log_audit_event(
    auth.uid(),
    public.current_user_role()::text,
    case when NEW.certificate_series is null then 'agent_certificate_cleared' else 'agent_certificate_verified' end,
    'agents',
    NEW.id,
    jsonb_strip_nulls(jsonb_build_object(
      'series', NEW.certificate_series,
      'number', NEW.certificate_number,
      'previous_series', case when TG_OP = 'UPDATE' then OLD.certificate_series end,
      'previous_number', case when TG_OP = 'UPDATE' then OLD.certificate_number end,
      'reason', nullif(current_setting('protego.certificate_reason', true), '')
    ))
  );
  return null;
end;
$$;

drop trigger if exists agents_audit_certificate on public.agents;
create trigger agents_audit_certificate
  after insert or update on public.agents
  for each row execute function public.audit_agent_certificate();

revoke all on function public.stamp_agent_certificate() from public, anon, authenticated;
revoke all on function public.audit_agent_certificate() from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 3. What the console calls
-- ---------------------------------------------------------------------
create or replace function public.verify_agent_certificate(p_agent_id uuid, p_series text, p_number text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not coalesce(public.current_user_role() in ('dispatcher', 'admin'), false) then
    raise exception 'only a dispatcher or admin can record an agent''s professional certificate';
  end if;
  if nullif(btrim(p_series), '') is null or nullif(btrim(p_number), '') is null then
    raise exception 'a professional certificate needs both its series and its number';
  end if;

  update public.agents
  set certificate_series = p_series, certificate_number = p_number
  where id = p_agent_id;
  if not found then
    raise exception 'agent % not found', p_agent_id;
  end if;
end;
$$;

comment on function public.verify_agent_certificate(uuid, text, text) is
  'Records that the company has verified an agent''s professional certificate, with its series and number as read on the original. Dispatcher or admin. The database stamps who and when and writes the audit log. From then on the agent may receive offers.';

-- Withdrawing the verification stops new offers at once, and takes back
-- the offers still waiting for that agent's answer.
create or replace function public.clear_agent_certificate(p_agent_id uuid, p_reason text)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_in_progress integer;
begin
  if not coalesce(public.current_user_role() in ('dispatcher', 'admin'), false) then
    raise exception 'only a dispatcher or admin can withdraw the verification of a certificate';
  end if;
  if nullif(btrim(p_reason), '') is null then
    raise exception 'a reason is needed to withdraw the verification of a certificate';
  end if;

  perform set_config('protego.certificate_reason', left(btrim(p_reason), 500), true);
  update public.agents
  set certificate_series = null, certificate_number = null
  where id = p_agent_id;
  if not found then
    perform set_config('protego.certificate_reason', '', true);
    raise exception 'agent % not found', p_agent_id;
  end if;
  perform set_config('protego.certificate_reason', '', true);

  update public.mission_offers
  set status = 'expired', responded_at = now()
  where agent_id = p_agent_id and status = 'pending';

  -- Missions this agent already accepted and has not finished: the
  -- caller is told how many, because someone has to decide about them.
  select count(*)::integer into v_in_progress
  from public.mission_offers mo
  join public.missions m on m.id = mo.mission_id
  where mo.agent_id = p_agent_id
    and mo.status = 'accepted'
    and m.status in ('assigned', 'enroute', 'arrived', 'active');

  return v_in_progress;
end;
$$;

comment on function public.clear_agent_certificate(uuid, text) is
  'Withdraws the verification of an agent''s professional certificate, with a written reason kept in the audit log. Dispatcher or admin. The agent receives no more offers, offers still waiting for their answer are taken back, and the agent can no longer start protection. Returns how many missions the agent has accepted and not finished: those are not touched, the dispatcher decides what happens to each.';

create or replace function public.agent_has_verified_certificate(p_agent_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.agents a
    where a.id = p_agent_id and a.certificate_verified_at is not null
  );
$$;

comment on function public.agent_has_verified_certificate(uuid) is
  'True when the company has verified the agent''s professional certificate. Used by the offer functions and by start_mission_protection(); not callable through the API.';

revoke all on function public.verify_agent_certificate(uuid, text, text) from public, anon;
grant execute on function public.verify_agent_certificate(uuid, text, text) to authenticated, service_role;
revoke all on function public.clear_agent_certificate(uuid, text) from public, anon;
grant execute on function public.clear_agent_certificate(uuid, text) to authenticated, service_role;
revoke all on function public.agent_has_verified_certificate(uuid) from public, anon, authenticated;
grant execute on function public.agent_has_verified_certificate(uuid) to service_role;

-- ---------------------------------------------------------------------
-- 4. No verified certificate, no offer and no start
-- ---------------------------------------------------------------------
-- The first three functions below are the ones in 20261205150001 and the
-- fourth is the one in 20261204120001, each with one check added.
create or replace function public.create_mission_offer(p_mission_id uuid, p_agent_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_mission public.missions%rowtype;
  v_agent public.agents%rowtype;
  v_offer_id uuid;
begin
  if not coalesce(public.current_user_role() in ('dispatcher', 'admin'), false) then
    raise exception 'only a dispatcher or admin can create a mission offer';
  end if;

  select * into v_mission from public.missions where id = p_mission_id;
  if not found then
    raise exception 'mission % not found', p_mission_id;
  end if;
  if v_mission.status <> 'confirmed' then
    raise exception 'mission % is not in the unassigned pool (status=%)', p_mission_id, v_mission.status;
  end if;

  -- Paid in advance (founder rule, C3): no agent is sent for a mission
  -- whose amount is no longer held on the client's card.
  if not exists (
    select 1 from public.mission_payment_holds(p_mission_id) h where h.kind = 'mission'
  ) then
    raise exception 'no_valid_hold: the amount for mission % is not held on the client''s card any more', p_mission_id
      using errcode = 'PT002';
  end if;

  select * into v_agent from public.agents where id = p_agent_id;
  if not found then
    raise exception 'agent % not found', p_agent_id;
  end if;
  if v_agent.status <> 'active' then
    raise exception 'agent % is not active (status=%)', p_agent_id, v_agent.status;
  end if;
  if not v_agent.is_available then
    raise exception 'agent % is not available', p_agent_id;
  end if;
  if not public.agent_has_no_expired_documents(p_agent_id) then
    raise exception 'agent % has an expired document — cannot receive offers (repository-audit.md §6)', p_agent_id;
  end if;
  -- No offer goes to an agent whose professional certificate the
  -- company has not verified.
  if not public.agent_has_verified_certificate(p_agent_id) then
    raise exception 'no_verified_certificate: agent % has no professional certificate verified by the company', p_agent_id
      using errcode = 'PT004';
  end if;

  -- One offer waiting per agent. Several agents may hold an offer for
  -- the same mission at once: the first to accept gets it (founder
  -- decision of 2026-12-05).
  if exists (
    select 1 from public.mission_offers
    where mission_id = p_mission_id and agent_id = p_agent_id and status = 'pending' and expires_at > now()
  ) then
    raise exception 'agent % already has a pending offer for mission %', p_agent_id, p_mission_id;
  end if;

  insert into public.mission_offers (mission_id, agent_id, expires_at)
  values (
    p_mission_id, p_agent_id,
    now() + make_interval(secs => public.offer_window_seconds(v_mission.city))
  )
  returning id into v_offer_id;

  return v_offer_id;
end;
$$;

create or replace function public.offer_mission_to_available_agents(p_mission_id uuid)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_mission public.missions%rowtype;
  v_expires_at timestamptz;
  v_count integer;
begin
  if not coalesce(public.current_user_role() in ('dispatcher', 'admin'), false) then
    raise exception 'only a dispatcher or admin can create a mission offer';
  end if;

  select * into v_mission from public.missions where id = p_mission_id;
  if not found then
    raise exception 'mission % not found', p_mission_id;
  end if;
  if v_mission.status <> 'confirmed' then
    raise exception 'mission % is not in the unassigned pool (status=%)', p_mission_id, v_mission.status;
  end if;

  if not exists (
    select 1 from public.mission_payment_holds(p_mission_id) h where h.kind = 'mission'
  ) then
    raise exception 'no_valid_hold: the amount for mission % is not held on the client''s card any more', p_mission_id
      using errcode = 'PT002';
  end if;

  v_expires_at := now() + make_interval(secs => public.offer_window_seconds(v_mission.city));

  with sent as (
    insert into public.mission_offers (mission_id, agent_id, expires_at)
    select p_mission_id, a.id, v_expires_at
    from public.agents a
    where a.status = 'active'
      and a.is_available
      and public.agent_has_no_expired_documents(a.id)
      and a.certificate_verified_at is not null
      and not exists (
        select 1
        from public.mission_offers busy
        join public.missions bm on bm.id = busy.mission_id
        where busy.agent_id = a.id
          and busy.status = 'accepted'
          and bm.status in ('assigned', 'enroute', 'arrived', 'active')
      )
      and not exists (
        select 1 from public.mission_offers waiting
        where waiting.mission_id = p_mission_id
          and waiting.agent_id = a.id
          and waiting.status = 'pending'
          and waiting.expires_at > now()
      )
    returning 1
  )
  select count(*)::integer into v_count from sent;

  return v_count;
end;
$$;

create or replace function public.accept_mission_offer(p_offer_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_offer public.mission_offers%rowtype;
begin
  select * into v_offer from public.mission_offers where id = p_offer_id;
  if not found then
    raise exception 'offer % not found', p_offer_id;
  end if;
  if v_offer.agent_id is distinct from auth.uid() then
    raise exception 'only the offered agent can accept this offer';
  end if;

  -- With an offer out to several agents, two may accept in the same
  -- instant. The mission row is locked first, so acceptances of one
  -- mission are taken one at a time, and the offer is read again once
  -- the lock is held: the second agent then finds the offer already
  -- declined in favour of the first.
  perform 1 from public.missions m where m.id = v_offer.mission_id for update;
  select * into v_offer from public.mission_offers where id = p_offer_id;

  if v_offer.status <> 'pending' then
    if exists (
      select 1 from public.mission_offers mo
      where mo.mission_id = v_offer.mission_id and mo.status = 'accepted' and mo.id <> p_offer_id
    ) then
      raise exception 'offer_taken: another agent has already accepted this mission'
        using errcode = 'PT003';
    end if;
    raise exception 'offer % is no longer pending (status=%)', p_offer_id, v_offer.status;
  end if;
  if exists (
    select 1 from public.mission_offers mo
    where mo.mission_id = v_offer.mission_id and mo.status = 'accepted'
  ) then
    raise exception 'offer_taken: another agent has already accepted this mission'
      using errcode = 'PT003';
  end if;
  if now() > v_offer.expires_at then
    raise exception 'offer % has expired', p_offer_id;
  end if;
  if not public.agent_has_no_expired_documents(v_offer.agent_id) then
    raise exception 'agent has an expired document — cannot accept missions (repository-audit.md §6)';
  end if;
  -- The verification may have been withdrawn after the offer went out.
  if not public.agent_has_verified_certificate(v_offer.agent_id) then
    raise exception 'no_verified_certificate: the agent''s professional certificate is not verified by the company'
      using errcode = 'PT004';
  end if;

  update public.mission_offers set status = 'accepted', responded_at = now() where id = p_offer_id;

  update public.mission_offers
  set status = 'declined', responded_at = now()
  where mission_id = v_offer.mission_id and id <> p_offer_id and status = 'pending';

  update public.missions set status = 'assigned' where id = v_offer.mission_id;
end;
$$;

create or replace function public.start_mission_protection(p_mission_id uuid, p_entered_code text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_mission public.missions%rowtype;
  v_checklist_ok boolean;
begin
  select * into v_mission from public.missions where id = p_mission_id;
  if not found then
    raise exception 'mission % not found', p_mission_id;
  end if;

  if not exists (
    select 1 from public.mission_offers mo
    where mo.mission_id = p_mission_id and mo.status = 'accepted' and mo.agent_id = auth.uid()
  ) then
    raise exception 'only the assigned agent can start protection for this mission';
  end if;

  if v_mission.status <> 'arrived' then
    raise exception 'mission % must be arrived before starting protection (status=%)', p_mission_id, v_mission.status;
  end if;

  if p_entered_code is null or p_entered_code <> v_mission.verification_code then
    raise exception 'verification code does not match';
  end if;

  if not public.agent_has_no_expired_documents(auth.uid()) then
    raise exception 'agent has an expired document — cannot start missions (repository-audit.md §6)';
  end if;

  -- The verification may have been withdrawn after the agent accepted.
  if not public.agent_has_verified_certificate(auth.uid()) then
    raise exception 'no_verified_certificate: the agent''s professional certificate is not verified by the company'
      using errcode = 'PT004';
  end if;

  if v_mission.mobility = 'client_vehicle' then
    select public.is_vehicle_photo_checklist_complete(c.photos) into v_checklist_ok
    from public.mission_vehicle_checklists c
    where c.mission_id = p_mission_id;

    if not coalesce(v_checklist_ok, false) then
      raise exception 'client-vehicle photo checklist incomplete (6 photos required before starting protection)';
    end if;
  end if;

  -- Reset immediately after the guarded update, not left to expire at
  -- transaction end — otherwise this flag would stay "true" for the
  -- rest of the current transaction and could wrongly wave through a
  -- later, unrelated raw UPDATE attempting the same transition (this
  -- matters most for pgTAP, where an entire test file runs as one
  -- transaction, but is the correct discipline regardless).
  perform set_config('protego.verified_start', 'true', true);
  update public.missions set status = 'active', started_at = now() where id = p_mission_id;
  perform set_config('protego.verified_start', 'false', true);
end;
$$;

-- ---------------------------------------------------------------------
-- 5. The client sees it
-- ---------------------------------------------------------------------
-- Same function as in 20261210100001, with the series and number added
-- (a function's result columns cannot be changed in place).
drop function if exists public.client_mission_agents(uuid);

create function public.client_mission_agents(p_mission_id uuid)
returns table (
  agent_name text,
  rating numeric,
  missions_done integer,
  accepted_at timestamptz,
  certificate_series text,
  certificate_number text
)
language sql
stable
security definer
set search_path = public
as $$
  select
    p.full_name,
    a.rating,
    (
      select count(*)::integer
      from public.mission_offers done_offer
      join public.missions done_mission on done_mission.id = done_offer.mission_id
      where done_offer.agent_id = mo.agent_id
        and done_offer.status = 'accepted'
        and done_mission.status = 'done'
    ),
    mo.responded_at,
    a.certificate_series,
    a.certificate_number
  from public.missions m
  join public.mission_offers mo on mo.mission_id = m.id and mo.status = 'accepted'
  join public.profiles p on p.id = mo.agent_id
  left join public.agents a on a.id = mo.agent_id
  where m.id = p_mission_id
    and m.status in ('assigned', 'enroute', 'arrived', 'active', 'done')
    and (
      coalesce(m.client_id = auth.uid(), false)
      or coalesce(public.current_user_role() in ('dispatcher', 'admin'), false)
    )
  order by mo.responded_at, mo.id;
$$;

comment on function public.client_mission_agents(uuid) is
  'The agent(s) who accepted a mission, as the client of that mission is allowed to see them: registered name, rating if any, missions carried out, time of acceptance, and the series and number of the professional certificate once the company has verified it. Nothing else about the agent. Empty unless the caller is the mission''s client (or a dispatcher/admin) and the mission is assigned, enroute, arrived, active or done.';

revoke all on function public.client_mission_agents(uuid) from public, anon;
grant execute on function public.client_mission_agents(uuid) to authenticated, service_role;
