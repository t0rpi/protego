-- The shortcuts under "Unde mergi?" (audit of 2026-12-11, proposal B7,
-- approved by the founder on 2026-12-17):
--
--   1. A client's own saved places: "Acasă" and "Serviciu".
--   2. The quick places of a city (the station, the airport), as a
--      setting, so they can be changed without a migration.
--
-- One new table and one setting. Idempotent. Touches no existing row.

-- ---------------------------------------------------------------------
-- 1. Saved places
-- ---------------------------------------------------------------------
-- A home address is personal data. It is stored only when the client
-- asks for it ("Salvează ca Acasă"), one per kind, and the client can
-- delete it. Nobody else reads it: not an agent, and not dispatch
-- either. Dispatch and the agent see an address when a mission is
-- booked to it, as they always have.
create table if not exists public.saved_places (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  kind text not null check (kind in ('home', 'work')),
  -- The address as the map confirmed it, and the map's id for it: what
  -- the booking needs to use the place without looking it up again.
  address text not null check (char_length(btrim(address)) between 5 and 300),
  place_id text not null check (char_length(place_id) between 1 and 400),
  lat numeric(9, 6) check (lat between -90 and 90),
  lng numeric(9, 6) check (lng between -180 and 180),
  precision text not null check (precision in ('exact', 'street')),
  created_at timestamptz not null default now(),
  unique (owner_id, kind),
  check ((lat is null) = (lng is null))
);

comment on table public.saved_places is
  'A client''s own saved places (home, work), kept at their request for the booking''s shortcuts. Readable and writable only by their owner.';

alter table public.saved_places enable row level security;

drop policy if exists "owner can read own saved places" on public.saved_places;
create policy "owner can read own saved places"
  on public.saved_places for select
  to authenticated
  using (owner_id = auth.uid());

drop policy if exists "owner can save own places" on public.saved_places;
create policy "owner can save own places"
  on public.saved_places for insert
  to authenticated
  with check (owner_id = auth.uid());

drop policy if exists "owner can change own saved places" on public.saved_places;
create policy "owner can change own saved places"
  on public.saved_places for update
  to authenticated
  using (owner_id = auth.uid())
  with check (owner_id = auth.uid());

drop policy if exists "owner can delete own saved places" on public.saved_places;
create policy "owner can delete own saved places"
  on public.saved_places for delete
  to authenticated
  using (owner_id = auth.uid());

revoke all on public.saved_places from public, anon, authenticated;
grant select, insert, update, delete on public.saved_places to authenticated;
grant all on public.saved_places to service_role;

-- ---------------------------------------------------------------------
-- 2. The quick places of a city
-- ---------------------------------------------------------------------
-- What the app looks up on the map when "Gară" or "Aeroport" is tapped,
-- by city. A text, not a point: the map confirms it like any address
-- the client types.
insert into public.platform_settings (key, value)
values (
  'quick_places',
  '{"Oradea": [{"key": "station", "query": "Gara Oradea"}, {"key": "airport", "query": "Aeroportul Oradea"}]}'::jsonb
)
on conflict (key) do nothing;
