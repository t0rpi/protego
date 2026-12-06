-- When a dispatcher closes a mission, who pays follows why it was closed.
--
-- Founder decision, 2026-12-05 23:59 ("aprob cum ai gandit"). Until now
-- dispatcher_close_mission() knew one case only: the client pays
-- nothing. A client who did not show up after the agent had driven to
-- them cost the company the trip. Three cases from now on:
--
--   1. The cause is ours (the agent cannot get there or go on, the car,
--      a mistake of ours): the client pays nothing; if protection had
--      started, the agent is paid for the time worked. Unchanged.
--      -> dispatcher_close_mission(mission, reason, 'company')
--
--   2. Protection has started and the client stops it: the client pays
--      the intervals started, the agent is paid as usual. Unchanged:
--      this is complete_mission() called by a dispatcher ("end it in the
--      agent's place"). Nothing in this file touches it.
--
--   3. The client gives up or does not show up before protection starts:
--      the late-cancellation fee of closed decision 22 (a share of the
--      quote with a minimum, both in pricing_config), exactly what the
--      client would pay by cancelling late from the app. If the agent
--      had already left for the client, the agent is paid for the trip
--      out of that fee.
--      -> dispatcher_close_mission(mission, reason, 'client')
--
-- Details decided here, to be confirmed in MASTERPROMPT v2.4:
--   - the free-cancellation window of decision 22 still applies while
--     the agent has not left (confirmed, assigned); once the agent is on
--     the way or has arrived, the fee always applies;
--   - the agent's part is pricing_config.agent_share_pct of the fee net
--     of VAT, with no per-mission minimum (the fee itself can be smaller
--     than that minimum), and only if the agent had left.
--
-- The amounts are worked out in one place, dispatcher_close_amounts(),
-- which the console's preview and the close itself both call. What the
-- client owes is written on the mission (close_fee); the edge function
-- dispatcher-close-mission charges exactly that from the card hold and
-- releases the rest.
--
-- Safe to run twice.

-- ---------------------------------------------------------------------
-- 1. Why a mission was closed, and what the client owes for it
-- ---------------------------------------------------------------------
alter table public.missions
  add column if not exists close_cause text,
  add column if not exists close_fee numeric(10, 2);

alter table public.missions drop constraint if exists missions_close_cause_check;
alter table public.missions
  add constraint missions_close_cause_check check (close_cause is null or close_cause in ('company', 'client'));

alter table public.missions drop constraint if exists missions_close_fee_check;
alter table public.missions
  add constraint missions_close_fee_check check (close_fee is null or close_fee >= 0);

comment on column public.missions.close_cause is
  'Set by dispatcher_close_mission(): company = the cause was ours, the client pays nothing; client = the client gave up or did not show up before protection started. Null on any mission not closed by a dispatcher.';
comment on column public.missions.close_fee is
  'What the client owes for a mission closed by a dispatcher (the late-cancellation fee, VAT included); 0 when nothing. Written only by dispatcher_close_mission(); charged from the card hold by the dispatcher-close-mission edge function.';

-- No update grant on either column: missions are updated column by
-- column (see 20260731100003_missions.sql), so nobody signed in can
-- write them directly. Reading follows the row policies already there.

-- ---------------------------------------------------------------------
-- 2. The amounts, in one place
-- ---------------------------------------------------------------------
create or replace function public.dispatcher_close_amounts(p_mission_id uuid, p_cause text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_mission public.missions%rowtype;
  v_cfg public.pricing_config%rowtype;
  v_has_cfg boolean;
  v_initial public.quotes%rowtype;
  v_agent_id uuid;
  v_service_key text;
  v_real_hours numeric;
  v_labor numeric;
  v_free_window boolean := false;
  v_client_amount numeric := 0;
  v_agent_amount numeric;
begin
  if p_cause is null or p_cause not in ('company', 'client') then
    raise exception 'unknown close cause %', coalesce(p_cause, 'null');
  end if;

  select * into v_mission from public.missions where id = p_mission_id;
  if not found then
    raise exception 'mission % not found', p_mission_id;
  end if;
  if v_mission.status not in ('confirmed', 'assigned', 'enroute', 'arrived', 'active') then
    raise exception 'mission % cannot be closed from status %', p_mission_id, v_mission.status;
  end if;
  if p_cause = 'client' and v_mission.status = 'active' then
    raise exception 'protection has started: end the mission in the agent''s place, the client pays the time used';
  end if;

  select mo.agent_id into v_agent_id
  from public.mission_offers mo
  where mo.mission_id = p_mission_id and mo.status = 'accepted';

  select pc.* into v_cfg
  from public.pricing_config pc
  where pc.service_id = v_mission.service_id and pc.city = v_mission.city;
  v_has_cfg := found;

  select * into v_initial
  from public.quotes q
  where q.mission_id = p_mission_id and q.kind = 'initial'
  order by q.created_at desc
  limit 1;

  if p_cause = 'company' then
    -- Protection had started: the agent is paid for the time worked, the
    -- same share as on a mission ended the normal way. The client is not
    -- charged, so the company bears it.
    if v_mission.status = 'active' and v_agent_id is not null and v_initial.id is not null then
      select key into v_service_key from public.services where id = v_mission.service_id;

      if v_service_key = 'protect_ride' then
        v_labor := v_initial.labor_component;
      else
        v_real_hours := greatest(
          extract(epoch from now() - coalesce(v_mission.started_at, now())) / 3600.0,
          0
        );
        v_labor := (
          public.compute_quote(
            v_service_key, v_mission.city, v_mission.agent_count, v_real_hours, v_mission.distance_km,
            v_mission.mobility::text,
            v_initial.is_night, v_initial.is_weekend, v_initial.is_urgent
          ) ->> 'labor_component'
        )::numeric;
      end if;

      v_agent_amount := round(coalesce(v_labor, 0) * coalesce(v_cfg.agent_share_pct, 0), 2);
      if v_cfg.agent_minimum_per_mission is not null and v_agent_amount < v_cfg.agent_minimum_per_mission then
        v_agent_amount := v_cfg.agent_minimum_per_mission;
      end if;
    end if;
  else
    -- The client gave up or did not show up, before protection started.
    -- Same fee as a late cancellation made by the client from the app
    -- (cancel_mission_by_client(), closed decision 22). The free window
    -- counts only while the agent has not left.
    v_free_window :=
      v_mission.status in ('confirmed', 'assigned')
      and v_has_cfg
      and v_mission.scheduled_at is not null
      and v_mission.scheduled_at - now() >= (v_cfg.free_cancel_minutes || ' minutes')::interval;

    if not v_free_window and v_has_cfg and v_initial.id is not null then
      v_client_amount := round(
        least(
          greatest(v_initial.total_estimate * v_cfg.cancellation_fee_pct, v_cfg.cancellation_fee_minimum),
          v_initial.total_estimate
        ),
        2
      );

      -- The agent had left for the client: paid for the trip out of the
      -- fee, the usual share, on the amount net of VAT.
      if v_mission.status in ('enroute', 'arrived') and v_agent_id is not null and v_client_amount > 0 then
        v_agent_amount := round(v_client_amount / (1 + v_cfg.vat_rate) * v_cfg.agent_share_pct, 2);
      end if;
    end if;
  end if;

  return jsonb_build_object(
    'cause', p_cause,
    'from_status', v_mission.status,
    'free_window', v_free_window,
    'client_amount', v_client_amount,
    'agent_id', v_agent_id,
    'agent_amount', v_agent_amount
  );
end;
$$;

comment on function public.dispatcher_close_amounts(uuid, text) is
  'What a mission closed by a dispatcher costs the client and pays the agent, by cause. The single place for that rule; called by preview_dispatcher_close() and dispatcher_close_mission(). Server only.';

revoke all on function public.dispatcher_close_amounts(uuid, text) from public, anon, authenticated;
grant execute on function public.dispatcher_close_amounts(uuid, text) to service_role;

-- ---------------------------------------------------------------------
-- 3. The console asks before it closes
-- ---------------------------------------------------------------------
create or replace function public.preview_dispatcher_close(p_mission_id uuid, p_cause text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not coalesce(public.current_user_role() in ('dispatcher', 'admin'), false) then
    raise exception 'only a dispatcher or admin can close a mission';
  end if;

  return public.dispatcher_close_amounts(p_mission_id, p_cause) - 'agent_id';
end;
$$;

comment on function public.preview_dispatcher_close(uuid, text) is
  'What closing this mission for this cause would cost the client and pay the agent, so the dispatcher sees the amounts before confirming. Reads only. Dispatcher or admin.';

revoke all on function public.preview_dispatcher_close(uuid, text) from public, anon;
grant execute on function public.preview_dispatcher_close(uuid, text) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- 4. Closing, with the cause
-- ---------------------------------------------------------------------
-- The two-argument version goes first: with it still there, a call
-- without the cause would match both.
drop function if exists public.dispatcher_close_mission(uuid, text);

create or replace function public.dispatcher_close_mission(
  p_mission_id uuid,
  p_reason text,
  p_cause text default 'company'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_mission public.missions%rowtype;
  v_reason text := btrim(coalesce(p_reason, ''));
  v_amounts jsonb;
  v_agent_id uuid;
  v_agent_amount numeric;
  v_client_amount numeric;
begin
  if not coalesce(public.current_user_role() in ('dispatcher', 'admin'), false) then
    raise exception 'only a dispatcher or admin can close a mission';
  end if;
  if length(v_reason) < 5 then
    raise exception 'a reason is required to close a mission';
  end if;

  -- Locked first, so the amounts are worked out on the state that is
  -- then changed.
  select * into v_mission from public.missions where id = p_mission_id for update;
  if not found then
    raise exception 'mission % not found', p_mission_id;
  end if;

  v_amounts := public.dispatcher_close_amounts(p_mission_id, p_cause);
  v_agent_id := (v_amounts ->> 'agent_id')::uuid;
  v_agent_amount := (v_amounts ->> 'agent_amount')::numeric;
  v_client_amount := coalesce((v_amounts ->> 'client_amount')::numeric, 0);

  if v_agent_id is not null and v_agent_amount is not null and v_agent_amount > 0 then
    insert into public.agent_earnings (mission_id, agent_id, amount, currency)
    values (p_mission_id, v_agent_id, v_agent_amount, 'RON')
    on conflict (mission_id) do nothing;
  end if;

  perform set_config('protego.verified_dispatcher_close', 'true', true);
  update public.missions
  set status = 'cancelled_dispatcher', close_cause = p_cause, close_fee = v_client_amount
  where id = p_mission_id;
  perform set_config('protego.verified_dispatcher_close', 'false', true);

  -- An offer still waiting for an answer is withdrawn.
  update public.mission_offers
  set status = 'expired', responded_at = now()
  where mission_id = p_mission_id and status = 'pending';

  perform public.log_audit_event(
    auth.uid(), public.current_user_role()::text, 'mission_closed_by_dispatcher', 'missions', p_mission_id,
    jsonb_build_object(
      'reason', v_reason,
      'cause', p_cause,
      'from_status', v_mission.status,
      'free_window', v_amounts -> 'free_window',
      'client_amount', v_client_amount,
      'agent_id', v_agent_id,
      'agent_amount', v_agent_amount
    )
  );

  return jsonb_build_object(
    'cause', p_cause,
    'from_status', v_mission.status,
    'client_amount', v_client_amount,
    'agent_id', v_agent_id,
    'agent_amount', v_agent_amount
  );
end;
$$;

comment on function public.dispatcher_close_mission(uuid, text, text) is
  'Closes a confirmed or running mission that cannot go on. Dispatcher or admin, reason required, audit-logged. Cause company: the client is charged nothing; an agent whose protection had started is paid for the time worked. Cause client (before protection starts): the client owes the late-cancellation fee, written to missions.close_fee, and an agent who had left is paid for the trip out of it. The edge function that calls this charges the fee from the card hold and releases the rest.';

revoke all on function public.dispatcher_close_mission(uuid, text, text) from public, anon;
grant execute on function public.dispatcher_close_mission(uuid, text, text) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- 5. A fee that was not charged shows up in the console header
-- ---------------------------------------------------------------------
-- As before: missions finished in the last 60 days with money still to
-- be charged. New: missions closed with a fee whose card hold is still
-- there, which means the charge did not go through.
create or replace function public.missions_awaiting_charge()
returns integer
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not coalesce(public.current_user_role() in ('dispatcher', 'admin'), false) then
    return 0;
  end if;

  return (
    select count(*)::integer
    from public.missions m
    where (
        m.status = 'done'
        and m.completed_at > now() - interval '60 days'
        and exists (
          select 1 from public.mission_capture_plan(m.id) p where p.amount > 0
        )
      )
      or (
        m.status = 'cancelled_dispatcher'
        and coalesce(m.close_fee, 0) > 0
        and exists (
          select 1 from public.mission_payment_holds(m.id) h where h.kind = 'mission'
        )
      )
  );
end;
$$;

comment on function public.missions_awaiting_charge() is
  'How many missions still have money to be charged: finished in the last 60 days with something left in the capture plan, or closed by a dispatcher with a fee while the card hold is still there. For a dispatcher or an admin; 0 for anyone else.';

revoke all on function public.missions_awaiting_charge() from public, anon;
grant execute on function public.missions_awaiting_charge() to authenticated, service_role;
