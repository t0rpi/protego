-- The agent sees the booked time too (founder, 2026-12-05: "notificările
-- astea cu timpul le vede și agentul?").
--
-- The client's mission screen now asks, five minutes before the booked
-- time ends, whether to extend (C18). The agent could see none of it:
-- not when protection started, not how long was booked against the
-- clock, not that the client had paid for an extension. The agent is
-- the one standing next to the client when the time runs out.
--
-- agent_mission_briefs gains two columns, appended (create or replace
-- view cannot reorder); everything before them is unchanged:
--
--   started_at        when protection started (null before that)
--   paid_extensions   how many extensions the client has really paid
--                     for (an authorisation held on the card); one
--                     asked for and never paid does not count
--
-- Neither is personal data, and neither says anything about money: the
-- agent learns that the time was extended, not what it cost. The view
-- runs with its owner's rights (security_invoker = false), which is how
-- it can count rows in payments, a table an agent cannot read.
--
-- Idempotent. No table is touched.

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
    ( SELECT count(*)::integer
           FROM public.payments pay
          WHERE pay.mission_id = m.id
            AND pay.type = 'overage_auth'::public.payment_type
            AND pay.status = 'requires_capture'::public.payment_status) AS paid_extensions
   FROM public.mission_offers mo
     JOIN public.missions m ON m.id = mo.mission_id
     JOIN public.services s ON s.id = m.service_id
     JOIN public.profiles p ON p.id = m.client_id
     LEFT JOIN public.protected_persons pp ON pp.id = m.protected_person_id
  WHERE mo.agent_id = auth.uid() OR (public.current_user_role() = ANY (ARRAY['dispatcher'::public.user_role, 'admin'::public.user_role]));
