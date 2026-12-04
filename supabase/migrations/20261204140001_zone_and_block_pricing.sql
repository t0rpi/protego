-- Prices by zone and by block, VAT included (C13, C14, C16, C17 — founder
-- decisions of 2026-12-04).
--
-- What the founder decided:
--   * Protect Ride is a protection mission with one price per mission,
--     by zone ("În Oradea: 79 lei", 99 at night) — not a start fee plus
--     kilometres. The kilometres stay inside the system, to pick the
--     zone; they are never a line on the offer.
--   * Escort is sold in 30-minute steps, 99 lei each, per agent. Hourly
--     protection stays as it is, by the hour.
--   * The add-ons have round prices: waiting 2 lei a minute after the
--     first 5, "the agent comes in with me" 30 lei for 15 minutes, the
--     next leg after a wait 49 lei.
--
-- How it is built. A pricing_config row can now say that its prices are
-- the ones the client is shown, VAT included (price_includes_vat). For
-- such a row the total is the sum of round figures and the amount
-- without VAT is derived from it, so an offer never ends in ",01".
-- Rows that do not say so (Hourly, any future city) are priced exactly
-- as before; that code path is untouched.
--
-- Assumptions, to be confirmed by the founder (they are configuration,
-- not code): the city zone reaches 12 km of route and the metropolitan
-- zone 25 km at 129 / 159 lei; Escort at night is 124 lei a block
-- (99 x 1.25, rounded up); the PROTEGO vehicle on an Escort is 30 lei a
-- block; a block ends with 5 minutes of grace.
--
-- No row of missions, quotes or payments is changed. Safe to run twice.

alter table public.pricing_config
  add column if not exists price_includes_vat boolean not null default false,
  add column if not exists zones jsonb,
  add column if not exists block_minutes integer,
  add column if not exists block_price_day numeric(10, 2),
  add column if not exists block_price_night numeric(10, 2),
  add column if not exists block_grace_minutes integer not null default 0,
  add column if not exists vehicle_block_price numeric(10, 2);

comment on column public.pricing_config.price_includes_vat is
  'True: the prices in this row are what the client is shown, VAT included; the net amount and the VAT are derived from the total. Uses zones (Protect Ride) or blocks (Escort). False: the older net pricing (base, per km, per hour, platform fee, VAT on top).';
comment on column public.pricing_config.zones is
  'Protect Ride with price_includes_vat: a list of zones, nearest first, each {"key", "max_km", "price_day", "price_night", "next_leg_price"}. The route distance picks the first zone whose max_km covers it; a longer route cannot be booked.';
comment on column public.pricing_config.block_minutes is
  'Time-based service with price_includes_vat: the length of one billed block, in minutes (Escort: 30).';
comment on column public.pricing_config.block_price_day is
  'Price of one block for one agent, VAT included.';
comment on column public.pricing_config.block_price_night is
  'Price of one block for one agent at night (22:00-06:00, Romanian time), VAT included.';
comment on column public.pricing_config.block_grace_minutes is
  'Minutes past the end of a block that do not start a new one.';
comment on column public.pricing_config.vehicle_block_price is
  'Price of the PROTEGO vehicle for one block, VAT included.';

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'pricing_config_zones_is_list') then
    alter table public.pricing_config
      add constraint pricing_config_zones_is_list
      check (zones is null or (jsonb_typeof(zones) = 'array' and jsonb_array_length(zones) > 0));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'pricing_config_block_minutes_positive') then
    alter table public.pricing_config
      add constraint pricing_config_block_minutes_positive
      check (block_minutes is null or block_minutes > 0);
  end if;
end;
$$;

-- The zone a route falls in: the nearest one that covers its distance.
-- NULL when the route is longer than every zone.
create or replace function public.pricing_zone_for(p_zones jsonb, p_km numeric)
returns jsonb
language sql
immutable
as $$
  select z
  from jsonb_array_elements(coalesce(p_zones, '[]'::jsonb)) as z
  where (z ->> 'max_km')::numeric >= coalesce(p_km, 0)
  order by (z ->> 'max_km')::numeric
  limit 1;
$$;

-- Pilot values, Oradea.
update public.pricing_config pc
set
  price_includes_vat = true,
  zones = '[
    {"key": "city",  "max_km": 12, "price_day": 79,  "price_night": 99,  "next_leg_price": 49},
    {"key": "metro", "max_km": 25, "price_day": 129, "price_night": 159, "next_leg_price": 79}
  ]'::jsonb,
  wait_free_minutes = 5,
  wait_per_minute_rate = 2,
  accompany_inside_fee = 30,
  accompany_inside_included_minutes = 15
from public.services s
where s.id = pc.service_id and s.key = 'protect_ride' and pc.city = 'Oradea';

update public.pricing_config pc
set
  price_includes_vat = true,
  block_minutes = 30,
  block_price_day = 99,
  block_price_night = 124,
  block_grace_minutes = 5,
  vehicle_block_price = 30,
  min_billing_hours = 0.5
from public.services s
where s.id = pc.service_id and s.key = 'escort' and pc.city = 'Oradea';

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
  p_accompany_minutes integer default 0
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

      v_total := v_price + v_wait_cost + v_accompany_cost;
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

create or replace function public.compute_segment_quote(
  p_city text,
  p_consumed_wait_minutes integer,
  p_new_km numeric,
  p_night boolean default false,
  p_weekend boolean default false,
  p_urgent boolean default false
)
returns jsonb
language plpgsql
stable
as $$
declare
  cfg public.pricing_config%rowtype;
  v_coef numeric;
  v_wait_billable_minutes int;
  v_wait_cost numeric;
  v_distance_cost numeric;
  v_subtotal numeric;
  v_vat numeric;
  v_total numeric;
  v_lines jsonb := '[]'::jsonb;
  v_zone jsonb;
  v_leg_price numeric;
begin
  select pc.* into cfg
  from public.pricing_config pc
  join public.services s on s.id = pc.service_id
  where s.key = 'protect_ride' and pc.city = p_city;

  if not found then
    raise exception 'no pricing config for protect_ride in city %', p_city;
  end if;

  if cfg.price_includes_vat then
    -- The next leg of a mission whose agent is already with the client:
    -- the waiting that was used, plus one price for the leg, by zone.
    -- Same price day and night, like the other add-ons.
    v_zone := public.pricing_zone_for(cfg.zones, coalesce(p_new_km, 0));
    if v_zone is null then
      raise exception 'outside_service_area: this route is longer than the zones served in %', p_city
        using errcode = 'PT001';
    end if;

    v_wait_billable_minutes := greatest(0, coalesce(p_consumed_wait_minutes, 0) - coalesce(cfg.wait_free_minutes, 0));
    v_wait_cost := round(v_wait_billable_minutes * coalesce(cfg.wait_per_minute_rate, 0), 2);
    v_lines := v_lines || jsonb_build_object('label', 'wait_at_destination', 'amount', v_wait_cost);

    v_leg_price := coalesce((v_zone ->> 'next_leg_price')::numeric, (v_zone ->> 'price_day')::numeric);
    v_lines := v_lines || jsonb_build_object('label', 'next_leg', 'amount', v_leg_price, 'zone', v_zone ->> 'key');

    v_total := v_wait_cost + v_leg_price;
    v_subtotal := round(v_total / (1 + cfg.vat_rate), 2);
    v_vat := v_total - v_subtotal;
    v_lines := v_lines || jsonb_build_object('label', 'vat_included', 'amount', v_vat);

    return jsonb_build_object(
      'lines', v_lines,
      'total', v_total,
      'currency', 'RON',
      'labor_component', v_subtotal,
      'prices_include_vat', true
    );
  end if;

  v_coef := least(
    coalesce(cfg.coef_cap, 1.5),
    1.0
      * (case when p_night then cfg.coef_night else 1.0 end)
      * (case when p_weekend then cfg.coef_weekend else 1.0 end)
      * (case when p_urgent then cfg.coef_urgent else 1.0 end)
  );

  v_wait_billable_minutes := greatest(0, coalesce(p_consumed_wait_minutes, 0) - coalesce(cfg.wait_free_minutes, 0));
  v_wait_cost := round(v_wait_billable_minutes * coalesce(cfg.wait_per_minute_rate, 0), 2);
  v_lines := v_lines || jsonb_build_object('label', 'wait_at_destination', 'amount', v_wait_cost);

  v_distance_cost := round(coalesce(p_new_km, 0) * cfg.per_km * v_coef, 2);
  v_lines := v_lines || jsonb_build_object('label', 'distance', 'amount', v_distance_cost);

  v_subtotal := v_wait_cost + v_distance_cost;
  v_vat := round(v_subtotal * cfg.vat_rate, 2);
  v_lines := v_lines || jsonb_build_object('label', 'vat', 'amount', v_vat);

  v_total := round(v_subtotal + v_vat, 2);

  return jsonb_build_object(
    'lines', v_lines,
    'total', v_total,
    'currency', 'RON',
    'labor_component', v_subtotal
  );
end;
$$;

create or replace function public.compute_overage_quote(
  p_service_key text,
  p_city text,
  p_agent_count integer,
  p_additional_hours numeric,
  p_night boolean default false,
  p_weekend boolean default false,
  p_urgent boolean default false
)
returns jsonb
language plpgsql
stable
as $$
declare
  cfg public.pricing_config%rowtype;
  v_coef numeric;
  v_labor_cost numeric;
  v_vat numeric;
  v_total numeric;
  v_lines jsonb := '[]'::jsonb;
  v_extra numeric;
  v_price numeric;
  v_blocks integer;
  v_subtotal numeric;
begin
  select pc.* into cfg
  from public.pricing_config pc
  join public.services s on s.id = pc.service_id
  where s.key = p_service_key and pc.city = p_city;

  if not found then
    raise exception 'no pricing config for service % in city %', p_service_key, p_city;
  end if;

  if cfg.price_includes_vat and cfg.block_minutes is not null and cfg.block_price_day is not null then
    -- An extension is sold in the same blocks as the booking, at the
    -- price of the moment it is asked for.
    v_extra :=
      (case when p_weekend then coalesce(cfg.coef_weekend, 1.0) else 1.0 end)
      * (case when p_urgent then coalesce(cfg.coef_urgent, 1.0) else 1.0 end);
    v_price := case when p_night then coalesce(cfg.block_price_night, cfg.block_price_day) else cfg.block_price_day end;
    if v_extra <> 1.0 then
      v_price := ceil(v_price * v_extra);
    end if;

    v_blocks := greatest(1, ceil(greatest(coalesce(p_additional_hours, 0), 0) * 60 / cfg.block_minutes))::integer;
    v_total := p_agent_count * v_blocks * v_price;
    v_lines := v_lines || jsonb_build_object(
      'label', 'overage', 'amount', v_total, 'blocks', v_blocks, 'block_minutes', cfg.block_minutes
    );

    v_subtotal := round(v_total / (1 + cfg.vat_rate), 2);
    v_vat := v_total - v_subtotal;
    v_lines := v_lines || jsonb_build_object('label', 'vat_included', 'amount', v_vat);

    return jsonb_build_object(
      'lines', v_lines, 'total', v_total, 'currency', 'RON',
      'labor_component', v_subtotal, 'prices_include_vat', true
    );
  end if;

  v_coef := least(
    coalesce(cfg.coef_cap, 1.5),
    1.0
      * (case when p_night then cfg.coef_night else 1.0 end)
      * (case when p_weekend then cfg.coef_weekend else 1.0 end)
      * (case when p_urgent then cfg.coef_urgent else 1.0 end)
  );

  v_labor_cost := round(p_agent_count * coalesce(cfg.per_hour_agent, 0) * v_coef * greatest(coalesce(p_additional_hours, 0), 0), 2);
  v_lines := v_lines || jsonb_build_object('label', 'overage', 'amount', v_labor_cost);

  v_vat := round(v_labor_cost * cfg.vat_rate, 2);
  v_lines := v_lines || jsonb_build_object('label', 'vat', 'amount', v_vat);

  v_total := round(v_labor_cost + v_vat, 2);

  return jsonb_build_object('lines', v_lines, 'total', v_total, 'currency', 'RON', 'labor_component', v_labor_cost);
end;
$$;
