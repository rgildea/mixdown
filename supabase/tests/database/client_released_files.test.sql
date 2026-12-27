-- The client's side of a release (#583, flow review #541). Run: npm run db:test
-- share_link_granted_project names a link's project only to a session that already holds a live grant on it (never
-- anon, never by token alone). project_review_status's my_verdict is the caller's own latest live verdict on each
-- track's current version, never another reviewer's; my_last_* (#927) the same on the newest version they reviewed.
begin;
create extension if not exists pgtap with schema extensions;
select plan(26);
\ir helpers/app_reserves_storage.psql

-- Alice (engineer, owns the project), Bob (engineer, another studio), Carol (guest with the link), Dave (anonymous,
-- no grant), Erin (another guest with the link).
select public.invite_user('alice@example.test'), public.invite_user('bob@example.test');
insert into auth.users (id, email, aud, role, is_anonymous, raw_user_meta_data) values
  ('a1111111-1111-1111-1111-111111111111', 'alice@example.test', 'authenticated', 'authenticated', false, '{}'),
  ('b2222222-2222-2222-2222-222222222222', 'bob@example.test',   'authenticated', 'authenticated', false, '{}'),
  ('c3333333-3333-3333-3333-333333333333', null,                 'authenticated', 'authenticated', true, '{}'),
  ('d4444444-4444-4444-4444-444444444444', null,                 'authenticated', 'authenticated', true, '{}'),
  ('e5555555-5555-5555-5555-555555555555', null,                 'authenticated', 'authenticated', true, '{}');
insert into public.projects (id, workspace_id, created_by, title)
  select '58300000-0000-0000-0000-00000000000a', workspace_id, user_id, 'Album'
  from public.workspace_members where user_id = 'a1111111-1111-1111-1111-111111111111';
insert into public.tracks (id, workspace_id, created_by, title, project_id, position)
  select v.id::uuid, p.workspace_id, p.created_by, v.t, p.id, v.pos
  from public.projects p, (values ('58300000-0000-0000-0000-0000000000a1', 'A', 1), ('58300000-0000-0000-0000-0000000000a2', 'B', 2)) v(id, t, pos)
  where p.id = '58300000-0000-0000-0000-00000000000a';
insert into public.share_links (id, project_id, token, created_by) values
  ('58300000-0000-0000-0000-0000000000f1', '58300000-0000-0000-0000-00000000000a', 'tok-client-released-xxxxxxxxxxxxxxxxxx',
   'a1111111-1111-1111-1111-111111111111');

create function pg_temp.login_as(uid uuid) returns void language sql as $$
  select set_config('role', 'authenticated', true),
         set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
$$;
create function pg_temp.granted() returns uuid language sql as $$
  select public.share_link_granted_project('tok-client-released-xxxxxxxxxxxxxxxxxx');
$$;
create function pg_temp.last_said(track uuid) returns text language sql as $$
  select my_last_verdict || ' v' || my_last_version_number
  from public.project_review_status('58300000-0000-0000-0000-00000000000a') where track_id = track;
$$;
create function pg_temp.mine(track uuid) returns text language sql as $$
  select my_verdict from public.project_review_status('58300000-0000-0000-0000-00000000000a') where track_id = track;
$$;

select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
insert into public.versions (id, track_id, version_number, object_key, original_filename, name, mime_type, size_bytes)
values ('78300000-0000-0000-0000-0000000000a1', '58300000-0000-0000-0000-0000000000a1', 1, 'k/a.wav', 'a.wav', 'a', 'audio/wav', 10),
       ('78300000-0000-0000-0000-0000000000b1', '58300000-0000-0000-0000-0000000000a2', 1, 'k/b.wav', 'b.wav', 'b', 'audio/wav', 10);

-- ---------- share_link_granted_project ----------
select is(pg_temp.granted(), null, 'the studio member gets nothing (their own link has its own landing)');
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select is(pg_temp.granted(), null, 'a guest before redeeming gets nothing');
select is((public.redeem_share_link('tok-client-released-xxxxxxxxxxxxxxxxxx') ->> 'project_id')::uuid, '58300000-0000-0000-0000-00000000000a'::uuid,
  'Carol redeems the link');
select is(pg_temp.granted(), '58300000-0000-0000-0000-00000000000a'::uuid, 'a guest with a grant gets the project');
select pg_temp.login_as('d4444444-4444-4444-4444-444444444444');
select is(pg_temp.granted(), null, 'an anonymous session without a grant gets nothing');
select pg_temp.login_as('b2222222-2222-2222-2222-222222222222');
select is(pg_temp.granted(), null, 'another studio''s engineer gets nothing');
select is(public.share_link_granted_project('no-such-token'), null, 'an unknown token gives nothing');
reset role;
select set_config('request.jwt.claims', '', true);
set local role anon;
select throws_ok($$ select public.share_link_granted_project('tok-client-released-xxxxxxxxxxxxxxxxxx') $$, '42501', null,
  'anon cannot call it');
reset role;

-- ---------- my_verdict ----------
-- Carol approves A and asks for changes on B; Erin, another guest, approves B.
select pg_temp.login_as('e5555555-5555-5555-5555-555555555555');
select public.redeem_share_link('tok-client-released-xxxxxxxxxxxxxxxxxx');
reset role;
insert into public.review_submissions (id, project_id, actor_id, display_name) values
  ('78300000-0000-0000-0000-00000000000c', '58300000-0000-0000-0000-00000000000a', 'c3333333-3333-3333-3333-333333333333', 'Carol'),
  ('78300000-0000-0000-0000-00000000000e', '58300000-0000-0000-0000-00000000000a', 'e5555555-5555-5555-5555-555555555555', 'Erin');
insert into public.review_actions (id, submission_id, track_id, version_id, action, actor_id, display_name) values
  ('78300000-0000-0000-0000-0000000000c1', '78300000-0000-0000-0000-00000000000c', '58300000-0000-0000-0000-0000000000a1',
   '78300000-0000-0000-0000-0000000000a1', 'approve', 'c3333333-3333-3333-3333-333333333333', 'Carol'),
  ('78300000-0000-0000-0000-0000000000c2', '78300000-0000-0000-0000-00000000000c', '58300000-0000-0000-0000-0000000000a2',
   '78300000-0000-0000-0000-0000000000b1', 'request_changes', 'c3333333-3333-3333-3333-333333333333', 'Carol'),
  ('78300000-0000-0000-0000-0000000000e1', '78300000-0000-0000-0000-00000000000e', '58300000-0000-0000-0000-0000000000a2',
   '78300000-0000-0000-0000-0000000000b1', 'approve', 'e5555555-5555-5555-5555-555555555555', 'Erin');

select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select is(pg_temp.mine('58300000-0000-0000-0000-0000000000a1'), 'approve', 'Carol''s own approval is her verdict');
select is(pg_temp.mine('58300000-0000-0000-0000-0000000000a2'), 'request_changes',
  'Carol''s own change request is her verdict, though Erin approved the track');
select ok((select bool_and(my_verdict_at is not null) from public.project_review_status('58300000-0000-0000-0000-00000000000a')),
  'each verdict has its time');
select pg_temp.login_as('e5555555-5555-5555-5555-555555555555');
select is(pg_temp.mine('58300000-0000-0000-0000-0000000000a1'), null, 'Erin never sees Carol''s verdict as her own');
select is(pg_temp.mine('58300000-0000-0000-0000-0000000000a2'), 'approve', 'Erin sees her own');
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
-- Alice records a review for the client (#178): its rows carry her as actor AND recorder, and still aren't her verdict.
select lives_ok($$ select public.record_review_for_client('58300000-0000-0000-0000-00000000000a',
  '[{"track_id": "58300000-0000-0000-0000-0000000000a1", "version_id": "78300000-0000-0000-0000-0000000000a1", "verdict": "approve"}]',
  'Approved on the phone', 'J.M.', 'call') $$, 'the studio member records a review for the client');
select is((select count(*)::int from public.project_review_status('58300000-0000-0000-0000-00000000000a') where my_verdict is not null), 0,
  'the studio member has no verdict of their own, not even one they recorded for the client');
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select public.withdraw_approval('78300000-0000-0000-0000-0000000000c1');
select is(pg_temp.mine('58300000-0000-0000-0000-0000000000a1'), null, 'a withdrawn approval is no verdict');

-- ---------- my_last_* (#927): what the caller said on the newest version they reviewed ----------
select is(pg_temp.last_said('58300000-0000-0000-0000-0000000000a1'), 'withdrawn v1', 'a withdrawn approval still says Carol reviewed v1');
select is(pg_temp.last_said('58300000-0000-0000-0000-0000000000a2'), 'request_changes v1', 'her change request on the current version');
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select is((select count(*)::int from public.project_review_status('58300000-0000-0000-0000-00000000000a') where my_last_verdict is not null), 0,
  'the studio member has none, not even one they recorded for the client');
insert into public.versions (id, track_id, version_number, object_key, original_filename, name, mime_type, size_bytes)
values ('78300000-0000-0000-0000-0000000000b2', '58300000-0000-0000-0000-0000000000a2', 2, 'k/b2.wav', 'b2.wav', 'b2', 'audio/wav', 10);
reset role;
update public.tracks set current_version_id = '78300000-0000-0000-0000-0000000000b2' where id = '58300000-0000-0000-0000-0000000000a2';
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select is(pg_temp.mine('58300000-0000-0000-0000-0000000000a2'), null, 'v2 is out: Carol has no verdict on the current version');
select is(pg_temp.last_said('58300000-0000-0000-0000-0000000000a2'), 'request_changes v1', 'and is still told what she said on v1');
select ok((select my_last_verdict_at is not null from public.project_review_status('58300000-0000-0000-0000-00000000000a')
  where track_id = '58300000-0000-0000-0000-0000000000a2'), 'with its time');
select pg_temp.login_as('e5555555-5555-5555-5555-555555555555');
select is(pg_temp.last_said('58300000-0000-0000-0000-0000000000a2'), 'approve v1', 'Erin gets her own, not Carol''s');
select is(pg_temp.last_said('58300000-0000-0000-0000-0000000000a1'), null, 'and nothing on a track she never reviewed');
-- The studio goes back to v1 after Carol reviewed v2: v1, not the later v2, is what she last reviewed up to the current one.
reset role;
insert into public.review_actions (submission_id, track_id, version_id, action, actor_id, display_name) values
  ('78300000-0000-0000-0000-00000000000c', '58300000-0000-0000-0000-0000000000a2', '78300000-0000-0000-0000-0000000000b2',
   'approve', 'c3333333-3333-3333-3333-333333333333', 'Carol');
update public.tracks set current_version_id = '78300000-0000-0000-0000-0000000000b1' where id = '58300000-0000-0000-0000-0000000000a2';
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select is(pg_temp.last_said('58300000-0000-0000-0000-0000000000a2'), 'request_changes v1', 'a verdict on a version past the current one is left out');

-- ---------- Revoked ----------
reset role;
update public.share_links set revoked_at = now() where id = '58300000-0000-0000-0000-0000000000f1';
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select is(pg_temp.granted(), null, 'a revoked link''s grant names no project');

select * from finish();
rollback;
