-- The review link's settings (#230): a message to the client, and comments off. Run: npm run db:test
-- Members write both (column grant + the projects update policy); guests read them. With comments off a guest can't add,
-- edit, delete, resolve or reopen a comment (earlier ones stay readable); studio members still can.
begin;
create extension if not exists pgtap with schema extensions;
select plan(32);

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
insert into public.songs (id, workspace_id, created_by, title, project_id)
  select id, workspace_id, created_by, title, id from public.projects where id = '5a000000-0000-0000-0000-00000000000a';
select set_config('request.jwt.claims', json_build_object('sub', 'a1111111-1111-1111-1111-111111111111', 'role', 'authenticated')::text, true);
insert into public.mix_versions (id, song_id, object_key, original_filename, mime_type, size_bytes, created_by) values
  ('7a000000-0000-0000-0000-00000000000a', '5a000000-0000-0000-0000-00000000000a', 'k/a.wav', 'a.wav', 'audio/wav', 10, 'a1111111-1111-1111-1111-111111111111');
select set_config('request.jwt.claims', '', true);
insert into public.share_links (project_id, token, created_by) values
  ('5a000000-0000-0000-0000-00000000000a', 'tok-alice-aaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 'a1111111-1111-1111-1111-111111111111');

create function pg_temp.login_as(uid uuid) returns void language sql as $$
  select set_config('role', 'authenticated', true),
         set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
$$;
create function pg_temp.project() returns public.projects language sql security definer as $$
  select * from public.projects where id = '5a000000-0000-0000-0000-00000000000a';
$$;

select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select public.redeem_share_link('tok-alice-aaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
-- Carol's comment from before comments go off.
insert into public.comments (song_id, version_id, body, author_name) values
  ('5a000000-0000-0000-0000-00000000000a', '7a000000-0000-0000-0000-00000000000a', 'Intro feels long', 'C.L.');
reset role;
create temp table fx (k text primary key, v uuid);
grant select on fx to authenticated;
insert into fx select 'carol_comment', id from public.comments where body = 'Intro feels long';

-- ---------- The message ----------
select is((pg_temp.project()).clients_can_comment, true, 'comments are on for a new project');
select is((pg_temp.project()).client_message, null, 'a new project has no message');

select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select lives_ok($$ update public.projects set client_message = E'J., one review for the band.\nHeadphones first.'
                   where id = '5a000000-0000-0000-0000-00000000000a' $$, 'a member can write the message');
select is((pg_temp.project()).client_message, E'J., one review for the band.\nHeadphones first.', '…stored with its line break');
select is((pg_temp.project()).client_message_from, 'A.G.', '…from the writer''s profile name');
select throws_ok($$ update public.projects set client_message = repeat('x', 501) where id = '5a000000-0000-0000-0000-00000000000a' $$,
  '23514', null, 'a message over 500 characters is refused');
select throws_ok($$ update public.projects set client_message = E' \n ' where id = '5a000000-0000-0000-0000-00000000000a' $$,
  '23514', null, 'a blank message is refused (saving empty sends null)');
select lives_ok($$ update public.projects set client_message = repeat('x', 500) where id = '5a000000-0000-0000-0000-00000000000a' $$,
  'a 500-character message is fine');
select throws_ok($$ update public.projects set client_message_from = 'Someone else' where id = '5a000000-0000-0000-0000-00000000000a' $$,
  '42501', null, 'nobody writes client_message_from directly');

-- Gina (no profile) rewrites it: no name. Alice changes only the switch: the author stays Gina's (none).
select pg_temp.login_as('97777777-7777-7777-7777-777777777777');
update public.projects set client_message = 'From Gina' where id = '5a000000-0000-0000-0000-00000000000a';
select is((pg_temp.project()).client_message_from, null, 'a member without a profile writes it with no name');
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
update public.projects set title = 'Night drive' where id = '5a000000-0000-0000-0000-00000000000a';
select is((pg_temp.project()).client_message_from, null, 'an update that keeps the message keeps its author');
update public.projects set client_message = 'Hi J.' where id = '5a000000-0000-0000-0000-00000000000a';
select is((pg_temp.project()).client_message_from, 'A.G.', 'a new message takes the new writer''s name');

-- Insert is table-wide for members, so the trigger overwrites a forged author there too.
select lives_ok($$ insert into public.projects (id, workspace_id, created_by, title, client_message, client_message_from)
  select '5d000000-0000-0000-0000-00000000000d', workspace_id, user_id, 'Other', 'Hello', 'Forged'
  from public.workspace_members where user_id = 'a1111111-1111-1111-1111-111111111111' $$, 'a member creates a project with a message');
select is((select client_message_from from public.projects where id = '5d000000-0000-0000-0000-00000000000d'), 'A.G.',
  '…and its author is stamped, whatever the insert sent');

select pg_temp.login_as('b2222222-2222-2222-2222-222222222222');
update public.projects set client_message = 'Hijacked', clients_can_comment = false where id = '5a000000-0000-0000-0000-00000000000a';
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
update public.projects set client_message = 'Hijacked', clients_can_comment = false where id = '5a000000-0000-0000-0000-00000000000a';
reset role;
select is((pg_temp.project()).client_message, 'Hi J.', 'another studio and a client cannot change the message');
select is((pg_temp.project()).clients_can_comment, true, '…or the comments switch');

select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select is((select client_message || ' / ' || client_message_from from public.projects where id = '5a000000-0000-0000-0000-00000000000a'),
  'Hi J. / A.G.', 'the client reads the message and who wrote it');

-- ---------- Comments off ----------
select pg_temp.login_as('97777777-7777-7777-7777-777777777777');
select lives_ok($$ update public.projects set clients_can_comment = false where id = '5a000000-0000-0000-0000-00000000000a' $$,
  'a member can turn comments off');

select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select is((select count(*)::int from public.comments where song_id = '5a000000-0000-0000-0000-00000000000a'), 1,
  'with comments off the client still reads earlier comments');
select throws_ok($$ insert into public.comments (song_id, version_id, body, author_name) values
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
select lives_ok($$ insert into public.comments (song_id, version_id, body, author_name) values
  ('5a000000-0000-0000-0000-00000000000a', '7a000000-0000-0000-0000-00000000000a', 'Backing vocals up 2 dB', 'A.G.') $$,
  'with comments off a studio member still comments');
select lives_ok($$ select public.resolve_comment((select v from fx where k = 'carol_comment')) $$,
  '…and resolves the client''s comment');
select lives_ok($$ select public.reopen_comment((select v from fx where k = 'carol_comment')) $$, '…and reopens it');

select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select throws_ok($$ select public.reopen_comment((select v from fx where k = 'carol_comment')) $$,
  '42501', null, 'with comments off the client cannot reopen their comment either');

-- On again: the client is back to normal.
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
update public.projects set clients_can_comment = true where id = '5a000000-0000-0000-0000-00000000000a';
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select lives_ok($$ insert into public.comments (song_id, version_id, body, author_name) values
  ('5a000000-0000-0000-0000-00000000000a', '7a000000-0000-0000-0000-00000000000a', 'One more', 'C.L.') $$,
  'comments on again: the client comments');
select lives_ok($$ select public.edit_comment((select v from fx where k = 'carol_comment'), 'Intro still long') $$,
  '…and edits their own comment');

-- The switch on another studio's project changes nothing for this one, and anon gets nothing.
reset role;
set local role anon;
select throws_ok($$ select client_message from public.projects $$, '42501', null, 'anon cannot read projects at all');
reset role;
select set_config('request.jwt.claims', '', true);
select is(private.can_comment_on_song('5a000000-0000-0000-0000-00000000000a'), false,
  'can_comment_on_song is false without a session (never null)');

select * from finish();
rollback;
