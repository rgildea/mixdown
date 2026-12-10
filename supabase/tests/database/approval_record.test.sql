-- The approval record and the withdrawn-approval line (#235). Run: npm run db:test
begin;
create extension if not exists pgtap with schema extensions;
select plan(28);
\ir helpers/app_reserves_storage.psql

select public.invite_user('alice@example.test');
select public.invite_user('bob@example.test');
insert into auth.users (id, email, aud, role, is_anonymous) values
  ('a1111111-1111-1111-1111-111111111111', 'alice@example.test', 'authenticated', 'authenticated', false),
  ('b2222222-2222-2222-2222-222222222222', 'bob@example.test', 'authenticated', 'authenticated', false),
  ('c3333333-3333-3333-3333-333333333333', null, 'authenticated', 'authenticated', true),   -- guest of Night drive
  ('d4444444-4444-4444-4444-444444444444', null, 'authenticated', 'authenticated', true);   -- guest of Day drive
insert into public.profiles (user_id, display_name) values ('a1111111-1111-1111-1111-111111111111', 'A.L.');
insert into public.projects (id, workspace_id, created_by, title)
  select s.id::uuid, workspace_id, user_id, s.t
  from public.workspace_members
  cross join (values ('70000000-0000-0000-0000-000000000001', 'Night drive'), ('70000000-0000-0000-0000-000000000002', 'Day drive')) s(id, t)
  where user_id = 'a1111111-1111-1111-1111-111111111111';
insert into public.tracks (id, workspace_id, created_by, title, project_id)
  select s.id::uuid, p.workspace_id, p.created_by, s.t, p.id
  from (values ('71000000-0000-0000-0000-00000000000a', 'A'), ('71000000-0000-0000-0000-00000000000b', 'B')) s(id, t)
  cross join public.projects p where p.id = '70000000-0000-0000-0000-000000000001';
select set_config('request.jwt.claims', json_build_object('sub', 'a1111111-1111-1111-1111-111111111111', 'role', 'authenticated')::text, true);
insert into public.versions (id, track_id, version_number, object_key, original_filename, name, mime_type, size_bytes, created_by, sha256) values
  ('72000000-0000-0000-0000-0000000000a1', '71000000-0000-0000-0000-00000000000a', 1, 'k/a1.wav', 'a.wav', 'a', 'audio/wav', 10, 'a1111111-1111-1111-1111-111111111111', repeat('a', 64)),
  ('72000000-0000-0000-0000-0000000000b1', '71000000-0000-0000-0000-00000000000b', 1, 'k/b1.wav', 'b.wav', 'b', 'audio/wav', 10, 'a1111111-1111-1111-1111-111111111111', null);
select set_config('request.jwt.claims', '', true);
insert into public.share_links (project_id, token, created_by) values
  ('70000000-0000-0000-0000-000000000001', 'tok-record-night-xxxxxxxxxxxxxxxxxxxxxxx', 'a1111111-1111-1111-1111-111111111111'),
  ('70000000-0000-0000-0000-000000000002', 'tok-record-day-xxxxxxxxxxxxxxxxxxxxxxxxx', 'a1111111-1111-1111-1111-111111111111');
insert into public.project_access (project_id, user_id, share_link_id)
  select l.project_id, g.uid::uuid, l.id from public.share_links l
  join (values ('70000000-0000-0000-0000-000000000001', 'c3333333-3333-3333-3333-333333333333'),
               ('70000000-0000-0000-0000-000000000002', 'd4444444-4444-4444-4444-444444444444')) g(pid, uid)
    on g.pid::uuid = l.project_id;

create function pg_temp.login_as(uid uuid) returns void language sql as $$
  select set_config('role', 'authenticated', true),
         set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
$$;

insert into public.comments (track_id, version_id, at_ms, body, author_user_id, author_name) values
  ('71000000-0000-0000-0000-00000000000b', '72000000-0000-0000-0000-0000000000b1', null, 'Says what should change (#637)', 'c3333333-3333-3333-3333-333333333333', 'Carol');
-- The history: the guest D.K. approves A and requests changes on B (overall note), then withdraws A; the studio records
-- J.M.'s approval of A, then withdraws it at the client's request.
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select public.submit_review('70000000-0000-0000-0000-000000000001', '[
  {"track_id": "71000000-0000-0000-0000-00000000000a", "version_id": "72000000-0000-0000-0000-0000000000a1", "verdict": "approve"},
  {"track_id": "71000000-0000-0000-0000-00000000000b", "version_id": "72000000-0000-0000-0000-0000000000b1", "verdict": "request_changes"}
]', 'Bass is muddy', 'D.K.');
select public.withdraw_approval((select a.action_id from public.project_approval_record('70000000-0000-0000-0000-000000000001') a
  where a.action = 'approve'));
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select public.record_review_for_client('70000000-0000-0000-0000-000000000001',
  '[{"track_id": "71000000-0000-0000-0000-00000000000a", "version_id": "72000000-0000-0000-0000-0000000000a1", "verdict": "approve"}]',
  'Said on the phone', 'J.M.', 'call');

-- ---------- What the record holds (a guest's view) ----------
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select results_eq(
  $$ select s.title, r.version_number, r.action, r.display_name, r.recorder, r.withdrawn_by
     from public.project_approval_record('70000000-0000-0000-0000-000000000001') r join public.tracks s on s.id = r.track_id
     order by r.created_at, s.title $$,
  $$ values ('A', 1, 'approve', 'D.K.', null::text, 'D.K.'),
            ('B', 1, 'request_changes', 'D.K.', null, null),
            ('A', 1, 'approve', 'J.M.', 'the studio', null) $$,
  'a guest sees every approval and change request, oldest first; withdrawals fold into the approval, not rows of their own');
select ok((select withdrawn_at > created_at from public.project_approval_record('70000000-0000-0000-0000-000000000001')
  where display_name = 'D.K.' and action = 'approve'), 'a withdrawn approval says when it was withdrawn');
select is((select array_agg(note order by created_at) from public.project_approval_record('70000000-0000-0000-0000-000000000001')
  where display_name = 'D.K.'), array['Bass is muddy', 'Bass is muddy'], 'the overall note shows on each action it was sent with');
select is((select file_sha256 from public.project_approval_record('70000000-0000-0000-0000-000000000001')
  where display_name = 'J.M.'), repeat('a', 64), 'each action carries the reviewed file''s SHA-256');
select results_eq(
  $$ select count(distinct submission_id)::int, count(*)::int from public.project_approval_record('70000000-0000-0000-0000-000000000001')
     group by display_name order by display_name $$,
  $$ values (1, 2), (1, 1) $$,
  'each action names its review (#466): D.K.''s two verdicts share one, J.M.''s recorded review has its own');
-- Another guest of the same project: every row, but not D.K.'s note to the studio, nor the studio's recorded note.
reset role;
insert into auth.users (id, email, aud, role, is_anonymous) values
  ('e5555555-5555-5555-5555-555555555555', null, 'authenticated', 'authenticated', true);
insert into public.project_access (project_id, user_id, share_link_id)
  select project_id, 'e5555555-5555-5555-5555-555555555555', id from public.share_links
  where project_id = '70000000-0000-0000-0000-000000000001';
select pg_temp.login_as('e5555555-5555-5555-5555-555555555555');
select is((select count(*)::int from public.project_approval_record('70000000-0000-0000-0000-000000000001')
  where note is not null), 0, 'another guest of the project sees no one else''s overall note');
select is((select count(*)::int from public.project_approval_record('70000000-0000-0000-0000-000000000001')), 3,
  '…but sees every action');
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select is((select file_sha256 from public.project_approval_record('70000000-0000-0000-0000-000000000001')
  where action = 'request_changes'), null, 'a version uploaded without a hash has none');

-- ---------- The withdrawn line (project_review_status.withdrawn) ----------
select is((select withdrawn ->> 'name' from public.project_review_status('70000000-0000-0000-0000-000000000001')
  where track_id = '71000000-0000-0000-0000-00000000000a'), 'D.K.', 'status names the withdrawn approval''s reviewer');
select is((select withdrawn from public.project_review_status('70000000-0000-0000-0000-000000000001')
  where track_id = '71000000-0000-0000-0000-00000000000b'), null, 'a track with no withdrawn approval has none');
select is((select approved_by from public.project_review_status('70000000-0000-0000-0000-000000000001')
  where track_id = '71000000-0000-0000-0000-00000000000a'), 'J.M.', 'the recorded approval still stands');

-- The studio withdraws J.M.'s recorded approval: guests see "the studio", members the member's name.
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select public.withdraw_approval((select a.action_id from public.project_approval_record('70000000-0000-0000-0000-000000000001') a
  where a.display_name = 'J.M.'));
select results_eq(
  $$ select display_name, recorder, withdrawn_by from public.project_approval_record('70000000-0000-0000-0000-000000000001')
     where action = 'approve' order by created_at $$,
  $$ values ('D.K.', null::text, 'D.K.'), ('J.M.', 'A.L.', 'A.L.') $$,
  'a member sees who recorded and who withdrew by name');
select is((select count(*)::int from public.project_approval_record('70000000-0000-0000-0000-000000000001')
  where note = 'Bass is muddy'), 2, 'members see every overall note');
select is((select withdrawn ->> 'name' from public.project_review_status('70000000-0000-0000-0000-000000000001')
  where track_id = '71000000-0000-0000-0000-00000000000a'), 'J.M.', 'the line shows the latest withdrawn approval');
select ok((select (withdrawn ->> 'withdrawn_at')::timestamptz > (withdrawn ->> 'approved_at')::timestamptz
  from public.project_review_status('70000000-0000-0000-0000-000000000001')
  where track_id = '71000000-0000-0000-0000-00000000000a'), 'the line has both times');
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select is((select withdrawn_by from public.project_approval_record('70000000-0000-0000-0000-000000000001')
  where display_name = 'J.M.'), 'the studio', 'a guest never sees which member withdrew');

-- A new current version: the line belongs to the old one, so it goes; the record keeps every row.
reset role;
select set_config('request.jwt.claims', json_build_object('sub', 'a1111111-1111-1111-1111-111111111111', 'role', 'authenticated')::text, true);
insert into public.versions (id, track_id, version_number, object_key, original_filename, name, mime_type, size_bytes, created_by) values
  ('72000000-0000-0000-0000-0000000000a2', '71000000-0000-0000-0000-00000000000a', 2, 'k/a2.wav', 'a.wav', 'a', 'audio/wav', 10, 'a1111111-1111-1111-1111-111111111111');
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select is((select withdrawn from public.project_review_status('70000000-0000-0000-0000-000000000001')
  where track_id = '71000000-0000-0000-0000-00000000000a'), null, 'a new current version has no withdrawn line');
select is((select count(*)::int from public.project_approval_record('70000000-0000-0000-0000-000000000001')), 3,
  'the record keeps older versions'' actions');

-- ---------- Who can read it ----------
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select is((select count(*)::int from public.project_approval_record('70000000-0000-0000-0000-000000000001')), 3,
  'studio members read the record');
select pg_temp.login_as('b2222222-2222-2222-2222-222222222222');
select is((select count(*)::int from public.project_approval_record('70000000-0000-0000-0000-000000000001')), 0,
  'another studio reads nothing');
select pg_temp.login_as('d4444444-4444-4444-4444-444444444444');
select is((select count(*)::int from public.project_approval_record('70000000-0000-0000-0000-000000000001')), 0,
  'a guest of another project reads nothing');
select is((select count(*)::int from public.project_approval_record('70000000-0000-0000-0000-000000000002')), 0,
  'a guest reads an empty record for their own project with no reviews');
reset role;
set local role anon;
select throws_ok($$ select * from public.project_approval_record('70000000-0000-0000-0000-000000000001') $$,
  '42501', null, 'anon can''t read the record (execute revoked)');
reset role;
update public.share_links set revoked_at = now() where project_id = '70000000-0000-0000-0000-000000000001';
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select is((select count(*)::int from public.project_approval_record('70000000-0000-0000-0000-000000000001')), 0,
  'a revoked guest reads nothing');
select is((select count(*)::int from public.project_review_status('70000000-0000-0000-0000-000000000001')), 0,
  'nor any status');
reset role;
select ok(pg_get_function_result('public.project_approval_record(uuid)'::regprocedure) !~ '(actor_id|recorded_by)',
  'project_approval_record never returns actor_id or recorded_by');
select ok(pg_get_function_result('public.project_review_status(uuid)'::regprocedure) !~ '(actor_id|recorded_by)',
  'project_review_status never returns actor_id or recorded_by');
select ok(obj_description('public.project_review_status(uuid)'::regprocedure, 'pg_proc') like '%#235%',
  'project_review_status keeps a comment after being created again');

select * from finish();
rollback;
