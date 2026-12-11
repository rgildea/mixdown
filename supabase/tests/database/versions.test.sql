-- Uploading v2, v3… of a track (#113). Run: npm run db:test
-- Version numbers are per track and unique (track_id, version_number); only members of the track's
-- workspace may add a version. The app claims the next number in the object key and lets this
-- constraint decide between two uploads that claimed the same one.
begin;
create extension if not exists pgtap with schema extensions;
select plan(9);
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
  ('5a000000-0000-0000-0000-00000000000a', 'tok-vers-xxxxxxxxxxxxxxxxxxxxxxxxxxxxx', 'a1111111-1111-1111-1111-111111111111');

create function pg_temp.login_as(uid uuid) returns void language sql as $$
  select set_config('role', 'authenticated', true),
         set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
$$;
-- Insert version n of a track (as whoever is logged in), with a key unique to this call.
create function pg_temp.add_version(track uuid, n int) returns void language sql as $$
  insert into public.versions (track_id, version_number, object_key, original_filename, name, mime_type, size_bytes)
  values (track, n, track || '/v' || n || '-' || gen_random_uuid() || '.wav', 'a.wav', 'a', 'audio/wav', 10);
$$;

-- ---------- A member adds versions ----------
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select lives_ok($$ select pg_temp.add_version('5a000000-0000-0000-0000-00000000000a', 1) $$, 'a member uploads v1');
select lives_ok($$ select pg_temp.add_version('5a000000-0000-0000-0000-00000000000a', 2) $$,
  'a member uploads v2 of the same track');
select throws_ok($$ select pg_temp.add_version('5a000000-0000-0000-0000-00000000000a', 2) $$, '23505', null,
  'a second v2 of the same track is rejected (two uploads that claimed the same number)');
select lives_ok($$ select pg_temp.add_version('5b000000-0000-0000-0000-00000000000b', 1) $$,
  'numbers are per track: another track still gets its own v1');
select is((select array_agg(version_number order by version_number) from public.versions
           where track_id = '5a000000-0000-0000-0000-00000000000a'), array[1, 2],
  'the track has v1 and v2');

-- ---------- Nobody else can add one ----------
select pg_temp.login_as('b2222222-2222-2222-2222-222222222222');
select throws_ok($$ select pg_temp.add_version('5a000000-0000-0000-0000-00000000000a', 3) $$, '42501', null,
  'a member of another workspace cannot upload a version');

select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select is((public.redeem_share_link('tok-vers-xxxxxxxxxxxxxxxxxxxxxxxxxxxxx') ->> 'project_id')::uuid, '5a000000-0000-0000-0000-00000000000a'::uuid,
  'the client redeems the share link');
select throws_ok($$ select pg_temp.add_version('5a000000-0000-0000-0000-00000000000a', 3) $$, '42501', null,
  'a client with a grant cannot upload a version');
select is((select max(version_number) from public.versions where track_id = '5a000000-0000-0000-0000-00000000000a'), 2,
  'the client still reads v2 as the latest version');

select * from finish();
rollback;
