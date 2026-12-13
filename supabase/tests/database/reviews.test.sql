-- Submitted reviews (ADR 0020, #93). Run: npm run db:test
-- Guests with a live project grant submit a review (verdict per track + note; Request changes says why, #292); only current versions; one approval
-- counts per version; Approved wins over an open request; withdraw; members-only table reads; definer-only writes.
begin;
create extension if not exists pgtap with schema extensions;
select plan(82);
\ir helpers/app_reserves_storage.psql

-- Fixtures: engineers Alice and Bob (separate studios); anonymous guests Carol, Dave (Night drive) and Erin (Bob's).
select public.invite_user('alice@example.test'), public.invite_user('bob@example.test');
insert into auth.users (id, email, aud, role, is_anonymous) values
  ('a1111111-1111-1111-1111-111111111111', 'alice@example.test', 'authenticated', 'authenticated', false),
  ('b2222222-2222-2222-2222-222222222222', 'bob@example.test',   'authenticated', 'authenticated', false),
  ('c3333333-3333-3333-3333-333333333333', null, 'authenticated', 'authenticated', true),
  ('d4444444-4444-4444-4444-444444444444', null, 'authenticated', 'authenticated', true),
  ('e5555555-5555-5555-5555-555555555555', null, 'authenticated', 'authenticated', true);

create temp table fx (k text primary key, v uuid);
grant select, insert on fx to authenticated;
insert into fx select 'alice_ws', workspace_id from public.workspace_members where user_id = 'a1111111-1111-1111-1111-111111111111';
insert into fx select 'bob_ws',   workspace_id from public.workspace_members where user_id = 'b2222222-2222-2222-2222-222222222222';
-- Night drive (P: tracks A, B, C) and Other (Q: track Q1) are Alice's; Bob's (R: track R1).
insert into public.projects (id, workspace_id, created_by, title) values
  ('70000000-0000-0000-0000-000000000001', (select v from fx where k = 'alice_ws'), 'a1111111-1111-1111-1111-111111111111', 'Night drive'),
  ('70000000-0000-0000-0000-000000000002', (select v from fx where k = 'alice_ws'), 'a1111111-1111-1111-1111-111111111111', 'Other'),
  ('70000000-0000-0000-0000-000000000003', (select v from fx where k = 'bob_ws'),   'b2222222-2222-2222-2222-222222222222', 'Bob');
insert into public.tracks (id, workspace_id, created_by, title, project_id)
  select s.id::uuid, p.workspace_id, p.created_by, s.t, p.id
  from (values ('71000000-0000-0000-0000-00000000000a', 'A', '70000000-0000-0000-0000-000000000001'),
               ('71000000-0000-0000-0000-00000000000b', 'B', '70000000-0000-0000-0000-000000000001'),
               ('71000000-0000-0000-0000-00000000000c', 'C', '70000000-0000-0000-0000-000000000001'),
               ('71000000-0000-0000-0000-00000000000d', 'Q1', '70000000-0000-0000-0000-000000000002'),
               ('71000000-0000-0000-0000-00000000000e', 'R1', '70000000-0000-0000-0000-000000000003')) s(id, t, pid)
  join public.projects p on p.id = s.pid::uuid;
-- Version n of a track with a fixed id; inserting makes it current (#90). Inserted as the track's owner (#138: the
-- version-number trigger checks membership), then the caller's claims come back.
create function pg_temp.add_version(id uuid, track uuid, n int) returns void language plpgsql as $$
declare
  prev text := current_setting('request.jwt.claims', true);
  owner uuid := (select s.created_by from public.tracks s where s.id = track);
begin
  perform set_config('request.jwt.claims', json_build_object('sub', owner, 'role', 'authenticated')::text, true);
  insert into public.versions (id, track_id, version_number, object_key, original_filename, name, mime_type, size_bytes, created_by)
  values (id, track, n, track || '/v' || n || '-' || gen_random_uuid() || '.wav', 'a.wav', 'a', 'audio/wav', 10, owner);
  perform set_config('request.jwt.claims', coalesce(prev, ''), true);
end;
$$;
select pg_temp.add_version('72000000-0000-0000-0000-0000000000a1', '71000000-0000-0000-0000-00000000000a', 1);
select pg_temp.add_version('72000000-0000-0000-0000-0000000000b1', '71000000-0000-0000-0000-00000000000b', 1);
select pg_temp.add_version('72000000-0000-0000-0000-0000000000c1', '71000000-0000-0000-0000-00000000000c', 1);
select pg_temp.add_version('72000000-0000-0000-0000-0000000000d1', '71000000-0000-0000-0000-00000000000d', 1);
select pg_temp.add_version('72000000-0000-0000-0000-0000000000e1', '71000000-0000-0000-0000-00000000000e', 1);
insert into public.share_links (project_id, token, created_by) values
  ('70000000-0000-0000-0000-000000000001', 'tok-rev-p-xxxxxxxxxxxxxxxxxxxxxxxxxxxx', 'a1111111-1111-1111-1111-111111111111'),
  ('70000000-0000-0000-0000-000000000002', 'tok-rev-q-xxxxxxxxxxxxxxxxxxxxxxxxxxxx', 'a1111111-1111-1111-1111-111111111111'),
  ('70000000-0000-0000-0000-000000000003', 'tok-rev-r-xxxxxxxxxxxxxxxxxxxxxxxxxxxx', 'b2222222-2222-2222-2222-222222222222');
-- Alice also holds a grant on her own project (e.g. she redeemed a link before joining, #19).
insert into public.project_access (project_id, user_id, share_link_id)
  select project_id, 'a1111111-1111-1111-1111-111111111111', id from public.share_links where token like 'tok-rev-p-%';

create function pg_temp.login_as(uid uuid) returns void language sql as $$
  select set_config('role', 'authenticated', true),
         set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
$$;
-- A one-verdict list.
create function pg_temp.v1(track text, ver text, verdict text) returns jsonb language sql as $$
  select jsonb_build_array(jsonb_build_object('track_id', track, 'version_id', ver, 'verdict', verdict));
$$;
-- A comment by `who` on a version (#292: a change request's reason), written past RLS; returns its id.
create function pg_temp.comment(who uuid, track uuid, ver uuid) returns uuid language sql security definer as $$
  insert into public.comments (track_id, version_id, at_ms, body, author_user_id, author_name)
  values (track, ver, 1000, 'Vocal too quiet here', who, 'X') returning id;
$$;
create function pg_temp.resolve(c uuid) returns void language sql security definer as $$
  update public.comments set resolved_at = now(), resolved_by_name = 'Alice' where id = c;
$$;
-- Status row of a track, as the logged-in user.
create function pg_temp.approved_by(track uuid) returns text language sql as $$
  select approved_by from public.project_review_status((select project_id from public.tracks where id = track)) where track_id = track;
$$;
create function pg_temp.requested(track uuid) returns text[] language sql as $$
  select requested_by from public.project_review_status((select project_id from public.tracks where id = track)) where track_id = track;
$$;
-- The newest version with a live approval, as the logged-in user sees it.
create function pg_temp.approved_version(track uuid) returns int language sql as $$
  select approved_version_number from public.project_review_status((select project_id from public.tracks where id = track)) where track_id = track;
$$;
create function pg_temp.n_submissions() returns int language sql security definer as $$
  select count(*)::int from public.review_submissions;
$$;
create function pg_temp.action_id(track uuid, ver uuid, who uuid) returns uuid language sql security definer as $$
  select id from public.review_actions where track_id = track and version_id = ver and actor_id = who and action = 'approve'
  order by created_at desc limit 1;
$$;

-- Guests redeem their links.
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select public.redeem_share_link('tok-rev-p-xxxxxxxxxxxxxxxxxxxxxxxxxxxx'), public.redeem_share_link('tok-rev-q-xxxxxxxxxxxxxxxxxxxxxxxxxxxx');
select pg_temp.login_as('d4444444-4444-4444-4444-444444444444');
select public.redeem_share_link('tok-rev-p-xxxxxxxxxxxxxxxxxxxxxxxxxxxx');
select pg_temp.login_as('e5555555-5555-5555-5555-555555555555');
select public.redeem_share_link('tok-rev-r-xxxxxxxxxxxxxxxxxxxxxxxxxxxx');

-- ---------- A guest submits a review ----------
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
-- Carol says what should change on B in a comment (#292), then requests changes on it.
insert into fx values ('carol_b1', pg_temp.comment('c3333333-3333-3333-3333-333333333333', '71000000-0000-0000-0000-00000000000b', '72000000-0000-0000-0000-0000000000b1'));
select lives_ok($$ select public.submit_review('70000000-0000-0000-0000-000000000001',
  '[{"track_id":"71000000-0000-0000-0000-00000000000a","version_id":"72000000-0000-0000-0000-0000000000a1","verdict":"approve"},
    {"track_id":"71000000-0000-0000-0000-00000000000b","version_id":"72000000-0000-0000-0000-0000000000b1","verdict":"request_changes"}]',
  null, 'Carol') $$, 'a guest with a live grant submits a review approving the current version');
select is(pg_temp.approved_by('71000000-0000-0000-0000-00000000000a'), 'Carol', 'A is approved by Carol');
select is(pg_temp.approved_version('71000000-0000-0000-0000-00000000000a'), 1, 'the newest approved version is v1');
select is(pg_temp.requested('71000000-0000-0000-0000-00000000000b'), array['Carol'], 'B has Carol''s open request');
select is((select requests from public.project_review_status('70000000-0000-0000-0000-000000000001')
           where track_id = '71000000-0000-0000-0000-00000000000b'),
  '[{"name":"Carol","recorder":null}]'::jsonb, 'the guest reads the request: a name, no note (#292)');
select is((select note from public.review_submissions), null, 'a guest reads no submission rows from the table');
-- Checked at submit only (#292): deleting the reason later leaves the request open.
select lives_ok($$ select public.delete_comment((select v from fx where k = 'carol_b1')) $$, 'Carol deletes her comment on B after submitting');
select is(pg_temp.requested('71000000-0000-0000-0000-00000000000b'), array['Carol'],
  'Carol deleting her comment after submitting leaves her request open');
select is((select count(*)::int from public.review_actions), 0, 'a guest reads no action rows from the table');

-- Request changes must say why (#292, #637): the caller's comment on that track's version (the note only with comments off).
select throws_ok($$ select public.submit_review('70000000-0000-0000-0000-000000000001',
  pg_temp.v1('71000000-0000-0000-0000-00000000000c', '72000000-0000-0000-0000-0000000000c1', 'request_changes'), null, 'Carol') $$,
  '22023', 'Say what should change: comment on each track you request changes on',
  'Request changes with no comment from the caller on that track and no overall note is refused');
select pg_temp.comment('d4444444-4444-4444-4444-444444444444', '71000000-0000-0000-0000-00000000000c', '72000000-0000-0000-0000-0000000000c1');
select throws_ok($$ select public.submit_review('70000000-0000-0000-0000-000000000001',
  pg_temp.v1('71000000-0000-0000-0000-00000000000c', '72000000-0000-0000-0000-0000000000c1', 'request_changes'), E' \n', 'Carol') $$,
  '22023', 'Say what should change: comment on each track you request changes on',
  'another reviewer''s comment on the track, or a blank note, doesn''t count as the caller''s reason');
select throws_ok($$ select public.submit_review('70000000-0000-0000-0000-000000000001',
  '[{"track_id":"71000000-0000-0000-0000-00000000000b","version_id":"72000000-0000-0000-0000-0000000000b1","verdict":"approve"},
    {"track_id":"71000000-0000-0000-0000-00000000000c","version_id":"72000000-0000-0000-0000-0000000000c1","verdict":"request_changes"}]',
  null, 'Carol') $$,
  '22023', 'Say what should change: comment on each track you request changes on',
  'the caller''s comment on another track doesn''t count, and nothing is written');
select throws_ok($$ select public.submit_review('70000000-0000-0000-0000-000000000001',
  pg_temp.v1('71000000-0000-0000-0000-00000000000c', '72000000-0000-0000-0000-0000000000c1', 'request_changes'),
  'The low end on C is muddy', 'Carol') $$,
  '22023', 'Say what should change: comment on each track you request changes on',
  'the overall note doesn''t stand in for a comment on the track (#637)');
-- One switch for comments and reviews (#639): with it off for the guest's link, no review at all, not even one with a
-- note or an approval; a member still records one for the client.
savepoint comments_off;
reset role;
update public.share_links set clients_can_comment = false where project_id = '70000000-0000-0000-0000-000000000001';
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select throws_ok($$ select public.submit_review('70000000-0000-0000-0000-000000000001',
  pg_temp.v1('71000000-0000-0000-0000-00000000000c', '72000000-0000-0000-0000-0000000000c1', 'request_changes'),
  'The low end on C is muddy', 'Carol') $$,
  '42501', 'Comments and reviews are off for this link',
  'switch off: a Request changes with a note is refused (the note no longer stands in, #639)');
select throws_ok($$ select public.submit_review('70000000-0000-0000-0000-000000000001',
  pg_temp.v1('71000000-0000-0000-0000-00000000000a', '72000000-0000-0000-0000-0000000000a1', 'approve'), null, 'Carol') $$,
  '42501', 'Comments and reviews are off for this link', 'switch off: an approval is refused too');
select throws_ok($$ select public.submit_review('70000000-0000-0000-0000-000000000001', '[]', 'Just a note', 'Carol') $$,
  '42501', 'Comments and reviews are off for this link', 'switch off: a note-only review is refused too');
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select lives_ok($$ select public.record_review_for_client('70000000-0000-0000-0000-000000000001',
  pg_temp.v1('71000000-0000-0000-0000-00000000000a', '72000000-0000-0000-0000-0000000000a1', 'approve'), null, 'Carol', 'email') $$,
  'switch off: a member still records the client''s review');
rollback to savepoint comments_off;
savepoint resolved;
select pg_temp.resolve(pg_temp.comment('c3333333-3333-3333-3333-333333333333', '71000000-0000-0000-0000-00000000000c', '72000000-0000-0000-0000-0000000000c1'));
select lives_ok($$ select public.submit_review('70000000-0000-0000-0000-000000000001',
  pg_temp.v1('71000000-0000-0000-0000-00000000000c', '72000000-0000-0000-0000-0000000000c1', 'request_changes'), null, 'Carol') $$,
  'the caller''s resolved comment on that version still counts as the reason');
rollback to savepoint resolved;
select throws_ok($$ select public.submit_review('70000000-0000-0000-0000-000000000001', '[]', E'\r\n', 'Carol') $$,
  '22023', 'The review is empty', 'an overall note of only line breaks counts as no note');
select throws_ok($$ select public.submit_review('70000000-0000-0000-0000-000000000001', '[]', 'hi', E'\t\n') $$,
  '22023', 'Enter your name', 'a name of only tabs and line breaks is refused');
select throws_ok($$ select public.submit_review('70000000-0000-0000-0000-000000000001', '[]', null, 'Carol') $$,
  '22023', 'The review is empty', 'an empty review is refused');
select throws_ok($$ select public.submit_review('70000000-0000-0000-0000-000000000001',
  pg_temp.v1('71000000-0000-0000-0000-00000000000c', '72000000-0000-0000-0000-0000000000c1', 'love it'), null, 'Carol') $$,
  '22023', 'Unknown verdict', 'an unknown verdict is refused');
select throws_ok($$ select public.submit_review('70000000-0000-0000-0000-000000000001',
  pg_temp.v1('71000000-0000-0000-0000-00000000000c', '72000000-0000-0000-0000-0000000000c1', 'approve'), null, '  ') $$,
  '22023', 'Enter your name', 'a review needs a name');
select throws_ok($$ select public.submit_review('70000000-0000-0000-0000-000000000001',
  '[{"track_id":"71000000-0000-0000-0000-00000000000c","version_id":"72000000-0000-0000-0000-0000000000c1","verdict":"approve"},
    {"track_id":"71000000-0000-0000-0000-00000000000C","version_id":"72000000-0000-0000-0000-0000000000c1","verdict":"request_changes"}]',
  'x', 'Carol') $$, '22023', 'One verdict per track', 'the same track twice (ids in different letter case) is refused');
select throws_ok($$ select public.submit_review('70000000-0000-0000-0000-000000000001',
  pg_temp.v1('------------------------------------', '72000000-0000-0000-0000-0000000000c1', 'approve'), null, 'Carol') $$,
  '22023', 'Unknown verdict', 'an id that isn''t a UUID is refused as a bad verdict');
select lives_ok($$ select public.submit_review('70000000-0000-0000-0000-000000000001', '[]', 'Just a note', 'Carol') $$,
  'a note-only review is accepted');

-- Approving again what you already approved adds nothing, and writes no empty submission.
select throws_ok($$ select public.submit_review('70000000-0000-0000-0000-000000000001',
  pg_temp.v1('71000000-0000-0000-0000-00000000000a', '72000000-0000-0000-0000-0000000000a1', 'approve'), null, 'Carol') $$,
  '22023', 'You already approved those tracks', 'a repeat-only approval with no note is refused');
select is(pg_temp.n_submissions(), 2, '…and writes no submission');
select is((select also_approved from public.project_review_status('70000000-0000-0000-0000-000000000001')
  where track_id = '71000000-0000-0000-0000-00000000000a'), '{}'::text[], 'a guest''s second approval of the same version adds no row');

-- ---------- Access ----------
select throws_ok($$ select public.submit_review('70000000-0000-0000-0000-000000000001',
  pg_temp.v1('71000000-0000-0000-0000-00000000000d', '72000000-0000-0000-0000-0000000000d1', 'approve'), null, 'Carol') $$,
  '42501', 'That track is not in this project', 'a verdict for a track of another project is refused');
select throws_ok($$ select public.submit_review('70000000-0000-0000-0000-000000000002',
  pg_temp.v1('71000000-0000-0000-0000-00000000000a', '72000000-0000-0000-0000-0000000000a1', 'approve'), null, 'Carol') $$,
  '42501', 'That track is not in this project', 'a granted track passed with a foreign project_id is refused');
select throws_ok($$ select public.submit_review('70000000-0000-0000-0000-000000000003', '[]', 'hi', 'Carol') $$,
  '42501', 'No access to this project', 'a note-only review on a project the caller can''t access is refused');
select pg_temp.login_as('e5555555-5555-5555-5555-555555555555');
select throws_ok($$ select public.submit_review('70000000-0000-0000-0000-000000000001',
  pg_temp.v1('71000000-0000-0000-0000-00000000000a', '72000000-0000-0000-0000-0000000000a1', 'approve'), null, 'Erin') $$,
  '42501', 'No access to this project', 'a guest of another project can''t submit');
select is((select count(*)::int from public.project_review_status('70000000-0000-0000-0000-000000000001')), 0,
  'project_review_status returns nothing to a guest of another project');
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select throws_ok($$ select public.submit_review('70000000-0000-0000-0000-000000000001',
  pg_temp.v1('71000000-0000-0000-0000-00000000000a', '72000000-0000-0000-0000-0000000000a1', 'approve'), null, 'Alice') $$,
  '42501', 'Studio members record reviews for the client', 'a member (even one holding a grant) can''t use the guest function');
select is((select count(*)::int from public.review_submissions), 2, 'members read their project''s submissions');
select is((select count(*)::int from public.review_actions), 2, 'members read their tracks'' actions');
select hasnt_column('public', 'review_actions', 'note', 'review_actions has no track note column (#292)');
select is((select count(*)::int from public.project_review_status('70000000-0000-0000-0000-000000000001')), 3,
  'members read status for every track');
select pg_temp.login_as('b2222222-2222-2222-2222-222222222222');
select is((select count(*)::int from public.review_submissions), 0, 'another studio reads no submissions');
select is((select count(*)::int from public.project_review_status('70000000-0000-0000-0000-000000000001')), 0,
  'another studio reads no status');
reset role;
set local role anon;
select throws_ok($$ select public.submit_review('70000000-0000-0000-0000-000000000001', '[]', 'x', 'x') $$,
  '42501', null, 'anon can''t submit (execute revoked)');
select throws_ok($$ select * from public.project_review_status('70000000-0000-0000-0000-000000000001') $$,
  '42501', null, 'anon can''t read status (execute revoked)');
select throws_ok($$ select public.withdraw_approval(gen_random_uuid()) $$, '42501', null, 'anon can''t withdraw');
reset role;

-- ---------- Direct writes are refused ----------
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select throws_ok($$ insert into public.review_submissions (project_id, actor_id, display_name)
  values ('70000000-0000-0000-0000-000000000001', 'c3333333-3333-3333-3333-333333333333', 'Carol') $$,
  '42501', null, 'guests can''t insert submissions directly');
select throws_ok($$ insert into public.review_actions (submission_id, track_id, version_id, action, actor_id, display_name)
  values (gen_random_uuid(), '71000000-0000-0000-0000-00000000000c', '72000000-0000-0000-0000-0000000000c1', 'approve',
          'c3333333-3333-3333-3333-333333333333', 'Carol') $$, '42501', null, 'guests can''t insert actions directly');
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select throws_ok($$ delete from public.review_actions $$, '42501', null, 'members can''t delete actions');
select throws_ok($$ update public.review_submissions set note = 'x' $$, '42501', null, 'members can''t edit submissions');
reset role;
select throws_ok($$ update public.review_actions set display_name = E'\tCarol' $$, '23514', null,
  'an action''s name can''t start with a tab (check)');
select throws_ok($$ update public.review_submissions set note = E'Hi\r\n' $$, '23514', null,
  'an overall note can''t end in a line break (check)');
select throws_ok($$ update public.review_submissions set display_name = E'Carol\n' $$, '23514', null,
  'a submission''s name can''t end in a line break (check)');
select ok(pg_get_function_result('public.project_review_status(uuid)'::regprocedure) !~ '(actor_id|recorded_by)',
  'project_review_status never returns actor_id or recorded_by');

-- ---------- Only current versions ----------
select pg_temp.add_version('72000000-0000-0000-0000-0000000000a2', '71000000-0000-0000-0000-00000000000a', 2);
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select is(pg_temp.approved_by('71000000-0000-0000-0000-00000000000a'), null, 'a new upload puts A back in review');
select is((select approved_version_number from public.project_review_status('70000000-0000-0000-0000-000000000001')
  where track_id = '71000000-0000-0000-0000-00000000000a'), 1, '…and still reports v1 approved');
select throws_ok($$ select public.submit_review('70000000-0000-0000-0000-000000000001',
  '[{"track_id":"71000000-0000-0000-0000-00000000000c","version_id":"72000000-0000-0000-0000-0000000000c1","verdict":"approve"},
    {"track_id":"71000000-0000-0000-0000-00000000000a","version_id":"72000000-0000-0000-0000-0000000000a1","verdict":"approve"}]',
  null, 'Carol') $$, 'MX409', 'stale_version', 'a submission with a non-current version is refused');
select is(pg_temp.n_submissions(), 2, '…whole: nothing was written');

-- Approve v1, approve v2, make v1 current → approved, and the newest approved version is v2.
select public.submit_review('70000000-0000-0000-0000-000000000001',
  pg_temp.v1('71000000-0000-0000-0000-00000000000a', '72000000-0000-0000-0000-0000000000a2', 'approve'), null, 'Carol');
reset role;
update public.tracks set current_version_id = '72000000-0000-0000-0000-0000000000a1' where id = '71000000-0000-0000-0000-00000000000a';
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select is(pg_temp.approved_by('71000000-0000-0000-0000-00000000000a'), 'Carol', 'approve v1, approve v2, make v1 current: approved');
select is(pg_temp.approved_version('71000000-0000-0000-0000-00000000000a'), 2, '…and the newest approved version is v2');

-- ---------- Disagreement: Approved wins, the request stays open beside it ----------
select pg_temp.login_as('d4444444-4444-4444-4444-444444444444');
select public.submit_review('70000000-0000-0000-0000-000000000001',
  pg_temp.v1('71000000-0000-0000-0000-00000000000b', '72000000-0000-0000-0000-0000000000b1', 'approve'), null, 'Dave');
select is(pg_temp.approved_by('71000000-0000-0000-0000-00000000000b'), 'Dave', 'request then approve the same version: approved');
select is(pg_temp.requested('71000000-0000-0000-0000-00000000000b'), array['Carol'], '…with Carol''s request still open');
select public.submit_review('70000000-0000-0000-0000-000000000001',
  pg_temp.v1('71000000-0000-0000-0000-00000000000c', '72000000-0000-0000-0000-0000000000c1', 'approve'), null, 'Dave');
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select pg_temp.comment('c3333333-3333-3333-3333-333333333333', '71000000-0000-0000-0000-00000000000c', '72000000-0000-0000-0000-0000000000c1');
select public.submit_review('70000000-0000-0000-0000-000000000001',
  pg_temp.v1('71000000-0000-0000-0000-00000000000c', '72000000-0000-0000-0000-0000000000c1', 'request_changes'), 'Hmm', 'Carol');
select is(pg_temp.approved_by('71000000-0000-0000-0000-00000000000c'), 'Dave', 'approve then request on the same version: approved');
select is(pg_temp.requested('71000000-0000-0000-0000-00000000000c'), array['Carol'], '…with the request open');

-- Approve v1, request changes on v2, make v1 current → approved with no open request.
reset role;
select pg_temp.add_version('72000000-0000-0000-0000-0000000000b2', '71000000-0000-0000-0000-00000000000b', 2);
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select pg_temp.comment('c3333333-3333-3333-3333-333333333333', '71000000-0000-0000-0000-00000000000b', '72000000-0000-0000-0000-0000000000b1');
select throws_ok($$ select public.submit_review('70000000-0000-0000-0000-000000000001',
  pg_temp.v1('71000000-0000-0000-0000-00000000000b', '72000000-0000-0000-0000-0000000000b2', 'request_changes'), null, 'Carol') $$,
  '22023', 'Say what should change: comment on each track you request changes on',
  'the caller''s comment on an older version of the track doesn''t count for the current one');
select pg_temp.comment('c3333333-3333-3333-3333-333333333333', '71000000-0000-0000-0000-00000000000b', '72000000-0000-0000-0000-0000000000b2');
select public.submit_review('70000000-0000-0000-0000-000000000001',
  pg_temp.v1('71000000-0000-0000-0000-00000000000b', '72000000-0000-0000-0000-0000000000b2', 'request_changes'), 'v2 worse', 'Carol');
reset role;
update public.tracks set current_version_id = '72000000-0000-0000-0000-0000000000b1' where id = '71000000-0000-0000-0000-00000000000b';
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select is(pg_temp.requested('71000000-0000-0000-0000-00000000000b'), array['Carol'],
  'make v1 current: only v1''s own request is open, not v2''s');

-- ---------- One approval counts; withdraw ----------
select public.submit_review('70000000-0000-0000-0000-000000000001',
  pg_temp.v1('71000000-0000-0000-0000-00000000000c', '72000000-0000-0000-0000-0000000000c1', 'approve'), null, 'Carol');
select is((select also_approved from public.project_review_status('70000000-0000-0000-0000-000000000001')
  where track_id = '71000000-0000-0000-0000-00000000000c'), array['Carol'], 'a second approval of C v1 is "also approved"');
select throws_ok(format('select public.withdraw_approval(%L)', pg_temp.action_id('71000000-0000-0000-0000-00000000000c',
  '72000000-0000-0000-0000-0000000000c1', 'd4444444-4444-4444-4444-444444444444')), '42501', null,
  'a guest can''t withdraw someone else''s approval');
select pg_temp.login_as('b2222222-2222-2222-2222-222222222222');
select throws_ok(format('select public.withdraw_approval(%L)', pg_temp.action_id('71000000-0000-0000-0000-00000000000c',
  '72000000-0000-0000-0000-0000000000c1', 'd4444444-4444-4444-4444-444444444444')), '42501', null,
  'another studio can''t withdraw it');
select pg_temp.login_as('d4444444-4444-4444-4444-444444444444');
-- With the switch off (#639), not even their own: listening only.
savepoint withdraw_off;
reset role;
update public.share_links set clients_can_comment = false where project_id = '70000000-0000-0000-0000-000000000001';
select pg_temp.login_as('d4444444-4444-4444-4444-444444444444');
select throws_ok(format('select public.withdraw_approval(%L)', pg_temp.action_id('71000000-0000-0000-0000-00000000000c',
  '72000000-0000-0000-0000-0000000000c1', 'd4444444-4444-4444-4444-444444444444')), '42501',
  'Comments and reviews are off for this link', 'switch off: the guest who approved can''t withdraw it (#639)');
rollback to savepoint withdraw_off;
select lives_ok(format('select public.withdraw_approval(%L)', pg_temp.action_id('71000000-0000-0000-0000-00000000000c',
  '72000000-0000-0000-0000-0000000000c1', 'd4444444-4444-4444-4444-444444444444')), 'the guest who approved withdraws it');
select is(pg_temp.approved_by('71000000-0000-0000-0000-00000000000c'), 'Carol', '…and the later approval now counts');
-- The member's profile name ends in a line break (profiles' own check only trims spaces): the withdraw still logs.
reset role;
insert into public.profiles (user_id, display_name) values ('a1111111-1111-1111-1111-111111111111', E'Ann\n')
  on conflict (user_id) do update set display_name = excluded.display_name;
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select lives_ok(format('select public.withdraw_approval(%L)', pg_temp.action_id('71000000-0000-0000-0000-00000000000c',
  '72000000-0000-0000-0000-0000000000c1', 'c3333333-3333-3333-3333-333333333333')), 'a member withdraws a client''s approval');
select ok(exists (select 1 from public.project_review_status('70000000-0000-0000-0000-000000000001')
  where track_id = '71000000-0000-0000-0000-00000000000c'), '…the member still gets C''s status row');
select is(pg_temp.approved_version('71000000-0000-0000-0000-00000000000c'), null, '…C has no approval left');
reset role;
select ok(exists (select 1 from public.review_actions where action = 'withdraw'
  and actor_id = 'a1111111-1111-1111-1111-111111111111' and recorded_by = 'a1111111-1111-1111-1111-111111111111'
  and display_name = 'Ann'),
  '…logged as the member''s, under their profile name trimmed of the line break');

-- Withdrawing the newer of two versions' approvals moves the newest approved version back (A: v1 and v2 approved by Carol).
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select public.withdraw_approval(pg_temp.action_id('71000000-0000-0000-0000-00000000000a',
  '72000000-0000-0000-0000-0000000000a2', 'c3333333-3333-3333-3333-333333333333'));
select is(pg_temp.approved_version('71000000-0000-0000-0000-00000000000a'), 1, 'withdrawing v2''s approval moves the newest approved version back to v1');

-- ---------- Revoked guests ----------
reset role;
update public.share_links set revoked_at = now() where token like 'tok-rev-p-%';
select pg_temp.login_as('d4444444-4444-4444-4444-444444444444');
select throws_ok($$ select public.submit_review('70000000-0000-0000-0000-000000000001', '[]', 'late', 'Dave') $$,
  '42501', 'No access to this project', 'a revoked guest can''t submit');
select is((select count(*)::int from public.project_review_status('70000000-0000-0000-0000-000000000001')), 0,
  'project_review_status returns nothing to a revoked guest');

-- ---------- Deleting a track with actions ----------
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select lives_ok($$ delete from public.tracks where id = '71000000-0000-0000-0000-00000000000c' $$,
  'deleting a track with review actions succeeds');

select lives_ok($$ delete from public.projects where id = '70000000-0000-0000-0000-000000000001' $$,
  'deleting a project with submissions, approvals and withdraw rows succeeds');
reset role;
select is((select count(*)::int from public.projects where id = '70000000-0000-0000-0000-000000000001'), 0, '…the project is gone');
select is((select count(*)::int from public.review_submissions where project_id = '70000000-0000-0000-0000-000000000001'), 0,
  '…with its submissions');
select is((select count(*)::int from public.review_actions where track_id in ('71000000-0000-0000-0000-00000000000a',
  '71000000-0000-0000-0000-00000000000b')), 0, '…and every action, withdraw rows included');

select * from finish();
rollback;
