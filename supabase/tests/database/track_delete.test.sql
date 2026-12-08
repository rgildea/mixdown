-- Delete a track (ADR 0016, #25). Run: npm run db:test
begin;
create extension if not exists pgtap with schema extensions;
select plan(17);
\ir helpers/app_reserves_storage.psql

-- Alice (engineer, owns the track), Bob (engineer, another studio), Carol (client with an active grant).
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
select '5a000000-0000-0000-0000-0000000000a2', workspace_id, user_id, 'Alice Other Track'
from public.workspace_members where user_id = 'a1111111-1111-1111-1111-111111111111';
insert into public.tracks (id, workspace_id, created_by, title, project_id)
  select id, workspace_id, created_by, title, id from public.projects p
  where p.created_at = now() and not exists (select 1 from public.tracks s where s.id = p.id);
-- #138: the version-number trigger checks membership with no bypass, so fixtures insert versions as their owner.
select set_config('request.jwt.claims', json_build_object('sub', 'a1111111-1111-1111-1111-111111111111', 'role', 'authenticated')::text, true);
insert into public.versions (id, track_id, object_key, original_filename, name, mime_type, size_bytes, created_by) values
  ('7a000000-0000-0000-0000-00000000000a', '5a000000-0000-0000-0000-00000000000a', 'k/a1.wav', 'a.wav', 'a', 'audio/wav', 10, 'a1111111-1111-1111-1111-111111111111'),
  ('7a000000-0000-0000-0000-0000000000a2', '5a000000-0000-0000-0000-0000000000a2', 'k/a2.wav', 'a.wav', 'a', 'audio/wav', 10, 'a1111111-1111-1111-1111-111111111111');
select set_config('request.jwt.claims', '', true);
insert into public.share_links (project_id, token, created_by) values
  ('5a000000-0000-0000-0000-00000000000a', 'tok-del-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx', 'a1111111-1111-1111-1111-111111111111');

create function pg_temp.login_as(uid uuid) returns void language sql as $$
  select set_config('role', 'authenticated', true),
         set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
$$;
-- Counts as the test runner (past RLS): a 0-row delete alone proves nothing, so check the rows are still there.
create function pg_temp.n(tbl text) returns int language plpgsql security definer as $$
declare r int;
begin
  -- Links and grants belong to the project (ADR 0017); the fixture's project shares the track's id.
  execute format('select count(*)::int from public.%I where %I = %L', tbl,
    case when tbl in ('share_links', 'project_access') then 'project_id' else 'track_id' end,
    '5a000000-0000-0000-0000-00000000000a') into r;
  return r;
end $$;
create function pg_temp.track_exists() returns boolean language sql security definer as $$
  select exists (select 1 from public.tracks where id = '5a000000-0000-0000-0000-00000000000a') $$;

select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select public.redeem_share_link('tok-del-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx');
insert into public.comments (track_id, version_id, at_ms, body, author_name)
values ('5a000000-0000-0000-0000-00000000000a', '7a000000-0000-0000-0000-00000000000a', 1000, 'Client note', 'C');

-- ---------- A client with an active grant can't delete the track ----------
delete from public.tracks where id = '5a000000-0000-0000-0000-00000000000a';
select pass('a client with a grant runs a delete (RLS hides the row, so it removes nothing)');
select ok(pg_temp.track_exists(), '…the track is still there');

-- ---------- Another workspace can't ----------
select pg_temp.login_as('b2222222-2222-2222-2222-222222222222');
delete from public.tracks where id = '5a000000-0000-0000-0000-00000000000a';
select pass('another workspace runs a delete');
select ok(pg_temp.track_exists(), '…the track is still there');
select is(pg_temp.n('comments'), 1, '…with its comments');

-- ---------- Signed out ----------
reset role;
set local role anon;
select throws_ok($$ delete from public.tracks where id = '5a000000-0000-0000-0000-00000000000a' $$,
  '42501', null, 'signed-out callers cannot delete tracks');
reset role;
select ok(pg_temp.track_exists(), '…the track is still there');

-- ---------- The owner's member deletes it, and everything it owns goes ----------
select is(pg_temp.n('versions'), 1, 'before: one version');
select is(pg_temp.n('share_links'), 1, 'before: one share link');
select is(pg_temp.n('project_access'), 1, 'before: one grant');
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
create temp table deleted as
  with d as (delete from public.tracks where id = '5a000000-0000-0000-0000-00000000000a' returning workspace_id, id)
  select * from d;
reset role;
select results_eq(
  $$ select workspace_id, id from deleted $$,
  $$ select workspace_id, '5a000000-0000-0000-0000-00000000000a'::uuid from public.workspace_members
     where user_id = 'a1111111-1111-1111-1111-111111111111' $$,
  'a member deletes their track, and gets its workspace and id back (the R2 prefix)');
select ok(not pg_temp.track_exists(), 'the track is gone');
select is(pg_temp.n('versions'), 0, 'its versions are gone');
select is(pg_temp.n('comments'), 0, 'its comments are gone');
select is(pg_temp.n('share_links'), 1, 'the project''s share link stays (links belong to projects, ADR 0017)');
select is(pg_temp.n('project_access'), 1, 'the project''s grants stay');
select is((select count(*)::int from public.tracks where id = '5a000000-0000-0000-0000-0000000000a2'), 1,
  'the workspace''s other track is untouched');

select * from finish();
rollback;
