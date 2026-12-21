-- What the client can say once a mission is over (audit of 2026-12-11,
-- proposals K1 and K3, approved by the founder on 2026-12-17):
--
--   1. A rating for the mission, one to five, given once.
--   2. "Ceva n-a fost în regulă?": a written message to dispatch, tied
--      to the mission, which a dispatcher marks as taken up.
--
-- Two new tables, four functions, one setting, and one line of the
-- guard on agents (see 1). Idempotent. Touches no
-- existing mission, offer, payment or chat row. The only existing rows
-- it ever writes are agents.rating, and only when a client rates one of
-- that agent's missions.

-- ---------------------------------------------------------------------
-- 0. From how many ratings an agent's rating is shown
-- ---------------------------------------------------------------------
-- One client's bad evening must not become "Notă 1,0" on an agent's
-- card, and one friend's five stars must not become "Notă 5,0". Until
-- an agent has this many ratings, agents.rating stays empty and the
-- client's card shows none. A setting, so it can be changed without a
-- migration.
insert into public.platform_settings (key, value)
values ('rating_min_count', '5'::jsonb)
on conflict (key) do nothing;

-- ---------------------------------------------------------------------
-- 1. The rating of a mission
-- ---------------------------------------------------------------------
create table if not exists public.mission_ratings (
  mission_id uuid primary key references public.missions (id) on delete cascade,
  client_id uuid not null references public.profiles (id),
  stars smallint not null check (stars between 1 and 5),
  created_at timestamptz not null default now()
);

comment on table public.mission_ratings is
  'One rating per mission, given by its client after the mission is done. Written only by rate_mission(); never changed afterwards.';

alter table public.mission_ratings enable row level security;

drop policy if exists "client can read own mission ratings" on public.mission_ratings;
create policy "client can read own mission ratings"
  on public.mission_ratings for select
  to authenticated
  using (client_id = auth.uid());

drop policy if exists "dispatcher and admin can read all mission ratings" on public.mission_ratings;
create policy "dispatcher and admin can read all mission ratings"
  on public.mission_ratings for select
  to authenticated
  using (public.current_user_role() in ('dispatcher', 'admin'));

-- No insert, update or delete for anyone: rate_mission() is the only way in.
revoke all on public.mission_ratings from public, anon, authenticated;
grant select on public.mission_ratings to authenticated;
grant all on public.mission_ratings to service_role;

-- The agent is not given the rows: an agent who could read who gave
-- which rating could take it up with the client at their door. They see
-- their average, on their own profile, once it exists.

-- agents.rating is guarded: only a dispatcher or an admin may change it
-- through the API (enforce_agent_column_ownership(), last rewritten in
-- 20261211100001). The rating now comes from the clients' ratings, and
-- the client who gives one is neither. The guard therefore lets the
-- rating change when the update does not come through the API: inside
-- rate_mission() the current user is the function's owner, not
-- 'authenticated'. An agent, a client or anyone else writing the column
-- through the API is refused exactly as before; every other guarded
-- column is untouched. Same test the certificate stamp already uses.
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
  then
    raise exception 'an agent may only update their own is_available/iban columns';
  end if;

  return NEW;
end;
$$;

create or replace function public.rate_mission(p_mission_id uuid, p_stars integer)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_client uuid;
  v_status public.mission_status;
  v_min integer;
  v_agent uuid;
begin
  if auth.uid() is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  if p_stars is null or p_stars < 1 or p_stars > 5 then
    raise exception 'a rating is a whole number from 1 to 5' using errcode = '22023';
  end if;

  select client_id, status into v_client, v_status
  from public.missions
  where id = p_mission_id;

  if v_client is null or v_client <> auth.uid() then
    raise exception 'not your mission' using errcode = '42501';
  end if;
  if v_status <> 'done' then
    raise exception 'a mission is rated once it is done' using errcode = 'PT006';
  end if;

  insert into public.mission_ratings (mission_id, client_id, stars)
  values (p_mission_id, auth.uid(), p_stars)
  on conflict (mission_id) do nothing;

  -- Already rated: nothing changes, and the caller is told so.
  if not found then
    return false;
  end if;

  select coalesce((value #>> '{}')::integer, 5) into v_min
  from public.platform_settings
  where key = 'rating_min_count';
  v_min := greatest(coalesce(v_min, 5), 1);

  -- Every agent who carried this mission out gets their average worked
  -- out again, over all the rated missions they carried out. To one
  -- decimal, which is what the column holds and what the client is shown.
  for v_agent in
    select mo.agent_id
    from public.mission_offers mo
    where mo.mission_id = p_mission_id and mo.status = 'accepted'
  loop
    update public.agents a
    set rating = (
      select case when count(*) >= v_min then round(avg(r.stars)::numeric, 1) else null end
      from public.mission_ratings r
      join public.mission_offers o on o.mission_id = r.mission_id
      where o.agent_id = v_agent and o.status = 'accepted'
    )
    where a.id = v_agent;
  end loop;

  return true;
end;
$$;

comment on function public.rate_mission(uuid, integer) is
  'The client of a done mission rates it, once, from 1 to 5. Recomputes agents.rating for the agent(s) who carried it out; the rating is shown only from platform_settings.rating_min_count ratings on. Returns false when the mission was already rated.';

revoke all on function public.rate_mission(uuid, integer) from public, anon;
grant execute on function public.rate_mission(uuid, integer) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- 2. A message to dispatch about a mission that is over
-- ---------------------------------------------------------------------
create table if not exists public.mission_feedback (
  id uuid primary key default gen_random_uuid(),
  mission_id uuid not null references public.missions (id) on delete cascade,
  client_id uuid not null references public.profiles (id),
  body text not null check (char_length(btrim(body)) between 1 and 1000),
  created_at timestamptz not null default now(),
  -- Set when a dispatcher takes the message up.
  handled_at timestamptz,
  handled_by uuid references public.profiles (id)
);

create index if not exists mission_feedback_open_idx
  on public.mission_feedback (created_at)
  where handled_at is null;
create index if not exists mission_feedback_mission_idx
  on public.mission_feedback (mission_id);

comment on table public.mission_feedback is
  'What a client writes to dispatch about a mission that is over ("Ceva n-a fost în regulă?"). Not a chat and not an alarm: nobody is promised an answer within any time. Written by send_mission_feedback(), marked as taken up by handle_mission_feedback().';

alter table public.mission_feedback enable row level security;

drop policy if exists "client can read own mission feedback" on public.mission_feedback;
create policy "client can read own mission feedback"
  on public.mission_feedback for select
  to authenticated
  using (client_id = auth.uid());

drop policy if exists "dispatcher and admin can read all mission feedback" on public.mission_feedback;
create policy "dispatcher and admin can read all mission feedback"
  on public.mission_feedback for select
  to authenticated
  using (public.current_user_role() in ('dispatcher', 'admin'));

revoke all on public.mission_feedback from public, anon, authenticated;
grant select on public.mission_feedback to authenticated;
grant all on public.mission_feedback to service_role;

-- The agent of the mission does not read these: a client has to be able
-- to write about the agent.

create or replace function public.send_mission_feedback(p_mission_id uuid, p_body text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_client uuid;
  v_status public.mission_status;
  v_body text := btrim(coalesce(p_body, ''));
  v_count integer;
  v_id uuid;
begin
  if auth.uid() is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  if char_length(v_body) < 1 or char_length(v_body) > 1000 then
    raise exception 'a message has between 1 and 1000 characters' using errcode = '22023';
  end if;

  select client_id, status into v_client, v_status
  from public.missions
  where id = p_mission_id;

  if v_client is null or v_client <> auth.uid() then
    raise exception 'not your mission' using errcode = '42501';
  end if;
  -- While a mission is live the client has the conversation and SOS.
  if v_status not in ('done', 'cancelled_client', 'cancelled_agent', 'cancelled_dispatcher', 'no_agent_available') then
    raise exception 'this is for a mission that is over' using errcode = 'PT007';
  end if;

  select count(*) into v_count from public.mission_feedback where mission_id = p_mission_id;
  if v_count >= 3 then
    raise exception 'three messages were already sent about this mission' using errcode = 'PT008';
  end if;

  insert into public.mission_feedback (mission_id, client_id, body)
  values (p_mission_id, auth.uid(), v_body)
  returning id into v_id;

  return v_id;
end;
$$;

comment on function public.send_mission_feedback(uuid, text) is
  'The client of a mission that is over writes to dispatch about it: 1 to 1000 characters, at most three messages per mission.';

revoke all on function public.send_mission_feedback(uuid, text) from public, anon;
grant execute on function public.send_mission_feedback(uuid, text) to authenticated, service_role;

create or replace function public.handle_mission_feedback(p_feedback_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(public.current_user_role() in ('dispatcher', 'admin'), false) is not true then
    raise exception 'only dispatch takes these up' using errcode = '42501';
  end if;

  update public.mission_feedback
  set handled_at = now(), handled_by = auth.uid()
  where id = p_feedback_id and handled_at is null;

  -- False: no such message, or a colleague already took it up.
  return found;
end;
$$;

comment on function public.handle_mission_feedback(uuid) is
  'A dispatcher or an admin marks a client''s message as taken up. Who and when are kept; the first one stands.';

revoke all on function public.handle_mission_feedback(uuid) from public, anon;
grant execute on function public.handle_mission_feedback(uuid) to authenticated, service_role;

-- How many messages wait for a dispatcher: the number on the console.
create or replace function public.mission_feedback_waiting()
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select case
    when coalesce(public.current_user_role() in ('dispatcher', 'admin'), false)
      then (select count(*)::integer from public.mission_feedback where handled_at is null)
    else 0
  end;
$$;

comment on function public.mission_feedback_waiting() is
  'For dispatch: how many client messages nobody has taken up yet. Zero for anyone else.';

revoke all on function public.mission_feedback_waiting() from public, anon;
grant execute on function public.mission_feedback_waiting() to authenticated, service_role;
