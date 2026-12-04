begin;

select plan(19);

-- This file exercises the net pricing engine (base + per km or per hour,
-- platform fee, VAT on top). compute_quote() keeps that engine for every
-- pricing_config row that does not set price_includes_vat. Since migration
-- 20261204140001 the Oradea rows for Protect Ride and Escort are priced by
-- zone and by block instead (test 34 covers those), so for its own
-- transaction this file puts the two rows back on net pricing, with the
-- values they had when these assertions were written.
update public.pricing_config pc
set
  price_includes_vat = false,
  min_billing_hours = case when s.key = 'escort' then 1 else pc.min_billing_hours end,
  accompany_inside_fee = case when s.key = 'protect_ride' then 25 else pc.accompany_inside_fee end
from public.services s
where s.id = pc.service_id and pc.city = 'Oradea' and s.key in ('protect_ride', 'escort');

-- Protect Ride: flat base + per-km, vehicle bundled in, no agent/vehicle
-- lines at all (v2.3 §16/§19).
select is(
  (select (public.compute_quote('protect_ride', 'Oradea', 1, 0, 15, 'protego_vehicle', false, false, false) ->> 'total')::numeric),
  151.25,
  'Protect Ride: base 30 + 15km*5 = 105 labor, +20 platform, +21% VAT = 151.25'
);

select is(
  (select (public.compute_quote('protect_ride', 'Oradea', 1, 0, 15, 'protego_vehicle', false, false, false) ->> 'labor_component')::numeric),
  105.00,
  'Protect Ride labor_component excludes platform_fee and VAT'
);

-- v2.4 (20260803100003_compute_quote_last_mile.sql) added an
-- unconditional 'door_to_door_included' (amount 0) line for Protect
-- Ride, driven by pricing_config.door_to_door_included — not by any of
-- this call's boolean args. This test's expected array pre-dates that
-- migration; updated to match, since the missing line was never an
-- "agent"/"vehicle" line in the first place (this assertion's actual
-- intent, per its own description, still holds).
select is(
  (
    select array_agg(line ->> 'label' order by line ->> 'label')
    from jsonb_array_elements(
      public.compute_quote('protect_ride', 'Oradea', 1, 0, 15, 'protego_vehicle', false, false, false) -> 'lines'
    ) as line
  ),
  array['base', 'distance', 'door_to_door_included', 'platform_fee', 'vat'],
  'Protect Ride never gets an "agent" or "vehicle" line — labor is base+distance only, vehicle is bundled'
);

-- Protect Ride minimum_total floor (60 lei, v2.3 §16) on a short ride
select is(
  (select (public.compute_quote('protect_ride', 'Oradea', 1, 0, 2, 'protego_vehicle', false, false, false) ->> 'labor_component')::numeric),
  60.00,
  'a short ride (base 30 + 2km*5 = 40) is floored at the 60 lei minimum'
);

-- M7 QA fix: blank km (client can't know the route distance) falls back
-- to pricing_config.default_distance_km (seeded 8 for Oradea protect_ride,
-- 20260731160002) instead of silently charging base-fare-only.
select is(
  (select (public.compute_quote('protect_ride', 'Oradea', 1, 0, null, 'protego_vehicle', false, false, false) ->> 'total')::numeric),
  108.90,
  'blank km falls back to default_distance_km=8: base 30 + 8km*5=40 labor, +20 platform, +21% VAT = 108.90'
);

select is(
  (
    select line ->> 'label'
    from jsonb_array_elements(
      public.compute_quote('protect_ride', 'Oradea', 1, 0, null, 'protego_vehicle', false, false, false) -> 'lines'
    ) as line
    where line ->> 'label' in ('distance', 'distance_estimated')
  ),
  'distance_estimated',
  'the fallback distance line is flagged "distance_estimated", never presented as a measured "distance"'
);

-- Escort/Hourly: hourly agent rate + separate vehicle line
select is(
  (select (public.compute_quote('hourly', 'Oradea', 1, 2, null, 'protego_vehicle', false, false, false) ->> 'total')::numeric),
  459.80,
  'Hourly: 130*2 agent + 50*2 vehicle + 20 platform, +21% VAT = 459.80'
);

select is(
  (select (public.compute_quote('escort', 'Oradea', 1, 0.25, null, 'on_foot', false, false, false) ->> 'labor_component')::numeric),
  150.00,
  'Escort''s 1h minimum billing applies even for a 0.25h request'
);

select is(
  (select (public.compute_quote('hourly', 'Oradea', 1, 10, null, 'on_foot', false, false, false) ->> 'labor_component')::numeric),
  1261.00,
  'Hourly degressive rate (0.85, v2.3 §18): 130 * (8 + 2*0.85) = 1261'
);

-- Pilot settings (founder decision 2026-12-04, 20261204100002): only
-- the night coefficient is on; weekend and urgency are set to 1.00.
-- 2h (= Hourly's own min_billing_hours floor, so the minimum-billing
-- rule doesn't also kick in and confound the expected value): 130*2=260
-- labor at coef 1.0.
select is(
  (select array_agg(distinct array[coef_night, coef_weekend, coef_urgent]::text) from public.pricing_config),
  array['{1.25,1.00,1.00}'],
  'pilot settings on every service: night x1.25, weekend and urgency off (x1.00)'
);

select is(
  (select (public.compute_quote('hourly', 'Oradea', 1, 2, null, 'on_foot', true, false, false) ->> 'labor_component')::numeric),
  325.00,
  'night tariff: 130*2 = 260 labor, x1.25 = 325'
);

select is(
  (select (public.compute_quote('hourly', 'Oradea', 1, 2, null, 'on_foot', false, true, true) ->> 'labor_component')::numeric),
  260.00,
  'a weekend booking made in a hurry pays the listed price: weekend and urgency add nothing'
);

select is(
  (select (public.compute_quote('hourly', 'Oradea', 1, 2, null, 'on_foot', true, true, true) ->> 'labor_component')::numeric),
  325.00,
  'Saturday night, in a hurry: still only the night tariff (325)'
);

-- The coefficient mechanism itself (v2.3 §21) stays in place for when a
-- value is switched back on: coefficients multiply and the product is
-- capped at coef_cap. Checked with the v2.3 values set for this one
-- assertion: raw 1.25*1.15*1.20=1.725, capped at 1.5 -> 260*1.5 = 390.
update public.pricing_config set coef_weekend = 1.15, coef_urgent = 1.20;
select is(
  (select (public.compute_quote('hourly', 'Oradea', 1, 2, null, 'on_foot', true, true, true) ->> 'labor_component')::numeric),
  390.00,
  'combined night+weekend+urgent coefficient is capped at 1.5, not the raw 1.725 product'
);
update public.pricing_config set coef_weekend = 1.00, coef_urgent = 1.00;

-- Overage: incremental labor only, no platform fee/vehicle line
select is(
  (select (public.compute_overage_quote('hourly', 'Oradea', 1, 2, false, false, false) ->> 'total')::numeric),
  314.60,
  'overage bills only incremental agent time + VAT: 130*2=260, +21% VAT = 314.60'
);

-- M6 housekeeping: is_weekend_pricing_window() (v2.3 Sec21: Fri 20:00 ->
-- Sun 24:00, not just Sat/Sun as create_quote_for_mission()/
-- request_mission_overage() originally computed it in M5).
-- The window is read on Romanian time whatever the session's TimeZone
-- (20261204100001; it used to follow the session, i.e. UTC). The
-- instants below are written with Romania's August offset, +03, so the
-- stated hour is the Romanian wall-clock hour. Winter, daylight-saving
-- changes and other session settings are covered in
-- 30_pricing_local_time.sql.
select ok(
  not public.is_weekend_pricing_window('2026-08-07 19:59:00+03'::timestamptz),
  'Friday before 20:00 is not yet the weekend window'
);

select ok(
  public.is_weekend_pricing_window('2026-08-07 20:00:00+03'::timestamptz),
  'Friday at/after 20:00 enters the weekend window'
);

select ok(
  public.is_weekend_pricing_window('2026-08-08 03:00:00+03'::timestamptz)
  and public.is_weekend_pricing_window('2026-08-09 23:59:00+03'::timestamptz),
  'Saturday and Sunday are weekend all day'
);

select ok(
  not public.is_weekend_pricing_window('2026-08-10 00:00:00+03'::timestamptz),
  'the window ends at Sunday 24:00 (Monday 00:00) — Monday itself is not weekend'
);

select * from finish();

rollback;
