-- The steps between the three services (price audit P13; the founder's
-- yes on 2026-12-22).
--
-- What was wrong: the same thing had two prices (two hours with one
-- agent: Escort 396, Dedicated agent 338.80), and short time was sold
-- below the price of an agent's hour in three places (a 30-minute
-- Escort, and at Protect Ride the waiting and "the agent comes in with
-- you" at 2 lei a minute, up to 600 minutes).
--
-- The rule: an agent's hour is cheaper the more of it is booked, and
-- under an hour only Protect Ride is sold. Its options that buy time
-- have a ceiling, and Escort has a longest booking, after which the
-- client is sent to Dedicated agent.
--
-- This migration only makes the three limits possible and has the
-- server hold them. It sets no value: null means "no limit", so nothing
-- changes until a value is written in pricing_config (the pilot's are
-- written on the test project by hand, with the founder's yes, like
-- every other pilot figure).

alter table public.pricing_config
  add column if not exists wait_max_minutes integer
    check (wait_max_minutes is null or wait_max_minutes > 0),
  add column if not exists accompany_inside_max_minutes integer
    check (accompany_inside_max_minutes is null or accompany_inside_max_minutes > 0),
  add column if not exists max_booking_hours numeric(4, 2)
    check (max_booking_hours is null or max_booking_hours > 0);

comment on column public.pricing_config.wait_max_minutes is
  'Protect Ride: the longest wait at the destination that can be booked as an option. Null = no limit. Longer than this is an Escort or a Dedicated agent.';
comment on column public.pricing_config.accompany_inside_max_minutes is
  'Protect Ride: the longest "the agent comes in with you" that can be booked as an option. Null = no limit.';
comment on column public.pricing_config.max_booking_hours is
  'The longest booking of this service. Null = no limit. For Escort: past it the client books a Dedicated agent, whose hour is cheaper.';

-- The limits are checked where the party size and the number of agents
-- already are: when the client asks for the price (draft -> quoted). A
-- dispatcher or an admin is not held by them, as before.
create or replace function public.enforce_mission_booking_limits()
returns trigger
language plpgsql
as $$
declare
  v_max_party smallint;
  v_max_agents smallint;
  v_wait_max integer;
  v_accompany_max integer;
  v_max_hours numeric;
begin
  if public.current_user_role() in ('dispatcher', 'admin') then
    return NEW;
  end if;

  if NEW.protected_person_id is not null
     and (TG_OP = 'INSERT' or NEW.protected_person_id is distinct from OLD.protected_person_id)
  then
    if not exists (
      select 1 from public.protected_persons pp
      where pp.id = NEW.protected_person_id and pp.owner_id = NEW.client_id
    ) then
      raise exception 'the protected person must be one saved by the mission''s own client';
    end if;
  end if;

  if TG_OP = 'UPDATE' and OLD.status = 'draft' and NEW.status = 'quoted' then
    select pc.max_party_size, pc.max_agent_count,
           pc.wait_max_minutes, pc.accompany_inside_max_minutes, pc.max_booking_hours
      into v_max_party, v_max_agents, v_wait_max, v_accompany_max, v_max_hours
    from public.pricing_config pc
    where pc.service_id = NEW.service_id and pc.city = NEW.city;

    if found then
      if NEW.party_size > v_max_party then
        raise exception 'this service protects at most % people per mission in % (party_size=%)',
          v_max_party, NEW.city, NEW.party_size;
      end if;
      if NEW.agent_count > v_max_agents then
        raise exception 'at most % agents can be booked for this service in % (agent_count=%)',
          v_max_agents, NEW.city, NEW.agent_count;
      end if;
      if v_wait_max is not null and coalesce(NEW.wait_at_destination_minutes, 0) > v_wait_max then
        raise exception 'option_too_long: waiting at the destination can be booked for at most % minutes (asked for %)',
          v_wait_max, NEW.wait_at_destination_minutes
          using errcode = 'PT010';
      end if;
      if v_accompany_max is not null and coalesce(NEW.accompany_inside_minutes, 0) > v_accompany_max then
        raise exception 'option_too_long: the agent comes in with the client for at most % minutes (asked for %)',
          v_accompany_max, NEW.accompany_inside_minutes
          using errcode = 'PT010';
      end if;
      if v_max_hours is not null and coalesce(NEW.duration_hours, 0) > v_max_hours then
        raise exception 'booking_too_long: this service is booked for at most % hours (asked for %)',
          v_max_hours, NEW.duration_hours
          using errcode = 'PT011';
      end if;
    end if;
  end if;

  return NEW;
end;
$$;
