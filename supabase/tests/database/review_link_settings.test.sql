-- The review link's settings (#230): a message to the client, and comments off, one set per link. Run: npm run db:test
-- Members write both on an active link (column grant + update policy); clients read their own link's through
-- review_link_settings. With comments off a client can't add, edit, delete, resolve or reopen a comment (earlier ones
-- stay readable); studio members still can. A new link starts with no message and comments on.
begin;
create extension if not exists pgtap with schema extensions;
select plan(43);
\ir helpers/app_reserves_storage.psql

-- Personas: Alice (engineer, owns the project, profile "A.G."), Gina (member of Alice's studio, no profile), Bob
-- (another studio), Carol (client with a live grant), anon.
select public.invite_user('alice@example.test'), public.invite_user('bob@example.test'), public.invite_user('gina@example.test');
insert into auth.users (id, email, aud, role, is_anonymous) values
  ('a1111111-1111-1111-1111-111111111111', 'alice@example.test', 'authenticated', 'authenticated', false),
  ('b2222222-2222-2222-2222-222222222222', 'bob@example.test',   'authenticated', 'authenticated', false),
  ('97777777-7777-7777-7777-777777777777', 'gina@example.test',  'authenticated', 'authenticated', false),
  ('c3333333-3333-3333-3333-333333333333', null,                 'authenticated', 'authenticated', true);
insert into public.profiles (user_id, display_name) values ('a1111111-1111-1111-1111-111111111111', 'A.G.');
insert into public.workspace_members (workspace_id, user_id, role)
  select workspace_id, '97777777-7777-7777-7777-777777777777', 'member'
  from public.workspace_members where user_id = 'a1111111-1111-1111-1111-111111111111';

insert into public.projects (id, workspace_id, created_by, title)
  select '5a000000-0000-0000-0000-00000000000a', workspace_id, user_id, 'Night drive'
  from public.workspace_members where user_id = 'a1111111-1111-1111-1111-111111111111' and role = 'owner';
insert into public.projects (id, workspace_id, created_by, title)
  select '5d000000-0000-0000-0000-00000000000d', workspace_id, user_id, 'Other'
  from public.workspace_members where user_id = 'a1111111-1111-1111-1111-111111111111' and role = 'owner';
insert into public.tracks (id, workspace_id, created_by, title, project_id)
  select id, workspace_id, created_by, title, id from public.projects where id = '5a000000-0000-0000-0000-00000000000a';
select set_config('request.jwt.claims', json_build_object('sub', 'a1111111-1111-1111-1111-111111111111', 'role', 'authenticated')::text, true);
insert into public.versions (id, track_id, object_key, original_filename, name, mime_type, size_bytes, created_by) values
  ('7a000000-0000-0000-0000-00000000000a', '5a000000-0000-0000-0000-00000000000a', 'k/a.wav', 'a.wav', 'a', 'audio/wav', 10, 'a1111111-1111-1111-1111-111111111111');
select set_config('request.jwt.claims', '', true);
insert into public.share_links (id, project_id, token, created_by) values
  ('11000000-0000-0000-0000-000000000001', '5a000000-0000-0000-0000-00000000000a', 'tok-one-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 'a1111111-1111-1111-1111-111111111111');

create function pg_temp.login_as(uid uuid) returns void language sql as $$
  select set_config('role', 'authenticated', true),
         set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
$$;
create function pg_temp.link() returns public.share_links language sql security definer as $$
  select * from public.share_links where id = '11000000-0000-0000-0000-000000000001';
$$;

select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select public.redeem_share_link('tok-one-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
-- Carol's comment from before comments go off.
insert into public.comments (track_id, version_id, body, author_name) values
  ('5a000000-0000-0000-0000-00000000000a', '7a000000-0000-0000-0000-00000000000a', 'Intro feels long', 'C.L.');
reset role;
create temp table fx (k text primary key, v uuid);
grant select on fx to authenticated;
insert into fx select 'carol_comment', id from public.comments where body = 'Intro feels long';

-- ---------- The message ----------
select is((pg_temp.link()).clients_can_comment, true, 'comments are on for a new link');
select is((pg_temp.link()).client_message, null, 'a new link has no message');

select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select lives_ok($$ update public.share_links set client_message = E'J., one review for the band.\nHeadphones first.'
                   where id = '11000000-0000-0000-0000-000000000001' $$, 'a member can write the message on an active link');
select is((pg_temp.link()).client_message, E'J., one review for the band.\nHeadphones first.', '…stored with its line break');
select is((pg_temp.link()).client_message_from, 'A.G.', '…from the writer''s profile name');
select throws_ok($$ update public.share_links set client_message = repeat('x', 501) where id = '11000000-0000-0000-0000-000000000001' $$,
  '23514', null, 'a message over 500 characters is refused');
select throws_ok($$ update public.share_links set client_message = E' \n ' where id = '11000000-0000-0000-0000-000000000001' $$,
  '23514', null, 'a blank message is refused (saving empty sends null)');
select lives_ok($$ update public.share_links set client_message = repeat('x', 500) where id = '11000000-0000-0000-0000-000000000001' $$,
  'a 500-character message is fine');
select throws_ok($$ update public.share_links set client_message_from = 'Someone else' where id = '11000000-0000-0000-0000-000000000001' $$,
  '42501', null, 'nobody writes client_message_from directly');
select throws_ok($$ update public.share_links set token = 'tok-new-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' where id = '11000000-0000-0000-0000-000000000001' $$,
  '42501', null, 'the new update policy opens no other column (the token stays fixed)');

-- Gina (no profile) rewrites it: no name. Alice changes only the switch: the author stays Gina's (none).
select pg_temp.login_as('97777777-7777-7777-7777-777777777777');
update public.share_links set client_message = 'From Gina' where id = '11000000-0000-0000-0000-000000000001';
select is((pg_temp.link()).client_message_from, null, 'a member without a profile writes it with no name');
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
update public.share_links set clients_can_comment = true where id = '11000000-0000-0000-0000-000000000001';
select is((pg_temp.link()).client_message_from, null, 'an update that keeps the message keeps its author');
update public.share_links set client_message = 'Hi J.' where id = '11000000-0000-0000-0000-000000000001';
select is((pg_temp.link()).client_message_from, 'A.G.', 'a new message takes the new writer''s name');

-- Insert is table-wide for members, so the trigger overwrites a forged author there too.
select lives_ok($$ insert into public.share_links (project_id, token, client_message, client_message_from)
  values ('5d000000-0000-0000-0000-00000000000d', 'tok-other-aaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 'Hello', 'Forged') $$,
  'a member creates a link with a message');
select is((select client_message_from from public.share_links where token = 'tok-other-aaaaaaaaaaaaaaaaaaaaaaaaaaaaa'), 'A.G.',
  '…and its author is stamped, whatever the insert sent');

select pg_temp.login_as('b2222222-2222-2222-2222-222222222222');
update public.share_links set client_message = 'Hijacked', clients_can_comment = false where id = '11000000-0000-0000-0000-000000000001';
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
update public.share_links set client_message = 'Hijacked', clients_can_comment = false where id = '11000000-0000-0000-0000-000000000001';
reset role;
select is((pg_temp.link()).client_message, 'Hi J.', 'another studio and a client cannot change the message');
select is((pg_temp.link()).clients_can_comment, true, '…or the comments switch');

-- ---------- Who reads it ----------
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select is((select client_message || ' / ' || client_message_from from public.review_link_settings('5a000000-0000-0000-0000-00000000000a')),
  'Hi J. / A.G.', 'the client reads their link''s message and who wrote it');
select is((select count(*)::int from public.share_links), 0, '…but still cannot read share_links (the token is the studio''s)');
select is((select count(*)::int from public.review_link_settings('5d000000-0000-0000-0000-00000000000d')), 0,
  'a client gets nothing for a project they have no grant on');
select pg_temp.login_as('b2222222-2222-2222-2222-222222222222');
select is((select count(*)::int from public.review_link_settings('5a000000-0000-0000-0000-00000000000a')), 0,
  'another studio gets nothing');
select pg_temp.login_as('97777777-7777-7777-7777-777777777777');
select is((select client_message from public.review_link_settings('5a000000-0000-0000-0000-00000000000a')), 'Hi J.',
  'a studio member reads the active link''s settings (the studio''s preview)');
reset role;
select set_config('request.jwt.claims', '', true);
set local role anon;
select throws_ok($$ select * from public.review_link_settings('5a000000-0000-0000-0000-00000000000a') $$, '42501', null,
  'anon cannot call review_link_settings');
reset role;

-- ---------- Comments off ----------
select pg_temp.login_as('97777777-7777-7777-7777-777777777777');
select lives_ok($$ update public.share_links set clients_can_comment = false where id = '11000000-0000-0000-0000-000000000001' $$,
  'a member can turn comments off');

select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select is((select clients_can_comment from public.review_link_settings('5a000000-0000-0000-0000-00000000000a')), false,
  'the client sees comments are off');
select is((select count(*)::int from public.comments where track_id = '5a000000-0000-0000-0000-00000000000a'), 1,
  'with comments off the client still reads earlier comments');
select throws_ok($$ insert into public.comments (track_id, version_id, body, author_name) values
  ('5a000000-0000-0000-0000-00000000000a', '7a000000-0000-0000-0000-00000000000a', 'One more', 'C.L.') $$,
  '42501', null, 'with comments off the client cannot comment');
select throws_ok($$ select public.edit_comment((select v from fx where k = 'carol_comment'), 'Edited') $$,
  '42501', null, '…or edit their earlier comment');
select throws_ok($$ select public.resolve_comment((select v from fx where k = 'carol_comment')) $$,
  '42501', null, '…or resolve it');
select throws_ok($$ select public.delete_comment((select v from fx where k = 'carol_comment')) $$,
  '42501', null, '…or delete it');
select is((select resolved_at from public.comments where id = (select v from fx where k = 'carol_comment')), null,
  '…so it stays as it was');

select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select lives_ok($$ insert into public.comments (track_id, version_id, body, author_name) values
  ('5a000000-0000-0000-0000-00000000000a', '7a000000-0000-0000-0000-00000000000a', 'Backing vocals up 2 dB', 'A.G.') $$,
  'with comments off a studio member still comments');
select lives_ok($$ select public.resolve_comment((select v from fx where k = 'carol_comment')) $$,
  '…and resolves the client''s comment');
select lives_ok($$ select public.reopen_comment((select v from fx where k = 'carol_comment')) $$, '…and reopens it');

select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select throws_ok($$ select public.reopen_comment((select v from fx where k = 'carol_comment')) $$,
  '42501', null, 'with comments off the client cannot reopen their comment either');

-- Comments off on another project's link changes nothing here.
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
update public.share_links set clients_can_comment = true where id = '11000000-0000-0000-0000-000000000001';
update public.share_links set clients_can_comment = false where token = 'tok-other-aaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select lives_ok($$ insert into public.comments (track_id, version_id, body, author_name) values
  ('5a000000-0000-0000-0000-00000000000a', '7a000000-0000-0000-0000-00000000000a', 'One more', 'C.L.') $$,
  'comments on again (and off only on another project''s link): the client comments');
select lives_ok($$ select public.edit_comment((select v from fx where k = 'carol_comment'), 'Intro still long') $$,
  '…and edits their own comment');

-- ---------- Each link has its own settings ----------
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
update public.share_links set clients_can_comment = false where id = '11000000-0000-0000-0000-000000000001';
update public.share_links set revoked_at = now() where id = '11000000-0000-0000-0000-000000000001';
update public.share_links set client_message = 'Changed after revoke' where id = '11000000-0000-0000-0000-000000000001';
select is((pg_temp.link()).client_message, 'Hi J.', 'a revoked link''s settings can''t be changed');
update public.share_links set revoked_at = null where id = '11000000-0000-0000-0000-000000000001';
select isnt((pg_temp.link()).revoked_at, null, 'revoking stays final: the settings policy cannot clear revoked_at');
insert into public.share_links (id, project_id, token) values
  ('11000000-0000-0000-0000-000000000002', '5a000000-0000-0000-0000-00000000000a', 'tok-two-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
select is((select row(client_message, clients_can_comment)::text from public.share_links where id = '11000000-0000-0000-0000-000000000002'),
  '(,t)', 'a new link starts with no message and comments on (nothing carries over)');

select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select public.redeem_share_link('tok-two-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
select is((select row(client_message, clients_can_comment)::text from public.review_link_settings('5a000000-0000-0000-0000-00000000000a')),
  '(,t)', 'a client on the new link sees its settings, not the old link''s');
select lives_ok($$ insert into public.comments (track_id, version_id, body, author_name) values
  ('5a000000-0000-0000-0000-00000000000a', '7a000000-0000-0000-0000-00000000000a', 'On the new link', 'C.L.') $$,
  '…and can comment there, though the old link had comments off');

reset role;
select set_config('request.jwt.claims', '', true);
select is(private.can_comment_on_track('5a000000-0000-0000-0000-00000000000a'), false,
  'can_comment_on_track is false without a session (never null)');

select * from finish();
rollback;
