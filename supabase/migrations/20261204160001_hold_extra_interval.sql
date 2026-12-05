-- One interval held in reserve on the card (founder decision C18,
-- 2026-12-04: "Interval în plus + anunț").
--
-- Until now the card hold was exactly the offer. An Escort booked for
-- 30 minutes that ran 50 was priced at two blocks (198 lei), the client
-- was charged the 99 lei that had been held, the agent was paid for the
-- two blocks worked, and the company covered the difference.
--
-- From here on, for services sold by time, the hold is the offer plus
-- one more interval (Escort: a 30-minute block; Hourly: an hour). The
-- client is still charged only the time actually used, and never more
-- than what was held. A mission that runs over by one interval is now
-- paid in full; the offer itself, and what the client sees as the
-- price, do not change.
--
--   pricing_config.hold_extra_hours  how much time is held in reserve
--                                    (0 = none: the hold is the offer)
--   quotes.hold_amount               on the initial offer: what is held
--   quotes.capture_amount            on the final price: what is charged
--                                    on the mission's own authorisation
--
-- The amount to charge is decided here, once, by complete_mission();
-- the capture function only carries it out. It used to work the amount
-- out a second time on its own, as "the final price, at most what was
-- held": with a reserve on the hold that would charge a paid extension
-- twice (once from the reserve, once from the extension's own
-- authorisation).
--
-- Idempotent. Touches no existing mission, offer or payment row.

-- ---------------------------------------------------------------------
-- 1. Configuration and the two amounts on the offer
-- ---------------------------------------------------------------------
alter table public.pricing_config
  add column if not exists hold_extra_hours numeric(4, 2) not null default 0;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'pricing_config_hold_extra_hours_range'
      and conrelid = 'public.pricing_config'::regclass
  ) then
    alter table public.pricing_config
      add constraint pricing_config_hold_extra_hours_range
      check (hold_extra_hours >= 0 and hold_extra_hours <= 4);
  end if;
end;
$$;

comment on column public.pricing_config.hold_extra_hours is
  'Time held in reserve on the card on top of the offer, in hours (0 = none). The client is charged only the time used. Founder decision C18, 2026-12-04.';

alter table public.quotes
  add column if not exists hold_amount numeric(10, 2),
  add column if not exists capture_amount numeric(10, 2);

comment on column public.quotes.hold_amount is
  'Initial offers only: the amount authorised on the card (the offer plus the reserve interval). Null on offers made before 2026-12-05: the hold was the offer.';
comment on column public.quotes.capture_amount is
  'Final prices only: the amount to charge on the mission''s own authorisation, as decided by complete_mission(). Paid extensions are charged on their own authorisations, on top.';

-- Pilot values, Oradea: one 30-minute block for an Escort, one hour for
-- Hourly. Protect Ride is a price per mission, with nothing to overrun.
update public.pricing_config pc
set hold_extra_hours = 0.5
from public.services s
where s.id = pc.service_id and s.key = 'escort' and pc.city = 'Oradea';

update public.pricing_config pc
set hold_extra_hours = 1
from public.services s
where s.id = pc.service_id and s.key = 'hourly' and pc.city = 'Oradea';

-- ---------------------------------------------------------------------
-- 2. The offer records what will be held
-- ---------------------------------------------------------------------
-- Same function as in 20261204150001, plus the hold: the price of the
-- same mission one interval longer, at the same tariff.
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
  v_total numeric;
  v_extra_hours numeric;
  v_hold numeric;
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
  v_total := (v_result ->> 'total')::numeric;

  select pc.hold_extra_hours into v_extra_hours
  from public.pricing_config pc
  where pc.service_id = m.service_id and pc.city = m.city;

  v_hold := v_total;
  if coalesce(v_extra_hours, 0) > 0 and v_service_key <> 'protect_ride' then
    v_hold := greatest(
      (
        public.compute_quote(
          v_service_key, m.city, m.agent_count, coalesce(m.duration_hours, 0) + v_extra_hours,
          m.distance_km, m.mobility::text,
          v_is_night, v_is_weekend, v_is_urgent
        ) ->> 'total'
      )::numeric,
      v_total
    );
  end if;

  insert into public.quotes (
    mission_id, breakdown, total_estimate, currency, labor_component, kind,
    is_night, is_weekend, is_urgent, hold_amount
  )
  values (
    p_mission_id, v_result -> 'lines', v_total, v_result ->> 'currency',
    (v_result ->> 'labor_component')::numeric, 'initial',
    v_is_night, v_is_weekend, v_is_urgent, v_hold
  )
  returning id into v_quote_id;

  return v_quote_id;
end;
$$;

-- ---------------------------------------------------------------------
-- 3. The final price decides what is charged
-- ---------------------------------------------------------------------
-- Same function as in 20261204120001, with the amount to charge worked
-- out against what is really held:
--
--   charged = the part of the final price covered by the offer
--           + the overrun not already paid for by an extension,
--             at most the reserve
--
-- "What is really held" is the authorisation recorded for the mission,
-- not the figure on the offer: an authorisation made before this change
-- (or by an older capture function) holds the offer only, and then the
-- reserve is zero and nothing changes.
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
begin
  select * into v_mission from public.missions where id = p_mission_id;
  if not found then
    raise exception 'mission % not found', p_mission_id;
  end if;

  select mo.agent_id into v_agent_id
  from public.mission_offers mo
  where mo.mission_id = p_mission_id and mo.status = 'accepted';

  if v_agent_id is null or v_agent_id <> auth.uid() then
    raise exception 'only the assigned agent can complete this mission';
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
    select p.amount into v_held
    from public.payments p
    where p.mission_id = p_mission_id and p.type = 'auth' and p.status = 'requires_capture'
    order by p.created_at desc
    limit 1;
    v_held := coalesce(v_held, v_initial_quote.hold_amount, v_initial_quote.total_estimate);
    v_reserve := greatest(v_held - v_initial_quote.total_estimate, 0);

    -- Extensions the client has really paid for: each has its own
    -- authorisation and is charged from it, not from the reserve. An
    -- extension asked for but never paid counts for nothing here.
    select coalesce(sum(p.amount), 0) into v_overage_paid
    from public.payments p
    where p.mission_id = p_mission_id and p.type = 'overage_auth' and p.status = 'requires_capture';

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

  return jsonb_build_object(
    'capture_amount', v_capture_amount,
    'overage_total', v_overage_total,
    'held_amount', v_held
  );
end;
$$;
