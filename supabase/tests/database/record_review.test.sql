-- Recording a review on the client's behalf (ADR 0020, #178). Run: npm run db:test
begin;
create extension if not exists pgtap with schema extensions;
select plan(26);
\ir helpers/app_reserves_storage.psql

select public.invite_user('alice@example.test');
select public.invite_user('bob@example.test');
insert into auth.users (id, email, aud, role, is_anonymous) values
  ('a1111111-1111-1111-1111-111111111111', 'alice@example.test', 'authenticated', 'authenticated', false),
  ('b2222222-2222-2222-2222-222222222222', 'bob@example.test', 'authenticated', 'authenticated', false),
  ('c3333333-3333-3333-3333-333333333333', null, 'authenticated', 'authenticated', true);
insert into public.profiles (user_id, display_name) values ('a1111111-1111-1111-1111-111111111111', 'A.L.');
insert into public.projects (id, workspace_id, created_by, title)
  select '70000000-0000-0000-0000-000000000001', workspace_id, user_id, 'Night drive'
  from public.workspace_members where user_id = 'a1111111-1111-1111-1111-111111111111';
insert into public.tracks (id, workspace_id, created_by, title, project_id)
  select s.id::uuid, p.workspace_id, p.created_by, s.t, p.id
  from (values ('71000000-0000-0000-0000-00000000000a', 'A'), ('71000000-0000-0000-0000-00000000000b', 'B')) s(id, t)
  cross join public.projects p;
-- #138: the version-number trigger checks membership with no bypass, so fixtures insert versions as their owner.
select set_config('request.jwt.claims', json_build_object('sub', 'a1111111-1111-1111-1111-111111111111', 'role', 'authenticated')::text, true);
insert into public.versions (id, track_id, version_number, object_key, original_filename, name, mime_type, size_bytes, created_by) values
  ('72000000-0000-0000-0000-0000000000a1', '71000000-0000-0000-0000-00000000000a', 1, 'k/a1.wav', 'a.wav', 'a', 'audio/wav', 10, 'a1111111-1111-1111-1111-111111111111'),
  ('72000000-0000-0000-0000-0000000000b1', '71000000-0000-0000-0000-00000000000b', 1, 'k/b1.wav', 'b.wav', 'b', 'audio/wav', 10, 'a1111111-1111-1111-1111-111111111111');
select set_config('request.jwt.claims', '', true);
insert into public.share_links (project_id, token, created_by) values
  ('70000000-0000-0000-0000-000000000001', 'tok-record-xxxxxxxxxxxxxxxxxxxxxxxxxxxx', 'a1111111-1111-1111-1111-111111111111');
insert into public.project_access (project_id, user_id, share_link_id)
  select project_id, 'c3333333-3333-3333-3333-333333333333', id from public.share_links;
-- A track in Bob's studio, and one in another of Alice's projects: neither may ride on Night drive's review.
insert into public.projects (id, workspace_id, created_by, title)
  select '70000000-0000-0000-0000-0000000000b0'::uuid, workspace_id, user_id, 'Bob''s record'
  from public.workspace_members where user_id = 'b2222222-2222-2222-2222-222222222222'
  union all
  select '70000000-0000-0000-0000-0000000000a2'::uuid, workspace_id, user_id, 'Day drive'
  from public.workspace_members where user_id = 'a1111111-1111-1111-1111-111111111111';
insert into public.tracks (id, workspace_id, created_by, title, project_id)
  select s.id::uuid, p.workspace_id, p.created_by, s.t, p.id
  from (values ('71000000-0000-0000-0000-0000000000c0', 'C', '70000000-0000-0000-0000-0000000000b0'),
               ('71000000-0000-0000-0000-0000000000d0', 'D', '70000000-0000-0000-0000-0000000000a2')) s(id, t, pid)
  join public.projects p on p.id = s.pid::uuid;
select set_config('request.jwt.claims', json_build_object('sub', 'b2222222-2222-2222-2222-222222222222', 'role', 'authenticated')::text, true);
insert into public.versions (id, track_id, version_number, object_key, original_filename, name, mime_type, size_bytes, created_by) values
  ('72000000-0000-0000-0000-0000000000c1', '71000000-0000-0000-0000-0000000000c0', 1, 'k/c1.wav', 'c.wav', 'c', 'audio/wav', 10, 'b2222222-2222-2222-2222-222222222222');
select set_config('request.jwt.claims', json_build_object('sub', 'a1111111-1111-1111-1111-111111111111', 'role', 'authenticated')::text, true);
insert into public.versions (id, track_id, version_number, object_key, original_filename, name, mime_type, size_bytes, created_by) values
  ('72000000-0000-0000-0000-0000000000d1', '71000000-0000-0000-0000-0000000000d0', 1, 'k/d1.wav', 'd.wav', 'd', 'audio/wav', 10, 'a1111111-1111-1111-1111-111111111111');
select set_config('request.jwt.claims', '', true);

create function pg_temp.login_as(uid uuid) returns void language sql as $$
  select set_config('role', 'authenticated', true),
         set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
$$;

-- The review: approve A, request changes on B.
create temp table v (j jsonb);
insert into v values ('[
  {"track_id": "71000000-0000-0000-0000-00000000000a", "version_id": "72000000-0000-0000-0000-0000000000a1", "verdict": "approve"},
  {"track_id": "71000000-0000-0000-0000-00000000000b", "version_id": "72000000-0000-0000-0000-0000000000b1", "verdict": "request_changes"}
]');
grant select on v to authenticated;

-- Who may record: only a member of the project's studio.
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select throws_ok($$ select public.record_review_for_client('70000000-0000-0000-0000-000000000001', (select j from v), null, 'J.M.', null) $$,
  '42501', null, 'a guest with the link can''t record a review');
select pg_temp.login_as('b2222222-2222-2222-2222-222222222222');
select throws_ok($$ select public.record_review_for_client('70000000-0000-0000-0000-000000000001', (select j from v), null, 'J.M.', null) $$,
  '42501', null, 'a member of another studio can''t record a review');
reset role;
set local role anon;
select throws_ok($$ select public.record_review_for_client('70000000-0000-0000-0000-000000000001', (select j from v), null, 'J.M.', null) $$,
  '42501', null, 'anon can''t call it');
reset role;

-- Input checks (nothing written).
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select throws_ok($$ select public.record_review_for_client('70000000-0000-0000-0000-000000000001', (select j from v), null, '  ', null) $$,
  '22023', null, 'the client''s name is required');
select throws_ok($$ select public.record_review_for_client('70000000-0000-0000-0000-000000000001', (select j from v), null, 'J.M.', 'carrier pigeon') $$,
  '22023', null, 'arrived_via must be a known way');
select throws_ok($$ select public.record_review_for_client('70000000-0000-0000-0000-000000000001',
  '[{"track_id": "71000000-0000-0000-0000-00000000000b", "version_id": "72000000-0000-0000-0000-0000000000b1", "verdict": "request_changes"}]',
  null, 'J.M.', null) $$, '22023', null, 'a change request needs the member''s comment on that version (#292)');
select throws_ok($$ select public.record_review_for_client('70000000-0000-0000-0000-000000000001',
  '[{"track_id": "71000000-0000-0000-0000-00000000000b", "version_id": "72000000-0000-0000-0000-0000000000b1", "verdict": "request_changes"}]',
  'They want more vocal', 'J.M.', null) $$, '22023', 'Say what should change: comment on each track marked Request changes',
  'the client''s note doesn''t stand in for the member''s comment (#637)');
select throws_ok($$ select public.record_review_for_client('70000000-0000-0000-0000-000000000001',
  '[{"track_id": "71000000-0000-0000-0000-00000000000a", "version_id": "72000000-0000-0000-0000-0000000000b1", "verdict": "approve"}]',
  null, 'J.M.', null) $$, 'MX409', null, 'only the current version can be recorded');
select throws_ok($$ select public.record_review_for_client('70000000-0000-0000-0000-000000000001',
  '[{"track_id": "71000000-0000-0000-0000-0000000000c0", "version_id": "72000000-0000-0000-0000-0000000000c1", "verdict": "approve"}]',
  null, 'J.M.', null) $$, '42501', null, 'a track from another studio can''t be recorded under your project');
select throws_ok($$ select public.record_review_for_client('70000000-0000-0000-0000-000000000001',
  '[{"track_id": "71000000-0000-0000-0000-0000000000d0", "version_id": "72000000-0000-0000-0000-0000000000d1", "verdict": "approve"}]',
  null, 'J.M.', null) $$, '42501', null, 'a track from another of your projects can''t be recorded under this one');
reset role;
select is((select count(*)::int from public.review_submissions), 0, 'refused recordings write nothing');
savepoint commented;
insert into public.comments (track_id, version_id, at_ms, body, author_user_id, author_name) values
  ('71000000-0000-0000-0000-00000000000b', '72000000-0000-0000-0000-0000000000b1', null, 'J.M. on the phone: vocal up',
   'a1111111-1111-1111-1111-111111111111', 'Alice');
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select lives_ok($$ select public.record_review_for_client('70000000-0000-0000-0000-000000000001',
  '[{"track_id": "71000000-0000-0000-0000-00000000000b", "version_id": "72000000-0000-0000-0000-0000000000b1", "verdict": "request_changes"}]',
  null, 'J.M.', 'call') $$, 'with the member''s own comment on that version, a change request needs no note');
rollback to savepoint commented;

-- A member records it, after commenting on B (Request changes needs the member's comment, #637).
insert into public.comments (track_id, version_id, at_ms, body, author_user_id, author_name) values
  ('71000000-0000-0000-0000-00000000000b', '72000000-0000-0000-0000-0000000000b1', null, 'J.M. by email: vocal up',
   'a1111111-1111-1111-1111-111111111111', 'Alice');
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select lives_ok($$ select public.record_review_for_client('70000000-0000-0000-0000-000000000001', (select j from v),
  'Sounds great, just the vocal', 'J.M.', 'email') $$, 'a studio member records a review for the client');
reset role;
select results_eq($$ select display_name, recorded_by, actor_id, arrived_via, note from public.review_submissions $$,
  $$ values ('J.M.', 'a1111111-1111-1111-1111-111111111111'::uuid, 'a1111111-1111-1111-1111-111111111111'::uuid, 'email', 'Sounds great, just the vocal') $$,
  'the submission is under the client''s name, recorded by the member, with how it arrived');
create temp table aid as select id from public.review_actions where action = 'approve';
grant select on aid to authenticated;
select is((select count(*)::int from public.review_actions where recorded_by = 'a1111111-1111-1111-1111-111111111111' and display_name = 'J.M.'), 2,
  'every action stores recorded_by');
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select is((select approved_version_number from public.project_review_status('70000000-0000-0000-0000-000000000001')
  where track_id = '71000000-0000-0000-0000-00000000000a'), 1, 'the recorded approval approves the track');
reset role;

-- Recording the same approval again adds nothing.
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select throws_ok($$ select public.record_review_for_client('70000000-0000-0000-0000-000000000001',
  '[{"track_id": "71000000-0000-0000-0000-00000000000a", "version_id": "72000000-0000-0000-0000-0000000000a1", "verdict": "approve"}]',
  null, 'J.M.', null) $$, '22023', null, 'the same client''s live recorded approval isn''t recorded twice');
-- Matched by the client's name (#373): another client's approval of the same version is still recorded.
reset role;
savepoint other_client;
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select lives_ok($$ select public.record_review_for_client('70000000-0000-0000-0000-000000000001',
  '[{"track_id": "71000000-0000-0000-0000-00000000000a", "version_id": "72000000-0000-0000-0000-0000000000a1", "verdict": "approve"}]',
  null, 'K.L.', null) $$, 'a different client''s approval of the same version is recorded');
reset role;
rollback to savepoint other_client;
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');

-- What each side reads.
select is((select approved_recorder from public.project_review_status('70000000-0000-0000-0000-000000000001')
           where track_id = '71000000-0000-0000-0000-00000000000a'), 'A.L.', 'members see who recorded the approval');
select is((select jsonb_array_length(live_approvals) from public.project_review_status('70000000-0000-0000-0000-000000000001')
           where track_id = '71000000-0000-0000-0000-00000000000a'), 1, 'members get the live approvals to withdraw');
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select results_eq($$ select approved_by, approved_recorder, live_approvals is null from public.project_review_status('70000000-0000-0000-0000-000000000001')
                     where track_id = '71000000-0000-0000-0000-00000000000a' $$,
  $$ values ('J.M.', 'the studio', true) $$, 'guests see "the studio", never who, and no approval ids');
select is((select requests -> 0 ->> 'recorder' from public.project_review_status('70000000-0000-0000-0000-000000000001')
           where track_id = '71000000-0000-0000-0000-00000000000b'), 'the studio', 'a recorded change request says so to guests');
-- The guest can't withdraw the recorded approval; the member can, logged as theirs.
select throws_ok($$ select public.withdraw_approval((select id from aid)) $$,
  '42501', null, 'a guest can''t withdraw an approval they didn''t make');
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select lives_ok($$ select public.withdraw_approval((select (live_approvals -> 0 ->> 'id')::uuid from public.project_review_status('70000000-0000-0000-0000-000000000001')
                   where track_id = '71000000-0000-0000-0000-00000000000a')) $$, 'the member withdraws the recorded approval at the client''s request');
reset role;

-- arrived_via belongs to recorded reviews only.
select throws_ok($$ insert into public.review_submissions (project_id, actor_id, display_name, note, arrived_via)
  values ('70000000-0000-0000-0000-000000000001', 'c3333333-3333-3333-3333-333333333333', 'Carol', 'x', 'email') $$,
  '23514', null, 'a client''s own review has no arrived_via');

-- The shared writer trusts its caller for who acts (#373): only the two public review functions may call it.
select ok(not has_function_privilege('anon', 'private.write_review(uuid, jsonb, text, text, uuid, uuid, text)', 'execute')
      and not has_function_privilege('authenticated', 'private.write_review(uuid, jsonb, text, text, uuid, uuid, text)', 'execute'),
  'write_review can''t be called from the API');

select * from finish();
rollback;
