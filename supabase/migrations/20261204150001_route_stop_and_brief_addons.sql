-- A stop on the way for Protect Ride, and the paid add-ons shown to the
-- agent (founder decisions of 2026-12-04; B13 found on the live check).
--
-- 1. "Oprire pe traseu": the client can ask at booking for one short
--    stop on the way (a pharmacy, a cash machine). One fixed price, VAT
--    included, from pricing_config.route_stop_fee (pilot: 15 lei, up to
--    10 minutes). It is a line of its own on the offer.
--
-- 2. B13. The client could book and pay for waiting at the destination
--    and for the agent coming inside, but agent_mission_briefs never
--    carried either, so the agent's brief and the dispatcher's console
--    did not say what had been bought. Seen live on 2026-12-04: a
--    mission paid with "the agent comes inside" (30 lei) reached the
--    agent as a plain mission. The view now carries the three add-ons,
--    from the offer on (an agent should know what the job is before
--    accepting it; none of the three is personal data).
--
-- compute_quote() gains a 12th argument, so the 11-argument function is
-- dropped first: two functions with defaults would make every shorter
-- call ambiguous. Callers pass arguments by position and keep working.
--
-- No row of missions, quotes or payments is changed. Safe to run twice.

alter table public.missions
  add column if not exists route_stop_requested boolean not null default false;

comment on column public.missions.route_stop_requested is
  'Protect Ride: the client asked at booking for one short stop on the way. Priced by pricing_config.route_stop_fee.';

grant update (route_stop_requested) on public.missions to authenticated;

alter table public.pricing_config
  add column if not exists route_stop_fee numeric(10, 2),
  add column if not exists route_stop_max_minutes integer;

comment on column public.pricing_config.route_stop_fee is
  'Protect Ride with price_includes_vat: price of one short stop on the way, VAT included. NULL: the option is not offered.';
comment on column public.pricing_config.route_stop_max_minutes is
  'How long that stop may last, in minutes — shown to the client and to the agent.';

update public.pricing_config pc
set route_stop_fee = 15, route_stop_max_minutes = 10
from public.services s
where s.id = pc.service_id and s.key = 'protect_ride' and pc.city = 'Oradea';

-- An assigned agent may change the status of a mission, never what was booked.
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
       or NEW.route_stop_requested is distinct from OLD.route_stop_requested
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

-- What the agent (and the dispatcher) is told about a mission. The three
-- add-ons are appended; everything before them is unchanged.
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
    m.route_stop_requested
   FROM public.mission_offers mo
     JOIN public.missions m ON m.id = mo.mission_id
     JOIN public.services s ON s.id = m.service_id
     JOIN public.profiles p ON p.id = m.client_id
     LEFT JOIN public.protected_persons pp ON pp.id = m.protected_person_id
  WHERE mo.agent_id = auth.uid() OR (public.current_user_role() = ANY (ARRAY['dispatcher'::public.user_role, 'admin'::public.user_role]));

drop function if exists public.compute_quote(
  text, text, integer, numeric, numeric, text, boolean, boolean, boolean, integer, integer
);

create or replace function public.compute_quote(
  p_service_key text,
  p_city text,
  p_agent_count integer,
  p_hours numeric,
  p_km numeric,
  p_mobility text,
  p_night boolean default false,
  p_weekend boolean default false,
  p_urgent boolean default false,
  p_wait_minutes integer default 0,
  p_accompany_minutes integer default 0,
  p_route_stop boolean default false
)
returns jsonb
language plpgsql
stable
as $$
declare
  cfg public.pricing_config%rowtype;
  v_hours numeric;
  v_normal_hours numeric;
  v_discounted_hours numeric;
  v_coef numeric;
  v_labor_cost numeric;
  v_base_cost numeric;
  v_distance_cost numeric;
  v_distance_km numeric;
  v_distance_label text;
  v_wait_billable_minutes int;
  v_wait_cost numeric;
  v_accompany_extra_minutes int;
  v_accompany_cost numeric;
  v_adjustment numeric;
  v_vehicle_cost numeric := 0;
  v_included_km numeric;
  v_km_surcharge numeric;
  v_platform_fee numeric;
  v_subtotal numeric;
  v_vat numeric;
  v_total numeric;
  v_lines jsonb := '[]'::jsonb;
  -- VAT-inclusive pricing (zones and blocks)
  v_extra numeric;
  v_zone jsonb;
  v_price numeric;
  v_minutes numeric;
  v_blocks integer;
  v_labor_gross numeric;
  v_stop_cost numeric := 0;
begin
  select pc.* into cfg
  from public.pricing_config pc
  join public.services s on s.id = pc.service_id
  where s.key = p_service_key and pc.city = p_city;

  if not found then
    raise exception 'no pricing config for service % in city %', p_service_key, p_city;
  end if;

  if cfg.price_includes_vat then
    -- Prices the client is shown, VAT included, in whole lei. The amount
    -- without VAT and the VAT itself are derived from the total, so the
    -- total is always the round figure on the price list.
    --
    -- Night has its own price in the configuration. The weekend and
    -- urgency coefficients (both 1.00 during the pilot) still apply on
    -- top of it, rounded up to a whole leu.
    v_extra :=
      (case when p_weekend then coalesce(cfg.coef_weekend, 1.0) else 1.0 end)
      * (case when p_urgent then coalesce(cfg.coef_urgent, 1.0) else 1.0 end);

    if p_service_key = 'protect_ride' then
      -- One price per mission, by zone. The route distance only picks
      -- the zone; it is never a line on the offer.
      v_distance_km := case when p_km is not null and p_km > 0 then p_km else cfg.default_distance_km end;
      if v_distance_km is null then
        raise exception 'a route distance is needed to price this mission';
      end if;

      v_zone := public.pricing_zone_for(cfg.zones, v_distance_km);
      if v_zone is null then
        raise exception 'outside_service_area: this route is longer than the zones served in %', p_city
          using errcode = 'PT001';
      end if;

      v_price := case when p_night then coalesce((v_zone ->> 'price_night')::numeric, (v_zone ->> 'price_day')::numeric)
                      else (v_zone ->> 'price_day')::numeric end;
      if v_extra <> 1.0 then
        v_price := ceil(v_price * v_extra);
      end if;
      v_lines := v_lines || jsonb_build_object('label', 'protection_mission', 'amount', v_price, 'zone', v_zone ->> 'key');

      if cfg.door_to_door_included then
        v_lines := v_lines || jsonb_build_object('label', 'door_to_door_included', 'amount', 0);
      end if;

      v_wait_cost := 0;
      if p_wait_minutes is not null and p_wait_minutes > 0 then
        v_wait_billable_minutes := greatest(0, p_wait_minutes - coalesce(cfg.wait_free_minutes, 0));
        v_wait_cost := round(v_wait_billable_minutes * coalesce(cfg.wait_per_minute_rate, 0), 2);
        v_lines := v_lines || jsonb_build_object('label', 'wait_at_destination', 'amount', v_wait_cost);
      end if;

      v_accompany_cost := 0;
      if p_accompany_minutes is not null and p_accompany_minutes > 0 then
        v_accompany_extra_minutes := greatest(0, p_accompany_minutes - coalesce(cfg.accompany_inside_included_minutes, 0));
        v_accompany_cost := round(
          coalesce(cfg.accompany_inside_fee, 0) + v_accompany_extra_minutes * coalesce(cfg.wait_per_minute_rate, 0),
          2
        );
        v_lines := v_lines || jsonb_build_object('label', 'accompany_inside', 'amount', v_accompany_cost);
      end if;

      -- A short stop on the way (pharmacy, cash machine), chosen at booking.
      if p_route_stop and cfg.route_stop_fee is not null then
        v_stop_cost := cfg.route_stop_fee;
        v_lines := v_lines || jsonb_build_object('label', 'route_stop', 'amount', v_stop_cost);
      end if;

      v_total := v_price + v_wait_cost + v_accompany_cost + v_stop_cost;
      -- The agent's share is taken from the whole mission, add-ons included.
      v_labor_gross := v_total;
    else
      -- Time sold in blocks (Escort: 30 minutes). A started block counts,
      -- with a few minutes of grace so that ending a moment late does
      -- not cost the client a whole block.
      if cfg.block_minutes is null or cfg.block_price_day is null then
        raise exception 'pricing config for % in % has no block price', p_service_key, p_city;
      end if;

      v_minutes := greatest(coalesce(p_hours, 0), coalesce(cfg.min_billing_hours, 0)) * 60;
      v_blocks := greatest(1, ceil((v_minutes - coalesce(cfg.block_grace_minutes, 0)) / cfg.block_minutes))::integer;

      v_price := case when p_night then coalesce(cfg.block_price_night, cfg.block_price_day) else cfg.block_price_day end;
      if v_extra <> 1.0 then
        v_price := ceil(v_price * v_extra);
      end if;

      v_labor_gross := p_agent_count * v_blocks * v_price;
      v_lines := v_lines || jsonb_build_object(
        'label', 'agent', 'amount', v_labor_gross, 'blocks', v_blocks, 'block_minutes', cfg.block_minutes
      );

      if p_mobility = 'protego_vehicle' then
        v_vehicle_cost := v_blocks * coalesce(cfg.vehicle_block_price, 0);
        v_lines := v_lines || jsonb_build_object('label', 'vehicle', 'amount', v_vehicle_cost);

        if cfg.vehicle_included_km_per_hour is not null and cfg.vehicle_km_surcharge_rate is not null
           and p_km is not null then
          v_included_km := cfg.vehicle_included_km_per_hour * v_blocks * cfg.block_minutes / 60.0;
          if p_km > v_included_km then
            v_km_surcharge := round((p_km - v_included_km) * cfg.vehicle_km_surcharge_rate, 2);
            v_vehicle_cost := v_vehicle_cost + v_km_surcharge;
            v_lines := v_lines || jsonb_build_object('label', 'vehicle_km_surcharge', 'amount', v_km_surcharge);
          end if;
        end if;
      elsif p_mobility = 'client_vehicle' then
        v_lines := v_lines || jsonb_build_object('label', 'client_vehicle', 'amount', 0);
      end if;

      v_total := v_labor_gross + v_vehicle_cost;
    end if;

    v_subtotal := round(v_total / (1 + cfg.vat_rate), 2);
    v_vat := v_total - v_subtotal;
    v_lines := v_lines || jsonb_build_object('label', 'vat_included', 'amount', v_vat);

    return jsonb_build_object(
      'lines', v_lines,
      'total', v_total,
      'currency', 'RON',
      'labor_component', round(v_labor_gross / (1 + cfg.vat_rate), 2),
      'prices_include_vat', true
    );
  end if;

  -- v2.3 §21: multiplicative, capped at coef_cap (1.5) total.
  v_coef := least(
    coalesce(cfg.coef_cap, 1.5),
    1.0
      * (case when p_night then cfg.coef_night else 1.0 end)
      * (case when p_weekend then cfg.coef_weekend else 1.0 end)
      * (case when p_urgent then cfg.coef_urgent else 1.0 end)
  );

  if p_service_key = 'protect_ride' then
    -- Flat base + per-km (v2.3 §16); vehicle bundled in (§19) — no
    -- hourly agent/vehicle lines for this service at all.
    v_base_cost := round(cfg.base * v_coef, 2);
    v_lines := v_lines || jsonb_build_object('label', 'base', 'amount', v_base_cost);

    v_distance_cost := 0;
    if p_km is not null and p_km > 0 then
      v_distance_km := p_km;
      v_distance_label := 'distance';
    elsif cfg.default_distance_km is not null then
      -- Client left km blank — fall back to the disclosed placeholder
      -- estimate (20260731160002) rather than charging base-fare-only.
      v_distance_km := cfg.default_distance_km;
      v_distance_label := 'distance_estimated';
    end if;

    if v_distance_km is not null then
      v_distance_cost := round(v_distance_km * cfg.per_km * v_coef, 2);
      v_lines := v_lines || jsonb_build_object('label', v_distance_label, 'amount', v_distance_cost);
    end if;

    -- Last-mile add-ons (2026-08-03/04 founder decisions).
    v_wait_cost := 0;
    v_accompany_cost := 0;

    if cfg.door_to_door_included then
      v_lines := v_lines || jsonb_build_object('label', 'door_to_door_included', 'amount', 0);
    end if;

    if p_wait_minutes is not null and p_wait_minutes > 0 then
      v_wait_billable_minutes := greatest(0, p_wait_minutes - coalesce(cfg.wait_free_minutes, 0));
      v_wait_cost := round(v_wait_billable_minutes * coalesce(cfg.wait_per_minute_rate, 0), 2);
      v_lines := v_lines || jsonb_build_object('label', 'wait_at_destination', 'amount', v_wait_cost);
    end if;

    if p_accompany_minutes is not null and p_accompany_minutes > 0 then
      v_accompany_extra_minutes := greatest(0, p_accompany_minutes - coalesce(cfg.accompany_inside_included_minutes, 0));
      v_accompany_cost := round(
        coalesce(cfg.accompany_inside_fee, 0) + v_accompany_extra_minutes * coalesce(cfg.wait_per_minute_rate, 0),
        2
      );
      v_lines := v_lines || jsonb_build_object('label', 'accompany_inside', 'amount', v_accompany_cost);
    end if;

    v_labor_cost := v_base_cost + v_distance_cost + v_wait_cost + v_accompany_cost;

    if cfg.minimum_total is not null and v_labor_cost < cfg.minimum_total then
      v_adjustment := round(cfg.minimum_total - v_labor_cost, 2);
      v_lines := v_lines || jsonb_build_object('label', 'minimum_adjustment', 'amount', v_adjustment);
      v_labor_cost := cfg.minimum_total;
    end if;

    v_platform_fee := cfg.platform_fee;
  else
    -- Escort / Hourly: hourly agent rate, degressive beyond the
    -- threshold (v2.3 §17-18), optional separate protego_vehicle line.
    -- Last-mile add-ons don't apply here (Protect Ride only).
    v_hours := greatest(coalesce(p_hours, 0), cfg.min_billing_hours);
    v_normal_hours := least(v_hours, coalesce(cfg.degressive_threshold_hours, v_hours));
    v_discounted_hours := greatest(0, v_hours - coalesce(cfg.degressive_threshold_hours, v_hours));

    v_labor_cost := round(
      p_agent_count * cfg.per_hour_agent * v_coef * (v_normal_hours + v_discounted_hours * cfg.degressive_rate),
      2
    );
    v_lines := v_lines || jsonb_build_object('label', 'agent', 'amount', v_labor_cost);

    if p_mobility = 'protego_vehicle' then
      v_vehicle_cost := round(v_hours * cfg.per_hour_vehicle, 2);
      v_lines := v_lines || jsonb_build_object('label', 'vehicle', 'amount', v_vehicle_cost);

      -- 2026-08-04: km allowance + surcharge, own line, only when it
      -- actually applies.
      if cfg.vehicle_included_km_per_hour is not null and cfg.vehicle_km_surcharge_rate is not null
         and p_km is not null then
        v_included_km := cfg.vehicle_included_km_per_hour * v_hours;
        if p_km > v_included_km then
          v_km_surcharge := round((p_km - v_included_km) * cfg.vehicle_km_surcharge_rate, 2);
          v_vehicle_cost := v_vehicle_cost + v_km_surcharge;
          v_lines := v_lines || jsonb_build_object('label', 'vehicle_km_surcharge', 'amount', v_km_surcharge);
        end if;
      end if;
    elsif p_mobility = 'client_vehicle' then
      v_lines := v_lines || jsonb_build_object('label', 'client_vehicle', 'amount', 0);
    end if;

    -- 2026-08-04: scales past ~4h instead of staying flat (5*4=20,
    -- matches the existing flat floor exactly up to that point).
    v_platform_fee := greatest(cfg.platform_fee, coalesce(cfg.platform_fee_per_hour, 0) * v_hours);
  end if;

  v_lines := v_lines || jsonb_build_object('label', 'platform_fee', 'amount', v_platform_fee);

  v_subtotal := v_labor_cost + v_vehicle_cost + v_platform_fee;
  v_vat := round(v_subtotal * cfg.vat_rate, 2);
  v_lines := v_lines || jsonb_build_object('label', 'vat', 'amount', v_vat);

  v_total := round(v_subtotal + v_vat, 2);

  return jsonb_build_object(
    'lines', v_lines,
    'total', v_total,
    'currency', 'RON',
    'labor_component', v_labor_cost
  );
end;
$$;

grant execute on function public.compute_quote(
  text, text, integer, numeric, numeric, text, boolean, boolean, boolean, integer, integer, boolean
) to authenticated, service_role;

create or replace function public.create_quote_for_mission(
  p_mission_id uuid
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  m public.missions%rowtype;
  v_service_key text;
  v_when timestamptz;
  v_is_night boolean;
  v_is_weekend boolean;
  v_is_urgent boolean;
  v_result jsonb;
  v_quote_id uuid;
begin
  select * into m from public.missions where id = p_mission_id;
  if not found then
    raise exception 'mission % not found', p_mission_id;
  end if;

  if m.client_id <> auth.uid() and public.current_user_role() not in ('dispatcher', 'admin') then
    raise exception 'only the mission''s own client (or dispatcher/admin) can request a quote for it';
  end if;

  select key into v_service_key from public.services where id = m.service_id;

  v_when := coalesce(m.scheduled_at, now());
  v_is_night := public.is_night_pricing_window(v_when);
  v_is_weekend := public.is_weekend_pricing_window(v_when);
  -- P1b: only a scheduled booking placed <30min before its own start
  -- counts as urgent. "Acum" (scheduled_at is null) never does.
  v_is_urgent := m.scheduled_at is not null and m.scheduled_at <= now() + interval '30 minutes';

  v_result := public.compute_quote(
    v_service_key, m.city, m.agent_count, coalesce(m.duration_hours, 0), m.distance_km, m.mobility::text,
    v_is_night, v_is_weekend, v_is_urgent,
    coalesce(m.wait_at_destination_minutes, 0), coalesce(m.accompany_inside_minutes, 0),
    coalesce(m.route_stop_requested, false)
  );

  insert into public.quotes (
    mission_id, breakdown, total_estimate, currency, labor_component, kind,
    is_night, is_weekend, is_urgent
  )
  values (
    p_mission_id, v_result -> 'lines', (v_result ->> 'total')::numeric, v_result ->> 'currency',
    (v_result ->> 'labor_component')::numeric, 'initial',
    v_is_night, v_is_weekend, v_is_urgent
  )
  returning id into v_quote_id;

  return v_quote_id;
end;
$$;
