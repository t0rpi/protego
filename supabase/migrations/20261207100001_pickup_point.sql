-- The exact pickup point (founder request, 2026-12-06, step B).
--
-- Since 2026-12-07 the client chooses the pickup place on a map, under
-- a fixed pin. Until now only the address Google names for that point
-- travelled with the mission, so the agent was sent to "the address",
-- which for a block of flats, a car park or a long street is not where
-- the client stands. This stores the point itself.
--
-- The address stays what people read and what the route is priced on;
-- the point is where the agent's map and navigation lead. It is
-- optional: a booking made without the map (the installed app, a build
-- with no map key) has none, and everything falls back to the address.
--
-- Personal data: an exact pickup location. Same visibility as the
-- address itself - the client, dispatcher/admin, and the agent only
-- after accepting the offer. To be named in the privacy policy with
-- its retention period (legal flag in the project registry).
--
-- Idempotent where Postgres allows it: safe to run twice by hand.

-- ---------------------------------------------------------------------
-- 1. Mission columns
-- ---------------------------------------------------------------------
alter table public.missions
  add column if not exists pickup_lat numeric(9, 6),
  add column if not exists pickup_lng numeric(9, 6);

alter table public.missions
  drop constraint if exists missions_pickup_point_complete,
  drop constraint if exists missions_pickup_point_range;

alter table public.missions
  add constraint missions_pickup_point_complete
    check ((pickup_lat is null) = (pickup_lng is null)),
  add constraint missions_pickup_point_range
    check (
      pickup_lat is null
      or (pickup_lat between -90 and 90 and pickup_lng between -180 and 180)
    );

comment on column public.missions.pickup_lat is
  'Latitude of the exact pickup point the client confirmed on the map (the pin), 6 decimals. Null when the booking was made without the map: the pickup is then the address alone. Never used for pricing. Same visibility as pickup_address: the client, dispatcher/admin, and the agent only after accepting the offer (agent_mission_briefs).';
comment on column public.missions.pickup_lng is
  'Longitude of the exact pickup point; set and cleared together with pickup_lat.';

-- The client writes it with the rest of the booking, on their own
-- draft (the existing row-level policies decide which rows).
grant update (pickup_lat, pickup_lng) on public.missions to authenticated;

-- ---------------------------------------------------------------------
-- 2. The agent sees it once the offer is accepted
--    (new columns go last: a view keeps its order)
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
        END AS pickup_lng
   FROM public.mission_offers mo
     JOIN public.missions m ON m.id = mo.mission_id
     JOIN public.services s ON s.id = m.service_id
     JOIN public.profiles p ON p.id = m.client_id
     LEFT JOIN public.protected_persons pp ON pp.id = m.protected_person_id
  WHERE mo.agent_id = auth.uid() OR (public.current_user_role() = ANY (ARRAY['dispatcher'::public.user_role, 'admin'::public.user_role]));

-- ---------------------------------------------------------------------
-- 3. The assigned agent cannot move it
--    (the guard lists the booking fields one by one)
-- ---------------------------------------------------------------------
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
