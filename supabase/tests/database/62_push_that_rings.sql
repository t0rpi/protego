begin;

select plan(12);

-- What one push carries (20261227100001_push_that_rings.sql).

select is(
  public.push_message('ExponentPushToken[x]', 'PROTEGO', 'Ai o ofertă nouă de misiune.', '{"offer_id":"o-1"}'::jsonb),
  jsonb_build_object(
    'to', 'ExponentPushToken[x]',
    'title', 'PROTEGO',
    'body', 'Ai o ofertă nouă de misiune.',
    'data', jsonb_build_object('offer_id', 'o-1'),
    'sound', 'default',
    'priority', 'high',
    'channelId', 'protego'
  ),
  'a push carries the token, the words, the data, and asks for sound, high priority and the app''s channel'
);

select is(
  public.push_message('t', 'PROTEGO', 'text', null) -> 'data',
  '{}'::jsonb,
  'with no data the message still carries an empty data object'
);

select is(public.push_message('t', 'a', 'b') ->> 'sound', 'default', 'sound is asked for when data is left out too');
select is(public.push_message('t', 'a', 'b') ->> 'priority', 'high', 'priority is high');
select is(public.push_message('t', 'a', 'b') ->> 'channelId', 'protego', 'the channel is the one the app makes on the phone');

select is(
  (select array_agg(key order by key) from jsonb_object_keys(public.push_message('t', 'a', 'b', '{}'::jsonb)) as key),
  array['body', 'channelId', 'data', 'priority', 'sound', 'title', 'to'],
  'and nothing else is in the message'
);

-- It only builds the message, and only notify_event() uses it.
select is(
  (select provolatile::text from pg_proc where oid = 'public.push_message(text, text, text, jsonb)'::regprocedure),
  'i',
  'it reads nothing and writes nothing'
);
select ok(
  not has_function_privilege('anon', 'public.push_message(text, text, text, jsonb)', 'execute'),
  'a visitor who is not signed in cannot call it'
);
select ok(
  not has_function_privilege('authenticated', 'public.push_message(text, text, text, jsonb)', 'execute'),
  'a signed-in person cannot call it either'
);

-- notify_event() itself: who may call it did not change, and it still writes its log.
select ok(
  not has_function_privilege('anon', 'public.notify_event(uuid, public.notification_event, uuid, jsonb)', 'execute'),
  'notify_event is still closed to a visitor who is not signed in'
);

select tests.create_test_user('push-rings-agent') as agent_id \gset
insert into public.push_tokens (user_id, expo_push_token) values (:'agent_id'::uuid, 'ExponentPushToken[rings]');
select lives_ok(
  format('select public.notify_event(%L::uuid, %L::public.notification_event, null, %L::jsonb)', :'agent_id', 'offer_received', '{"offer_id":"o-9"}'),
  'notify_event still runs for a person with a push token'
);
select is(
  (select count(*)::int from public.notification_log where user_id = :'agent_id'::uuid and event = 'offer_received' and channel = 'push'),
  1,
  'and writes one push line in the log'
);

select * from finish();
rollback;
