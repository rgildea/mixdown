-- Engineer profiles (ADR 0011, #70). Run: npm run db:test
begin;
create extension if not exists pgtap with schema extensions;
select plan(14);

-- Fixtures: engineers Alice and Bob, anonymous client Carol.
select public.invite_user('alice@example.test'), public.invite_user('bob@example.test');
insert into auth.users (id, email, aud, role, is_anonymous) values
  ('a1111111-1111-1111-1111-111111111111', 'alice@example.test', 'authenticated', 'authenticated', false),
  ('b2222222-2222-2222-2222-222222222222', 'bob@example.test',   'authenticated', 'authenticated', false),
  ('c3333333-3333-3333-3333-333333333333', null,                 'authenticated', 'authenticated', true);
insert into public.profiles (user_id, display_name) values ('b2222222-2222-2222-2222-222222222222', 'B.B.');

create function pg_temp.login_as(uid uuid) returns void language sql as $$
  select set_config('role', 'authenticated', true),
         set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
$$;

-- ---------- An engineer creates, reads and renames their own profile ----------
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select is((select count(*)::int from public.profiles), 0, 'an engineer cannot see another engineer''s profile');
select lives_ok($$ insert into public.profiles (display_name) values ('A.A.') returning user_id $$,
  'an engineer can create their profile (insert ... returning)');
select is((select user_id from public.profiles), 'a1111111-1111-1111-1111-111111111111'::uuid, 'the profile is the caller''s');
select lives_ok($$ update public.profiles set display_name = 'A.R.' $$, 'an engineer can rename themselves');
select is((select display_name from public.profiles), 'A.R.', '…and the new name is saved');
select throws_ok($$ insert into public.profiles (display_name) values ('again') $$, '23505', null,
  'one profile per engineer');

-- ---------- Nobody writes someone else's profile or the protected columns ----------
select throws_ok($$ insert into public.profiles (user_id, display_name) values ('b2222222-2222-2222-2222-222222222222', 'spoof') $$,
  '42501', null, 'an engineer cannot create a profile for someone else (column not writable)');
select throws_ok($$ update public.profiles set user_id = 'b2222222-2222-2222-2222-222222222222' $$,
  '42501', null, 'an engineer cannot move their profile to someone else');
update public.profiles set display_name = 'hijack' where user_id = 'b2222222-2222-2222-2222-222222222222';
select throws_ok($$ delete from public.profiles $$, '42501', null, 'profiles cannot be deleted');
select throws_ok($$ update public.profiles set display_name = '  ' $$, '23514', null, 'an empty name is refused');
select throws_ok($$ update public.profiles set display_name = repeat('x', 81) $$, '23514', null, 'a name over 80 characters is refused');

-- ---------- Anonymous clients can't have a profile; signed-out callers can't touch the table ----------
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select throws_ok($$ insert into public.profiles (display_name) values ('C') $$, '42501', null,
  'an anonymous client cannot create a profile');

reset role;
select is((select display_name from public.profiles where user_id = 'b2222222-2222-2222-2222-222222222222'), 'B.B.',
  'another engineer''s update did not touch Bob''s profile');
set local role anon;
select throws_ok($$ select count(*) from public.profiles $$, '42501', null, 'signed-out callers cannot read profiles');

select * from finish();
rollback;
