-- RLS tests for the Week 1 schema (ADR 0004). Run: npm run db:test
-- Each test runs inside a transaction that is rolled back, so it never changes the database.
begin;
create extension if not exists pgtap with schema extensions;
select plan(19);
\ir helpers/app_reserves_storage.psql

-- ---------- Fixtures: two engineers and one anonymous (share-link) user ----------
-- Invite-only (ADR 0004): engineers must be invited before their accounts can exist.
select public.invite_user('alice@example.test'), public.invite_user('bob@example.test');
insert into auth.users (id, email, aud, role, is_anonymous) values
  ('11111111-1111-1111-1111-111111111111', 'alice@example.test', 'authenticated', 'authenticated', false),
  ('22222222-2222-2222-2222-222222222222', 'bob@example.test',   'authenticated', 'authenticated', false),
  ('33333333-3333-3333-3333-333333333333', null,                 'authenticated', 'authenticated', true);

create temp table ws as
  select user_id, workspace_id from public.workspace_members
  where user_id in ('11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222222');
grant select on ws to authenticated;

-- Switch the session to a user, the way PostgREST does for a request with their JWT.
create function pg_temp.login_as(uid uuid) returns void language sql as $$
  select set_config('role', 'authenticated', true),
         set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
$$;

-- ---------- Trigger ----------
select is((select count(*)::int from ws), 2, 'each new engineer gets exactly one workspace');
select is(
  (select role from public.workspace_members where user_id = '11111111-1111-1111-1111-111111111111'),
  'owner', 'the new user owns their workspace');
select is(
  (select name from public.workspaces w join ws on ws.workspace_id = w.id
   where ws.user_id = '11111111-1111-1111-1111-111111111111'),
  null, 'the workspace starts unnamed (#80: the owner names it)');
select is(
  (select count(*)::int from public.workspace_members where user_id = '33333333-3333-3333-3333-333333333333'),
  0, 'anonymous users get no workspace');

-- ---------- Alice works in her own workspace ----------
select pg_temp.login_as('11111111-1111-1111-1111-111111111111');

select lives_ok(
  $$ with p as (insert into public.projects (workspace_id, title)
                select workspace_id, 'Alice Track' from ws where user_id = '11111111-1111-1111-1111-111111111111'
                returning id, workspace_id)
     insert into public.tracks (workspace_id, title, project_id) select workspace_id, 'Alice Track', id from p $$,
  'a member can create a track in their workspace');
select is((select created_by from public.tracks where title = 'Alice Track'),
  '11111111-1111-1111-1111-111111111111'::uuid, 'created_by defaults to the current user');
select is((select count(*)::int from public.workspaces), 1, 'a member sees only their own workspace');

select throws_ok(
  $$ insert into public.tracks (workspace_id, title, project_id)
     select workspace_id, 'Sneaky', gen_random_uuid() from ws where user_id = '22222222-2222-2222-2222-222222222222' $$,
  '42501', null, 'a user cannot create a track in someone else''s workspace');
select throws_ok(
  $$ insert into public.tracks (workspace_id, title, created_by, project_id)
     select workspace_id, 'Spoofed', '22222222-2222-2222-2222-222222222222', gen_random_uuid()
     from ws where user_id = '11111111-1111-1111-1111-111111111111' $$,
  '42501', null, 'a user cannot create a track as someone else');

select lives_ok(
  $$ insert into public.versions (track_id, object_key, original_filename, name, mime_type, size_bytes)
     select id, 'k/alice-v1.wav', 'mix.wav', 'mix', 'audio/wav', 1000 from public.tracks where title = 'Alice Track' $$,
  'a member can add a version to their track');
select throws_ok(
  $$ insert into public.versions (track_id, version_number, object_key, original_filename, name, mime_type, size_bytes)
     select id, 2, 'k/alice-v2.ogg', 'mix.ogg', 'mix', 'audio/ogg', 1000 from public.tracks where title = 'Alice Track' $$,
  '23514', null, 'unsupported audio types are rejected (upload_formats.test.sql has each one)');

-- Members may update only tracks.current_version_id (#90, current_version.test.sql) and title (#137,
-- rename_track.test.sql): any other column is a privilege error. Deleting a track is in track_delete.test.sql (#25).
select throws_ok($$ update public.tracks set project_id = gen_random_uuid() where title = 'Alice Track' $$, '42501', null,
  'tracks cannot move to another project (only the title and current version can change)');
update public.workspace_members set role = 'member';
select is((select role from public.workspace_members), 'owner', 'members cannot change roles');

-- Remember Alice's track id as an admin, so Bob can try to use it directly.
reset role;
create temp table alice_track as select id from public.tracks where title = 'Alice Track';
grant select on alice_track to authenticated;

-- ---------- Bob can't see or touch Alice's data ----------
select pg_temp.login_as('22222222-2222-2222-2222-222222222222');

select is((select count(*)::int from public.tracks), 0, 'another engineer sees none of Alice''s tracks');
select is((select count(*)::int from public.versions), 0, 'another engineer sees none of Alice''s versions');
select is((select count(*)::int from public.workspace_members
           where user_id = '11111111-1111-1111-1111-111111111111'), 0,
  'another engineer cannot see Alice''s membership');
select throws_ok(
  $$ insert into public.versions (track_id, object_key, original_filename, name, mime_type, size_bytes)
     select id, 'k/bob.wav', 'x.wav', 'x', 'audio/wav', 1 from alice_track $$,
  '42501', null, 'another engineer cannot add a version to Alice''s track, even knowing its id');

-- ---------- Anonymous share-link user and signed-out clients ----------
select pg_temp.login_as('33333333-3333-3333-3333-333333333333');
select is((select count(*)::int from public.tracks), 0, 'anonymous users see no tracks without a grant (Week 2)');

reset role;
set local role anon;
select throws_ok('select * from public.tracks', '42501', null, 'signed-out (anon) clients get permission denied');

select * from finish();
rollback;
