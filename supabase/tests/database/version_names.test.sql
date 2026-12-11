-- Version names (#131, ADR 0016). Run: npm run db:test
-- An insert keeps the name it sends and is refused without one (#375 dropped the naming trigger); a member renames a
-- version; an empty or over-long name is refused; a member can update no other column (the table-wide
-- update grant is revoked); a project guest, another studio and anon rename nothing.
begin;
create extension if not exists pgtap with schema extensions;
select plan(22);
\ir helpers/app_reserves_storage.psql

select public.invite_user('alice@example.test'), public.invite_user('bob@example.test');
insert into auth.users (id, email, aud, role, is_anonymous) values
  ('a1111111-1111-1111-1111-111111111111', 'alice@example.test', 'authenticated', 'authenticated', false),
  ('b2222222-2222-2222-2222-222222222222', 'bob@example.test',   'authenticated', 'authenticated', false),
  ('c3333333-3333-3333-3333-333333333333', null,                 'authenticated', 'authenticated', true);
insert into public.projects (id, workspace_id, created_by, title)
  select '8a000000-0000-0000-0000-00000000000a', workspace_id, user_id, 'Alice Project'
  from public.workspace_members where user_id = 'a1111111-1111-1111-1111-111111111111';
insert into public.tracks (id, workspace_id, created_by, title, project_id)
  select '8a000000-0000-0000-0000-0000000000a1'::uuid, workspace_id, created_by, 'S', id
  from public.projects where id = '8a000000-0000-0000-0000-00000000000a';
insert into public.share_links (project_id, token, created_by) values
  ('8a000000-0000-0000-0000-00000000000a', 'tok-vnames-xxxxxxxxxxxxxxxxxxxxxxxxxxxx', 'a1111111-1111-1111-1111-111111111111');

create function pg_temp.login_as(uid uuid) returns void language sql as $$
  select set_config('role', 'authenticated', true),
         set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
$$;
-- Version n with a fixed id, a file name and a name (as whoever is logged in).
create function pg_temp.add_version(id uuid, n int, filename text, name text) returns void language sql as $$
  insert into public.versions (id, track_id, version_number, object_key, original_filename, name, mime_type, size_bytes)
  values (id, '8a000000-0000-0000-0000-0000000000a1', n,
          'k/8a/v' || n || '-' || gen_random_uuid() || '.wav', filename, name, 'audio/wav', 10);
$$;
-- Read past RLS (as the test runner): a refused or filtered update alone proves nothing.
create function pg_temp.name_of(vid uuid) returns text language sql security definer as $$
  select name from public.versions where id = vid;
$$;

-- ---------- The name sent at upload (the app names it from the file: versionNameFromFile, unit-tested) ----------
-- #375 dropped the trigger that named a version inserted without one: the database stores the name it is sent, and the
-- CHECK refuses a missing, blank or untrimmed one, as it does on rename.
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select lives_ok($$ select pg_temp.add_version('8a000000-0000-0000-0000-0000000000b1', 1, 'Track A mix 3.wav', 'Track A mix 3') $$,
  'a member adds a version with a name');
select is(pg_temp.name_of('8a000000-0000-0000-0000-0000000000b1'), 'Track A mix 3', 'the name sent at insert is kept');
select throws_ok($$ insert into public.versions (track_id, version_number, object_key, original_filename, mime_type, size_bytes)
                   values ('8a000000-0000-0000-0000-0000000000a1', 2, 'k/8a/v2-x.wav', 'take2.wav', 'audio/wav', 10) $$,
  '23514', null, 'an insert without a name is refused (no trigger names it any more)');
select throws_ok($$ select pg_temp.add_version('8a000000-0000-0000-0000-0000000000b2', 2, 'take2.wav', '   ') $$,
  '23514', null, 'an insert with a blank name is refused');
select throws_ok($$ select pg_temp.add_version('8a000000-0000-0000-0000-0000000000b2', 2, 'take2.wav', E'\u00a0take2\t') $$,
  '23514', null, 'an insert with an untrimmed name is refused');
reset role;

-- ---------- A member renames ----------
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select lives_ok($$ update public.versions set name = 'Vocal up 1 dB' where id = '8a000000-0000-0000-0000-0000000000b1' $$,
  'a member renames a version');
select is(pg_temp.name_of('8a000000-0000-0000-0000-0000000000b1'), 'Vocal up 1 dB', 'the new name is saved');
select throws_ok($$ update public.versions set name = '   ' where id = '8a000000-0000-0000-0000-0000000000b1' $$,
  '23514', null, 'an empty name is refused');
select throws_ok($$ update public.versions set name = repeat('y', 201) where id = '8a000000-0000-0000-0000-0000000000b1' $$,
  '23514', null, 'a name over 200 characters is refused');
select throws_ok($$ update public.versions set name = E'\t\n' where id = '8a000000-0000-0000-0000-0000000000b1' $$,
  '23514', null, 'a name of tabs and newlines is refused');
select throws_ok($$ update public.versions set name = E'\u00a0\u2003\ufeff' where id = '8a000000-0000-0000-0000-0000000000b1' $$,
  '23514', null, 'a name of Unicode spaces is refused');
select throws_ok($$ update public.versions set name = 'Mix' || repeat(' ', 500) where id = '8a000000-0000-0000-0000-0000000000b1' $$,
  '23514', null, 'a padded name is refused (only trimmed names are stored)');
select throws_ok($$ update public.versions set name = E'\u00a0Mix' where id = '8a000000-0000-0000-0000-0000000000b1' $$,
  '23514', null, 'leading Unicode whitespace is refused');

-- ---------- …and nothing else (the table-wide update grant is gone) ----------
select throws_ok($$ update public.versions set sha256 = repeat('a', 64) where id = '8a000000-0000-0000-0000-0000000000b1' $$,
  '42501', null, 'a member cannot write sha256');
select throws_ok($$ update public.versions set object_key = 'elsewhere' where id = '8a000000-0000-0000-0000-0000000000b1' $$,
  '42501', null, 'a member cannot write object_key');
select throws_ok($$ update public.versions set version_number = 9, position = 9 where id = '8a000000-0000-0000-0000-0000000000b1' $$,
  '42501', null, 'a member cannot write version_number or position');
select throws_ok($$ update public.versions set original_filename = 'x.wav' where id = '8a000000-0000-0000-0000-0000000000b1' $$,
  '42501', null, 'a member cannot write original_filename');

-- ---------- Nobody else renames ----------
select pg_temp.login_as('b2222222-2222-2222-2222-222222222222');
update public.versions set name = 'Bob was here' where id = '8a000000-0000-0000-0000-0000000000b1';
select is(pg_temp.name_of('8a000000-0000-0000-0000-0000000000b1'), 'Vocal up 1 dB', 'another studio renames nothing');

select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select is((public.redeem_share_link('tok-vnames-xxxxxxxxxxxxxxxxxxxxxxxxxxxx') ->> 'project_id')::uuid, '8a000000-0000-0000-0000-00000000000a'::uuid,
  'the guest redeems the project link');
update public.versions set name = 'Client was here' where id = '8a000000-0000-0000-0000-0000000000b1';
select is(pg_temp.name_of('8a000000-0000-0000-0000-0000000000b1'), 'Vocal up 1 dB', 'a project guest renames nothing');

reset role;
set local role anon;
select throws_ok($$ update public.versions set name = 'Anon' where id = '8a000000-0000-0000-0000-0000000000b1' $$,
  '42501', null, 'anon cannot update versions');
reset role;
select is(pg_temp.name_of('8a000000-0000-0000-0000-0000000000b1'), 'Vocal up 1 dB', 'the refused updates changed nothing');

select * from finish();
rollback;
