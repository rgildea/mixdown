-- Review emails to the studio (ADR 0014, ADR 0020, #171). Run: npm run db:test
-- The enqueue trigger is deferred to commit; `set constraints all immediate` runs it at that point instead, since a
-- pgTAP file never commits.
begin;
create extension if not exists pgtap with schema extensions;
select plan(32);
\ir helpers/app_reserves_storage.psql

delete from vault.secrets where name in ('email_worker_key', 'email_drain_url');
select vault.create_secret('test-key', 'email_worker_key');

-- Alice and Gina: studio A. Bob: studio B. Carol: a client with the project's link.
select public.invite_user('alice@example.test'), public.invite_user('gina@example.test'), public.invite_user('bob@example.test');
insert into auth.users (id, email, aud, role, is_anonymous) values
  ('a1111111-1111-1111-1111-111111111111', 'alice@example.test', 'authenticated', 'authenticated', false),
  ('a7777777-7777-7777-7777-777777777777', 'gina@example.test',  'authenticated', 'authenticated', false),
  ('b2222222-2222-2222-2222-222222222222', 'bob@example.test',   'authenticated', 'authenticated', false),
  ('c3333333-3333-3333-3333-333333333333', null,                 'authenticated', 'authenticated', true);
insert into public.profiles (user_id, display_name) values ('a1111111-1111-1111-1111-111111111111', 'A.L.');
insert into public.workspace_members (workspace_id, user_id, role)
  select workspace_id, 'a7777777-7777-7777-7777-777777777777', 'member'
  from public.workspace_members where user_id = 'a1111111-1111-1111-1111-111111111111';
insert into public.projects (id, workspace_id, created_by, title)
  select '70000000-0000-0000-0000-000000000001', workspace_id, user_id, 'Night drive'
  from public.workspace_members where user_id = 'a1111111-1111-1111-1111-111111111111' and role <> 'member';
-- Position is assigned on insert (new tracks append): Headlights is 01, Overpass 02, Interlude 03. Interlude has no
-- mix, so it doesn't count toward "every track approved" (as projectStatus).
insert into public.tracks (id, workspace_id, created_by, title, project_id)
  select s.id::uuid, p.workspace_id, p.created_by, s.t, p.id
  from (values ('71000000-0000-0000-0000-00000000000a', 'Headlights'), ('71000000-0000-0000-0000-00000000000b', 'Overpass'),
               ('71000000-0000-0000-0000-00000000000c', 'Interlude')) s(id, t)
  cross join public.projects p order by s.id;
-- #138: the version-number trigger checks membership with no bypass, so fixtures insert versions as their owner.
select set_config('request.jwt.claims', json_build_object('sub', 'a1111111-1111-1111-1111-111111111111', 'role', 'authenticated')::text, true);
insert into public.versions (id, track_id, version_number, object_key, original_filename, name, mime_type, size_bytes, created_by) values
  ('72000000-0000-0000-0000-0000000000a1', '71000000-0000-0000-0000-00000000000a', 1, 'k/a1.wav', 'a.wav', 'a', 'audio/wav', 10, 'a1111111-1111-1111-1111-111111111111'),
  ('72000000-0000-0000-0000-0000000000b1', '71000000-0000-0000-0000-00000000000b', 1, 'k/b1.wav', 'b.wav', 'b', 'audio/wav', 10, 'a1111111-1111-1111-1111-111111111111');
select set_config('request.jwt.claims', '', true);
insert into public.share_links (project_id, token, created_by) values
  ('70000000-0000-0000-0000-000000000001', 'tok-revmail-xxxxxxxxxxxxxxxxxxxxxxxxxxx', 'a1111111-1111-1111-1111-111111111111');
insert into public.project_access (project_id, user_id, share_link_id)
  select project_id, 'c3333333-3333-3333-3333-333333333333', id from public.share_links;

create function pg_temp.login_as(uid uuid) returns void language sql as $$
  select set_config('role', 'authenticated', true),
         set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
$$;
-- Rows for a kind, by recipient, unsent.
create function pg_temp.rows(k text) returns text[] language sql as $$
  select coalesce(array_agg(coalesce(p.display_name, u.email) order by coalesce(p.display_name, u.email)), '{}')
  from private.email_outbox o join auth.users u on u.id = o.recipient_user_id
  left join public.profiles p on p.user_id = o.recipient_user_id
  where o.kind = k and o.sent_at is null $$;
create function pg_temp.done() returns void language sql as $$
  update private.email_outbox set sent_at = now() where sent_at is null $$;
create function pg_temp.claim() returns jsonb language sql as $$ select public.email_claim_batch('test-key', 50) $$;

-- The fixture's versions queued new-version emails for the other member (#286, tested in version_email.test.sql).
delete from private.email_outbox where kind = 'version_uploaded';

-- 1. Carol's review: approve Headlights, request changes on Overpass, where she left a comment (#292). Overpass v1 has
-- two open comments (Carol's and K.'s, an anonymous user's without an account) and one resolved one.
insert into public.comments (track_id, version_id, at_ms, body, author_user_id, author_name, resolved_at, resolved_by_name) values
  ('71000000-0000-0000-0000-00000000000b', '72000000-0000-0000-0000-0000000000b1', 1000, 'Vocal up', 'c3333333-3333-3333-3333-333333333333', 'J.M.', null, null),
  ('71000000-0000-0000-0000-00000000000b', '72000000-0000-0000-0000-0000000000b1', null, 'Darker?', null, 'K.', null, null),
  ('71000000-0000-0000-0000-00000000000b', '72000000-0000-0000-0000-0000000000b1', 2000, 'Fixed', null, 'K.', now(), 'A.L.');
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select public.submit_review('70000000-0000-0000-0000-000000000001', '[
  {"track_id": "71000000-0000-0000-0000-00000000000a", "version_id": "72000000-0000-0000-0000-0000000000a1", "verdict": "approve"},
  {"track_id": "71000000-0000-0000-0000-00000000000b", "version_id": "72000000-0000-0000-0000-0000000000b1", "verdict": "request_changes"}
]', 'Nearly there', 'J.M.');
reset role;
select is((select count(*)::int from private.email_outbox where kind <> 'client_commented'), 0, 'nothing is queued before the review commits (the comments queue their own emails)');
set constraints all immediate;
set constraints all deferred;
select is(pg_temp.rows('review_submitted'), array['A.L.', 'gina@example.test'], 'a client review emails every member of the studio');
select is((select count(*)::int from private.email_outbox o join auth.users u on u.id = o.recipient_user_id where u.email = 'bob@example.test'),
  0, 'another studio gets nothing');
select is(pg_temp.rows('project_approved'), '{}'::text[], 'a review that leaves a track unapproved is not "all approved"');

-- 2. Claimed at once (no window), one email per review and member, with the review in it.
create temp table c1 as select pg_temp.claim() as j;
select is((select jsonb_array_length(j) from c1), 2, 'review emails are claimed at once, one per member');
select is((select j -> 0 ->> 'project_title' from c1), 'Night drive', 'the group names the project');
select is((select j -> 0 -> 'review' ->> 'display_name' from c1), 'J.M.', 'the review carries the client''s name');
select is((select j -> 0 -> 'review' ->> 'note' from c1), 'Nearly there', '…their note');
select is((select j -> 0 -> 'review' -> 'verdicts' from c1),
  '[{"n": 1, "track_id": "71000000-0000-0000-0000-00000000000a", "title": "Headlights", "verdict": "approve", "version_number": 1, "open_comments": 0},
    {"n": 2, "track_id": "71000000-0000-0000-0000-00000000000b", "title": "Overpass", "verdict": "request_changes", "version_number": 1, "open_comments": 2}]'::jsonb,
  '…and each verdict, numbered in track order, with its open (unresolved, by anyone) comment count on that version (#292)');
select is((select j -> 0 -> 'review' ->> 'recorder' from c1), null, 'a client''s own review has no recorder');
select is((select count(*)::int from private.email_sends where project_id = '70000000-0000-0000-0000-000000000001'), 2,
  'each email counts against the caps');
select pg_temp.done();

-- 3. Alice records a review for the client: Gina is emailed, Alice (who recorded it) isn't.
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select public.record_review_for_client('70000000-0000-0000-0000-000000000001', '[]', 'Wants the snare less bright', 'J.M.', 'call');
reset role;
set constraints all immediate;
set constraints all deferred;
select is(pg_temp.rows('review_submitted'), array['gina@example.test'], 'a recorded review isn''t emailed to the member who recorded it');
select results_eq($$ select g -> 'review' ->> 'recorder', g -> 'review' ->> 'arrived_via' from jsonb_array_elements(pg_temp.claim()) g $$,
  $$ values ('A.L.', 'call') $$, 'the email says who recorded it and how it arrived');
select pg_temp.done();

-- 4. Alice records J.M.'s approval of Overpass: every track is now approved. One "all approved" email per member,
-- including Alice, and no review email.
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select public.record_review_for_client('70000000-0000-0000-0000-000000000001',
  '[{"track_id": "71000000-0000-0000-0000-00000000000b", "version_id": "72000000-0000-0000-0000-0000000000b1", "verdict": "approve"}]',
  null, 'J.M.', 'email');
reset role;
set constraints all immediate;
set constraints all deferred;
select is(pg_temp.rows('project_approved'), array['A.L.', 'gina@example.test'], 'the review that approves the last track emails "all approved" to every member');
select is(pg_temp.rows('review_submitted'), '{}'::text[], '…instead of the review email');
create temp table c2 as select pg_temp.claim() as j;
select is((select j -> 0 -> 'review' -> 'tracks' from c2),
  '[{"n": 1, "track_id": "71000000-0000-0000-0000-00000000000a", "title": "Headlights", "recorder": null, "approved_by": "J.M.", "version_number": 1, "open_comments": 0},
    {"n": 2, "track_id": "71000000-0000-0000-0000-00000000000b", "title": "Overpass", "recorder": "A.L.", "approved_by": "J.M.", "version_number": 1, "open_comments": 2}]'::jsonb,
  'the "all approved" email lists every track with its open comments (#931), who approved it and who recorded that');
select is((select j -> 0 -> 'review' ->> 'track_count' from c2), '2', '…and the track count');
select pg_temp.done();

-- 5. Once per transition: another approval while everything is approved is just a review email.
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select public.submit_review('70000000-0000-0000-0000-000000000001',
  '[{"track_id": "71000000-0000-0000-0000-00000000000b", "version_id": "72000000-0000-0000-0000-0000000000b1", "verdict": "approve"}]', null, 'K.L.');
reset role;
set constraints all immediate;
set constraints all deferred;
select is(pg_temp.rows('project_approved'), '{}'::text[], '"all approved" is sent once, not on every later approval');
select is(pg_temp.rows('review_submitted'), array['A.L.', 'gina@example.test'], '…later reviews are ordinary review emails');
select pg_temp.done();

-- 5b. Withdrawing one of two approvals leaves the project approved: a later note isn't "all approved".
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select public.withdraw_approval((select a.id from public.review_actions a where a.display_name = 'K.L.' and a.action = 'approve'));
reset role;
set constraints all immediate;
set constraints all deferred;
select is((select count(*)::int from private.project_approval_mail), 1, 'a withdrawal that leaves the track approved keeps the sent state');
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select public.submit_review('70000000-0000-0000-0000-000000000001', '[]', 'Just a thought', 'K.L.');
reset role;
set constraints all immediate;
set constraints all deferred;
select is(pg_temp.rows('project_approved'), '{}'::text[], 'a review without an approval never sends "all approved"');
select is(pg_temp.rows('review_submitted'), array['A.L.', 'gina@example.test'], '…it is a review email');
select pg_temp.done();

-- 6. A new mix ends it; approving that mix sends "all approved" again.
select set_config('request.jwt.claims', json_build_object('sub', 'a1111111-1111-1111-1111-111111111111', 'role', 'authenticated')::text, true);
insert into public.versions (id, track_id, version_number, object_key, original_filename, name, mime_type, size_bytes, created_by) values
  ('72000000-0000-0000-0000-0000000000b2', '71000000-0000-0000-0000-00000000000b', 2, 'k/b2.wav', 'b.wav', 'b', 'audio/wav', 10, 'a1111111-1111-1111-1111-111111111111');
select set_config('request.jwt.claims', '', true);
insert into public.comments (track_id, version_id, at_ms, body, author_user_id, author_name) values
  ('71000000-0000-0000-0000-00000000000a', '72000000-0000-0000-0000-0000000000a1', 3000, 'Hats harsh', 'c3333333-3333-3333-3333-333333333333', 'J.M.');
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select public.submit_review('70000000-0000-0000-0000-000000000001',
  '[{"track_id": "71000000-0000-0000-0000-00000000000b", "version_id": "72000000-0000-0000-0000-0000000000b2", "verdict": "approve"},
    {"track_id": "71000000-0000-0000-0000-00000000000a", "version_id": "72000000-0000-0000-0000-0000000000a1", "verdict": "request_changes"}]',
  null, 'J.M.');
reset role;
set constraints all immediate;
set constraints all deferred;
select is(pg_temp.rows('project_approved'), array['A.L.', 'gina@example.test'], 'after a new mix, approving it sends "all approved" again (approved wins over a change request)');
select is((select g -> 'review' -> 'verdicts' -> 0 ->> 'open_comments' from jsonb_array_elements(pg_temp.claim()) g limit 1), '1',
  '…and that email carries the review''s change requests, with their open comment counts');
select pg_temp.done();

-- 7. A withdrawal ends it too: re-approving the same versions sends it again.
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select public.withdraw_approval((select a.id from public.review_actions a
  where a.track_id = '71000000-0000-0000-0000-00000000000a' and a.action = 'approve'));  -- J.M.'s, the only one
reset role;
set constraints all immediate;  -- the withdrawal's trigger waits for commit (#349)
set constraints all deferred;
select is((select count(*)::int from private.project_approval_mail), 0, 'a withdrawal forgets the approved state');
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select public.submit_review('70000000-0000-0000-0000-000000000001',
  '[{"track_id": "71000000-0000-0000-0000-00000000000a", "version_id": "72000000-0000-0000-0000-0000000000a1", "verdict": "approve"}]', null, 'J.M.');
reset role;
set constraints all immediate;
set constraints all deferred;
select is(pg_temp.rows('project_approved'), array['A.L.', 'gina@example.test'], 're-approving after a withdrawal sends "all approved" again');
select pg_temp.done();

-- 8. Approval reached without a review (as when the last unapproved track is deleted): a later note-only review is
-- still a review email, not "all approved" credited to its author. Then a member who left is dropped at claim.
delete from private.project_approval_mail;
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select public.submit_review('70000000-0000-0000-0000-000000000001', '[]', 'One more thing', 'J.M.');
reset role;
set constraints all immediate;
set constraints all deferred;
select is(pg_temp.rows('project_approved'), '{}'::text[], 'only a review with an approval can complete approval');
delete from public.workspace_members where user_id = 'a7777777-7777-7777-7777-777777777777';
select is((select jsonb_agg(g ->> 'to') from jsonb_array_elements(pg_temp.claim()) g), '["alice@example.test"]'::jsonb,
  'a member who left the studio isn''t emailed');

-- 9. Nobody but the definer functions touches it.
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select throws_ok($$ select count(*) from private.project_approval_mail $$, '42501', null, 'a member cannot read the approval mail state');
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select throws_ok($$ select private.email_review_payload((select id from public.review_submissions limit 1), true) $$,
  '42501', null, 'a guest cannot read a review payload');
reset role;
select throws_ok($$ insert into private.email_outbox (kind, recipient_user_id, project_id)
  values ('review_submitted', 'a1111111-1111-1111-1111-111111111111', '70000000-0000-0000-0000-000000000001') $$,
  '23514', null, 'a review email row needs its submission');
delete from public.projects where id = '70000000-0000-0000-0000-000000000001';
select is((select count(*)::int from private.email_outbox where project_id is not null), 0, 'deleting the project takes its review emails with it');

select * from finish();
rollback;
