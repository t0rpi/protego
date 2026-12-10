-- Who is coming: the client can read a short card about the agent who
-- accepted their mission.
--
-- Until now the client was told only a status ("agent confirmed", "on
-- the way", "arrived"). Nothing said who the agent was: the name is in
-- profiles, which a client cannot read for anyone but themselves, and
-- the link between a mission and its agent is the accepted offer, which
-- a client cannot read either (founder, live test of 2026-12-10: "ce
-- agent vine dupa ce a acceptat, numele lui"). Knowing who to expect is
-- part of the check at the door, next to the mission code.
--
-- This adds one read-only function and changes no table, no policy and
-- no existing function.
--
-- What it gives, and only this:
--   * the agent's name as registered (profiles.full_name);
--   * the agent's rating, when they have one (agents.rating);
--   * how many missions they carried out to the end;
--   * when they accepted.
-- Not the agent's id, phone, e-mail, documents, IBAN or position.
--
-- Who gets it:
--   * the client of that mission, and dispatchers/admins;
--   * only once an offer is accepted, and only for a mission that is
--     going ahead or took place (assigned, enroute, arrived, active,
--     done). A mission that was cancelled gives nothing, even if an
--     agent had accepted it before.
-- An agent who gives a mission up has their offer turned to 'declined'
-- (agent_cancel_mission), so only the agent actually assigned is listed.
-- It returns a set so that a mission with more than one agent lists each.

create or replace function public.client_mission_agents(p_mission_id uuid)
returns table (
  agent_name text,
  rating numeric,
  missions_done integer,
  accepted_at timestamptz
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
    mo.responded_at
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
  'The agent(s) who accepted a mission, as the client of that mission is allowed to see them: registered name, rating if any, missions carried out, time of acceptance. Nothing else about the agent. Empty unless the caller is the mission''s client (or a dispatcher/admin) and the mission is assigned, enroute, arrived, active or done.';

revoke all on function public.client_mission_agents(uuid) from public, anon;
grant execute on function public.client_mission_agents(uuid) to authenticated, service_role;
