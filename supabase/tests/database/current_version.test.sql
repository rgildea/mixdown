-- A track's current version (#90). Run: npm run db:test
-- Uploading makes a version current; studio members can change it, to one of the track's own versions only;
-- clients and other studios can't; members still can't change any other column of a track.
begin;
create extension if not exists pgtap with schema extensions;
select plan(14);
\ir helpers/app_reserves_storage.psql

-- Fixtures: engineers Alice and Bob (separate studios), anonymous client Carol with a grant on Alice's track.
select public.invite_user('alice@example.test'), public.invite_user('bob@example.test');
insert into auth.users (id, email, aud, role, is_anonymous) values
  ('a1111111-1111-1111-1111-111111111111', 'alice@example.test', 'authenticated', 'authenticated', false),
  ('b2222222-2222-2222-2222-222222222222', 'bob@example.test',   'authenticated', 'authenticated', false),
  ('c3333333-3333-3333-3333-333333333333', null,                 'authenticated', 'authenticated', true);
-- Each fixture track is a single: its project shares its id (ADR 0017).
insert into public.projects (id, workspace_id, created_by, title)
  select '5a000000-0000-0000-0000-00000000000a', workspace_id, user_id, 'Alice Track'
  from public.workspace_members where user_id = 'a1111111-1111-1111-1111-111111111111';
insert into public.tracks (id, workspace_id, created_by, title, project_id)
  select id, workspace_id, created_by, title, id from public.projects p
  where p.created_at = now() and not exists (select 1 from public.tracks s where s.id = p.id);
-- Each fixture track is a single: its project shares its id (ADR 0017).
insert into public.projects (id, workspace_id, created_by, title)
  select '5b000000-0000-0000-0000-00000000000b', workspace_id, user_id, 'Alice Other Track'
  from public.workspace_members where user_id = 'a1111111-1111-1111-1111-111111111111';
insert into public.tracks (id, workspace_id, created_by, title, project_id)
  select id, workspace_id, created_by, title, id from public.projects p
  where p.created_at = now() and not exists (select 1 from public.tracks s where s.id = p.id);
insert into public.share_links (project_id, token, created_by) values
  ('5a000000-0000-0000-0000-00000000000a', 'tok-curr-xxxxxxxxxxxxxxxxxxxxxxxxxxxxx', 'a1111111-1111-1111-1111-111111111111');

create function pg_temp.login_as(uid uuid) returns void language sql as $$
  select set_config('role', 'authenticated', true),
         set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
$$;
-- Insert version n of a track (as whoever is logged in) with a fixed id, so tests can name it.
create function pg_temp.add_version(id uuid, track uuid, n int) returns void language sql as $$
  insert into public.versions (id, track_id, version_number, object_key, original_filename, name, mime_type, size_bytes)
  values (id, track, n, track || '/v' || n || '-' || gen_random_uuid() || '.wav', 'a.wav', 'a', 'audio/wav', 10);
$$;
-- The current version's number, read past RLS (as the test runner).
create function pg_temp.current_of(track uuid) returns int language sql security definer as $$
  select v.version_number from public.tracks s join public.versions v on v.id = s.current_version_id
  where s.id = track;
$$;

-- ---------- Uploading makes a version current ----------
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select pg_temp.add_version('0a000000-0000-0000-0000-000000000001', '5a000000-0000-0000-0000-00000000000a', 1);
select is(pg_temp.current_of('5a000000-0000-0000-0000-00000000000a'), 1, 'the first upload is current');
select pg_temp.add_version('0a000000-0000-0000-0000-000000000002', '5a000000-0000-0000-0000-00000000000a', 2);
select is(pg_temp.current_of('5a000000-0000-0000-0000-00000000000a'), 2, 'uploading v2 makes it current');
-- Two uploads claiming the same number (#138): the second is refused with 23505 (the uploader restarts under the
-- next number), so a lower number can never land after a higher one and the newest stays current.
select pg_temp.add_version('0b000000-0000-0000-0000-000000000001', '5b000000-0000-0000-0000-00000000000b', 1);
select throws_ok($$ select pg_temp.add_version('0b000000-0000-0000-0000-000000000009', '5b000000-0000-0000-0000-00000000000b', 1) $$,
  '23505', null, 'a second insert at the same number is refused');
select is(pg_temp.current_of('5b000000-0000-0000-0000-00000000000b'), 1, 'the first upload stays current');

-- ---------- A member changes it ----------
select lives_ok($$ update public.tracks set current_version_id = '0a000000-0000-0000-0000-000000000001'
                   where id = '5a000000-0000-0000-0000-00000000000a' $$, 'a member makes v1 current');
select is(pg_temp.current_of('5a000000-0000-0000-0000-00000000000a'), 1, 'v1 is now current');
select throws_ok($$ update public.tracks set current_version_id = '0b000000-0000-0000-0000-000000000001'
                    where id = '5a000000-0000-0000-0000-00000000000a' $$, '23503', null,
  'the pointer cannot name another track''s version');
select throws_ok($$ update public.tracks set created_by = 'b2222222-2222-2222-2222-222222222222' where id = '5a000000-0000-0000-0000-00000000000a' $$,
  '42501', null, 'members can update only current_version_id and title (no other column)');
select throws_ok($$ update public.tracks set workspace_id = gen_random_uuid() where id = '5a000000-0000-0000-0000-00000000000a' $$,
  '42501', null, 'members cannot move a track to another workspace');

-- ---------- Nobody else can ----------
select pg_temp.login_as('b2222222-2222-2222-2222-222222222222');
update public.tracks set current_version_id = '0a000000-0000-0000-0000-000000000002'
  where id = '5a000000-0000-0000-0000-00000000000a';
select is(pg_temp.current_of('5a000000-0000-0000-0000-00000000000a'), 1,
  'a member of another workspace cannot change it');

select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select is((public.redeem_share_link('tok-curr-xxxxxxxxxxxxxxxxxxxxxxxxxxxxx') ->> 'project_id')::uuid, '5a000000-0000-0000-0000-00000000000a'::uuid,
  'the client redeems the share link');
select is((select current_version_id from public.tracks where id = '5a000000-0000-0000-0000-00000000000a'),
  '0a000000-0000-0000-0000-000000000001'::uuid, 'the client can read which version is current');
update public.tracks set current_version_id = '0a000000-0000-0000-0000-000000000002'
  where id = '5a000000-0000-0000-0000-00000000000a';
select is(pg_temp.current_of('5a000000-0000-0000-0000-00000000000a'), 1, 'a client with a grant cannot change it');

-- ---------- Deleting the current version makes the latest remaining one current (#138) ----------
reset role;
delete from public.versions where id = '0a000000-0000-0000-0000-000000000001';
select is((select current_version_id from public.tracks where id = '5a000000-0000-0000-0000-00000000000a'),
  '0a000000-0000-0000-0000-000000000002'::uuid, 'deleting the current version makes the latest remaining one current');

select * from finish();
rollback;
