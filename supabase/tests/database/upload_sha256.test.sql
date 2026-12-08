-- SHA-256 of each upload on versions (#170). Run: npm run db:test
-- The database, not just the app, keeps the stored form to 64 lowercase hex characters, and the hash can't be
-- changed after upload (written once at insert, like the peaks: versions has no UPDATE policy).
begin;
create extension if not exists pgtap with schema extensions;
select plan(14);
\ir helpers/app_reserves_storage.psql

select public.invite_user('alice@example.test');
insert into auth.users (id, email, aud, role, is_anonymous) values
  ('a1111111-1111-1111-1111-111111111111', 'alice@example.test', 'authenticated', 'authenticated', false);
insert into public.projects (id, workspace_id, created_by, title)
  select '5a000000-0000-0000-0000-00000000000a', workspace_id, user_id, 'Alice Track'
  from public.workspace_members where user_id = 'a1111111-1111-1111-1111-111111111111';
insert into public.tracks (id, workspace_id, created_by, title, project_id)
  select id, workspace_id, created_by, title, id from public.projects where id = '5a000000-0000-0000-0000-00000000000a';

create function pg_temp.login_as(uid uuid) returns void language sql as $$
  select set_config('role', 'authenticated', true),
         set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
$$;
-- The number is the track's next one (#138: any other is refused with 23505 before CHECKs run); `n` only names
-- the key. A refused insert rolls the counter back, so the accepted ones are numbered 1, 2, 3… in order.
create function pg_temp.add_version(n int, h text) returns void language sql as $$
  insert into public.versions (track_id, version_number, object_key, original_filename, name, mime_type, size_bytes, sha256)
  values ('5a000000-0000-0000-0000-00000000000a',
          (select s.next_version_number from public.tracks s where s.id = '5a000000-0000-0000-0000-00000000000a'), 'k/a-v' || n || '.wav', 'a.wav', 'a', 'audio/wav', 10, h);
$$;

select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select lives_ok($$ select pg_temp.add_version(1, 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad') $$,
  'a member can store a lowercase hex SHA-256 with a new version');
select lives_ok($$ select pg_temp.add_version(2, null) $$, 'the hash is optional (versions uploaded before #170)');
select is((select sha256 from public.versions where version_number = 1),
  'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad', 'the member reads the stored hash back');

select throws_ok($$ select pg_temp.add_version(10, 'BA7816BF8F01CFEA414140DE5DAE2223B00361A396177A9CB410FF61F20015AD') $$,
  '23514', null, 'uppercase hex is rejected');
select throws_ok($$ select pg_temp.add_version(11, repeat('0', 63)) $$, '23514', null, '63 characters are rejected');
select throws_ok($$ select pg_temp.add_version(12, repeat('0', 65)) $$, '23514', null, '65 characters are rejected');
select throws_ok($$ select pg_temp.add_version(13, repeat('g', 64)) $$, '23514', null, 'non-hex characters are rejected');
select throws_ok($$ select pg_temp.add_version(14, repeat('0', 64) || E'\n') $$, '23514', null,
  'a trailing newline is rejected');
select throws_ok($$ select pg_temp.add_version(15, ' ' || repeat('0', 63)) $$, '23514', null, 'a leading space is rejected');
select throws_ok($$ select pg_temp.add_version(16, '') $$, '23514', null, 'an empty string is rejected');

-- Written once: a member has no update grant on sha256 (only the name, #131), so a hash can't be swapped after approval.
select throws_ok($$ update public.versions set sha256 = repeat('0', 64) where version_number = 1 $$,
  '42501', null, 'a member cannot change a stored hash');
select is((select sha256 from public.versions where version_number = 1),
  'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad', '…and it is unchanged');
select throws_ok($$ update public.versions set sha256 = repeat('0', 64) where version_number = 2 $$,
  '42501', null, 'nor fill in a missing one later');
select is((select sha256 from public.versions where version_number = 2), null, '…and it is still empty');

select * from finish();
rollback;
