-- The dispatcher can close a mission that cannot go on, and no agent is
-- sent for a mission whose money is no longer held (founder approvals of
-- 2026-12-04, "ok aprob", on the two gaps found that evening).
--
-- 1. Closing. After confirmation a mission could only end the normal
--    way: there was no path for "the client did not show up", "the agent
--    cannot get there" or "a phone died mid-mission". A test mission from
--    July stayed active for four months and had to be closed by hand.
--      dispatcher_close_mission(mission, reason)
--    Dispatcher or admin only, reason required, from confirmed, assigned,
--    enroute, arrived or active. The client is charged nothing: the card
--    holds are released by the edge function that calls this. If
--    protection had started, the agent is paid for the time worked (the
--    company bears it). The reason goes to the audit log.
--
-- 2. Ending in the agent's place. If the mission did take place and the
--    agent cannot press the button, a dispatcher may end it the normal
--    way, with the reason as the report: complete_mission() accepts a
--    dispatcher or an admin. Price, charge and the agent's pay are worked
--    out exactly as when the agent ends it.
--
-- 3. Paid in advance (C3). create_mission_offer() refuses a mission
--    whose amount is not held on the client's card any more (the bank
--    released it, or the hold expired). mission_has_valid_hold() tells the
--    console and the client's app.
--
-- 4. "Failed payment" in the console counted every failed charge ever
--    recorded, for ever. missions_awaiting_charge() counts what matters:
--    finished missions with money still to be charged.
--
-- Idempotent. Touches no existing mission, offer or payment row.

-- ---------------------------------------------------------------------
-- 1. Is the mission's amount still held?
-- ---------------------------------------------------------------------
-- For someone who is part of the mission (its client, its assigned
-- agent) or a dispatcher or an admin. Anyone else is told false.
create or replace function public.mission_has_valid_hold(p_mission_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_allowed boolean;
begin
  select
    coalesce(m.client_id = auth.uid(), false)
    or exists (
      select 1 from public.mission_offers mo
      where mo.mission_id = m.id and mo.agent_id = auth.uid() and mo.status = 'accepted'
    )
    or coalesce(public.current_user_role() in ('dispatcher', 'admin'), false)
  into v_allowed
  from public.missions m
  where m.id = p_mission_id;

  if not coalesce(v_allowed, false) then
    return false;
  end if;

  return exists (
    select 1 from public.mission_payment_holds(p_mission_id) h where h.kind = 'mission'
  );
end;
$$;

comment on function public.mission_has_valid_hold(uuid) is
  'Whether the amount of a mission is still held on the client''s card. For the mission''s client, its assigned agent, a dispatcher or an admin; false for anyone else.';

revoke all on function public.mission_has_valid_hold(uuid) from public, anon;
grant execute on function public.mission_has_valid_hold(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- 2. No offer to an agent without a valid hold
-- ---------------------------------------------------------------------
-- Same function as in 20260731110002, with the check added and the role
-- check made safe for a caller without a role.
create or replace function public.create_mission_offer(p_mission_id uuid, p_agent_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_mission public.missions%rowtype;
  v_agent public.agents%rowtype;
  v_offer_id uuid;
begin
  if not coalesce(public.current_user_role() in ('dispatcher', 'admin'), false) then
    raise exception 'only a dispatcher or admin can create a mission offer';
  end if;

  select * into v_mission from public.missions where id = p_mission_id;
  if not found then
    raise exception 'mission % not found', p_mission_id;
  end if;
  if v_mission.status <> 'confirmed' then
    raise exception 'mission % is not in the unassigned pool (status=%)', p_mission_id, v_mission.status;
  end if;

  -- Paid in advance (founder rule, C3): no agent is sent for a mission
  -- whose amount is no longer held on the client's card.
  if not exists (
    select 1 from public.mission_payment_holds(p_mission_id) h where h.kind = 'mission'
  ) then
    raise exception 'no_valid_hold: the amount for mission % is not held on the client''s card any more', p_mission_id
      using errcode = 'PT002';
  end if;

  select * into v_agent from public.agents where id = p_agent_id;
  if not found then
    raise exception 'agent % not found', p_agent_id;
  end if;
  if v_agent.status <> 'active' then
    raise exception 'agent % is not active (status=%)', p_agent_id, v_agent.status;
  end if;
  if not v_agent.is_available then
    raise exception 'agent % is not available', p_agent_id;
  end if;
  if not public.agent_has_no_expired_documents(p_agent_id) then
    raise exception 'agent % has an expired document — cannot receive offers (repository-audit.md §6)', p_agent_id;
  end if;

  if exists (
    select 1 from public.mission_offers
    where mission_id = p_mission_id and status = 'pending' and expires_at > now()
  ) then
    raise exception 'mission % already has a pending offer', p_mission_id;
  end if;

  insert into public.mission_offers (mission_id, agent_id)
  values (p_mission_id, p_agent_id)
  returning id into v_offer_id;

  return v_offer_id;
end;
$$;

-- ---------------------------------------------------------------------
-- 3. The transition rule knows the dispatcher's close
-- ---------------------------------------------------------------------
-- Same function as in 20260731130003, with one branch added.
create or replace function public.enforce_mission_transition()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_verification_level smallint;
  v_checklist_ok boolean;
  v_is_assigned_agent boolean;
begin
  if TG_OP = 'UPDATE' and OLD.status is distinct from NEW.status then

    if OLD.status = 'draft' and NEW.status = 'quoted' then
      if NEW.service_id is null or NEW.mobility is null or NEW.city is null then
        raise exception 'mission incomplete: service, mobility and city are required before quoting';
      end if;

      if not exists (
        select 1 from public.service_city_status scs
        where scs.service_id = NEW.service_id and scs.city = NEW.city and scs.enabled
      ) then
        raise exception 'this service is not enabled in city % (catalog on/off switch)', NEW.city;
      end if;

    elsif OLD.status = 'quoted' and NEW.status = 'review' then
      if NEW.risk_level <> 'high' then
        raise exception 'quoted -> review is only for high-risk missions (risk_level=%)', NEW.risk_level;
      end if;

    elsif OLD.status = 'quoted' and NEW.status = 'confirmed' then
      if NEW.risk_level <> 'normal' then
        raise exception 'high-risk missions cannot confirm directly — must go through review (risk_level=%)', NEW.risk_level;
      end if;

      select verification_level into v_verification_level from public.profiles where id = NEW.client_id;
      if coalesce(v_verification_level, 1) < 2 then
        raise exception 'client verification_level must be 2 to confirm a mission (acceptance-tests.md M1/M2)';
      end if;

      if NEW.mobility = 'client_vehicle' then
        select
          c.consent_signed_at is not null
          and c.insurance_confirmed
          and c.client_signature_at is not null
          into v_checklist_ok
        from public.mission_vehicle_checklists c
        where c.mission_id = NEW.id;

        if not coalesce(v_checklist_ok, false) then
          raise exception 'client-vehicle checklist incomplete (consent + insurance + signature required before payment step)';
        end if;
      end if;

      if not exists (
        select 1 from public.payments
        where mission_id = NEW.id and type = 'auth' and status = 'requires_capture'
      ) then
        raise exception 'a successful payment authorization is required before confirming (audit §4.1)';
      end if;

    elsif OLD.status = 'review' and NEW.status = 'confirmed' then
      if public.current_user_role() not in ('dispatcher', 'admin') then
        raise exception 'only a dispatcher or admin can confirm a high-risk mission — never automatic (business-rules.md §6)';
      end if;

      select verification_level into v_verification_level from public.profiles where id = NEW.client_id;
      if coalesce(v_verification_level, 1) < 2 then
        raise exception 'client verification_level must be 2 to confirm a mission';
      end if;

      if not exists (
        select 1 from public.call_intents ci
        where ci.mission_id = NEW.id and ci.purpose = 'high_risk_review_call'
      ) then
        raise exception 'a dispatcher call must be logged for this mission before confirming (dispatcher.level2Gate)';
      end if;

    elsif OLD.status = 'review' and NEW.status = 'cancelled_dispatcher' then
      if public.current_user_role() not in ('dispatcher', 'admin') then
        raise exception 'only a dispatcher or admin can decline a high-risk mission';
      end if;

    elsif NEW.status = 'cancelled_client' and OLD.status in ('draft', 'quoted', 'review', 'confirmed') then
      if coalesce(current_setting('protego.verified_cancel', true), 'false') <> 'true' then
        raise exception 'client cancellation must go through cancel_mission_by_client() (cancellation-fee calculation)';
      end if;

    elsif OLD.status = 'confirmed' and NEW.status = 'assigned' then
      if not exists (
        select 1 from public.mission_offers mo
        where mo.mission_id = NEW.id and mo.status = 'accepted'
      ) then
        raise exception 'confirmed -> assigned requires an accepted mission offer';
      end if;

    elsif OLD.status = 'assigned' and NEW.status = 'enroute' then
      select exists (
        select 1 from public.mission_offers mo
        where mo.mission_id = NEW.id and mo.status = 'accepted' and mo.agent_id = auth.uid()
      ) into v_is_assigned_agent;
      if not v_is_assigned_agent and public.current_user_role() not in ('dispatcher', 'admin') then
        raise exception 'only the assigned agent (or dispatcher/admin) can start heading to the client';
      end if;

    elsif OLD.status = 'enroute' and NEW.status = 'arrived' then
      select exists (
        select 1 from public.mission_offers mo
        where mo.mission_id = NEW.id and mo.status = 'accepted' and mo.agent_id = auth.uid()
      ) into v_is_assigned_agent;
      if not v_is_assigned_agent and public.current_user_role() not in ('dispatcher', 'admin') then
        raise exception 'only the assigned agent (or dispatcher/admin) can mark arrival';
      end if;

    elsif OLD.status = 'arrived' and NEW.status = 'active' then
      if coalesce(current_setting('protego.verified_start', true), 'false') <> 'true' then
        raise exception 'arrived -> active requires verification via start_mission_protection()';
      end if;

      if NEW.mobility = 'client_vehicle' then
        select public.is_vehicle_photo_checklist_complete(c.photos) into v_checklist_ok
        from public.mission_vehicle_checklists c
        where c.mission_id = NEW.id;

        if not coalesce(v_checklist_ok, false) then
          raise exception 'client-vehicle photo checklist incomplete (6 photos required before starting protection)';
        end if;
      end if;

    elsif OLD.status = 'active' and NEW.status = 'done' then
      if coalesce(current_setting('protego.verified_complete', true), 'false') <> 'true' then
        raise exception 'active -> done requires completion via complete_mission()';
      end if;

    elsif OLD.status in ('assigned', 'enroute') and NEW.status = 'confirmed' then
      select exists (
        select 1 from public.mission_offers mo
        where mo.mission_id = NEW.id and mo.status = 'accepted' and mo.agent_id = auth.uid()
      ) into v_is_assigned_agent;
      if not v_is_assigned_agent and public.current_user_role() not in ('dispatcher', 'admin') then
        raise exception 'only the assigned agent (or dispatcher/admin) can release this mission back to the pool';
      end if;

    elsif NEW.status = 'cancelled_dispatcher' and OLD.status in ('confirmed', 'assigned', 'enroute', 'arrived', 'active') then
      -- A mission that cannot go on (the client does not show up, the
      -- agent cannot get there, a phone died mid-mission). Only through
      -- dispatcher_close_mission(), which checks who asks, requires a
      -- reason and writes it to the audit log.
      if coalesce(current_setting('protego.verified_dispatcher_close', true), 'false') <> 'true' then
        raise exception 'closing a mission after confirmation must go through dispatcher_close_mission()';
      end if;

    else
      raise exception 'mission transition % -> % is not allowed (or not implemented yet)', OLD.status, NEW.status;
    end if;

  end if;

  return NEW;
end;
$$;

-- ---------------------------------------------------------------------
-- 4. Closing a mission that cannot go on
-- ---------------------------------------------------------------------
create or replace function public.dispatcher_close_mission(p_mission_id uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_mission public.missions%rowtype;
  v_reason text := btrim(coalesce(p_reason, ''));
  v_agent_id uuid;
  v_initial public.quotes%rowtype;
  v_service_key text;
  v_real_hours numeric;
  v_labor numeric;
  v_share_pct numeric;
  v_agent_floor numeric;
  v_agent_amount numeric;
begin
  if not coalesce(public.current_user_role() in ('dispatcher', 'admin'), false) then
    raise exception 'only a dispatcher or admin can close a mission';
  end if;
  if length(v_reason) < 5 then
    raise exception 'a reason is required to close a mission';
  end if;

  select * into v_mission from public.missions where id = p_mission_id for update;
  if not found then
    raise exception 'mission % not found', p_mission_id;
  end if;
  if v_mission.status not in ('confirmed', 'assigned', 'enroute', 'arrived', 'active') then
    raise exception 'mission % cannot be closed from status %', p_mission_id, v_mission.status;
  end if;

  select mo.agent_id into v_agent_id
  from public.mission_offers mo
  where mo.mission_id = p_mission_id and mo.status = 'accepted';

  -- Protection had started: the agent is paid for the time worked, the
  -- same share as on a mission ended the normal way. The client is not
  -- charged, so the company bears it.
  if v_mission.status = 'active' and v_agent_id is not null then
    select * into v_initial
    from public.quotes q
    where q.mission_id = p_mission_id and q.kind = 'initial'
    order by q.created_at desc
    limit 1;

    if v_initial.id is not null then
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

      select pc.agent_share_pct, pc.agent_minimum_per_mission into v_share_pct, v_agent_floor
      from public.pricing_config pc
      where pc.service_id = v_mission.service_id and pc.city = v_mission.city;

      v_agent_amount := round(coalesce(v_labor, 0) * coalesce(v_share_pct, 0), 2);
      if v_agent_floor is not null and v_agent_amount < v_agent_floor then
        v_agent_amount := v_agent_floor;
      end if;

      insert into public.agent_earnings (mission_id, agent_id, amount, currency)
      values (p_mission_id, v_agent_id, v_agent_amount, 'RON')
      on conflict (mission_id) do nothing;
    end if;
  end if;

  perform set_config('protego.verified_dispatcher_close', 'true', true);
  update public.missions set status = 'cancelled_dispatcher' where id = p_mission_id;
  perform set_config('protego.verified_dispatcher_close', 'false', true);

  -- An offer still waiting for an answer is withdrawn.
  update public.mission_offers
  set status = 'expired', responded_at = now()
  where mission_id = p_mission_id and status = 'pending';

  perform public.log_audit_event(
    auth.uid(), public.current_user_role()::text, 'mission_closed_by_dispatcher', 'missions', p_mission_id,
    jsonb_build_object(
      'reason', v_reason,
      'from_status', v_mission.status,
      'agent_id', v_agent_id,
      'agent_amount', v_agent_amount
    )
  );

  return jsonb_build_object(
    'from_status', v_mission.status,
    'agent_id', v_agent_id,
    'agent_amount', v_agent_amount
  );
end;
$$;

comment on function public.dispatcher_close_mission(uuid, text) is
  'Closes a confirmed or running mission that cannot go on. Dispatcher or admin, reason required, audit-logged. The client is charged nothing (the edge function that calls this releases the card holds); an agent whose protection had started is paid for the time worked.';

revoke all on function public.dispatcher_close_mission(uuid, text) from public, anon;
grant execute on function public.dispatcher_close_mission(uuid, text) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- 5. A dispatcher may end a mission in the agent's place
-- ---------------------------------------------------------------------
-- Same function as in 20261205120001. Only who may call it changes, and
-- an audit entry when it was not the agent.
create or replace function public.complete_mission(p_mission_id uuid, p_summary text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_mission public.missions%rowtype;
  v_agent_id uuid;
  v_initial_quote public.quotes%rowtype;
  v_service_key text;
  v_real_hours numeric;
  v_final_result jsonb;
  v_final_total numeric;
  v_final_labor numeric;
  v_capture_amount numeric := 0;
  v_share_pct numeric;
  v_agent_floor numeric;
  v_amount numeric;
  v_overage_total numeric := 0;
  v_overage_paid numeric := 0;
  v_held numeric;
  v_reserve numeric := 0;
  v_by_dispatch boolean := false;
begin
  select * into v_mission from public.missions where id = p_mission_id;
  if not found then
    raise exception 'mission % not found', p_mission_id;
  end if;

  select mo.agent_id into v_agent_id
  from public.mission_offers mo
  where mo.mission_id = p_mission_id and mo.status = 'accepted';

  -- The assigned agent ends the mission. A dispatcher or an admin may end
  -- it in the agent's place (the agent's phone died, the agent forgot),
  -- with the reason written down: it becomes the mission report.
  v_by_dispatch := coalesce(public.current_user_role() in ('dispatcher', 'admin'), false);
  if v_agent_id is null then
    raise exception 'mission % has no assigned agent', p_mission_id;
  end if;
  if v_agent_id is distinct from auth.uid() and not v_by_dispatch then
    raise exception 'only the assigned agent can complete this mission';
  end if;
  if v_agent_id is distinct from auth.uid() and length(btrim(coalesce(p_summary, ''))) < 5 then
    raise exception 'a reason is required when a dispatcher ends a mission for the agent';
  end if;

  if v_mission.status <> 'active' then
    raise exception 'mission % must be active before completing (status=%)', p_mission_id, v_mission.status;
  end if;

  perform set_config('protego.verified_complete', 'true', true);
  update public.missions set status = 'done', completed_at = now() where id = p_mission_id;
  perform set_config('protego.verified_complete', 'false', true);

  insert into public.mission_reports (mission_id, agent_id, summary)
  values (p_mission_id, v_agent_id, p_summary);

  select * into v_initial_quote
  from public.quotes
  where mission_id = p_mission_id and kind = 'initial'
  order by created_at desc
  limit 1;

  if v_initial_quote.id is not null then
    select key into v_service_key from public.services where id = v_mission.service_id;

    if v_service_key = 'protect_ride' then
      v_final_total := v_initial_quote.total_estimate;
      v_final_labor := v_initial_quote.labor_component;
    else
      v_real_hours := greatest(
        extract(
          epoch from coalesce(v_mission.completed_at, now())
            - coalesce(v_mission.started_at, v_mission.completed_at, now())
        ) / 3600.0,
        0
      );
      v_final_result := public.compute_quote(
        v_service_key, v_mission.city, v_mission.agent_count, v_real_hours, v_mission.distance_km,
        v_mission.mobility::text,
        v_initial_quote.is_night, v_initial_quote.is_weekend, v_initial_quote.is_urgent
      );
      v_final_total := (v_final_result ->> 'total')::numeric;
      v_final_labor := (v_final_result ->> 'labor_component')::numeric;
    end if;

    -- What is really held for the mission itself.
    select h.amount into v_held
    from public.mission_payment_holds(p_mission_id) h
    where h.kind = 'mission'
    order by h.held_since
    limit 1;
    v_held := coalesce(v_held, v_initial_quote.hold_amount, v_initial_quote.total_estimate);
    v_reserve := greatest(v_held - v_initial_quote.total_estimate, 0);

    -- Extensions the client has really paid for: each has its own hold
    -- and is charged from it, not from the reserve. An extension asked
    -- for but never paid counts for nothing here.
    select coalesce(sum(h.amount), 0) into v_overage_paid
    from public.mission_payment_holds(p_mission_id) h
    where h.kind = 'extension';

    v_capture_amount :=
      least(v_final_total, v_initial_quote.total_estimate)
      + least(
          greatest(v_final_total - v_initial_quote.total_estimate - v_overage_paid, 0),
          v_reserve
        );

    insert into public.quotes (
      mission_id, breakdown, total_estimate, currency, labor_component, kind,
      is_night, is_weekend, is_urgent, capture_amount
    )
    values (
      p_mission_id, coalesce(v_final_result -> 'lines', v_initial_quote.breakdown), v_final_total, 'RON',
      v_final_labor, 'final',
      v_initial_quote.is_night, v_initial_quote.is_weekend, v_initial_quote.is_urgent, v_capture_amount
    );

    select pc.agent_share_pct, pc.agent_minimum_per_mission into v_share_pct, v_agent_floor
    from public.pricing_config pc
    where pc.service_id = v_mission.service_id and pc.city = v_mission.city;

    v_amount := round(v_final_labor * coalesce(v_share_pct, 0), 2);
    if v_agent_floor is not null and v_amount < v_agent_floor then
      v_amount := v_agent_floor;
    end if;

    insert into public.agent_earnings (mission_id, agent_id, amount, currency)
    values (p_mission_id, v_agent_id, v_amount, 'RON');

    select coalesce(sum(total_estimate), 0) into v_overage_total
    from public.quotes
    where mission_id = p_mission_id and kind = 'overage';
  end if;

  if v_agent_id is distinct from auth.uid() then
    perform public.log_audit_event(
      auth.uid(), public.current_user_role()::text, 'mission_completed_by_dispatcher', 'missions', p_mission_id,
      jsonb_build_object('reason', btrim(p_summary), 'agent_id', v_agent_id, 'capture_amount', v_capture_amount)
    );
  end if;

  return jsonb_build_object(
    'capture_amount', v_capture_amount,
    'overage_total', v_overage_total,
    'held_amount', v_held
  );
end;
$$;

-- ---------------------------------------------------------------------
-- 6. Finished missions with money still to be charged
-- ---------------------------------------------------------------------
-- What the console's warning counts. A charge that failed and went
-- through later, or a hold the bank has since released, is not counted.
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
    where m.status = 'done'
      and m.completed_at > now() - interval '60 days'
      and exists (
        select 1 from public.mission_capture_plan(m.id) p where p.amount > 0
      )
  );
end;
$$;

comment on function public.missions_awaiting_charge() is
  'How many missions finished in the last 60 days still have money to be charged. For a dispatcher or an admin; 0 for anyone else.';

revoke all on function public.missions_awaiting_charge() from public, anon;
grant execute on function public.missions_awaiting_charge() to authenticated, service_role;
