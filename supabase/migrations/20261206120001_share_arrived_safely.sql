-- "A ajuns cu bine": the mission share link says how the mission ended.
--
-- Founder request (2026-12-04). Someone the client sent their share link
-- to could follow the mission while it ran, and at the end saw only
-- "sharing is no longer active", which says nothing about whether the
-- person arrived. From now on, for a while after the mission is done,
-- the link says it ended, and when:
--
--   arrived   - the mission was completed with no SOS and no incident
--               report on it: the page says "A ajuns cu bine";
--   ended     - completed, but an SOS or an incident report exists: the
--               page only says the mission ended, and when. It does not
--               claim all went well.
--   cancelled - the mission was cancelled or found no agent (it used to
--               read as "expired", like a finished one).
--   expired   - the window has passed.
--
-- No position is returned once the mission has ended, and no agent name:
-- only the client's name and the time. How long the arrival stays
-- visible is a setting (platform_settings.share_arrived_hours, 12).
--
-- Not in this migration: a message sent by us to a person the client
-- chose at booking. That needs an SMS provider (B3), which does not
-- exist yet; until then the client sends the link themselves.
--
-- Safe to run twice.

insert into public.platform_settings (key, value) values
  ('share_arrived_hours', '12'::jsonb)
on conflict (key) do nothing;

create or replace function public.get_shared_mission_status(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_link public.mission_share_links%rowtype;
  v_mission public.missions%rowtype;
  v_client_name text;
  v_agent_name text;
  v_position jsonb;
  v_hours numeric;
  v_trouble boolean;
begin
  select * into v_link from public.mission_share_links where token = p_token;
  if not found or v_link.revoked_at is not null then
    return jsonb_build_object('status', 'invalid');
  end if;

  select * into v_mission from public.missions where id = v_link.mission_id;
  if not found then
    return jsonb_build_object('status', 'invalid');
  end if;

  if v_mission.status in ('cancelled_client', 'cancelled_agent', 'cancelled_dispatcher', 'no_agent_available') then
    return jsonb_build_object('status', 'cancelled');
  end if;

  select full_name into v_client_name from public.profiles where id = v_mission.client_id;

  if v_mission.status = 'done' then
    select (value #>> '{}')::numeric into v_hours
    from public.platform_settings
    where key = 'share_arrived_hours';
    v_hours := coalesce(v_hours, 12);

    if v_mission.completed_at is null
       or v_mission.completed_at <= now() - make_interval(secs => v_hours * 3600) then
      return jsonb_build_object('status', 'expired');
    end if;

    -- "Arrived safely" is said only when nothing on the mission says
    -- otherwise.
    v_trouble :=
      exists (select 1 from public.shield_events se where se.mission_id = v_mission.id)
      or exists (select 1 from public.incident_reports ir where ir.mission_id = v_mission.id);

    return jsonb_build_object(
      'status', case when v_trouble then 'ended' else 'arrived' end,
      'client_name', v_client_name,
      'ended_at', v_mission.completed_at
    );
  end if;

  select p.full_name into v_agent_name
  from public.mission_offers mo
  join public.profiles p on p.id = mo.agent_id
  where mo.mission_id = v_mission.id and mo.status = 'accepted';

  if v_mission.status in ('enroute', 'arrived', 'active') then
    select jsonb_build_object('lat', lat, 'lng', lng, 'recorded_at', recorded_at)
      into v_position
    from public.mission_tracking
    where mission_id = v_mission.id
    order by recorded_at desc
    limit 1;
  end if;

  return jsonb_build_object(
    'status', v_mission.status,
    'client_name', v_client_name,
    'agent_name', v_agent_name,
    'position', v_position
  );
end;
$$;

comment on function public.get_shared_mission_status(text) is
  'The only read path for a mission share link, callable without an account: the token is the whole access control. While the mission runs: status, client and agent names, last position. After it is done, for platform_settings.share_arrived_hours: that it ended (arrived, or ended when an SOS or an incident exists) and when, with no position. Cancelled missions say so.';
