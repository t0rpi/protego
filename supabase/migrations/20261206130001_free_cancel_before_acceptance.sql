-- Giving up a booking is free until an agent has accepted it.
--
-- Founder decision (2026-12-06), a change to closed decision 22. Until
-- now a booking for "now" owed the late-cancellation fee from the
-- moment it was paid for, even if no agent had been found yet, and so
-- did a booking made for less than the free-cancellation interval
-- ahead. The client was charged for a commitment nobody had made.
--
-- From now on:
--
--   before an agent accepts  - cancelling costs nothing, whenever the
--                              mission was booked for;
--   after an agent accepts   - as before: free up to
--                              pricing_config.free_cancel_minutes before
--                              a scheduled time; later than that, or on
--                              a booking for "now", the fee
--                              (cancellation_fee_pct of the offer, at
--                              least cancellation_fee_minimum).
--
-- The rule is in two places, because a mission can be given up in two
-- ways, and both change here:
--
--   cancel_mission_by_client()  - the client, from the app. The app
--                                 only offers this until an agent
--                                 accepts, so from the app it is now
--                                 always free;
--   dispatcher_close_amounts()  - a dispatcher closing the mission
--                                 because the client gave up.
--
-- Also: when the client cancels, offers still waiting for an answer are
-- withdrawn, as they already are when a dispatcher closes the mission.
-- An agent could otherwise still tap "accept" on a cancelled mission.
--
-- No amount is written here: percentages, minimums and intervals stay
-- in pricing_config.
--
-- Safe to run twice.

-- ---------------------------------------------------------------------
-- 1. The client cancels from the app
-- ---------------------------------------------------------------------
create or replace function public.cancel_mission_by_client(p_mission_id uuid)
returns numeric
language plpgsql
security definer
set search_path = public
as $$
declare
  v_mission public.missions%rowtype;
  v_cfg public.pricing_config%rowtype;
  v_has_cfg boolean;
  v_quote public.quotes%rowtype;
  v_agent_accepted boolean;
  v_within_free_window boolean;
  v_fee numeric := 0;
begin
  select * into v_mission from public.missions where id = p_mission_id;
  if not found then
    raise exception 'mission % not found', p_mission_id;
  end if;
  if v_mission.client_id <> auth.uid() then
    raise exception 'only the mission''s own client can cancel it';
  end if;
  if v_mission.status not in ('draft', 'quoted', 'review', 'confirmed') then
    raise exception 'mission % cannot be cancelled from status %', p_mission_id, v_mission.status;
  end if;

  -- Until an agent has accepted, nobody has been committed to the
  -- mission: no fee, whenever it was booked for.
  v_agent_accepted := exists (
    select 1 from public.mission_offers mo
    where mo.mission_id = p_mission_id and mo.status = 'accepted'
  );

  select pc.* into v_cfg
  from public.pricing_config pc
  where pc.service_id = v_mission.service_id and pc.city = v_mission.city;
  v_has_cfg := found;

  -- Accepting an offer moves the mission to 'assigned', which this
  -- function does not cancel, so today the fee below is never reached
  -- from the app. It is kept, written against the fact the rule is
  -- about, for the day the app lets the client cancel after acceptance.
  if v_mission.status = 'confirmed' and v_has_cfg and v_agent_accepted then
    v_within_free_window :=
      v_mission.scheduled_at is not null
      and v_mission.scheduled_at - now() >= (v_cfg.free_cancel_minutes || ' minutes')::interval;

    if not v_within_free_window then
      select * into v_quote
      from public.quotes
      where mission_id = p_mission_id and kind = 'initial'
      order by created_at desc
      limit 1;

      if v_quote.id is not null then
        v_fee := least(
          greatest(v_quote.total_estimate * v_cfg.cancellation_fee_pct, v_cfg.cancellation_fee_minimum),
          v_quote.total_estimate
        );
      end if;
    end if;
  end if;

  perform set_config('protego.verified_cancel', 'true', true);
  update public.missions set status = 'cancelled_client' where id = p_mission_id;
  perform set_config('protego.verified_cancel', 'false', true);

  -- An offer still waiting for an answer is withdrawn.
  update public.mission_offers
  set status = 'expired', responded_at = now()
  where mission_id = p_mission_id and status = 'pending';

  perform public.log_audit_event(
    auth.uid(), 'client', 'mission_cancelled', 'missions', p_mission_id,
    jsonb_build_object(
      'fee', v_fee,
      'from_status', v_mission.status,
      'agent_accepted', v_agent_accepted,
      'within_free_window', coalesce(v_within_free_window, true)
    )
  );

  return v_fee;
end;
$$;

comment on function public.cancel_mission_by_client(uuid) is
  'The only path to cancelled_client: the mission''s own client, up to status confirmed. Returns the fee the cancel-mission-payment edge function then takes from the card hold (0 = the whole hold is released). Free until an agent has accepted the mission; after that, the late-cancellation rule of pricing_config. Withdraws offers still waiting for an answer.';

-- ---------------------------------------------------------------------
-- 2. A dispatcher closes the mission because the client gave up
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
  v_before_acceptance boolean := false;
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
    --
    -- Until an agent has accepted, nobody has been committed to the
    -- mission, so giving it up costs nothing, whenever it was booked
    -- for. The same rule as cancel_mission_by_client().
    v_before_acceptance := v_agent_id is null;

    -- After that: the late-cancellation fee (closed decision 22). The
    -- free window counts only while the agent has not left.
    v_free_window :=
      v_mission.status in ('confirmed', 'assigned')
      and v_has_cfg
      and v_mission.scheduled_at is not null
      and v_mission.scheduled_at - now() >= (v_cfg.free_cancel_minutes || ' minutes')::interval;

    if not v_before_acceptance and not v_free_window and v_has_cfg and v_initial.id is not null then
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
    'before_acceptance', v_before_acceptance,
    'client_amount', v_client_amount,
    'agent_id', v_agent_id,
    'agent_amount', v_agent_amount
  );
end;
$$;

comment on function public.dispatcher_close_amounts(uuid, text) is
  'What a mission closed by a dispatcher costs the client and pays the agent, by cause. Cause client: nothing until an agent has accepted (before_acceptance); after that, the late-cancellation fee outside the free window. The single place for that rule; called by preview_dispatcher_close() and dispatcher_close_mission(). Server only.';

-- ---------------------------------------------------------------------
-- 3. The audit log says why nothing was charged
-- ---------------------------------------------------------------------
-- Same function as in 20261206100001; one line more in the audit entry.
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
      'before_acceptance', v_amounts -> 'before_acceptance',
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
