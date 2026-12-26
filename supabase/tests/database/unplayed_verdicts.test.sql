-- A verdict keeps how much of the version its client had heard (ADR 0033 points 9 and 10, #956). Run: npm run db:test
-- The amount is the database's own total, not the browser's word; later plays don't change it; a recorded review and one
-- from before #956 have none; only the studio is told which verdicts came with no play recorded.
begin;
create extension if not exists pgtap with schema extensions;
select plan(19);
\ir helpers/app_reserves_storage.psql

-- Fixtures: engineer Alice; anonymous clients Carol and Dan on her project's link; two tracks with a version each.
select public.invite_user('alice@example.test');
insert into auth.users (id, email, aud, role, is_anonymous) values
  ('a1111111-1111-1111-1111-111111111111', 'alice@example.test', 'authenticated', 'authenticated', false),
  ('c3333333-3333-3333-3333-333333333333', null, 'authenticated', 'authenticated', true),
  ('d4444444-4444-4444-4444-444444444444', null, 'authenticated', 'authenticated', true);
insert into public.projects (id, workspace_id, created_by, title)
  select '95600000-0000-0000-0000-000000000001', workspace_id, user_id, 'Night drive'
  from public.workspace_members where user_id = 'a1111111-1111-1111-1111-111111111111';
insert into public.tracks (id, project_id, workspace_id, created_by, title)
  select t.id::uuid, p.id, p.workspace_id, p.created_by, t.title
  from public.projects p, (values ('95600000-0000-0000-0000-0000000000a1', 'A'), ('95600000-0000-0000-0000-0000000000b1', 'B')) t (id, title)
  where p.id = '95600000-0000-0000-0000-000000000001';
select set_config('request.jwt.claims', json_build_object('sub', 'a1111111-1111-1111-1111-111111111111', 'role', 'authenticated')::text, true);
insert into public.versions (id, track_id, version_number, object_key, original_filename, name, mime_type, size_bytes, created_by) values
  ('95600000-0000-0000-0000-0000000000a2', '95600000-0000-0000-0000-0000000000a1', 1, 'k/a.wav', 'a.wav', 'a', 'audio/wav', 10, 'a1111111-1111-1111-1111-111111111111'),
  ('95600000-0000-0000-0000-0000000000b2', '95600000-0000-0000-0000-0000000000b1', 1, 'k/b.wav', 'b.wav', 'b', 'audio/wav', 10, 'a1111111-1111-1111-1111-111111111111');
select set_config('request.jwt.claims', '', true);
insert into public.share_links (id, project_id, token, created_by) values
  ('95600000-0000-0000-0000-0000000000f1', '95600000-0000-0000-0000-000000000001', 'tok-unplayed-aaaaaaaaaaaaaaaaaaaaaaaaaa', 'a1111111-1111-1111-1111-111111111111');
insert into public.project_access (project_id, user_id, share_link_id)
  select '95600000-0000-0000-0000-000000000001', u::uuid, '95600000-0000-0000-0000-0000000000f1'
  from unnest(array['c3333333-3333-3333-3333-333333333333', 'd4444444-4444-4444-4444-444444444444']) u;
insert into public.comments (track_id, version_id, at_ms, body, author_user_id, author_name)
  select '95600000-0000-0000-0000-0000000000b1', '95600000-0000-0000-0000-0000000000b2', null, 'Says what should change', u::uuid, 'X'
  from unnest(array['c3333333-3333-3333-3333-333333333333', 'd4444444-4444-4444-4444-444444444444']) u;

create function pg_temp.login_as(uid uuid) returns void language sql as $$
  select set_config('role', 'authenticated', true),
         set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
$$;
-- The verdict on track `t` ('a' or 'b') as the browser sends it, with whatever `extra` it adds.
create function pg_temp.verdict(t text, v text, extra jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_array(jsonb_build_object('track_id', '95600000-0000-0000-0000-0000000000' || t || '1',
    'version_id', '95600000-0000-0000-0000-0000000000' || t || '2', 'verdict', v) || extra) $$;
create function pg_temp.submit(vs jsonb, nm text) returns uuid language sql as $$
  select public.submit_review('95600000-0000-0000-0000-000000000001', vs, null, nm) $$;
-- Past RLS: what each verdict kept, oldest first.
create function pg_temp.kept(nm text) returns bigint[] language sql security definer as $$
  select array_agg(heard_ms order by created_at) from public.review_actions where display_name = nm $$;
create function pg_temp.approvals() returns jsonb language sql as $$
  select jsonb_agg(jsonb_build_array(e ->> 'name', e -> 'unplayed'))
  from public.project_review_status('95600000-0000-0000-0000-000000000001') s, jsonb_array_elements(s.live_approvals) e
  where s.track_id = '95600000-0000-0000-0000-0000000000a1' $$;
create function pg_temp.requests() returns jsonb language sql as $$
  select requests from public.project_review_status('95600000-0000-0000-0000-000000000001')
  where track_id = '95600000-0000-0000-0000-0000000000b1' $$;

-- ---------- What a verdict keeps ----------
select pg_temp.login_as('d4444444-4444-4444-4444-444444444444');
select public.record_version_play('95600000-0000-0000-0000-0000000000a2', 4000);
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select lives_ok($$ select pg_temp.submit(pg_temp.verdict('a', 'approve', '{"heard_ms": 99999, "unplayed": false}'), 'Carol') $$,
  'a client who played nothing can still approve');
select is(pg_temp.kept('Carol'), array[0]::bigint[], 'and the approval keeps 0: not what the browser sent, nor what another client heard');
select pg_temp.login_as('d4444444-4444-4444-4444-444444444444');
select pg_temp.submit(pg_temp.verdict('a', 'approve'), 'Dan');
select is(pg_temp.kept('Dan'), array[4000]::bigint[], 'a client who played it keeps their own total');
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select pg_temp.submit(pg_temp.verdict('b', 'request_changes'), 'Carol');
select is(pg_temp.kept('Carol'), array[0, 0]::bigint[], 'a change request keeps it too');

-- ---------- Who is told ----------
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select is(pg_temp.approvals(), '[["Carol", true], ["Dan", false]]'::jsonb, 'the studio''s status says which approval had no play');
select is(pg_temp.requests() -> 0 -> 'unplayed', 'true'::jsonb, 'and which change request');
select results_eq(
  $$ select display_name, action, unplayed from public.project_approval_record('95600000-0000-0000-0000-000000000001') $$,
  $$ values ('Carol', 'approve', true), ('Dan', 'approve', false), ('Carol', 'request_changes', true) $$,
  'the studio''s approval record says it for each verdict');
select pg_temp.login_as('d4444444-4444-4444-4444-444444444444');
select ok(not (pg_temp.requests() -> 0) ? 'unplayed', 'a client''s status doesn''t say it');
select is((select count(*)::int from public.project_approval_record('95600000-0000-0000-0000-000000000001') where unplayed), 0,
  'nor does a client''s approval record');
select is((select count(*)::int from public.review_actions), 0, 'and a client reads no verdict rows at all');

-- ---------- Plays added or deleted after the review change nothing ----------
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select public.record_version_play('95600000-0000-0000-0000-0000000000a2', 60000);
select public.record_version_play('95600000-0000-0000-0000-0000000000b2', 5000);
reset role;
delete from public.version_plays where user_id = 'd4444444-4444-4444-4444-444444444444';
select is(pg_temp.kept('Carol') || pg_temp.kept('Dan'), array[0, 0, 4000]::bigint[], 'each verdict keeps what it had');
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select is(pg_temp.approvals(), '[["Carol", true], ["Dan", false]]'::jsonb, 'and the studio is told the same');

-- Asking again after listening: the client's latest request on the version speaks for them; the record keeps both.
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select pg_temp.submit(pg_temp.verdict('b', 'request_changes'), 'Carol');
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select is(jsonb_path_query_array(pg_temp.requests(), '$[*].unplayed'), '[false, false]'::jsonb, 'a request sent again after listening ends the first one''s caution');
select is((select array_agg(unplayed order by created_at) from public.project_approval_record('95600000-0000-0000-0000-000000000001')
  where action = 'request_changes'), array[true, false], 'the record still says the first one had no play');

-- ---------- Nothing stored, nothing said ----------
select public.record_review_for_client('95600000-0000-0000-0000-000000000001', pg_temp.verdict('a', 'approve'), null, 'Eve', 'call');
select is(pg_temp.kept('Eve'), array[null]::bigint[], 'a review the studio records keeps nothing');
select is(pg_temp.approvals() -> 2, '["Eve", false]'::jsonb, 'and has no caution');
reset role;
update public.review_actions set heard_ms = null where display_name = 'Carol'; -- as a review sent before #956
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select is(pg_temp.approvals() -> 0, '["Carol", false]'::jsonb, 'an older approval has no caution');
select is((select count(*)::int from public.project_approval_record('95600000-0000-0000-0000-000000000001') where unplayed), 0,
  'nor on the record');
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select throws_ok($$ update public.review_actions set heard_ms = 1 $$, '42501', null, 'a client cannot change what a verdict kept (raw API)');

select * from finish();
rollback;
