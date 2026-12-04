-- Booking data the wizard could not record (founder QA, 2026-12-03):
--
--   * address details: the confirmed street address has no place for
--     the building number, block, staircase, flat or intercom, so the
--     agent arrives at a street, not at a door;
--   * how many people are protected: the "who is protected" step could
--     only say "me". The spec has always asked for the number of people
--     (Servicii si Aplicatie v1.1, booking step 4) and for an agent
--     recommendation that follows it (step 5; MASTERPROMPT Sec5).
--
-- The limits are configuration (pricing_config, per service and city),
-- not constants in the app. Idempotent where Postgres allows it: safe
-- to run twice by hand in the SQL editor.

-- ---------------------------------------------------------------------
-- 1. Mission columns
-- ---------------------------------------------------------------------
alter table public.missions
  add column if not exists pickup_details text,
  add column if not exists destination_details text,
  add column if not exists party_size smallint not null default 1;

alter table public.missions
  drop constraint if exists missions_pickup_details_length,
  drop constraint if exists missions_destination_details_length,
  drop constraint if exists missions_party_size_positive;

alter table public.missions
  add constraint missions_pickup_details_length
    check (pickup_details is null or char_length(pickup_details) <= 200),
  add constraint missions_destination_details_length
    check (destination_details is null or char_length(destination_details) <= 200),
  add constraint missions_party_size_positive check (party_size >= 1);

comment on column public.missions.pickup_details is
  'Free text the client adds to the confirmed pickup address: number, block, staircase, flat, intercom. Kept apart from pickup_address on purpose - that text is the geocoded address the map and the route are built from, and free text appended to it would break the lookup. Same visibility as the address itself: the client, dispatcher/admin, and the agent only after accepting the offer (agent_mission_briefs).';
comment on column public.missions.destination_details is
  'Protect Ride only: the same free-text details for the destination address.';
comment on column public.missions.party_size is
  'How many people are protected on this mission (1 = one person). Capped per service and city by pricing_config.max_party_size when the mission is quoted. Does not change the price - the price follows agent_count.';

grant update (pickup_details, destination_details, party_size) on public.missions to authenticated;

-- ---------------------------------------------------------------------
-- 2. The limits, as configuration
-- ---------------------------------------------------------------------
alter table public.pricing_config
  add column if not exists max_party_size smallint not null default 4,
  add column if not exists max_agent_count smallint not null default 3,
  add column if not exists second_agent_from_party_size smallint;

alter table public.pricing_config
  drop constraint if exists pricing_config_max_party_size_positive,
  drop constraint if exists pricing_config_max_agent_count_positive,
  drop constraint if exists pricing_config_second_agent_from_valid;

alter table public.pricing_config
  add constraint pricing_config_max_party_size_positive check (max_party_size >= 1),
  add constraint pricing_config_max_agent_count_positive check (max_agent_count >= 1),
  add constraint pricing_config_second_agent_from_valid
    check (second_agent_from_party_size is null or second_agent_from_party_size >= 2);

comment on column public.pricing_config.max_party_size is
  'Most people one mission of this service can protect in this city. For Protect Ride it is the passenger seats of the car. Larger groups are a different service (the Night vertical), not a bigger booking.';
comment on column public.pricing_config.max_agent_count is
  'Most agents a client can book for one mission of this service in this city. A dispatcher or admin is not bound by it.';
comment on column public.pricing_config.second_agent_from_party_size is
  'From this many protected people on, the app recommends a second agent. Null = one agent is recommended whatever the party size. A recommendation only: the client still chooses.';

-- Pilot values (coordinator decision under the founder's mandate,
-- 2026-12-04; to be listed in MASTERPROMPT v2.4). Protect Ride: one
-- car, three passenger seats, at most the driver plus one more agent.
-- Escort and Hourly: up to four people, a second agent recommended from
-- three people on, at most three agents.
update public.pricing_config pc
set max_party_size = 3, max_agent_count = 2, second_agent_from_party_size = null
from public.services s
where s.id = pc.service_id and s.key = 'protect_ride';

update public.pricing_config pc
set max_party_size = 4, max_agent_count = 3, second_agent_from_party_size = 3
from public.services s
where s.id = pc.service_id and s.key in ('escort', 'hourly');

-- ---------------------------------------------------------------------
-- 3. Two guards on what a booking may contain
-- ---------------------------------------------------------------------
-- (a) The protected person must be one the mission's own client saved.
--     missions.protected_person_id is a plain foreign key, and from now
--     on the person's name is shown to the assigned agent (section 5),
--     so a mission must never point at somebody else's saved person.
--     The lookup runs with the caller's own row security, which already
--     hides other clients' saved people from a client session.
-- (b) The party and team limits. The app keeps its counters inside
--     them; this is what stops a request that does not come from the
--     app. Checked at draft -> quoted, the one moment a booking becomes
--     a priced offer.
-- A dispatcher or admin is bound by neither: they arrange exceptions.
create or replace function public.enforce_mission_booking_limits()
returns trigger
language plpgsql
as $$
declare
  v_max_party smallint;
  v_max_agents smallint;
begin
  if public.current_user_role() in ('dispatcher', 'admin') then
    return NEW;
  end if;

  if NEW.protected_person_id is not null
     and (TG_OP = 'INSERT' or NEW.protected_person_id is distinct from OLD.protected_person_id)
  then
    if not exists (
      select 1 from public.protected_persons pp
      where pp.id = NEW.protected_person_id and pp.owner_id = NEW.client_id
    ) then
      raise exception 'the protected person must be one saved by the mission''s own client';
    end if;
  end if;

  if TG_OP = 'UPDATE' and OLD.status = 'draft' and NEW.status = 'quoted' then
    select pc.max_party_size, pc.max_agent_count
      into v_max_party, v_max_agents
    from public.pricing_config pc
    where pc.service_id = NEW.service_id and pc.city = NEW.city;

    if found then
      if NEW.party_size > v_max_party then
        raise exception 'this service protects at most % people per mission in % (party_size=%)',
          v_max_party, NEW.city, NEW.party_size;
      end if;
      if NEW.agent_count > v_max_agents then
        raise exception 'at most % agents can be booked for this service in % (agent_count=%)',
          v_max_agents, NEW.city, NEW.agent_count;
      end if;
    end if;
  end if;

  return NEW;
end;
$$;

drop trigger if exists missions_enforce_booking_limits on public.missions;
create trigger missions_enforce_booking_limits
  before insert or update on public.missions
  for each row execute function public.enforce_mission_booking_limits();

-- ---------------------------------------------------------------------
-- 4. An assigned agent changes the status, nothing else
-- ---------------------------------------------------------------------
-- enforce_mission_column_ownership() compares OLD and NEW for an
-- assigned agent's session. Its list was written for the M3 columns and
-- never followed the columns added afterwards: protected_person_id,
-- wait_at_destination_minutes and accompany_inside_minutes are all
-- granted to "authenticated" for the client's booking, so an assigned
-- agent could rewrite them. The list now covers every booking column,
-- the three new ones included.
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
       or NEW.destination_details is distinct from OLD.destination_details
       or NEW.scheduled_at is distinct from OLD.scheduled_at
       or NEW.protected_person_id is distinct from OLD.protected_person_id
       or NEW.party_size is distinct from OLD.party_size
       or NEW.agent_count is distinct from OLD.agent_count
       or NEW.agent_preference is distinct from OLD.agent_preference
       or NEW.dress_code is distinct from OLD.dress_code
       or NEW.mobility is distinct from OLD.mobility
       or NEW.duration_hours is distinct from OLD.duration_hours
       or NEW.distance_km is distinct from OLD.distance_km
       or NEW.wait_at_destination_minutes is distinct from OLD.wait_at_destination_minutes
       or NEW.accompany_inside_minutes is distinct from OLD.accompany_inside_minutes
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
-- 5. The agent's brief
-- ---------------------------------------------------------------------
-- New columns go at the end (create or replace view cannot reorder).
-- party_size is not personal data and helps an agent decide on an
-- offer, so it is visible from the offer on. The address details and
-- the name of the protected person are personal data: masked exactly
-- like the address, until this agent has accepted this offer.
create or replace view public.agent_mission_briefs
with (security_invoker = false)
as
select
  mo.id as offer_id,
  mo.mission_id,
  mo.agent_id,
  mo.status as offer_status,
  mo.offered_at,
  mo.expires_at as offer_expires_at,
  mo.responded_at,
  s.key as service_key,
  m.city,
  m.mobility,
  m.dress_code,
  m.agent_count,
  m.duration_hours,
  m.distance_km,
  m.scheduled_at,
  m.status as mission_status,
  m.context_kind,
  case when mo.status = 'accepted' then m.pickup_address else null end as pickup_address,
  case when mo.status = 'accepted' then m.destination_address else null end as destination_address,
  case when mo.status = 'accepted' then m.verification_code else null end as verification_code,
  case when mo.status = 'accepted' then m.context_details else null end as context_details,
  case when mo.status = 'accepted' then p.full_name else null end as client_full_name,
  m.party_size,
  case when mo.status = 'accepted' then m.pickup_details else null end as pickup_details,
  case when mo.status = 'accepted' then m.destination_details else null end as destination_details,
  case when mo.status = 'accepted' then pp.full_name else null end as protected_person_name,
  case when mo.status = 'accepted' then pp.relation else null end as protected_person_relation
from public.mission_offers mo
join public.missions m on m.id = mo.mission_id
join public.services s on s.id = m.service_id
join public.profiles p on p.id = m.client_id
left join public.protected_persons pp on pp.id = m.protected_person_id
where mo.agent_id = auth.uid() or public.current_user_role() in ('dispatcher', 'admin');

grant select on public.agent_mission_briefs to authenticated;
