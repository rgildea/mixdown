-- Our own limits on sign-in email (ADR 0035 points 9 to 12, #976). Run: npm run db:test
begin;
create extension if not exists pgtap with schema extensions;
select plan(21);

-- A known key for this test (the seed's local key is put back by the rollback), and nothing counted yet.
delete from vault.secrets where name = 'sign_in_email_key';
select vault.create_secret('test-key', 'sign_in_email_key');
delete from private.sign_in_emails;

-- Alice and Bob: invited engineers, each with a studio. Everyone else here is a client.
select public.invite_user('alice@example.test'), public.invite_user('bob@example.test');
insert into auth.users (id, email, aud, role, is_anonymous) values
  ('a1111111-1111-1111-1111-111111111111', 'alice@example.test', 'authenticated', 'authenticated', false),
  ('b2222222-2222-2222-2222-222222222222', 'bob@example.test',   'authenticated', 'authenticated', false),
  ('c3333333-3333-3333-3333-333333333333', null,                 'authenticated', 'authenticated', true);

create function pg_temp.ask(uid uuid, addr text) returns text language sql as $$
  select public.count_sign_in_email('test-key', uid, addr) $$;
create function pg_temp.alice() returns text language sql as $$
  select pg_temp.ask('a1111111-1111-1111-1111-111111111111', 'alice@example.test') $$;
create function pg_temp.bob() returns text language sql as $$
  select pg_temp.ask('b2222222-2222-2222-2222-222222222222', 'bob@example.test') $$;
-- `n` emails already sent `ago`, each to an address and account of its own.
create function pg_temp.sent(n int, is_engineer boolean, ago interval) returns void language sql as $$
  insert into private.sign_in_emails (engineer, recipient_email, user_id, sent_at)
  select is_engineer, 'other' || i || '-' || gen_random_uuid() || '@example.test', gen_random_uuid(), now() - ago
  from generate_series(1, n) i $$;
create function pg_temp.age(by_ interval) returns void language sql as $$
  update private.sign_in_emails set sent_at = sent_at - by_ $$;
create function pg_temp.reset() returns void language sql as $$ delete from private.sign_in_emails $$;

-- ---------- Nobody but our server ----------
set local role anon;
select is(public.count_sign_in_email('wrong-key', 'a1111111-1111-1111-1111-111111111111', 'alice@example.test'), null,
  'anon with a wrong key gets no answer');
select is(public.count_sign_in_email(null, 'a1111111-1111-1111-1111-111111111111', 'alice@example.test'), null,
  'anon without a key gets no answer');
select throws_ok('select * from private.sign_in_emails', '42501', null, 'anon can''t read who was emailed');
reset role;
select is((select count(*)::int from private.sign_in_emails), 0, 'calling it without the key uses up nothing');
select is(has_function_privilege('authenticated', 'public.count_sign_in_email(text, uuid, text)', 'execute'), false,
  'a signed-in user can''t call it');

-- ---------- One engineer: 5 an hour, 10 a day ----------
select is((select array_agg(pg_temp.alice()) from generate_series(1, 5)), array_fill('send'::text, array[5]),
  'an invited engineer gets 5 in an hour');
select is(pg_temp.alice(), 'address_limit', 'the 6th within the hour is refused');
select is(pg_temp.ask('a1111111-1111-1111-1111-111111111111', 'ALICE@example.test'), 'address_limit',
  'capitals don''t make another address');
select is((select count(*)::int from private.sign_in_emails), 5, 'a refused email isn''t counted');
select is(pg_temp.bob(), 'send', 'one engineer at the limit doesn''t stop another');
select pg_temp.age('61 minutes');
select is((select array_agg(pg_temp.alice()) from generate_series(1, 5)), array_fill('send'::text, array[5]),
  'an hour later there are 5 more');
select pg_temp.age('61 minutes');
select is(pg_temp.alice(), 'address_limit', 'the 11th within a day is refused');
select pg_temp.age('24 hours');
select is(pg_temp.alice(), 'send', 'a day later it starts again');
select is((select count(*)::int from private.sign_in_emails), 1, 'rows older than a day are deleted');

-- ---------- One client: 3 an hour, 5 a day, by address and by guest ----------
select pg_temp.reset();
select is((select array_agg(pg_temp.ask('c3333333-3333-3333-3333-333333333333', 'client' || i || '@example.test')) from generate_series(1, 4) i),
  array['send', 'send', 'send', 'address_limit'], 'one guest gets 3 in an hour, whatever addresses they type');
select is(pg_temp.ask(gen_random_uuid(), 'client1@example.test'), 'send', 'another guest may still ask for the same address');
select pg_temp.age('61 minutes');
select is((select array_agg(pg_temp.ask(gen_random_uuid(), 'client1@example.test')) from generate_series(1, 4)),
  array['send', 'send', 'send', 'address_limit'], 'one address gets 5 in a day, whoever asks');

-- ---------- Everyone together: engineers 35 a day, clients 15, kept apart ----------
select pg_temp.reset();
select pg_temp.sent(15, false, '5 hours');
select is(pg_temp.ask(gen_random_uuid(), 'late@example.test'), 'total_limit', 'the 16th client email of the day is refused');
select is(pg_temp.alice(), 'send', 'clients can''t use up the engineers'' share');
select pg_temp.sent(34, true, '5 hours');
select is(pg_temp.bob(), 'total_limit', 'the 36th engineer email of the day is refused');
delete from private.sign_in_emails where not engineer;
select is(pg_temp.ask(gen_random_uuid(), 'late@example.test'), 'send', 'engineers can''t use up the clients'' share');

select * from finish();
rollback;
