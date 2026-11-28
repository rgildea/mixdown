-- Version names (#131, ADR 0016). Run: npm run db:test
-- An insert gets its name from the file name (last extension stripped, trimmed, 200 characters, `v{n}` if empty); a
-- member renames a version; an empty or over-long name is refused; a member can update no other column (the table-wide
-- update grant is revoked); a project guest, another studio and anon rename nothing.
begin;
create extension if not exists pgtap with schema extensions;
select plan(24);

select public.invite_user('alice@example.test'), public.invite_user('bob@example.test');
insert into auth.users (id, email, aud, role, is_anonymous) values
  ('a1111111-1111-1111-1111-111111111111', 'alice@example.test', 'authenticated', 'authenticated', false),
  ('b2222222-2222-2222-2222-222222222222', 'bob@example.test',   'authenticated', 'authenticated', false),
  ('c3333333-3333-3333-3333-333333333333', null,                 'authenticated', 'authenticated', true);
insert into public.projects (id, workspace_id, created_by, title)
  select '8a000000-0000-0000-0000-00000000000a', workspace_id, user_id, 'Alice Project'
  from public.workspace_members where user_id = 'a1111111-1111-1111-1111-111111111111';
insert into public.songs (id, workspace_id, created_by, title, project_id)
  select '8a000000-0000-0000-0000-0000000000a1'::uuid, workspace_id, created_by, 'S', id
  from public.projects where id = '8a000000-0000-0000-0000-00000000000a';
insert into public.share_links (project_id, token, created_by) values
  ('8a000000-0000-0000-0000-00000000000a', 'tok-vnames-xxxxxxxxxxxxxxxxxxxxxxxxxxxx', 'a1111111-1111-1111-1111-111111111111');

create function pg_temp.login_as(uid uuid) returns void language sql as $$
  select set_config('role', 'authenticated', true),
         set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
$$;
-- Version n with a fixed id and a file name (as whoever is logged in); no name, so the insert trigger names it.
create function pg_temp.add_version(id uuid, n int, filename text) returns void language sql as $$
  insert into public.mix_versions (id, song_id, version_number, object_key, original_filename, mime_type, size_bytes)
  values (id, '8a000000-0000-0000-0000-0000000000a1', n,
          'k/8a/v' || n || '-' || gen_random_uuid() || '.wav', filename, 'audio/wav', 10);
$$;
-- Read past RLS (as the test runner): a refused or filtered update alone proves nothing.
create function pg_temp.name_of(vid uuid) returns text language sql security definer as $$
  select name from public.mix_versions where id = vid;
$$;

select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select pg_temp.add_version('8a000000-0000-0000-0000-0000000000b1', 1, 'Song A mix 3.wav');
select pg_temp.add_version('8a000000-0000-0000-0000-0000000000b2', 2, '  OVERPASS alt DRY (final).v2.wav ');
select pg_temp.add_version('8a000000-0000-0000-0000-0000000000b3', 3, '.wav');
select pg_temp.add_version('8a000000-0000-0000-0000-0000000000b4', 4, 'no extension');
select pg_temp.add_version('8a000000-0000-0000-0000-0000000000b5', 5, repeat('x', 250) || '.wav');
insert into public.mix_versions (id, song_id, version_number, object_key, original_filename, mime_type, size_bytes, name)
  values ('8a000000-0000-0000-0000-0000000000b6', '8a000000-0000-0000-0000-0000000000a1', 6,
          'k/8a/v6-' || gen_random_uuid() || '.wav', 'take6.wav', 'audio/wav', 10, 'Named at upload');
select pg_temp.add_version('8a000000-0000-0000-0000-0000000000b7', 7, E'\u00a0Night\u3000drive\u00a0\t.wav');
reset role;

-- ---------- The name from the file name ----------
select is(pg_temp.name_of('8a000000-0000-0000-0000-0000000000b1'), 'Song A mix 3', 'the extension is stripped');
select is(pg_temp.name_of('8a000000-0000-0000-0000-0000000000b2'), 'OVERPASS alt DRY (final).v2', 'only the last extension, trimmed');
select is(pg_temp.name_of('8a000000-0000-0000-0000-0000000000b3'), 'v3', 'only an extension: v{n}');
select is(pg_temp.name_of('8a000000-0000-0000-0000-0000000000b4'), 'no extension', 'no extension: the file name');
select is(char_length(pg_temp.name_of('8a000000-0000-0000-0000-0000000000b5')), 200, 'cut to 200 characters');
select is(pg_temp.name_of('8a000000-0000-0000-0000-0000000000b6'), 'Named at upload', 'a name sent at insert is kept');
select is(pg_temp.name_of('8a000000-0000-0000-0000-0000000000b7'), E'Night\u3000drive',
  'Unicode whitespace is trimmed from the ends as JavaScript''s trim() does, and kept inside');

-- ---------- A member renames ----------
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select lives_ok($$ update public.mix_versions set name = 'Vocal up 1 dB' where id = '8a000000-0000-0000-0000-0000000000b1' $$,
  'a member renames a version');
select is(pg_temp.name_of('8a000000-0000-0000-0000-0000000000b1'), 'Vocal up 1 dB', 'the new name is saved');
select throws_ok($$ update public.mix_versions set name = '   ' where id = '8a000000-0000-0000-0000-0000000000b1' $$,
  '23514', null, 'an empty name is refused');
select throws_ok($$ update public.mix_versions set name = repeat('y', 201) where id = '8a000000-0000-0000-0000-0000000000b1' $$,
  '23514', null, 'a name over 200 characters is refused');
select throws_ok($$ update public.mix_versions set name = E'\t\n' where id = '8a000000-0000-0000-0000-0000000000b1' $$,
  '23514', null, 'a name of tabs and newlines is refused');
select throws_ok($$ update public.mix_versions set name = E'\u00a0\u2003\ufeff' where id = '8a000000-0000-0000-0000-0000000000b1' $$,
  '23514', null, 'a name of Unicode spaces is refused');
select throws_ok($$ update public.mix_versions set name = 'Mix' || repeat(' ', 500) where id = '8a000000-0000-0000-0000-0000000000b1' $$,
  '23514', null, 'a padded name is refused (only trimmed names are stored)');
select throws_ok($$ update public.mix_versions set name = E'\u00a0Mix' where id = '8a000000-0000-0000-0000-0000000000b1' $$,
  '23514', null, 'leading Unicode whitespace is refused');

-- ---------- …and nothing else (the table-wide update grant is gone) ----------
select throws_ok($$ update public.mix_versions set sha256 = repeat('a', 64) where id = '8a000000-0000-0000-0000-0000000000b1' $$,
  '42501', null, 'a member cannot write sha256');
select throws_ok($$ update public.mix_versions set object_key = 'elsewhere' where id = '8a000000-0000-0000-0000-0000000000b1' $$,
  '42501', null, 'a member cannot write object_key');
select throws_ok($$ update public.mix_versions set version_number = 9, position = 9 where id = '8a000000-0000-0000-0000-0000000000b1' $$,
  '42501', null, 'a member cannot write version_number or position');
select throws_ok($$ update public.mix_versions set original_filename = 'x.wav' where id = '8a000000-0000-0000-0000-0000000000b1' $$,
  '42501', null, 'a member cannot write original_filename');

-- ---------- Nobody else renames ----------
select pg_temp.login_as('b2222222-2222-2222-2222-222222222222');
update public.mix_versions set name = 'Bob was here' where id = '8a000000-0000-0000-0000-0000000000b1';
select is(pg_temp.name_of('8a000000-0000-0000-0000-0000000000b1'), 'Vocal up 1 dB', 'another studio renames nothing');

select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select is(public.redeem_share_link('tok-vnames-xxxxxxxxxxxxxxxxxxxxxxxxxxxx'), '8a000000-0000-0000-0000-00000000000a'::uuid,
  'the guest redeems the project link');
update public.mix_versions set name = 'Client was here' where id = '8a000000-0000-0000-0000-0000000000b1';
select is(pg_temp.name_of('8a000000-0000-0000-0000-0000000000b1'), 'Vocal up 1 dB', 'a project guest renames nothing');

reset role;
set local role anon;
select throws_ok($$ update public.mix_versions set name = 'Anon' where id = '8a000000-0000-0000-0000-0000000000b1' $$,
  '42501', null, 'anon cannot update versions');
reset role;
select is(pg_temp.name_of('8a000000-0000-0000-0000-0000000000b1'), 'Vocal up 1 dB', 'the refused updates changed nothing');

select * from finish();
rollback;
