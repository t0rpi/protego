-- A notification that opens its screen (2026-12-28)
--
-- What a push carried with it (its "data") was whatever the caller of
-- notify_event() passed along: an offer's id for a new offer, nothing
-- at all for "mission confirmed", "the agent has arrived", "mission
-- completed" and "SOS taken over", and - for a changed destination -
-- the new address itself. So a tap could open the offer and nothing
-- else, and an address travelled through the push services where an id
-- would have done.
--
-- From now on every push carries the same three things and only them:
-- which event it is, which mission, and (for an offer) which offer.
-- The app opens the right screen from those and reads the rest from
-- the server, as the signed-in person. Never a name, never an address.
--
-- The words of two events were the event's own technical name
-- ("destination_changed", "wwm_check_in_overdue"), shown to a person
-- as the text of the notification. They get words.
--
-- Nothing else changes: who is notified, when, sound and priority, and
-- the log (which keeps what it kept).

-- ---------------------------------------------------------------------
-- 1. What a push carries with it
-- ---------------------------------------------------------------------
-- It only builds the data; it sends nothing and reads nothing. Not
-- callable from outside: only notify_event() uses it. "stable", not
-- "immutable", because it writes an enum's label as text.
create or replace function public.push_data(
  p_event public.notification_event,
  p_mission_id uuid,
  p_payload jsonb default null
) returns jsonb
language sql
stable
set search_path = public
as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'event', p_event::text,
    'mission_id', p_mission_id,
    'offer_id', p_payload ->> 'offer_id'
  ));
$$;

revoke all on function public.push_data(public.notification_event, uuid, jsonb) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 2. The words of a notification, in one place
-- ---------------------------------------------------------------------
-- The same words as before for the five events that had them. Its own
-- function so that the words can be tested.
create or replace function public.notification_text(p_event public.notification_event)
returns text
language sql
stable
set search_path = public
as $$
  select case p_event
    when 'offer_received' then 'Ai o ofertă nouă de misiune. Deschide aplicația ca să o accepți sau să o refuzi.'
    when 'mission_confirmed' then 'Misiunea ta a fost confirmată.'
    when 'agent_arrived' then 'Agentul tău a ajuns la locul de preluare.'
    when 'mission_completed' then 'Misiunea s-a încheiat. Mulțumim!'
    when 'sos_acknowledged' then 'Alerta ta SOS a fost preluată de dispecerat.'
    when 'destination_changed' then 'Destinația misiunii a fost schimbată. Deschide aplicația ca să vezi noua adresă.'
    else 'Ai o notificare nouă de la PROTEGO. Deschide aplicația.'
  end;
$$;

revoke all on function public.notification_text(public.notification_event) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 3. notify_event() uses both
-- ---------------------------------------------------------------------
-- Same function as in 20261227100001; the words come from
-- notification_text() and the push's data from push_data().
create or replace function public.notify_event(
  p_user_id uuid,
  p_event public.notification_event,
  p_mission_id uuid default null,
  p_payload jsonb default null
) returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_prefs public.notification_preferences%rowtype;
  v_token record;
  v_status text;
  v_title text := 'PROTEGO';
  v_body text;
begin
  select * into v_prefs from public.notification_preferences where user_id = p_user_id;

  v_body := public.notification_text(p_event);

  if coalesce(v_prefs.push_enabled, true) then
    for v_token in select expo_push_token from public.push_tokens where user_id = p_user_id loop
      v_status := 'stub_logged';
      begin
        perform net.http_post(
          url := 'https://exp.host/--/api/v2/push/send',
          body := public.push_message(
            v_token.expo_push_token,
            v_title,
            v_body,
            public.push_data(p_event, p_mission_id, p_payload)
          )
        );
        v_status := 'attempted';
      exception when others then
        -- Best-effort only — a missing/unreachable pg_net egress in
        -- this environment must never block the notification_log
        -- record from being written (that record is the real,
        -- pgTAP-tested contract; the HTTP call is not).
        v_status := 'stub_logged';
      end;

      insert into public.notification_log (user_id, event, channel, mission_id, payload, provider_status)
      values (p_user_id, p_event, 'push', p_mission_id, p_payload, v_status);
    end loop;
  end if;

  if coalesce(v_prefs.sms_enabled, true) then
    insert into public.notification_log (user_id, event, channel, mission_id, payload, provider_status)
    values (p_user_id, p_event, 'sms', p_mission_id, p_payload, 'stub_logged');
  end if;
end;
$$;
