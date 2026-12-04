begin;

select plan(22);

-- v2.3 Sec21: the night coefficient applies 22:00-06:00 and the weekend
-- one from Friday 20:00 to Sunday 24:00 -- Romanian time. Until
-- 20261204100001 both windows were read on the session's clock (UTC on
-- Supabase), so in winter the night tariff ran 00:00-08:00 Romanian
-- time. Every instant below is written in UTC (+00) with the Romanian
-- wall-clock time it stands for next to it: Romania is UTC+2 in winter
-- and UTC+3 in summer.

-- === the clock the windows are read on ===

select is(
  public.pricing_local_time('2026-12-07 20:00:00+00'::timestamptz),
  '2026-12-07 22:00:00'::timestamp,
  'winter: Romanian time is UTC+2'
);

select is(
  public.pricing_local_time('2026-07-06 19:00:00+00'::timestamptz),
  '2026-07-06 22:00:00'::timestamp,
  'summer: Romanian time is UTC+3'
);

-- === night window, winter (Monday 7 December 2026) ===

select ok(
  not public.is_night_pricing_window('2026-12-07 19:59:00+00'::timestamptz),
  'winter: 21:59 Romanian time is not yet night'
);

select ok(
  public.is_night_pricing_window('2026-12-07 20:00:00+00'::timestamptz),
  'winter: night starts at 22:00 Romanian time'
);

select ok(
  public.is_night_pricing_window('2026-12-08 03:59:00+00'::timestamptz),
  'winter: 05:59 Romanian time is still night'
);

select ok(
  not public.is_night_pricing_window('2026-12-08 04:00:00+00'::timestamptz),
  'winter: night ends at 06:00 Romanian time'
);

-- === night window, summer (Monday 6 July 2026) ===

select ok(
  not public.is_night_pricing_window('2026-07-06 18:59:00+00'::timestamptz),
  'summer: 21:59 Romanian time is not yet night'
);

select ok(
  public.is_night_pricing_window('2026-07-06 19:00:00+00'::timestamptz),
  'summer: night starts at 22:00 Romanian time'
);

select ok(
  not public.is_night_pricing_window('2026-07-07 03:00:00+00'::timestamptz),
  'summer: night ends at 06:00 Romanian time'
);

-- === the two cases the UTC reading got wrong ===

select ok(
  not public.is_night_pricing_window('2026-12-07 05:00:00+00'::timestamptz),
  '07:00 Romanian time on a winter morning is day tariff (on the UTC clock it was 05:00, "night")'
);

select ok(
  public.is_night_pricing_window('2026-12-07 20:30:00+00'::timestamptz),
  '22:30 Romanian time on a winter evening is night tariff (on the UTC clock it was 20:30, "day")'
);

-- === weekend window, winter (Friday 4 - Monday 7 December 2026) ===

select ok(
  not public.is_weekend_pricing_window('2026-12-04 17:59:00+00'::timestamptz),
  'winter: Friday 19:59 Romanian time is not yet weekend'
);

select ok(
  public.is_weekend_pricing_window('2026-12-04 18:00:00+00'::timestamptz),
  'winter: the weekend starts Friday 20:00 Romanian time'
);

select ok(
  public.is_weekend_pricing_window('2026-12-06 21:59:00+00'::timestamptz),
  'winter: Sunday 23:59 Romanian time is still weekend'
);

select ok(
  not public.is_weekend_pricing_window('2026-12-06 22:00:00+00'::timestamptz),
  'winter: the weekend ends Sunday 24:00 Romanian time (Monday 00:00)'
);

-- === weekend window, summer (Friday 10 July 2026) ===

select ok(
  not public.is_weekend_pricing_window('2026-07-10 16:59:00+00'::timestamptz)
  and public.is_weekend_pricing_window('2026-07-10 17:00:00+00'::timestamptz),
  'summer: the weekend starts Friday 20:00 Romanian time'
);

-- === the days the clocks change ===

-- Sunday 28 March 2027: at 01:00 UTC Romanian clocks go 03:00 -> 04:00.
select ok(
  public.is_night_pricing_window('2027-03-28 00:59:00+00'::timestamptz)
  and public.is_night_pricing_window('2027-03-28 01:00:00+00'::timestamptz)
  and public.is_night_pricing_window('2027-03-28 02:59:00+00'::timestamptz)
  and not public.is_night_pricing_window('2027-03-28 03:00:00+00'::timestamptz),
  'spring change: night ends at 06:00 on the new (summer) clock'
);

-- Sunday 25 October 2026: at 01:00 UTC Romanian clocks go 04:00 -> 03:00.
select ok(
  public.is_night_pricing_window('2026-10-25 03:59:00+00'::timestamptz)
  and not public.is_night_pricing_window('2026-10-25 04:00:00+00'::timestamptz),
  'autumn change: night ends at 06:00 on the new (winter) clock'
);

-- === whatever the session's TimeZone is ===

set local timezone = 'Asia/Tokyo';
select ok(
  public.is_night_pricing_window('2026-12-07 20:00:00+00'::timestamptz)
  and not public.is_night_pricing_window('2026-12-07 05:00:00+00'::timestamptz)
  and public.is_weekend_pricing_window('2026-12-04 18:00:00+00'::timestamptz)
  and not public.is_weekend_pricing_window('2026-12-04 17:59:00+00'::timestamptz),
  'the windows do not move when the session runs on Tokyo time'
);

set local timezone = 'America/Los_Angeles';
select ok(
  public.is_night_pricing_window('2026-12-07 20:00:00+00'::timestamptz)
  and not public.is_night_pricing_window('2026-12-07 05:00:00+00'::timestamptz)
  and public.is_weekend_pricing_window('2026-12-04 18:00:00+00'::timestamptz)
  and not public.is_weekend_pricing_window('2026-12-04 17:59:00+00'::timestamptz),
  'the windows do not move when the session runs on Los Angeles time'
);
set local timezone = 'UTC';

-- === end to end: what a client is actually quoted ===
-- Both missions start next Tuesday (several days out, so never urgent;
-- never weekend): Protecție cu ora, 1 agent, 2 hours, on foot.

select tests.create_test_user('alice-localtime') as alice_id \gset
select tests.authenticate_as(:'alice_id'::uuid);

-- 20:30 UTC is 22:30 (winter) or 23:30 (summer) in Romania: night.
insert into public.missions (client_id, service_id, city, mobility, agent_count, duration_hours, scheduled_at)
select :'alice_id'::uuid, id, 'Oradea', 'on_foot', 1, 2,
  date_trunc('week', now(), 'UTC') + interval '1 week 1 day' + interval '20 hours 30 minutes'
from public.services where key = 'hourly'
returning id as mission_evening \gset
update public.missions set status = 'quoted' where id = :'mission_evening'::uuid;
select public.create_quote_for_mission(:'mission_evening'::uuid);

select is(
  (select total_estimate from public.quotes where mission_id = :'mission_evening'::uuid and kind = 'initial'),
  417.45,
  'a mission starting late evening Romanian time is quoted at the night tariff: (130*2*1.25 + 20) * 1.21 = 417.45'
);

-- 05:00 UTC is 07:00 (winter) or 08:00 (summer) in Romania: day.
insert into public.missions (client_id, service_id, city, mobility, agent_count, duration_hours, scheduled_at)
select :'alice_id'::uuid, id, 'Oradea', 'on_foot', 1, 2,
  date_trunc('week', now(), 'UTC') + interval '1 week 1 day' + interval '5 hours'
from public.services where key = 'hourly'
returning id as mission_morning \gset
update public.missions set status = 'quoted' where id = :'mission_morning'::uuid;
select public.create_quote_for_mission(:'mission_morning'::uuid);

select is(
  (select total_estimate from public.quotes where mission_id = :'mission_morning'::uuid and kind = 'initial'),
  338.80,
  'a mission starting in the morning Romanian time is quoted at the day tariff: (130*2 + 20) * 1.21 = 338.80'
);

select * from finish();

rollback;
