begin;

select plan(19);

-- What a push carries with it, and its words (20261228100001_notification_opens_its_screen.sql).

select is(
  public.push_data('offer_received', '11111111-1111-4111-8111-111111111111', '{"offer_id":"22222222-2222-4222-8222-222222222222"}'::jsonb),
  jsonb_build_object(
    'event', 'offer_received',
    'mission_id', '11111111-1111-4111-8111-111111111111',
    'offer_id', '22222222-2222-4222-8222-222222222222'
  ),
  'an offer''s push says which event, which mission and which offer'
);

select is(
  public.push_data('agent_arrived', '11111111-1111-4111-8111-111111111111', null),
  jsonb_build_object('event', 'agent_arrived', 'mission_id', '11111111-1111-4111-8111-111111111111'),
  'a push that had nothing with it now says which event and which mission'
);

select is(
  public.push_data('sos_acknowledged', null, null),
  jsonb_build_object('event', 'sos_acknowledged'),
  'an alert outside a mission says only which event'
);

select is(
  public.push_data(
    'destination_changed',
    '11111111-1111-4111-8111-111111111111',
    '{"mission_id":"11111111-1111-4111-8111-111111111111","destination_address":"Strada Exemplu 1, Oradea"}'::jsonb
  ),
  jsonb_build_object('event', 'destination_changed', 'mission_id', '11111111-1111-4111-8111-111111111111'),
  'a changed destination travels as the mission''s id: the address is not in the push'
);

select is(
  (select array_agg(key order by key)
     from jsonb_object_keys(public.push_data(
       'offer_received',
       '11111111-1111-4111-8111-111111111111',
       '{"offer_id":"22222222-2222-4222-8222-222222222222","client_name":"X","pickup_address":"Y","amount":100}'::jsonb
     )) as key),
  array['event', 'mission_id', 'offer_id'],
  'whatever else a caller passes along stays out of the push'
);

select ok(
  not has_function_privilege('anon', 'public.push_data(public.notification_event, uuid, jsonb)', 'execute'),
  'a visitor who is not signed in cannot call push_data'
);
select ok(
  not has_function_privilege('authenticated', 'public.push_data(public.notification_event, uuid, jsonb)', 'execute'),
  'a signed-in person cannot call it either'
);

-- The words.
select is(
  public.notification_text('offer_received'),
  'Ai o ofertă nouă de misiune. Deschide aplicația ca să o accepți sau să o refuzi.',
  'the offer''s words are the ones it had'
);
select is(public.notification_text('mission_confirmed'), 'Misiunea ta a fost confirmată.', 'so are the confirmation''s');
select is(public.notification_text('agent_arrived'), 'Agentul tău a ajuns la locul de preluare.', 'the arrival''s');
select is(public.notification_text('mission_completed'), 'Misiunea s-a încheiat. Mulțumim!', 'the end''s');
select is(public.notification_text('sos_acknowledged'), 'Alerta ta SOS a fost preluată de dispecerat.', 'and the alert''s');
select is(
  public.notification_text('destination_changed'),
  'Destinația misiunii a fost schimbată. Deschide aplicația ca să vezi noua adresă.',
  'a changed destination has words of its own, without the address'
);
select is(
  (select count(*)::int
     from unnest(enum_range(null::public.notification_event)) as e
    where public.notification_text(e) = e::text
       or public.notification_text(e) !~ ' '),
  0,
  'no event is shown to a person by its technical name'
);
select ok(
  not has_function_privilege('authenticated', 'public.notification_text(public.notification_event)', 'execute')
  and not has_function_privilege('anon', 'public.notification_text(public.notification_event)', 'execute'),
  'the words are not callable from outside'
);

-- notify_event() uses both, is as closed as it was, and still writes its log as before.
select ok(
  pg_get_functiondef('public.notify_event(uuid, public.notification_event, uuid, jsonb)'::regprocedure) like '%public.push_data(p_event, p_mission_id, p_payload)%'
  and pg_get_functiondef('public.notify_event(uuid, public.notification_event, uuid, jsonb)'::regprocedure) like '%public.notification_text(p_event)%',
  'notify_event builds the push''s data and words with them'
);
select ok(
  not has_function_privilege('anon', 'public.notify_event(uuid, public.notification_event, uuid, jsonb)', 'execute'),
  'notify_event is still closed to a visitor who is not signed in'
);

select tests.create_test_user('push-opens-agent') as agent_id \gset
insert into public.push_tokens (user_id, expo_push_token) values (:'agent_id'::uuid, 'ExponentPushToken[opens]');
select lives_ok(
  format(
    'select public.notify_event(%L::uuid, %L::public.notification_event, null, %L::jsonb)',
    :'agent_id', 'destination_changed', '{"destination_address":"Strada Exemplu 1, Oradea"}'
  ),
  'notify_event still runs for a person with a push token'
);
select is(
  (select payload ->> 'destination_address' from public.notification_log
    where user_id = :'agent_id'::uuid and event = 'destination_changed' and channel = 'push'),
  'Strada Exemplu 1, Oradea',
  'and the log keeps what it kept'
);

select * from finish();
rollback;
