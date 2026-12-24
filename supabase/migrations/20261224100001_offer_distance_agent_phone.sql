-- How far the meeting place is, on an agent's offer; and the agent's
-- work phone, for the dispatcher (founder, 2026-12-24: "DA aprob").
--
-- 1. An offer said only the city. The founder approved, on 2026-12-23,
--    that an agent sees the area and how far it is before accepting,
--    while the exact address and the client stay hidden until then: an
--    offer goes to every available agent and only one accepts, so the
--    others must not learn where a person who asked for protection is.
--    The view now gives, on any offer, the meeting point rounded to two
--    decimals of a degree: a cell of about 1.1 km by 0.8 km around it.
--    The agent's app works out the straight-line distance from where
--    the agent is. Nothing finer than the cell can be learnt from it,
--    however many times it is read. A mission whose client confirmed no
--    point on the map gives nothing.
--
-- 2. The console tells the dispatcher "call the agent" (an overrun, a
--    late arrival) and had no number to show. agents.work_phone is the
--    number the company calls the agent on during missions, written by
--    a dispatcher or an admin in the "Agenți" tab. An agent cannot
--    change it; the client never sees it (the client reads agents only
--    through client_mission_agents(), which does not return it).
--    The log keeps who changed it and when, not the number.
--
-- Nothing is deleted, no price and no mission is touched.
--
-- GDPR: (1) a coarse location of the client, shown to the agents an
-- offer is sent to: the least that lets an agent weigh the offer;
-- (2) a contact number of a collaborator, used only to reach them on
-- duty. Both go on the list for the lawyer (the client's notice, the
-- agent's contract).
--
-- Safe to run twice.

-- ---------------------------------------------------------------------
-- 1. The agent's work phone
-- ---------------------------------------------------------------------
alter table public.agents
  add column if not exists work_phone text;

comment on column public.agents.work_phone is
  'The number the company calls the agent on during missions, in international form (+40…). Written by a dispatcher or an admin; null when none is on record.';

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'agents_work_phone_format') then
    alter table public.agents
      add constraint agents_work_phone_format
      check (work_phone is null or work_phone ~ '^\+[1-9][0-9]{7,14}$');
  end if;
end
$$;

-- An agent cannot write it themselves (same guard, one more field).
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
     or NEW.work_phone is distinct from OLD.work_phone
  then
    raise exception 'an agent may only update their own is_available/iban columns';
  end if;

  return NEW;
end;
$$;

-- Every change is written down: who and when. Not the number.
create or replace function public.audit_agent_work_phone()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if TG_OP = 'UPDATE' and NEW.work_phone is not distinct from OLD.work_phone then
    return null;
  end if;
  if TG_OP = 'INSERT' and NEW.work_phone is null then
    return null;
  end if;

  perform public.log_audit_event(
    auth.uid(),
    public.current_user_role()::text,
    case when NEW.work_phone is null then 'agent_work_phone_cleared' else 'agent_work_phone_set' end,
    'agents',
    NEW.id,
    jsonb_build_object('had_number', TG_OP = 'UPDATE' and OLD.work_phone is not null)
  );
  return null;
end;
$$;

drop trigger if exists agents_audit_work_phone on public.agents;
create trigger agents_audit_work_phone
  after insert or update on public.agents
  for each row execute function public.audit_agent_work_phone();

revoke all on function public.audit_agent_work_phone() from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 2. What an agent sees of an offer: about where the meeting place is
--    (two columns added at the end of the view of 20261223120001)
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
      AND a.driving_licence_valid_until >= (now() AT TIME ZONE 'Europe/Bucharest')::date) AS can_drive,
        CASE
            WHEN mo.status = 'accepted'::public.mission_offer_status THEN m.return_address
            ELSE NULL::text
        END AS return_address,
        CASE
            WHEN mo.status = 'accepted'::public.mission_offer_status THEN m.return_lat
            ELSE NULL::numeric
        END AS return_lat,
        CASE
            WHEN mo.status = 'accepted'::public.mission_offer_status THEN m.return_lng
            ELSE NULL::numeric
        END AS return_lng,
    m.return_distance_km,
    round(m.pickup_lat, 2) AS pickup_area_lat,
    round(m.pickup_lng, 2) AS pickup_area_lng
   FROM public.mission_offers mo
     JOIN public.missions m ON m.id = mo.mission_id
     JOIN public.services s ON s.id = m.service_id
     JOIN public.profiles p ON p.id = m.client_id
     JOIN public.agents a ON a.id = mo.agent_id
     LEFT JOIN public.protected_persons pp ON pp.id = m.protected_person_id
  WHERE mo.agent_id = auth.uid() OR (public.current_user_role() = ANY (ARRAY['dispatcher'::public.user_role, 'admin'::public.user_role]));
