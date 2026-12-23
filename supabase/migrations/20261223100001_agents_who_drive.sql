-- Agents who drive (founder, 2026-12-23).
--
-- Until now a mission with a car could be offered to any agent with a
-- verified professional certificate: nothing recorded whether the agent
-- may drive. And "the client's car" always meant "the agent drives it":
-- the client could not say "I drive, the agent sits next to me".
--
-- The founder's rule: agents without a driving licence get missions on
-- foot, missions where the client drives, or a place on a team. Agents
-- with a licence get everything.
--
-- What this adds:
--   1. On a mission: who drives the client's own car (missions.client_drives).
--   2. On an agent: the driving licence the company has verified, with
--      the date until which it is valid, who verified it and when.
--   3. In the offer functions: a mission on which the agent drives goes
--      only to an agent with a verified, unexpired licence. On a team,
--      the last free place is kept for an agent who drives.
--   4. The consent and the photos of the client's car are asked for only
--      when the agent drives it.
--   5. In what an agent sees of a mission: whether the client drives,
--      whether the agent drives, whether this agent may drive.
--
-- Nothing is deleted and no price changes. The licence number is not
-- stored: the company only needs to know that it saw a valid licence
-- (data minimisation, GDPR art. 5).
--
-- Legal note: the service is protection, not transport. The agent at
-- the wheel of the client's own car (liability, insurance) is an open
-- question for the lawyer; this file does not answer it, it only stops
-- an agent without a verified licence from being sent to drive.
--
-- Safe to run twice.

-- ---------------------------------------------------------------------
-- 1. Who drives the client's car
-- ---------------------------------------------------------------------
alter table public.missions
  add column if not exists client_drives boolean not null default false;

comment on column public.missions.client_drives is
  'With the client''s own car: true when the client drives and the agent rides along. False (the default) when the agent drives. Always false for other ways of travelling.';

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'missions_client_drives_own_car'
  ) then
    alter table public.missions
      add constraint missions_client_drives_own_car
      check (not client_drives or mobility = 'client_vehicle');
  end if;
end
$$;

-- The client sets it while booking, like the other booking fields.
grant update (client_drives) on public.missions to authenticated;

create or replace function public.mission_needs_driver(p_mobility public.mission_mobility, p_client_drives boolean)
returns boolean
language sql
immutable
as $$
  select p_mobility = 'protego_vehicle'
      or (p_mobility = 'client_vehicle' and not coalesce(p_client_drives, false));
$$;

comment on function public.mission_needs_driver(public.mission_mobility, boolean) is
  'True when an agent drives on the mission: with a PROTEGO vehicle always, with the client''s own car unless the client drives. Reads nothing.';

revoke all on function public.mission_needs_driver(public.mission_mobility, boolean) from public, anon;
grant execute on function public.mission_needs_driver(public.mission_mobility, boolean) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- 2. The agent's driving licence, verified by the company
-- ---------------------------------------------------------------------
alter table public.agents
  add column if not exists driving_licence_valid_until date,
  add column if not exists driving_licence_verified_at timestamptz,
  add column if not exists driving_licence_verified_by uuid references auth.users (id) on delete set null;

comment on column public.agents.driving_licence_valid_until is
  'The date until which the agent''s driving licence is valid, as read on the original by a dispatcher. Null: no licence verified.';
comment on column public.agents.driving_licence_verified_at is
  'When the company verified the agent''s driving licence. Stamped by the database.';
comment on column public.agents.driving_licence_verified_by is
  'Who verified it. Stamped by the database.';

-- Whoever records the date, by whatever path, the database writes who
-- and when. The two stamps cannot be set or edited directly: they
-- follow the date.
create or replace function public.stamp_agent_driving_licence()
returns trigger
language plpgsql
as $$
declare
  v_changed boolean;
begin
  if TG_OP = 'UPDATE' then
    v_changed := NEW.driving_licence_valid_until is distinct from OLD.driving_licence_valid_until;
    if not v_changed then
      NEW.driving_licence_verified_at := OLD.driving_licence_verified_at;
      -- The one change let through: the verifier's account was deleted
      -- and the foreign key empties this column.
      if not (NEW.driving_licence_verified_by is null and current_user not in ('authenticated', 'anon')) then
        NEW.driving_licence_verified_by := OLD.driving_licence_verified_by;
      end if;
      return NEW;
    end if;
  else
    v_changed := NEW.driving_licence_valid_until is not null;
    if not v_changed then
      NEW.driving_licence_verified_at := null;
      NEW.driving_licence_verified_by := null;
      return NEW;
    end if;
  end if;

  if current_user in ('authenticated', 'anon')
     and not coalesce(public.current_user_role() in ('dispatcher', 'admin'), false) then
    raise exception 'only a dispatcher or admin can record an agent''s driving licence';
  end if;

  if NEW.driving_licence_valid_until is null then
    -- Withdrawing goes through clear_agent_driving_licence(), so that a
    -- reason is always written down and waiting offers are taken back.
    if current_user in ('authenticated', 'anon') then
      raise exception 'withdraw the verification of a driving licence with clear_agent_driving_licence(), which asks for a reason';
    end if;
    NEW.driving_licence_verified_at := null;
    NEW.driving_licence_verified_by := null;
  elsif NEW.driving_licence_valid_until < (now() at time zone 'Europe/Bucharest')::date then
    raise exception 'licence_expired: a driving licence that has already expired cannot be recorded'
      using errcode = 'PT012';
  else
    NEW.driving_licence_verified_at := now();
    NEW.driving_licence_verified_by := auth.uid();
  end if;
  return NEW;
end;
$$;

drop trigger if exists agents_stamp_driving_licence on public.agents;
create trigger agents_stamp_driving_licence
  before insert or update on public.agents
  for each row execute function public.stamp_agent_driving_licence();

-- Every change is written down: who, what, and why when it is withdrawn.
create or replace function public.audit_agent_driving_licence()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if TG_OP = 'UPDATE'
     and NEW.driving_licence_valid_until is not distinct from OLD.driving_licence_valid_until then
    return null;
  end if;
  if TG_OP = 'INSERT' and NEW.driving_licence_valid_until is null then
    return null;
  end if;

  perform public.log_audit_event(
    auth.uid(),
    public.current_user_role()::text,
    case
      when NEW.driving_licence_valid_until is null then 'agent_driving_licence_cleared'
      else 'agent_driving_licence_verified'
    end,
    'agents',
    NEW.id,
    jsonb_strip_nulls(jsonb_build_object(
      'valid_until', NEW.driving_licence_valid_until,
      'previous_valid_until', case when TG_OP = 'UPDATE' then OLD.driving_licence_valid_until end,
      'reason', nullif(current_setting('protego.driving_licence_reason', true), '')
    ))
  );
  return null;
end;
$$;

drop trigger if exists agents_audit_driving_licence on public.agents;
create trigger agents_audit_driving_licence
  after insert or update on public.agents
  for each row execute function public.audit_agent_driving_licence();

revoke all on function public.stamp_agent_driving_licence() from public, anon, authenticated;
revoke all on function public.audit_agent_driving_licence() from public, anon, authenticated;

-- An agent cannot write the date themselves (same guard, one more field).
create or replace function public.enforce_agent_column_ownership()
returns trigger
language plpgsql
as $$
begin
  if public.current_user_role() in ('dispatcher', 'admin') then
    return NEW;
  end if;

  if NEW.status is distinct from OLD.status
     or (NEW.rating is distinct from OLD.rating and current_user in ('authenticated', 'anon'))
     or NEW.badges is distinct from OLD.badges
     or NEW.source is distinct from OLD.source
     or NEW.certificate_series is distinct from OLD.certificate_series
     or NEW.certificate_number is distinct from OLD.certificate_number
     or NEW.driving_licence_valid_until is distinct from OLD.driving_licence_valid_until
  then
    raise exception 'an agent may only update their own is_available/iban columns';
  end if;

  return NEW;
end;
$$;

-- What the console calls.
create or replace function public.verify_agent_driving_licence(p_agent_id uuid, p_valid_until date)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not coalesce(public.current_user_role() in ('dispatcher', 'admin'), false) then
    raise exception 'only a dispatcher or admin can record an agent''s driving licence';
  end if;
  if p_valid_until is null then
    raise exception 'a driving licence needs the date until which it is valid';
  end if;

  update public.agents
  set driving_licence_valid_until = p_valid_until
  where id = p_agent_id;
  if not found then
    raise exception 'agent % not found', p_agent_id;
  end if;
end;
$$;

comment on function public.verify_agent_driving_licence(uuid, date) is
  'Records that the company has seen an agent''s driving licence and until when it is valid. Dispatcher or admin. The database stamps who and when and writes the audit log. From then on, until that date, the agent may be sent on missions where the agent drives.';

-- Withdrawing stops new offers for missions where the agent would
-- drive, and takes back such offers still waiting for an answer.
create or replace function public.clear_agent_driving_licence(p_agent_id uuid, p_reason text)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_in_progress integer;
begin
  if not coalesce(public.current_user_role() in ('dispatcher', 'admin'), false) then
    raise exception 'only a dispatcher or admin can withdraw the verification of a driving licence';
  end if;
  if nullif(btrim(p_reason), '') is null then
    raise exception 'a reason is needed to withdraw the verification of a driving licence';
  end if;

  perform set_config('protego.driving_licence_reason', left(btrim(p_reason), 500), true);
  update public.agents
  set driving_licence_valid_until = null
  where id = p_agent_id;
  if not found then
    perform set_config('protego.driving_licence_reason', '', true);
    raise exception 'agent % not found', p_agent_id;
  end if;
  perform set_config('protego.driving_licence_reason', '', true);

  update public.mission_offers mo
  set status = 'expired', responded_at = now()
  from public.missions m
  where m.id = mo.mission_id
    and mo.agent_id = p_agent_id
    and mo.status = 'pending'
    and m.agent_count = 1
    and public.mission_needs_driver(m.mobility, m.client_drives);

  -- Missions with a car this agent already accepted and has not
  -- finished: the caller is told how many, someone has to decide.
  select count(*)::integer into v_in_progress
  from public.mission_offers mo
  join public.missions m on m.id = mo.mission_id
  where mo.agent_id = p_agent_id
    and mo.status = 'accepted'
    and m.status in ('confirmed', 'assigned', 'enroute', 'arrived', 'active')
    and public.mission_needs_driver(m.mobility, m.client_drives);

  return v_in_progress;
end;
$$;

comment on function public.clear_agent_driving_licence(uuid, text) is
  'Withdraws the verification of an agent''s driving licence, with a written reason kept in the audit log. Dispatcher or admin. The agent receives no more offers for missions where the agent drives; such offers still waiting are taken back. Returns how many missions with a car the agent has accepted and not finished: those are not touched, the dispatcher decides.';

create or replace function public.agent_can_drive(p_agent_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.agents a
    where a.id = p_agent_id
      and a.driving_licence_verified_at is not null
      and a.driving_licence_valid_until >= (now() at time zone 'Europe/Bucharest')::date
  );
$$;

comment on function public.agent_can_drive(uuid) is
  'True when the company has verified the agent''s driving licence and it has not expired. Used by the offer functions and by start_mission_protection(); not callable through the API.';

revoke all on function public.verify_agent_driving_licence(uuid, date) from public, anon;
grant execute on function public.verify_agent_driving_licence(uuid, date) to authenticated, service_role;
revoke all on function public.clear_agent_driving_licence(uuid, text) from public, anon;
grant execute on function public.clear_agent_driving_licence(uuid, text) to authenticated, service_role;
revoke all on function public.agent_can_drive(uuid) from public, anon, authenticated;
grant execute on function public.agent_can_drive(uuid) to service_role;

-- ---------------------------------------------------------------------
-- 3. Offering and accepting: a driver for a mission with a car
--    (the functions of 20261222120001, each with one more check)
-- ---------------------------------------------------------------------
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
  -- A mission on which the agent drives goes only to an agent whose
  -- driving licence the company has verified. On a team one driver is
  -- enough: the others may be offered the mission too, and
  -- accept_mission_offer() keeps the last place for an agent who drives.
  if public.mission_needs_driver(v_mission.mobility, v_mission.client_drives)
     and v_mission.agent_count = 1
     and not public.agent_can_drive(p_agent_id) then
    raise exception 'no_driving_licence: agent % has no driving licence verified by the company', p_agent_id
      using errcode = 'PT010';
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

  if exists (
    select 1 from public.mission_offers
    where mission_id = p_mission_id and agent_id = p_agent_id and status = 'accepted'
  ) then
    raise exception 'agent % is already on the team for mission %', p_agent_id, p_mission_id;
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
      and (
        not public.mission_needs_driver(v_mission.mobility, v_mission.client_drives)
        or v_mission.agent_count > 1
        or public.agent_can_drive(a.id)
      )
      and not exists (
        select 1
        from public.mission_offers busy
        join public.missions bm on bm.id = busy.mission_id
        where busy.agent_id = a.id
          and busy.status = 'accepted'
          and bm.status in ('confirmed', 'assigned', 'enroute', 'arrived', 'active')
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
  v_mission public.missions%rowtype;
  v_accepted integer;
begin
  select * into v_offer from public.mission_offers where id = p_offer_id;
  if not found then
    raise exception 'offer % not found', p_offer_id;
  end if;
  if v_offer.agent_id is distinct from auth.uid() then
    raise exception 'only the offered agent can accept this offer';
  end if;

  -- One acceptance at a time per mission: the row lock makes two agents
  -- who press at the same moment go one after the other.
  select * into v_mission from public.missions m where m.id = v_offer.mission_id for update;
  select * into v_offer from public.mission_offers where id = p_offer_id;
  v_accepted := public.mission_accepted_count(v_offer.mission_id);

  if v_offer.status <> 'pending' then
    if v_offer.status <> 'accepted' and v_accepted >= v_mission.agent_count then
      raise exception 'offer_taken: the team for this mission is already complete'
        using errcode = 'PT003';
    end if;
    raise exception 'offer % is no longer pending (status=%)', p_offer_id, v_offer.status;
  end if;
  if v_accepted >= v_mission.agent_count then
    raise exception 'offer_taken: the team for this mission is already complete'
      using errcode = 'PT003';
  end if;
  if v_mission.status <> 'confirmed' then
    raise exception 'mission % is no longer waiting for agents (status=%)', v_offer.mission_id, v_mission.status;
  end if;
  if now() > v_offer.expires_at then
    raise exception 'offer % has expired', p_offer_id;
  end if;
  if not public.agent_has_no_expired_documents(v_offer.agent_id) then
    raise exception 'agent has an expired document — cannot accept missions (repository-audit.md §6)';
  end if;
  if not public.agent_has_verified_certificate(v_offer.agent_id) then
    raise exception 'no_verified_certificate: the agent''s professional certificate is not verified by the company'
      using errcode = 'PT004';
  end if;
  if public.mission_needs_driver(v_mission.mobility, v_mission.client_drives)
     and not public.agent_can_drive(v_offer.agent_id) then
    -- Alone, this agent would have to drive. On a team, the last free
    -- place is kept for an agent who drives, unless one is already on it.
    if v_mission.agent_count = 1 then
      raise exception 'no_driving_licence: the agent''s driving licence is not verified by the company'
        using errcode = 'PT010';
    elsif v_accepted + 1 >= v_mission.agent_count and not exists (
      select 1 from public.mission_offers team
      where team.mission_id = v_offer.mission_id
        and team.status = 'accepted'
        and public.agent_can_drive(team.agent_id)
    ) then
      raise exception 'team_needs_driver: the last place on this team is for an agent who drives'
        using errcode = 'PT011';
    end if;
  end if;

  -- The real clock, not the transaction's: who accepted first decides
  -- who leads the team.
  update public.mission_offers set status = 'accepted', responded_at = clock_timestamp() where id = p_offer_id;

  -- The team is complete with this acceptance: the offers still out are
  -- closed and the mission leaves the queue. Until then it stays
  -- "confirmed", so the dispatcher can go on offering it.
  if v_accepted + 1 >= v_mission.agent_count then
    update public.mission_offers
    set status = 'declined', responded_at = now()
    where mission_id = v_offer.mission_id and id <> p_offer_id and status = 'pending';

    update public.missions set status = 'assigned' where id = v_offer.mission_id;
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- 4. The client's car: consent and photos only when the agent drives it
-- ---------------------------------------------------------------------
create or replace function public.enforce_mission_transition()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_verification_level smallint;
  v_checklist_ok boolean;
  v_is_assigned_agent boolean;
begin
  if TG_OP = 'UPDATE' and OLD.status is distinct from NEW.status then

    if OLD.status = 'draft' and NEW.status = 'quoted' then
      if NEW.service_id is null or NEW.mobility is null or NEW.city is null then
        raise exception 'mission incomplete: service, mobility and city are required before quoting';
      end if;

      if not exists (
        select 1 from public.service_city_status scs
        where scs.service_id = NEW.service_id and scs.city = NEW.city and scs.enabled
      ) then
        raise exception 'this service is not enabled in city % (catalog on/off switch)', NEW.city;
      end if;

    elsif OLD.status = 'quoted' and NEW.status = 'review' then
      if NEW.risk_level <> 'high' then
        raise exception 'quoted -> review is only for high-risk missions (risk_level=%)', NEW.risk_level;
      end if;

    elsif OLD.status = 'quoted' and NEW.status = 'confirmed' then
      if NEW.risk_level <> 'normal' then
        raise exception 'high-risk missions cannot confirm directly — must go through review (risk_level=%)', NEW.risk_level;
      end if;

      select verification_level into v_verification_level from public.profiles where id = NEW.client_id;
      if coalesce(v_verification_level, 1) < 2 then
        raise exception 'client verification_level must be 2 to confirm a mission (acceptance-tests.md M1/M2)';
      end if;

      if NEW.mobility = 'client_vehicle' and not NEW.client_drives then
        select
          c.consent_signed_at is not null
          and c.insurance_confirmed
          and c.client_signature_at is not null
          into v_checklist_ok
        from public.mission_vehicle_checklists c
        where c.mission_id = NEW.id;

        if not coalesce(v_checklist_ok, false) then
          raise exception 'client-vehicle checklist incomplete (consent + insurance + signature required before payment step)';
        end if;
      end if;

      if not exists (
        select 1 from public.payments
        where mission_id = NEW.id and type = 'auth' and status = 'requires_capture'
      ) then
        raise exception 'a successful payment authorization is required before confirming (audit §4.1)';
      end if;

    elsif OLD.status = 'review' and NEW.status = 'confirmed' then
      if public.current_user_role() not in ('dispatcher', 'admin') then
        raise exception 'only a dispatcher or admin can confirm a high-risk mission — never automatic (business-rules.md §6)';
      end if;

      select verification_level into v_verification_level from public.profiles where id = NEW.client_id;
      if coalesce(v_verification_level, 1) < 2 then
        raise exception 'client verification_level must be 2 to confirm a mission';
      end if;

      if not exists (
        select 1 from public.call_intents ci
        where ci.mission_id = NEW.id and ci.purpose = 'high_risk_review_call'
      ) then
        raise exception 'a dispatcher call must be logged for this mission before confirming (dispatcher.level2Gate)';
      end if;

    elsif OLD.status = 'review' and NEW.status = 'cancelled_dispatcher' then
      if public.current_user_role() not in ('dispatcher', 'admin') then
        raise exception 'only a dispatcher or admin can decline a high-risk mission';
      end if;

    elsif NEW.status = 'cancelled_client' and OLD.status in ('draft', 'quoted', 'review', 'confirmed') then
      if coalesce(current_setting('protego.verified_cancel', true), 'false') <> 'true' then
        raise exception 'client cancellation must go through cancel_mission_by_client() (cancellation-fee calculation)';
      end if;

    elsif OLD.status = 'confirmed' and NEW.status = 'assigned' then
      if public.mission_accepted_count(NEW.id) < greatest(NEW.agent_count, 1) then
        raise exception 'confirmed -> assigned requires an accepted mission offer from every agent of the team (% of %)',
          public.mission_accepted_count(NEW.id), NEW.agent_count;
      end if;

    elsif OLD.status = 'assigned' and NEW.status = 'enroute' then
      select exists (
        select 1 from public.mission_offers mo
        where mo.mission_id = NEW.id and mo.status = 'accepted' and mo.agent_id = auth.uid()
      ) into v_is_assigned_agent;
      if not v_is_assigned_agent and public.current_user_role() not in ('dispatcher', 'admin') then
        raise exception 'only the assigned agent (or dispatcher/admin) can start heading to the client';
      end if;
      if v_is_assigned_agent and public.mission_lead_agent(NEW.id) is distinct from auth.uid() then
        raise exception 'not_team_lead: the team lead moves this mission forward'
          using errcode = 'PT009';
      end if;

    elsif OLD.status = 'enroute' and NEW.status = 'arrived' then
      select exists (
        select 1 from public.mission_offers mo
        where mo.mission_id = NEW.id and mo.status = 'accepted' and mo.agent_id = auth.uid()
      ) into v_is_assigned_agent;
      if not v_is_assigned_agent and public.current_user_role() not in ('dispatcher', 'admin') then
        raise exception 'only the assigned agent (or dispatcher/admin) can mark arrival';
      end if;
      if v_is_assigned_agent and public.mission_lead_agent(NEW.id) is distinct from auth.uid() then
        raise exception 'not_team_lead: the team lead moves this mission forward'
          using errcode = 'PT009';
      end if;

    elsif OLD.status = 'arrived' and NEW.status = 'active' then
      if coalesce(current_setting('protego.verified_start', true), 'false') <> 'true' then
        raise exception 'arrived -> active requires verification via start_mission_protection()';
      end if;

      if NEW.mobility = 'client_vehicle' and not NEW.client_drives then
        select public.is_vehicle_photo_checklist_complete(c.photos) into v_checklist_ok
        from public.mission_vehicle_checklists c
        where c.mission_id = NEW.id;

        if not coalesce(v_checklist_ok, false) then
          raise exception 'client-vehicle photo checklist incomplete (6 photos required before starting protection)';
        end if;
      end if;

    elsif OLD.status = 'active' and NEW.status = 'done' then
      if coalesce(current_setting('protego.verified_complete', true), 'false') <> 'true' then
        raise exception 'active -> done requires completion via complete_mission()';
      end if;

    elsif OLD.status in ('assigned', 'enroute') and NEW.status = 'confirmed' then
      select exists (
        select 1 from public.mission_offers mo
        where mo.mission_id = NEW.id and mo.status = 'accepted' and mo.agent_id = auth.uid()
      ) into v_is_assigned_agent;
      if not v_is_assigned_agent and public.current_user_role() not in ('dispatcher', 'admin') then
        raise exception 'only the assigned agent (or dispatcher/admin) can release this mission back to the pool';
      end if;

    elsif NEW.status = 'cancelled_dispatcher' and OLD.status in ('confirmed', 'assigned', 'enroute', 'arrived', 'active') then
      -- A mission that cannot go on (the client does not show up, the
      -- agent cannot get there, a phone died mid-mission). Only through
      -- dispatcher_close_mission(), which checks who asks, requires a
      -- reason and writes it to the audit log.
      if coalesce(current_setting('protego.verified_dispatcher_close', true), 'false') <> 'true' then
        raise exception 'closing a mission after confirmation must go through dispatcher_close_mission()';
      end if;

    else
      raise exception 'mission transition % -> % is not allowed (or not implemented yet)', OLD.status, NEW.status;
    end if;

  end if;

  return NEW;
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
  if public.mission_lead_agent(p_mission_id) is distinct from auth.uid() then
    raise exception 'not_team_lead: the team lead starts the protection'
      using errcode = 'PT009';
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

  -- The licence may have been withdrawn, or may have expired, after the
  -- agent accepted; and the client may have changed who drives.
  if public.mission_needs_driver(v_mission.mobility, v_mission.client_drives) and not exists (
    select 1 from public.mission_offers team
    where team.mission_id = p_mission_id
      and team.status = 'accepted'
      and public.agent_can_drive(team.agent_id)
  ) then
    raise exception 'no_driving_licence: no agent on this mission has a driving licence verified by the company'
      using errcode = 'PT010';
  end if;

  -- The photos of the client's car are for the agent who will drive it.
  if v_mission.mobility = 'client_vehicle' and not v_mission.client_drives then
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

-- An assigned agent cannot change who drives (same guard, one more field).
create or replace function public.enforce_mission_column_ownership()
returns trigger
language plpgsql
as $$
declare
  v_is_client boolean;
  v_is_assigned_agent boolean;
begin
  if public.current_user_role() in ('dispatcher', 'admin') then
    return NEW;
  end if;

  v_is_client := (NEW.client_id = auth.uid());
  select exists (
    select 1 from public.mission_offers mo
    where mo.mission_id = NEW.id and mo.agent_id = auth.uid() and mo.status = 'accepted'
  ) into v_is_assigned_agent;

  if v_is_assigned_agent and not v_is_client then
    if NEW.service_id is distinct from OLD.service_id
       or NEW.city is distinct from OLD.city
       or NEW.pickup_address is distinct from OLD.pickup_address
       or NEW.destination_address is distinct from OLD.destination_address
       or NEW.pickup_details is distinct from OLD.pickup_details
       or NEW.pickup_lat is distinct from OLD.pickup_lat
       or NEW.pickup_lng is distinct from OLD.pickup_lng
       or NEW.destination_details is distinct from OLD.destination_details
       or NEW.scheduled_at is distinct from OLD.scheduled_at
       or NEW.protected_person_id is distinct from OLD.protected_person_id
       or NEW.party_size is distinct from OLD.party_size
       or NEW.agent_count is distinct from OLD.agent_count
       or NEW.agent_preference is distinct from OLD.agent_preference
       or NEW.dress_code is distinct from OLD.dress_code
       or NEW.mobility is distinct from OLD.mobility
       or NEW.client_drives is distinct from OLD.client_drives
       or NEW.duration_hours is distinct from OLD.duration_hours
       or NEW.distance_km is distinct from OLD.distance_km
       or NEW.wait_at_destination_minutes is distinct from OLD.wait_at_destination_minutes
       or NEW.accompany_inside_minutes is distinct from OLD.accompany_inside_minutes
       or NEW.route_stop_requested is distinct from OLD.route_stop_requested
       or NEW.round_trip_requested is distinct from OLD.round_trip_requested
       or NEW.context_threat_known is distinct from OLD.context_threat_known
       or NEW.context_kind is distinct from OLD.context_kind
       or NEW.context_details is distinct from OLD.context_details
    then
      raise exception 'an assigned agent may only update mission status, not booking fields';
    end if;
  end if;

  return NEW;
end;
$$;

-- ---------------------------------------------------------------------
-- 5. What an agent sees: who drives, and whether they may
--    (three columns added at the end of the view of 20261222120001)
-- ---------------------------------------------------------------------
create or replace view public.agent_mission_briefs
with (security_invoker = false)
as
 SELECT mo.id AS offer_id,
    mo.mission_id,
    mo.agent_id,
    mo.status AS offer_status,
    mo.offered_at,
    mo.expires_at AS offer_expires_at,
    mo.responded_at,
    s.key AS service_key,
    m.city,
    m.mobility,
    m.dress_code,
    m.agent_count,
    m.duration_hours,
    m.distance_km,
    m.scheduled_at,
    m.status AS mission_status,
    m.context_kind,
        CASE
            WHEN mo.status = 'accepted'::public.mission_offer_status THEN m.pickup_address
            ELSE NULL::text
        END AS pickup_address,
        CASE
            WHEN mo.status = 'accepted'::public.mission_offer_status THEN m.destination_address
            ELSE NULL::text
        END AS destination_address,
        CASE
            WHEN mo.status = 'accepted'::public.mission_offer_status THEN m.verification_code
            ELSE NULL::bpchar
        END AS verification_code,
        CASE
            WHEN mo.status = 'accepted'::public.mission_offer_status THEN m.context_details
            ELSE NULL::text
        END AS context_details,
        CASE
            WHEN mo.status = 'accepted'::public.mission_offer_status THEN p.full_name
            ELSE NULL::text
        END AS client_full_name,
    m.party_size,
        CASE
            WHEN mo.status = 'accepted'::public.mission_offer_status THEN m.pickup_details
            ELSE NULL::text
        END AS pickup_details,
        CASE
            WHEN mo.status = 'accepted'::public.mission_offer_status THEN m.destination_details
            ELSE NULL::text
        END AS destination_details,
        CASE
            WHEN mo.status = 'accepted'::public.mission_offer_status THEN pp.full_name
            ELSE NULL::text
        END AS protected_person_name,
        CASE
            WHEN mo.status = 'accepted'::public.mission_offer_status THEN pp.relation
            ELSE NULL::public.protected_person_relation
        END AS protected_person_relation,
    m.wait_at_destination_minutes,
    m.accompany_inside_minutes,
    m.route_stop_requested,
    m.started_at,
    public.mission_paid_extension_count(m.id) AS paid_extensions,
    m.round_trip_requested,
    m.return_started_at,
        CASE
            WHEN mo.status = 'accepted'::public.mission_offer_status THEN m.pickup_lat
            ELSE NULL::numeric
        END AS pickup_lat,
        CASE
            WHEN mo.status = 'accepted'::public.mission_offer_status THEN m.pickup_lng
            ELSE NULL::numeric
        END AS pickup_lng,
    ( SELECT count(*)::integer
           FROM public.mission_offers team
          WHERE team.mission_id = mo.mission_id AND team.status = 'accepted'::public.mission_offer_status) AS team_accepted,
    (mo.status = 'accepted'::public.mission_offer_status AND mo.id = ( SELECT lead.id
           FROM public.mission_offers lead
          WHERE lead.mission_id = mo.mission_id AND lead.status = 'accepted'::public.mission_offer_status
          ORDER BY lead.responded_at, lead.id
         LIMIT 1)) AS is_team_lead,
    m.client_drives,
    (m.mobility = 'protego_vehicle'::public.mission_mobility
      OR (m.mobility = 'client_vehicle'::public.mission_mobility AND NOT m.client_drives)) AS agent_drives,
    (a.driving_licence_verified_at IS NOT NULL
      AND a.driving_licence_valid_until >= (now() AT TIME ZONE 'Europe/Bucharest')::date) AS can_drive
   FROM public.mission_offers mo
     JOIN public.missions m ON m.id = mo.mission_id
     JOIN public.services s ON s.id = m.service_id
     JOIN public.profiles p ON p.id = m.client_id
     JOIN public.agents a ON a.id = mo.agent_id
     LEFT JOIN public.protected_persons pp ON pp.id = m.protected_person_id
  WHERE mo.agent_id = auth.uid() OR (public.current_user_role() = ANY (ARRAY['dispatcher'::public.user_role, 'admin'::public.user_role]));
