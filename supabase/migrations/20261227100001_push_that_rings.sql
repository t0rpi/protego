-- A push that rings (2026-12-27)
--
-- What the server sent to a phone was a title, a text and the data, and
-- nothing else. On Android that is delivered at "normal" priority (it
-- can wait while the phone sleeps), with no sound asked for, on
-- whatever channel the phone falls back to. A mission offer has a time
-- limit: it has to wake the phone and ring.
--
-- From now on every push asks for sound, for high priority, and names
-- the app's own channel, "protego" (apps/mobile/lib/push.ts makes it on
-- the phone before it asks for permission, so every phone that has a
-- push token has the channel; the same name is in app.json).
--
-- Nothing else changes: who is notified, when, the words, the log.

-- ---------------------------------------------------------------------
-- 1. What one push looks like, in one place
-- ---------------------------------------------------------------------
-- Its own small function so that its content can be tested without a
-- network. It only builds the message; it sends nothing and reads
-- nothing. Not callable from outside: only notify_event() uses it.
create or replace function public.push_message(
  p_token text,
  p_title text,
  p_body text,
  p_data jsonb default null
) returns jsonb
language sql
immutable
set search_path = public
as $$
  select jsonb_build_object(
    'to', p_token,
    'title', p_title,
    'body', p_body,
    'data', coalesce(p_data, '{}'::jsonb),
    'sound', 'default',
    'priority', 'high',
    'channelId', 'protego'
  );
$$;

revoke all on function public.push_message(text, text, text, jsonb) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 2. notify_event() sends that message
-- ---------------------------------------------------------------------
-- Same function as in 20261205150001, one call changed.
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

  v_body := case p_event
    when 'offer_received' then 'Ai o ofertă nouă de misiune. Deschide aplicația ca să o accepți sau să o refuzi.'
    when 'mission_confirmed' then 'Misiunea ta a fost confirmată.'
    when 'agent_arrived' then 'Agentul tău a ajuns la locul de preluare.'
    when 'mission_completed' then 'Misiunea s-a încheiat. Mulțumim!'
    when 'sos_acknowledged' then 'Alerta ta SOS a fost preluată de dispecerat.'
    else p_event::text
  end;

  if coalesce(v_prefs.push_enabled, true) then
    for v_token in select expo_push_token from public.push_tokens where user_id = p_user_id loop
      v_status := 'stub_logged';
      begin
        perform net.http_post(
          url := 'https://exp.host/--/api/v2/push/send',
          body := public.push_message(v_token.expo_push_token, v_title, v_body, p_payload)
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
