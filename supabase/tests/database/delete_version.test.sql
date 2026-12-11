-- Delete one version of a track (#138, ADR 0016). Run: npm run db:test
-- A member deletes a version nobody has touched; a guest, another studio and anon can't; a version with comments, a
-- version in the review log and a track's only version can't be deleted even by a member; deleting the current
-- version makes the latest remaining one current; numbers are never reused; the number trigger checks membership first.
begin;
create extension if not exists pgtap with schema extensions;
select plan(29);
\ir helpers/app_reserves_storage.psql

-- Alice (engineer, owns the track), Bob (engineer, another studio), Carol (anonymous guest with the project's link).
select public.invite_user('alice@example.test'), public.invite_user('bob@example.test');
insert into auth.users (id, email, aud, role, is_anonymous) values
  ('a1111111-1111-1111-1111-111111111111', 'alice@example.test', 'authenticated', 'authenticated', false),
  ('b2222222-2222-2222-2222-222222222222', 'bob@example.test',   'authenticated', 'authenticated', false),
  ('c3333333-3333-3333-3333-333333333333', null,                 'authenticated', 'authenticated', true);
insert into public.projects (id, workspace_id, created_by, title)
  select '5a000000-0000-0000-0000-00000000000a', workspace_id, user_id, 'Alice Project'
  from public.workspace_members where user_id = 'a1111111-1111-1111-1111-111111111111';
-- Track S (five versions) and track T (one version).
insert into public.tracks (id, workspace_id, created_by, title, project_id)
  select v.id::uuid, p.workspace_id, p.created_by, v.t, p.id
  from public.projects p, (values ('5a000000-0000-0000-0000-0000000000a1', 'S'), ('5a000000-0000-0000-0000-0000000000a2', 'T')) v(id, t)
  where p.id = '5a000000-0000-0000-0000-00000000000a';
insert into public.share_links (project_id, token, created_by) values
  ('5a000000-0000-0000-0000-00000000000a', 'tok-delver-xxxxxxxxxxxxxxxxxxxxxxxxxxx', 'a1111111-1111-1111-1111-111111111111');

create function pg_temp.login_as(uid uuid) returns void language sql as $$
  select set_config('role', 'authenticated', true),
         set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
$$;
-- Version n of a track (as whoever is logged in), with a fixed id.
create function pg_temp.add_version(id uuid, track uuid, n int) returns void language sql as $$
  insert into public.versions (id, track_id, version_number, object_key, original_filename, name, mime_type, size_bytes)
  values (id, track, n, 'k/' || track || '/v' || n || '-' || gen_random_uuid() || '.wav', 'a.wav', 'a', 'audio/wav', 10);
$$;
-- Read past RLS (as the test runner): a refused call alone proves nothing, so check the rows are still there.
create function pg_temp.exists_version(vid uuid) returns boolean language sql security definer as $$
  select exists (select 1 from public.versions where id = vid);
$$;
create function pg_temp.next_number(track uuid) returns int language sql security definer as $$
  select s.next_version_number from public.tracks s where s.id = track;
$$;
create function pg_temp.current_number(track uuid) returns int language sql security definer as $$
  select v.version_number from public.tracks s join public.versions v on v.id = s.current_version_id where s.id = track;
$$;

select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select pg_temp.add_version('7a000000-0000-0000-0000-000000000001', '5a000000-0000-0000-0000-0000000000a1', 1);
select pg_temp.add_version('7a000000-0000-0000-0000-000000000002', '5a000000-0000-0000-0000-0000000000a1', 2);
select pg_temp.add_version('7a000000-0000-0000-0000-000000000003', '5a000000-0000-0000-0000-0000000000a1', 3);
select pg_temp.add_version('7a000000-0000-0000-0000-000000000004', '5a000000-0000-0000-0000-0000000000a1', 4);
select pg_temp.add_version('7a000000-0000-0000-0000-000000000005', '5a000000-0000-0000-0000-0000000000a1', 5);
select pg_temp.add_version('7b000000-0000-0000-0000-000000000001', '5a000000-0000-0000-0000-0000000000a2', 1);
reset role;
-- v1 has a comment; v2 is in the review log (a change request, not an approval: any review action blocks).
insert into public.comments (track_id, version_id, at_ms, body, author_user_id, author_name) values
  ('5a000000-0000-0000-0000-0000000000a1', '7a000000-0000-0000-0000-000000000001', 1000, 'Kick is loud',
   'c3333333-3333-3333-3333-333333333333', 'Carol');
insert into public.review_submissions (id, project_id, actor_id, display_name) values
  ('7c000000-0000-0000-0000-000000000001', '5a000000-0000-0000-0000-00000000000a', 'c3333333-3333-3333-3333-333333333333', 'Carol');
insert into public.review_actions (submission_id, track_id, version_id, action, actor_id, display_name) values
  ('7c000000-0000-0000-0000-000000000001', '5a000000-0000-0000-0000-0000000000a1', '7a000000-0000-0000-0000-000000000002',
   'request_changes', 'c3333333-3333-3333-3333-333333333333', 'Carol');

-- ---------- Nobody but a member can ----------
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select is((public.redeem_share_link('tok-delver-xxxxxxxxxxxxxxxxxxxxxxxxxxx') ->> 'project_id')::uuid, '5a000000-0000-0000-0000-00000000000a'::uuid,
  'the guest redeems the project link');
select is((select count(*)::int from public.versions where track_id = '5a000000-0000-0000-0000-0000000000a1'), 5,
  'the guest can read the versions');
select throws_ok($$ select public.delete_version('7a000000-0000-0000-0000-000000000005') $$, '42501', null,
  'a guest cannot delete a version through delete_version');
delete from public.versions where id = '7a000000-0000-0000-0000-000000000005';
select ok(pg_temp.exists_version('7a000000-0000-0000-0000-000000000005'), '…nor directly; the version is still there');

select pg_temp.login_as('b2222222-2222-2222-2222-222222222222');
select throws_ok($$ select public.delete_version('7a000000-0000-0000-0000-000000000005') $$, '42501', null,
  'another studio cannot delete a version through delete_version');
delete from public.versions where id = '7a000000-0000-0000-0000-000000000005';
select ok(pg_temp.exists_version('7a000000-0000-0000-0000-000000000005'), '…nor directly; the version is still there');

reset role;
set local role anon;
select throws_ok($$ select public.delete_version('7a000000-0000-0000-0000-000000000005') $$, '42501', null,
  'anon cannot call delete_version');
reset role;
select ok(pg_temp.exists_version('7a000000-0000-0000-0000-000000000005'), '…and the version is still there');

-- ---------- The refusals hold for a member too ----------
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select throws_ok($$ select public.delete_version('7a000000-0000-0000-0000-000000000001') $$, '23503', null,
  'a version with comments cannot be deleted');
select throws_ok($$ delete from public.versions where id = '7a000000-0000-0000-0000-000000000001' $$, '23503', null,
  '…not directly either');
select throws_ok($$ select public.delete_version('7a000000-0000-0000-0000-000000000002') $$, '23503', null,
  'a version in the review log (a change request) cannot be deleted');
select throws_ok($$ select public.delete_version('7b000000-0000-0000-0000-000000000001') $$, 'MX422', null,
  'a track''s only version cannot be deleted');
select throws_ok($$ delete from public.versions where track_id = '5a000000-0000-0000-0000-0000000000a2' $$, 'MX422', null,
  '…not directly either');
select ok(pg_temp.exists_version('7a000000-0000-0000-0000-000000000001') and pg_temp.exists_version('7a000000-0000-0000-0000-000000000002')
  and pg_temp.exists_version('7b000000-0000-0000-0000-000000000001'), 'all three refused versions are still there');

-- ---------- A member deletes one nobody touched ----------
select is(pg_temp.current_number('5a000000-0000-0000-0000-0000000000a1'), 5, 'v5 is current before the delete');
select is((public.delete_version('7a000000-0000-0000-0000-000000000005') ->> 'object_key') like '%/5a000000-0000-0000-0000-0000000000a1/v5-%',
  true, 'a member deletes v5 and gets its object key back');
select ok(not pg_temp.exists_version('7a000000-0000-0000-0000-000000000005'), 'v5 is gone');
select is(pg_temp.current_number('5a000000-0000-0000-0000-0000000000a1'), 4,
  'deleting the current version makes the latest remaining one current');
select throws_ok($$ select public.delete_version('7a000000-0000-0000-0000-000000000005') $$, '42501', null,
  'a version already gone answers 42501');
-- An older version: the current one stays.
select is((public.delete_version('7a000000-0000-0000-0000-000000000003') ->> 'track_id'), '5a000000-0000-0000-0000-0000000000a1',
  'a member deletes an older version (v3)');
select is(pg_temp.current_number('5a000000-0000-0000-0000-0000000000a1'), 4, 'deleting an older version leaves the current one');
-- The delete policy works directly as well (PostgREST).
select lives_ok($$ delete from public.versions where id = '7a000000-0000-0000-0000-000000000004' $$,
  'a member can delete a version directly');
select is(pg_temp.current_number('5a000000-0000-0000-0000-0000000000a1'), 2, '…and the latest remaining becomes current');

-- ---------- Numbers are never reused ----------
select throws_ok($$ select pg_temp.add_version(gen_random_uuid(), '5a000000-0000-0000-0000-0000000000a1', 5) $$, '23505', null,
  'the deleted top number (v5) is not given out again');
select lives_ok($$ select pg_temp.add_version('7a000000-0000-0000-0000-000000000006', '5a000000-0000-0000-0000-0000000000a1', 6) $$,
  'the next upload is v6');
-- A member can't set the counter when creating a track (tracks has a table-wide insert grant).
insert into public.tracks (id, workspace_id, created_by, title, project_id, next_version_number)
  select '5a000000-0000-0000-0000-0000000000a3', workspace_id, 'a1111111-1111-1111-1111-111111111111', 'U', id, 10000
  from public.projects where id = '5a000000-0000-0000-0000-00000000000a';
select is(pg_temp.next_number('5a000000-0000-0000-0000-0000000000a3'), 1, 'a new track''s counter starts at 1, whatever the insert sends');

-- ---------- The number trigger checks membership before anything else ----------
select pg_temp.login_as('b2222222-2222-2222-2222-222222222222');
select throws_ok($$ select pg_temp.add_version(gen_random_uuid(), '5a000000-0000-0000-0000-0000000000a1', 1) $$, '42501', null,
  'another studio inserting with a wrong number gets 42501, not 23505');
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select throws_ok($$ select pg_temp.add_version(gen_random_uuid(), '5a000000-0000-0000-0000-0000000000a1', 7) $$, '42501', null,
  'a guest inserting with the right number gets 42501');

-- ---------- Deleting the track still removes everything ----------
reset role;
delete from public.tracks where id = '5a000000-0000-0000-0000-0000000000a1';
select is((select count(*)::int from public.versions where track_id = '5a000000-0000-0000-0000-0000000000a1'), 0,
  'a track delete still removes its versions, with comments and review actions');

select * from finish();
rollback;
