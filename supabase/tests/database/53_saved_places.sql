-- A client's saved places and the city's quick places: migration
-- 20261222110001_saved_places.sql.
begin;

select plan(15);

select tests.create_test_user('alice-sp') as alice_id \gset
select tests.create_test_user('zoe-sp') as zoe_id \gset
select tests.create_test_user('bob-sp') as bob_id \gset
select tests.create_test_user('dana-sp') as dana_id \gset

update public.profiles set role = 'dispatcher' where id = :'dana_id'::uuid;
update public.profiles set role = 'agent' where id = :'bob_id'::uuid;

select has_table('public', 'saved_places', 'saved places have a table');
select ok(not has_table_privilege('anon', 'public.saved_places', 'select'), 'nobody reads saved places without an account');
select is(
  (select jsonb_array_length(value -> 'Oradea') from public.platform_settings where key = 'quick_places'), 2,
  'Oradea has its two quick places'
);

-- 4-5: the client saves home and work; the owner is put by the database
select tests.authenticate_as(:'alice_id'::uuid);
select lives_ok(
  $$insert into public.saved_places (kind, address, place_id, lat, lng, precision)
    values ('home', 'Strada Republicii 10, Oradea, România', 'p-home', 47.06, 21.93, 'exact')$$,
  'a client saves their home'
);
select lives_ok(
  $$insert into public.saved_places (kind, address, place_id, precision)
    values ('work', 'Piața Unirii 1, Oradea, România', 'p-work', 'street')$$,
  'a client saves their work, with no point'
);
select is(
  (select owner_id from public.saved_places where kind = 'home'), :'alice_id'::uuid,
  'the place belongs to who saved it'
);

-- 7: one of each
select throws_ok(
  $$insert into public.saved_places (kind, address, place_id, precision)
    values ('home', 'Strada Primăriei 2, Oradea, România', 'p-home-2', 'exact')$$,
  '23505', null, 'a second home is refused'
);

-- 8-9: only home and work, and only what the booking can use
select throws_ok(
  $$insert into public.saved_places (kind, address, place_id, precision) values ('gym', 'Strada Sportului 1, Oradea', 'p-gym', 'exact')$$,
  '23514', null, 'another kind of place is refused'
);
select throws_ok(
  $$insert into public.saved_places (kind, address, place_id, precision) values ('work', 'Oradea, România', 'p-town', 'area')$$,
  '23514', null, 'a whole town cannot be saved'
);

-- 10: a place cannot be saved for someone else
select throws_ok(
  format($$insert into public.saved_places (owner_id, kind, address, place_id, precision)
           values (%L, 'home', 'Strada Republicii 10, Oradea, România', 'p-home', 'exact')$$, :'zoe_id'::text),
  '42501', null, 'a client cannot save a place for another account'
);

-- 11-13: nobody else reads them
select tests.authenticate_as(:'zoe_id'::uuid);
select is((select count(*)::integer from public.saved_places), 0, 'another client reads none of them');
select tests.authenticate_as(:'bob_id'::uuid);
select is((select count(*)::integer from public.saved_places), 0, 'an agent reads none of them');
select tests.authenticate_as(:'dana_id'::uuid);
select is((select count(*)::integer from public.saved_places), 0, 'dispatch reads none of them');

-- 14-15: the owner changes and deletes their own
select tests.authenticate_as(:'alice_id'::uuid);
update public.saved_places set address = 'Strada Republicii 12, Oradea, România', place_id = 'p-home-12' where kind = 'home';
select is(
  (select address from public.saved_places where kind = 'home'), 'Strada Republicii 12, Oradea, România',
  'the owner replaces their saved home'
);
delete from public.saved_places where kind = 'work';
select is((select count(*)::integer from public.saved_places), 1, 'the owner deletes a saved place');

select * from finish();
rollback;
