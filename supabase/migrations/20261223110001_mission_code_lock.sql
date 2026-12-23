-- The mission code, kept where an agent cannot read it (2026-12-23).
--
-- At the meeting the agent says the first two digits of the mission's
-- code, so the client knows this is their agent; the client says the
-- last two and the agent types them to start protection (two-way code,
-- PR #81). On the screens. On the server the whole code was still
-- handed to the agent: the view agent_mission_briefs returned it once
-- the offer was accepted, and an accepted agent may read the mission's
-- row, where the code was a column. An agent who asked the API instead
-- of the client could start protection alone, and the clock with it.
--
-- What this does:
--   1. The code moves to its own table, mission_codes, readable only by
--      the mission's client and by a dispatcher or admin.
--   2. missions.verification_code is emptied and kept empty (the column
--      stays, so that an app build still asking for it gets nothing
--      rather than an error; it can be dropped later).
--   3. A new mission gets its code in the new table.
--   4. agent_mission_briefs gives an accepted agent the first two
--      digits only, under the same column name.
--   5. start_mission_protection() checks the code in the new table.
--
-- No price, payment or mission state changes. Safe to run twice.

-- ---------------------------------------------------------------------
-- 1. Where the code lives
-- ---------------------------------------------------------------------
create table if not exists public.mission_codes (
  mission_id uuid primary key references public.missions (id) on delete cascade,
  code char(4) not null,
  created_at timestamptz not null default now(),
  constraint mission_codes_four_digits check (code ~ '^[0-9]{4}$')
);

comment on table public.mission_codes is
  'The four-digit code of each mission. Read by the mission''s client (who says its last two digits to the agent at the meeting) and by a dispatcher or admin. Never by an agent: the agent gets the first two digits through agent_mission_briefs and learns the rest only from the client.';

alter table public.mission_codes enable row level security;

drop policy if exists "client reads the code of their own mission" on public.mission_codes;
create policy "client reads the code of their own mission"
  on public.mission_codes for select
  to authenticated
  using (
    exists (
      select 1 from public.missions m
      where m.id = mission_codes.mission_id and m.client_id = auth.uid()
    )
  );

drop policy if exists "dispatcher and admin read mission codes" on public.mission_codes;
create policy "dispatcher and admin read mission codes"
  on public.mission_codes for select
  to authenticated
  using (public.current_user_role() in ('dispatcher', 'admin'));

-- Nobody writes a code through the API: the database makes it.
revoke all on public.mission_codes from public, anon, authenticated;
grant select on public.mission_codes to authenticated;
grant all on public.mission_codes to service_role;

-- ---------------------------------------------------------------------
-- 2. The codes of the missions that exist move there
-- ---------------------------------------------------------------------
insert into public.mission_codes (mission_id, code)
select m.id, m.verification_code
from public.missions m
where m.verification_code ~ '^[0-9]{4}$'
on conflict (mission_id) do nothing;

-- The old place is emptied without touching anything else on the rows:
-- with the table's own triggers off, no "last changed" stamp moves and
-- no transition rule runs.
alter table public.missions disable trigger user;
update public.missions set verification_code = null where verification_code is not null;
alter table public.missions enable trigger user;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'missions_code_lives_elsewhere') then
    alter table public.missions
      add constraint missions_code_lives_elsewhere check (verification_code is null);
  end if;
end
$$;

comment on column public.missions.verification_code is
  'Always empty since 2026-12-23: the code lives in mission_codes, where an agent cannot read it. Kept so that an app build still selecting it gets nothing instead of an error.';

-- ---------------------------------------------------------------------
-- 3. A new mission gets its code in the new table
-- ---------------------------------------------------------------------
create or replace function public.generate_mission_verification_code()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.mission_codes (mission_id, code)
  values (NEW.id, lpad(floor(random() * 10000)::text, 4, '0'))
  on conflict (mission_id) do nothing;
  return NEW;
end;
$$;

drop trigger if exists missions_generate_verification_code on public.missions;
create trigger missions_generate_verification_code
  after insert on public.missions
  for each row execute function public.generate_mission_verification_code();

revoke all on function public.generate_mission_verification_code() from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 4. What an agent sees: the first two digits, once accepted
--    (the view of 20261223100001, one expression changed)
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
            WHEN mo.status = 'accepted'::public.mission_offer_status THEN ( SELECT "left"(c.code::text, 2)::bpchar
               FROM public.mission_codes c
              WHERE c.mission_id = m.id)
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

-- ---------------------------------------------------------------------
-- 5. Starting protection: the code is checked where it now lives
--    (the function of 20261223100001, one comparison changed)
-- ---------------------------------------------------------------------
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

  -- The whole code: the two digits the agent was given and the two the
  -- client said. It is read here, by the function, never by the agent.
  if p_entered_code is null or not exists (
    select 1 from public.mission_codes c
    where c.mission_id = p_mission_id and c.code = p_entered_code
  ) then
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
