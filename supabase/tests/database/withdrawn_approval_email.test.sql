-- The studio's email about a withdrawn approval (ADR 0014 point 14, #349). Run: npm run db:test
-- The enqueue triggers are deferred to commit; pg_temp.commit_now() runs them at that point instead, since this file
-- never commits. The race with the review that approves the last track is in withdrawn_approval_race.test.sql.
begin;
create extension if not exists pgtap with schema extensions;
select plan(29);
\ir helpers/app_reserves_storage.psql

delete from vault.secrets where name in ('email_worker_key', 'email_drain_url');
select vault.create_secret('test-key', 'email_worker_key');

-- Alice and Gina: the studio. Carol and Dan: clients with the project's link.
select public.invite_user('alice@example.test'), public.invite_user('gina@example.test');
insert into auth.users (id, email, aud, role, is_anonymous) values
  ('a1111111-1111-1111-1111-111111111111', 'alice@example.test', 'authenticated', 'authenticated', false),
  ('a7777777-7777-7777-7777-777777777777', 'gina@example.test',  'authenticated', 'authenticated', false),
  ('c3333333-3333-3333-3333-333333333333', null,                 'authenticated', 'authenticated', true),
  ('d4444444-4444-4444-4444-444444444444', null,                 'authenticated', 'authenticated', true);
insert into public.profiles (user_id, display_name) values ('a1111111-1111-1111-1111-111111111111', 'A.L.');
insert into public.workspace_members (workspace_id, user_id, role)
  select workspace_id, 'a7777777-7777-7777-7777-777777777777', 'member'
  from public.workspace_members where user_id = 'a1111111-1111-1111-1111-111111111111';
insert into public.projects (id, workspace_id, created_by, title)
  select '70000000-0000-0000-0000-000000000001', workspace_id, user_id, 'Night drive'
  from public.workspace_members where user_id = 'a1111111-1111-1111-1111-111111111111' and role <> 'member';
insert into public.tracks (id, workspace_id, created_by, title, project_id)
  select s.id::uuid, p.workspace_id, p.created_by, s.t, p.id
  from (values ('71000000-0000-0000-0000-00000000000a', 'Headlights'), ('71000000-0000-0000-0000-00000000000b', 'Overpass')) s(id, t)
  cross join public.projects p order by s.id;
select set_config('request.jwt.claims', json_build_object('sub', 'a1111111-1111-1111-1111-111111111111', 'role', 'authenticated')::text, true);
insert into public.versions (id, track_id, version_number, object_key, original_filename, name, mime_type, size_bytes, created_by) values
  ('72000000-0000-0000-0000-0000000000a1', '71000000-0000-0000-0000-00000000000a', 1, 'k/a1.wav', 'a.wav', 'a', 'audio/wav', 10, 'a1111111-1111-1111-1111-111111111111'),
  ('72000000-0000-0000-0000-0000000000b1', '71000000-0000-0000-0000-00000000000b', 1, 'k/b1.wav', 'b.wav', 'b', 'audio/wav', 10, 'a1111111-1111-1111-1111-111111111111');
select set_config('request.jwt.claims', '', true);
insert into public.share_links (project_id, token, created_by) values
  ('70000000-0000-0000-0000-000000000001', 'tok-withdraw-xxxxxxxxxxxxxxxxxxxxxxxxxx', 'a1111111-1111-1111-1111-111111111111');
insert into public.project_access (project_id, user_id, share_link_id)
  select project_id, u::uuid, id from public.share_links,
    unnest(array['c3333333-3333-3333-3333-333333333333', 'd4444444-4444-4444-4444-444444444444']) u;

create function pg_temp.login_as(uid uuid) returns void language sql as $$
  select set_config('role', 'authenticated', true),
         set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true) $$;
create function pg_temp.commit_now() returns void language plpgsql as $$
  begin set constraints all immediate; set constraints all deferred; end $$;
-- A client approves tracks ('a', 'b') on their first version.
create function pg_temp.approve(uid uuid, who text, variadic t text[]) returns void language plpgsql as $$
begin
  perform pg_temp.login_as(uid);
  perform public.submit_review('70000000-0000-0000-0000-000000000001', (select jsonb_agg(jsonb_build_object(
    'track_id', '71000000-0000-0000-0000-00000000000' || x, 'version_id', '72000000-0000-0000-0000-0000000000' || x || '1',
    'verdict', 'approve')) from unnest(t) x), null, who);
  perform set_config('role', 'postgres', true);
  perform pg_temp.commit_now();
end $$;
-- uid withdraws who's live approval of track t.
create function pg_temp.withdraw(uid uuid, who text, t text) returns void language plpgsql as $$
declare
  aid uuid := (select a.id from public.review_actions a where a.display_name = who and a.action = 'approve'
                 and a.track_id = ('71000000-0000-0000-0000-00000000000' || t)::uuid
                 and not exists (select 1 from public.review_actions w where w.withdraws_action_id = a.id));
begin
  perform pg_temp.login_as(uid);
  perform public.withdraw_approval(aid);
  perform set_config('role', 'postgres', true);
  perform pg_temp.commit_now();
end $$;
create function pg_temp.rows() returns text[] language sql as $$
  select coalesce(array_agg(u.email::text order by u.email), '{}') from private.email_outbox o join auth.users u on u.id = o.recipient_user_id
  where o.kind = 'approval_withdrawn' and o.sent_at is null $$;
create function pg_temp.age(i interval) returns void language sql as $$
  update private.email_outbox set created_at = created_at - i where kind = 'approval_withdrawn' and sent_at is null $$;
create function pg_temp.claim() returns jsonb language sql as $$ select public.email_claim_batch('test-key', 50) $$;
-- Nothing pending, nothing logged: the next case starts clean.
create function pg_temp.done() returns void language sql as $$
  update private.email_outbox set sent_at = now() where sent_at is null; delete from private.email_sends $$;

-- 1. Carol approves both tracks ("all approved" is sent), then withdraws one: every member is told, 10 minutes later.
select pg_temp.approve('c3333333-3333-3333-3333-333333333333', 'J.M.', 'a', 'b');
select pg_temp.done();
select pg_temp.withdraw('c3333333-3333-3333-3333-333333333333', 'J.M.', 'a');
select is(pg_temp.rows(), array['alice@example.test', 'gina@example.test'], 'a client''s withdrawal emails every member of the studio');
select is(pg_temp.claim(), '[]'::jsonb, 'nothing goes before the window closes');
select pg_temp.age('6 minutes');
select pg_temp.withdraw('c3333333-3333-3333-3333-333333333333', 'J.M.', 'b');
select is(pg_temp.claim(), '[]'::jsonb, 'a second withdrawal joins the open window');
select pg_temp.age('5 minutes');
create temp table c1 as select pg_temp.claim() as j;
select is((select jsonb_array_length(j) from c1), 2, 'ten minutes after the first, one email per member');
select is((select j -> 0 -> 'withdrawal' -> 'items' from c1),
  '[{"n": 1, "title": "Headlights", "version_number": 1, "client": "J.M.", "withdrawn_by": null},
    {"n": 2, "title": "Overpass", "version_number": 1, "client": "J.M.", "withdrawn_by": null}]'::jsonb,
  '…listing both withdrawals in track order');
select is((select j -> 0 ->> 'project_title' from c1), 'Night drive', '…with the project');
select is((select j -> 0 -> 'withdrawal' -> 'no_longer_approved' from c1), 'true'::jsonb, '…and that the project is no longer fully approved');
update private.email_outbox set sent_at = now() where sent_at is null;

-- 2. The gap: another withdrawal waits until 10 minutes after that email, even once its own window has closed.
select pg_temp.approve('d4444444-4444-4444-4444-444444444444', 'K.L.', 'a');
select pg_temp.withdraw('d4444444-4444-4444-4444-444444444444', 'K.L.', 'a');
update private.email_outbox set sent_at = now() where sent_at is null and kind <> 'approval_withdrawn';
select pg_temp.age('11 minutes');
select is(pg_temp.claim(), '[]'::jsonb, 'two withdrawal emails about one project are at least 10 minutes apart');
update private.email_sends set sent_at = sent_at - interval '11 minutes';
create temp table c2 as select pg_temp.claim() as j;
select is((select jsonb_array_length(j) from c2), 2, '…then it goes');
select is((select j -> 0 -> 'withdrawal' -> 'no_longer_approved' from c2), 'false'::jsonb,
  'a withdrawal from a project that wasn''t fully approved doesn''t say it stopped being so');
select pg_temp.done();

-- 3. Changed their mind: approving the same version again drops that withdrawal and keeps the other.
select pg_temp.approve('c3333333-3333-3333-3333-333333333333', 'J.M.', 'a', 'b');
select pg_temp.done();
select pg_temp.withdraw('c3333333-3333-3333-3333-333333333333', 'J.M.', 'a');  -- ends "all approved"
select pg_temp.withdraw('c3333333-3333-3333-3333-333333333333', 'J.M.', 'b');
select pg_temp.approve('d4444444-4444-4444-4444-444444444444', 'K.L.', 'b');
select pg_temp.approve('c3333333-3333-3333-3333-333333333333', 'J.M.', 'a');
select is((select count(*)::int from private.email_outbox where kind = 'project_approved' and sent_at is null), 2,
  'approving again after a withdrawal sends "all approved" again');
update private.email_outbox set sent_at = now() where sent_at is null and kind <> 'approval_withdrawn';
select pg_temp.age('11 minutes');
create temp table c3 as select pg_temp.claim() as j;
select is((select j -> 0 -> 'withdrawal' -> 'items' from c3),
  '[{"n": 2, "title": "Overpass", "version_number": 1, "client": "J.M.", "withdrawn_by": null}]'::jsonb,
  'a withdrawal goes once the same client approves that version again; another client''s approval doesn''t cancel one');
select is((select j -> 0 -> 'withdrawal' -> 'no_longer_approved' from c3), 'false'::jsonb,
  'the line is left out when every track is approved again');
select pg_temp.done();

-- 4. The line outlives the withdrawal that caused it: K.L.'s approval of Overpass is the only one left there.
select pg_temp.withdraw('c3333333-3333-3333-3333-333333333333', 'J.M.', 'a');  -- ends it
select pg_temp.withdraw('d4444444-4444-4444-4444-444444444444', 'K.L.', 'b');
select pg_temp.approve('c3333333-3333-3333-3333-333333333333', 'J.M.', 'a');   -- drops the first
update private.email_outbox set sent_at = now() where sent_at is null and kind <> 'approval_withdrawn';
select pg_temp.age('11 minutes');
create temp table c4 as select pg_temp.claim() as j;
select is((select j -> 0 -> 'withdrawal' from c4),
  '{"items": [{"n": 2, "title": "Overpass", "version_number": 1, "client": "K.L.", "withdrawn_by": null}], "no_longer_approved": true}'::jsonb,
  'a later withdrawal still says the project is no longer fully approved when the first was taken back');
select pg_temp.done();

-- 5. Withdraw, approve, withdraw inside one window: one line, not two.
select pg_temp.withdraw('c3333333-3333-3333-3333-333333333333', 'J.M.', 'a');
select pg_temp.approve('c3333333-3333-3333-3333-333333333333', 'J.M.', 'a');
select pg_temp.withdraw('c3333333-3333-3333-3333-333333333333', 'J.M.', 'a');
update private.email_outbox set sent_at = now() where sent_at is null and kind <> 'approval_withdrawn';
select pg_temp.age('11 minutes');
select is((select jsonb_array_length(pg_temp.claim() -> 0 -> 'withdrawal' -> 'items')), 1, 'withdrawing the same approval twice is one line');
select pg_temp.done();

-- 6. A member withdraws one for the client: only the other members hear, and who did it is named. Recorded approvals
-- match by name, so recording the same client's approval again cancels it.
create function pg_temp.record(who text) returns void language plpgsql as $$
begin
  perform pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
  perform public.record_review_for_client('70000000-0000-0000-0000-000000000001',
    '[{"track_id": "71000000-0000-0000-0000-00000000000a", "version_id": "72000000-0000-0000-0000-0000000000a1", "verdict": "approve"}]',
    null, who, 'call');
  perform set_config('role', 'postgres', true);
  perform pg_temp.commit_now();
end $$;
select pg_temp.record('T.B.');
select pg_temp.done();
select pg_temp.withdraw('a1111111-1111-1111-1111-111111111111', 'T.B.', 'a');
select is(pg_temp.rows(), array['gina@example.test'], 'the member who withdrew it isn''t emailed');
select pg_temp.record('S.R.');
update private.email_outbox set sent_at = now() where sent_at is null and kind <> 'approval_withdrawn';
select pg_temp.claim();
select is(pg_temp.rows(), array['gina@example.test'], 'another client''s recorded approval doesn''t cancel it');
select pg_temp.age('11 minutes');
select is((select pg_temp.claim() -> 0 -> 'withdrawal' -> 'items' -> 0 ->> 'withdrawn_by'), 'A.L.', 'the email names the member who withdrew it');
select pg_temp.done();
select pg_temp.record('T.B.');
select pg_temp.withdraw('a1111111-1111-1111-1111-111111111111', 'T.B.', 'a');
select pg_temp.record('T.B.');
select pg_temp.claim();
select is(pg_temp.rows(), '{}'::text[], 'recording the same client''s approval again cancels it');
select pg_temp.done();

-- 7. A new mix, not the withdrawal, ended "all approved": the email doesn't claim it did.
select pg_temp.approve('c3333333-3333-3333-3333-333333333333', 'J.M.', 'b');
select is((select count(*)::int from private.project_approval_mail), 1, '(every track is approved)');
select set_config('request.jwt.claims', json_build_object('sub', 'a1111111-1111-1111-1111-111111111111', 'role', 'authenticated')::text, true);
insert into public.versions (id, track_id, version_number, object_key, original_filename, name, mime_type, size_bytes, created_by) values
  ('72000000-0000-0000-0000-0000000000a2', '71000000-0000-0000-0000-00000000000a', 2, 'k/a2.wav', 'a.wav', 'a', 'audio/wav', 10, 'a1111111-1111-1111-1111-111111111111');
select set_config('request.jwt.claims', '', true);
select pg_temp.done();
select pg_temp.withdraw('c3333333-3333-3333-3333-333333333333', 'J.M.', 'b');
select is((select count(*)::int from private.project_approval_mail), 0, 'the sent state is forgotten all the same');
select is((select bool_or(ended_all_approved) from private.email_outbox where kind = 'approval_withdrawn' and sent_at is null), false,
  'a withdrawal after a newer mix didn''t end the approved state');

-- 8. A withdrawal ended "all approved", it was emailed again, then a new mix ended it: no unsent withdrawal did, not the
-- earlier one nor a later one. Going back to the first mix of Headlights sets up each case.
create function pg_temp.use_mix_of_a(n int) returns void language sql as $$
  update public.tracks set current_version_id = ('72000000-0000-0000-0000-0000000000a' || n)::uuid
  where id = '71000000-0000-0000-0000-00000000000a' $$;
create function pg_temp.ended() returns boolean language sql as $$
  select bool_or(ended_all_approved) from private.email_outbox where kind = 'approval_withdrawn' and sent_at is null $$;
delete from public.review_actions;
select pg_temp.use_mix_of_a(1);
select pg_temp.approve('c3333333-3333-3333-3333-333333333333', 'J.M.', 'a', 'b');
select pg_temp.approve('d4444444-4444-4444-4444-444444444444', 'K.L.', 'b');
select pg_temp.done();
select pg_temp.withdraw('c3333333-3333-3333-3333-333333333333', 'J.M.', 'a');
select is(pg_temp.ended(), true, '(the withdrawal ended it)');
select pg_temp.approve('d4444444-4444-4444-4444-444444444444', 'K.L.', 'a');  -- another client: the withdrawal still goes
select pg_temp.use_mix_of_a(2);
select is(pg_temp.ended(), false, 'once "all approved" is sent again, an unsent withdrawal no longer says it ended it');
select pg_temp.withdraw('d4444444-4444-4444-4444-444444444444', 'K.L.', 'b');
select is(pg_temp.ended(), false, '…and a withdrawal after a newer mix doesn''t take the line from it');
select pg_temp.done();
select pg_temp.withdraw('c3333333-3333-3333-3333-333333333333', 'J.M.', 'b');

-- 9. Caps, and a member who left.
select pg_temp.age('11 minutes');
insert into private.email_sends (kind, recipient_user_id, claim_id, sent_at)
  select 'client_commented', 'a1111111-1111-1111-1111-111111111111', gen_random_uuid(), now() - interval '1 hour' from generate_series(1, 20);
delete from public.workspace_members where user_id = 'a7777777-7777-7777-7777-777777777777';
select is(pg_temp.claim(), '[]'::jsonb, 'at 20 emails a day a member''s withdrawal email waits');
select is(pg_temp.rows(), array['alice@example.test'], '…and a member who left is dropped');
delete from private.email_sends;
insert into private.email_sends (kind, recipient_user_id, claim_id, sent_at)
  select 'client_commented', 'a7777777-7777-7777-7777-777777777777', gen_random_uuid(), now() - interval '1 hour' from generate_series(1, 50);
select is(pg_temp.claim(), '[]'::jsonb, 'at 50 emails a day in total it waits too');

-- 10. Nobody but the definer functions reads it.
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select throws_ok($$ select private.email_withdrawal_payload('{}') $$, '42501', null, 'a guest cannot read a withdrawal payload');
reset role;

select * from finish();
rollback;
