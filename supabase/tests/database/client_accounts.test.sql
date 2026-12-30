-- Client accounts (ADR 0034 points 1, 3, 4 and 24, #434). Run: npm run db:test
-- The updates here are the ones Supabase Auth makes, in its order; e2e/client-account-api.spec.ts goes through Auth itself.
begin;
create extension if not exists pgtap with schema extensions;
select plan(40);
\ir helpers/app_reserves_storage.psql

-- Fixtures: engineer Alice with a version on a link; guests Carol (will register), Dan and Eve.
select public.invite_user('alice@example.test'), public.invite_user('spare@example.test');
insert into auth.users (id, email, aud, role, is_anonymous) values
  ('a1111111-1111-1111-1111-111111111111', 'alice@example.test', 'authenticated', 'authenticated', false),
  ('c3333333-3333-3333-3333-333333333333', null, 'authenticated', 'authenticated', true),
  ('d4444444-4444-4444-4444-444444444444', null, 'authenticated', 'authenticated', true),
  ('e5555555-5555-5555-5555-555555555555', null, 'authenticated', 'authenticated', true);
insert into public.projects (id, workspace_id, created_by, title)
  select '43400000-0000-0000-0000-000000000001', workspace_id, user_id, 'Night drive'
  from public.workspace_members where user_id = 'a1111111-1111-1111-1111-111111111111';
insert into public.tracks (id, project_id, workspace_id, created_by, title)
  select '43400000-0000-0000-0000-0000000000a1', id, workspace_id, created_by, 'A' from public.projects
  where id = '43400000-0000-0000-0000-000000000001';
select set_config('request.jwt.claims', json_build_object('sub', 'a1111111-1111-1111-1111-111111111111', 'role', 'authenticated')::text, true);
insert into public.versions (id, track_id, version_number, object_key, original_filename, name, mime_type, size_bytes, created_by) values
  ('43400000-0000-0000-0000-0000000000a2', '43400000-0000-0000-0000-0000000000a1', 1, 'k/a.wav', 'a.wav', 'a', 'audio/wav', 10, 'a1111111-1111-1111-1111-111111111111');
select set_config('request.jwt.claims', '', true);
insert into public.share_links (id, project_id, token, created_by) values
  ('43400000-0000-0000-0000-0000000000f1', '43400000-0000-0000-0000-000000000001', 'tok-accounts-aaaaaaaaaaaaaaaaaaaaaaaaaa', 'a1111111-1111-1111-1111-111111111111');
insert into public.project_access (project_id, user_id, share_link_id)
  select '43400000-0000-0000-0000-000000000001', u::uuid, '43400000-0000-0000-0000-0000000000f1'
  from unnest(array['c3333333-3333-3333-3333-333333333333', 'd4444444-4444-4444-4444-444444444444']) u;

create function pg_temp.login_as(uid uuid) returns void language sql as $$
  select set_config('role', 'authenticated', true),
         set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
$$;
-- A code goes out to `addr` for a guest.
create function pg_temp.send_code(uid uuid, addr text) returns void language sql as $$
  update auth.users set email_change = addr, email_change_token_new = md5(random()::text), email_change_sent_at = now() where id = uid $$;
-- The updates that make the guest permanent with `addr`.
create function pg_temp.become(uid uuid, addr text) returns void language plpgsql as $$
begin
  update auth.users set is_anonymous = false where id = uid;
  update auth.users set email = addr, email_change = '', email_change_token_new = '' where id = uid;
  update auth.users set email_confirmed_at = now() where id = uid;
end $$;
-- The sign-in a typed code ends with, in this transaction.
create function pg_temp.signed_in(uid uuid, method text) returns void language plpgsql as $$
declare sid uuid := gen_random_uuid();
begin
  insert into auth.sessions (id, user_id, created_at, updated_at) values (sid, uid, now(), now());
  insert into auth.mfa_amr_claims (id, session_id, created_at, updated_at, authentication_method)
  values (gen_random_uuid(), sid, now(), now(), method);
end $$;

-- ---------- No code sent ----------
select throws_ok($$ select pg_temp.become('d4444444-4444-4444-4444-444444444444', 'dan@example.test') $$, '42501', 'Mixdown is invite-only',
  'a guest with no code out can''t become permanent');
select throws_ok($$ select pg_temp.become('d4444444-4444-4444-4444-444444444444', 'spare@example.test') $$, '42501', 'Mixdown is invite-only',
  '…not with an invited address either');

-- ---------- A code sent, not typed ----------
select pg_temp.send_code('d4444444-4444-4444-4444-444444444444', 'dan@example.test');
select throws_ok($$ update auth.users set email = 'dan@example.test' where id = 'd4444444-4444-4444-4444-444444444444' $$,
  '42501', 'Mixdown is invite-only', 'a guest can''t get the address and stay a guest');
select throws_ok($$ select pg_temp.become('d4444444-4444-4444-4444-444444444444', 'other@example.test') $$, '42501', 'Mixdown is invite-only',
  'a code out for one address doesn''t allow another');
select throws_ok($$ select pg_temp.become('d4444444-4444-4444-4444-444444444444', 'spare@example.test') $$, '42501', 'Mixdown is invite-only',
  '…not even an invited one');
select throws_ok($$ select pg_temp.become('d4444444-4444-4444-4444-444444444444', 'dan@example.test'); set constraints all immediate $$,
  '42501', 'Type the code to confirm the address', 'the code''s own address is refused at commit when nobody typed the code');
-- An older sign-in by code: written in a transaction of its own, which an exception block is to Postgres.
do $$ begin perform pg_temp.signed_in('d4444444-4444-4444-4444-444444444444', 'otp'); exception when others then raise; end $$;
select throws_ok($$ select pg_temp.become('d4444444-4444-4444-4444-444444444444', 'dan@example.test'); set constraints all immediate $$,
  '42501', 'Type the code to confirm the address', '…an earlier sign-in doesn''t count');
select pg_temp.signed_in('d4444444-4444-4444-4444-444444444444', 'anonymous');
select throws_ok($$ select pg_temp.become('d4444444-4444-4444-4444-444444444444', 'dan@example.test'); set constraints all immediate $$,
  '42501', 'Type the code to confirm the address', '…nor a sign-in without a code');
select pg_temp.signed_in('c3333333-3333-3333-3333-333333333333', 'otp');
select throws_ok($$ select pg_temp.become('d4444444-4444-4444-4444-444444444444', 'dan@example.test'); set constraints all immediate $$,
  '42501', 'Type the code to confirm the address', '…nor someone else''s');
select throws_ok($$ update auth.users set is_anonymous = false where id = 'd4444444-4444-4444-4444-444444444444';
  set constraints all immediate $$, '42501', 'Type the code to confirm the address', 'permanent without the address is refused too');
select throws_ok($$ update auth.users set encrypted_password = 'x' where id = 'd4444444-4444-4444-4444-444444444444' $$,
  '42501', 'Client accounts have no password', 'a guest can''t set a password');
select throws_ok($$ update auth.users set phone = '15550001' where id = 'd4444444-4444-4444-4444-444444444444' $$,
  '42501', 'Client accounts have no phone number', '…nor a phone number');

-- ---------- The code typed ----------
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
insert into public.comments (track_id, version_id, at_ms, body, author_name)
  values ('43400000-0000-0000-0000-0000000000a1', '43400000-0000-0000-0000-0000000000a2', null, 'Up a little', 'Carol');
select public.record_version_play('43400000-0000-0000-0000-0000000000a2', 4000);
select public.submit_review('43400000-0000-0000-0000-000000000001', '[{"track_id": "43400000-0000-0000-0000-0000000000a1",
  "version_id": "43400000-0000-0000-0000-0000000000a2", "verdict": "approve"}]', null, 'Carol');
reset role;
select pg_temp.send_code('c3333333-3333-3333-3333-333333333333', 'carol@example.test');
select lives_ok($$ select pg_temp.become('c3333333-3333-3333-3333-333333333333', 'carol@example.test'); set constraints all immediate $$,
  'a guest who typed the code gets the account');
select results_eq($$ select email::text, is_anonymous from auth.users where id = 'c3333333-3333-3333-3333-333333333333' $$,
  $$ values ('carol@example.test', false) $$, '…as the same user');
select is((select count(*)::int from public.workspace_members where user_id = 'c3333333-3333-3333-3333-333333333333'), 0, '…with no studio');
select is((select count(*)::int from private.invites where email = 'carol@example.test'), 0, '…and no invite');
set constraints all deferred;

select throws_ok($$ update auth.users set encrypted_password = 'x' where id = 'c3333333-3333-3333-3333-333333333333' $$,
  '42501', 'Client accounts have no password', 'a client can''t set a password');
select throws_ok($$ select pg_temp.send_code('c3333333-3333-3333-3333-333333333333', 'new@example.test') $$,
  '42501', 'A client account keeps its address', '…nor ask to change address');
select throws_ok($$ update auth.users set email = 'spare@example.test' where id = 'c3333333-3333-3333-3333-333333333333' $$,
  '42501', 'A client account keeps its address', '…nor move to an invited one');
select throws_ok($$ update auth.users set phone = '15550002' where id = 'c3333333-3333-3333-3333-333333333333' $$,
  '42501', 'Client accounts have no phone number', '…nor add a phone number');
select lives_ok($$ update auth.users set raw_user_meta_data = '{"display_name":"Carol"}' where id = 'c3333333-3333-3333-3333-333333333333' $$,
  '…but keeps a display name');
select lives_ok($$ update auth.users set encrypted_password = 'x' where id = 'a1111111-1111-1111-1111-111111111111' $$,
  'an engineer isn''t held to the clients'' rules');

select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select is((select count(*)::int from public.comments where author_user_id = 'c3333333-3333-3333-3333-333333333333'), 1,
  'the client still sees the project, and the comment is theirs');
select lives_ok($$ select public.edit_comment((select id from public.comments where body = 'Up a little'), 'Up a lot') $$, '…to edit');
select isnt((select my_approval_id from public.project_review_status('43400000-0000-0000-0000-000000000001')), null,
  '…and the approval is theirs to withdraw');

-- ---------- Delete account ----------
reset role;
insert into private.sign_in_emails (engineer, recipient_email, user_id) values
  (false, 'carol@example.test', 'c3333333-3333-3333-3333-333333333333');
insert into auth.audit_log_entries (id, payload) values
  (gen_random_uuid(), '{"actor_id": "c3333333-3333-3333-3333-333333333333", "actor_username": "carol@example.test"}'),
  (gen_random_uuid(), '{"actor_id": "a1111111-1111-1111-1111-111111111111", "actor_username": "alice@example.test"}');
select set_config('test.approval', (select id::text from public.review_actions where display_name = 'Carol'), true);

set local role anon;
select throws_ok('select public.delete_client_account()', '42501', null, 'signed out, there is nothing to delete');
reset role;
select pg_temp.login_as('d4444444-4444-4444-4444-444444444444');
select throws_ok('select public.delete_client_account()', '42501', 'Only a client account can be deleted here', 'a guest has no account to delete');
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select throws_ok('select public.delete_client_account()', '42501', 'Only a client account can be deleted here', 'an engineer can''t delete theirs here');
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select lives_ok('select public.delete_client_account()', 'a client can delete their account');
reset role;
select is((select count(*)::int from auth.users where id = 'c3333333-3333-3333-3333-333333333333'), 0, '…the user is gone');
select is((select count(*)::int from auth.sessions where user_id = 'c3333333-3333-3333-3333-333333333333')
  + (select count(*)::int from public.project_access where user_id = 'c3333333-3333-3333-3333-333333333333')
  + (select count(*)::int from public.version_plays where user_id = 'c3333333-3333-3333-3333-333333333333'), 0,
  '…with the sessions, the access and the plays');
select is((select count(*)::int from private.sign_in_emails where recipient_email = 'carol@example.test')
  + (select count(*)::int from auth.audit_log_entries where payload::text like '%carol@example.test%'), 0, '…and the address');
select is((select count(*)::int from private.sign_in_emails where user_id = 'c3333333-3333-3333-3333-333333333333'), 1,
  '…while its emails still count toward the clients'' share');
select isnt((select count(*)::int from auth.audit_log_entries where payload::text like '%alice@example.test%'), 0, 'nobody else''s log goes');
select results_eq($$ select author_name, author_user_id, body from public.comments where track_id = '43400000-0000-0000-0000-0000000000a1' $$,
  $$ values ('Carol', null::uuid, 'Up a lot') $$, 'the comment stays under its name, with no user');
select results_eq($$ select a.display_name, a.actor_id, s.actor_id from public.review_actions a join public.review_submissions s on s.id = a.submission_id $$,
  $$ values ('Carol', null::uuid, null::uuid) $$, 'and so does the approval');

-- ---------- An approval nobody owns ----------
select pg_temp.login_as('d4444444-4444-4444-4444-444444444444');
select throws_ok(format('select public.withdraw_approval(%L)', current_setting('test.approval')), '42501',
  'Only the person who approved, or the studio, can withdraw it', 'another guest can''t withdraw a deleted client''s approval');
select is((select my_approval_id from public.project_review_status('43400000-0000-0000-0000-000000000001')), null, '…nor is it shown as theirs');
select is((select approved_by from public.project_review_status('43400000-0000-0000-0000-000000000001')), 'Carol', '…and the track stays approved');
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select lives_ok(format('select public.withdraw_approval(%L)', current_setting('test.approval')), 'the studio still can');

select * from finish();
rollback;
