-- Comment replies (ADR 0013 "Replies", #266): one level, no time, only the top-level comment resolves, a deleted
-- parent kept as a placeholder, a reply deleted by its author only, Resolve all for the studio. Run: npm run db:test
begin;
create extension if not exists pgtap with schema extensions;
select plan(34);
\ir helpers/app_reserves_storage.psql

-- Personas: Alice (engineer, owns the track), Bob (engineer, another studio), Carol and Erin (clients on Alice's link),
-- Dave (client with no link). Alice's track has v1 and v2; Bob's track has b1.
select public.invite_user('alice@example.test'), public.invite_user('bob@example.test');
insert into auth.users (id, email, aud, role, is_anonymous) values
  ('a1111111-1111-1111-1111-111111111111', 'alice@example.test', 'authenticated', 'authenticated', false),
  ('b2222222-2222-2222-2222-222222222222', 'bob@example.test',   'authenticated', 'authenticated', false),
  ('c3333333-3333-3333-3333-333333333333', null,                 'authenticated', 'authenticated', true),
  ('d4444444-4444-4444-4444-444444444444', null,                 'authenticated', 'authenticated', true),
  ('e5555555-5555-5555-5555-555555555555', null,                 'authenticated', 'authenticated', true);
insert into public.profiles (user_id, display_name) values ('a1111111-1111-1111-1111-111111111111', 'A.G.');
insert into public.projects (id, workspace_id, created_by, title)
select '5a000000-0000-0000-0000-00000000000a', workspace_id, user_id, 'Alice Track'
from public.workspace_members where user_id = 'a1111111-1111-1111-1111-111111111111';
insert into public.projects (id, workspace_id, created_by, title)
select '5b000000-0000-0000-0000-00000000000b', workspace_id, user_id, 'Bob Track'
from public.workspace_members where user_id = 'b2222222-2222-2222-2222-222222222222';
insert into public.tracks (id, workspace_id, created_by, title, project_id)
  select id, workspace_id, created_by, title, id from public.projects
  where id in ('5a000000-0000-0000-0000-00000000000a', '5b000000-0000-0000-0000-00000000000b');
-- The version-number trigger checks membership with no bypass, so fixtures insert versions as their owner (#138).
select set_config('request.jwt.claims', json_build_object('sub', 'a1111111-1111-1111-1111-111111111111', 'role', 'authenticated')::text, true);
insert into public.versions (id, track_id, version_number, object_key, original_filename, name, mime_type, size_bytes, created_by) values
  ('7a000000-0000-0000-0000-00000000000a', '5a000000-0000-0000-0000-00000000000a', 1, 'k/a.wav', 'a.wav', 'a', 'audio/wav', 10, 'a1111111-1111-1111-1111-111111111111');
insert into public.versions (id, track_id, version_number, object_key, original_filename, name, mime_type, size_bytes, created_by) values
  ('7a000000-0000-0000-0000-00000000000c', '5a000000-0000-0000-0000-00000000000a', 2, 'k/c.wav', 'c.wav', 'c', 'audio/wav', 10, 'a1111111-1111-1111-1111-111111111111');
select set_config('request.jwt.claims', json_build_object('sub', 'b2222222-2222-2222-2222-222222222222', 'role', 'authenticated')::text, true);
insert into public.versions (id, track_id, version_number, object_key, original_filename, name, mime_type, size_bytes, created_by) values
  ('7b000000-0000-0000-0000-00000000000b', '5b000000-0000-0000-0000-00000000000b', 1, 'k/b.wav', 'b.wav', 'b', 'audio/wav', 10, 'b2222222-2222-2222-2222-222222222222');
select set_config('request.jwt.claims', '', true);
insert into public.share_links (project_id, token, created_by) values
  ('5a000000-0000-0000-0000-00000000000a', 'tok-alice-xxxxxxxxxxxxxxxxxxxxxxxxxxxx', 'a1111111-1111-1111-1111-111111111111');

create function pg_temp.login_as(uid uuid) returns void language sql as $$
  select set_config('role', 'authenticated', true),
         set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
$$;
-- A comment on Alice's track (v1 unless named); a reply when parent is given.
create function pg_temp.post(body text, parent uuid default null, at_ms int default null,
                             version uuid default '7a000000-0000-0000-0000-00000000000a',
                             track uuid default '5a000000-0000-0000-0000-00000000000a')
returns uuid language sql as $$
  insert into public.comments (track_id, version_id, at_ms, body, author_name, parent_id)
  values (track, version, at_ms, body, 'X', parent) returning id
$$;
create function pg_temp.id_of(b text) returns uuid language sql as $$ select id from public.comments where body = b $$;

select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select public.redeem_share_link('tok-alice-xxxxxxxxxxxxxxxxxxxxxxxxxxxx');
select pg_temp.login_as('e5555555-5555-5555-5555-555555555555');
select public.redeem_share_link('tok-alice-xxxxxxxxxxxxxxxxxxxxxxxxxxxx');

-- ---------- Replying: one level, same version, no time ----------
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select pg_temp.post('Vocal too loud?', null, 83000);
select lives_ok($$ select pg_temp.post('client reply', pg_temp.id_of('Vocal too loud?')) $$, 'a client can reply to a top-level comment');
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select lives_ok($$ select pg_temp.post('Pulled it down 1 dB', pg_temp.id_of('Vocal too loud?')) $$, 'a studio member can reply');
select is((select author_is_studio from public.comments where body = 'Pulled it down 1 dB'), true,
  'a reply carries its writer''s side (author_is_studio)');
select throws_ok($$ select pg_temp.post('reply to a reply', pg_temp.id_of('client reply')) $$, '23514', null,
  'a reply to a reply is refused (one level)');
select throws_ok($$ select pg_temp.post('timed reply', pg_temp.id_of('Vocal too loud?'), 1000) $$, '23514', null,
  'a reply with a time is refused');
select throws_ok($$ select pg_temp.post('other version', pg_temp.id_of('Vocal too loud?'), null, '7a000000-0000-0000-0000-00000000000c') $$,
  '23503', null, 'a reply on another version than its parent is refused');
select throws_ok($$ select pg_temp.post('no parent', '00000000-0000-0000-0000-000000000001') $$, '23503', null,
  'a reply to a comment that doesn''t exist is refused');
select throws_ok($$ update public.comments set parent_id = null where body = 'client reply' $$, '42501', null,
  'a reply''s parent cannot be changed directly');

-- ---------- No access: 42501, never 23514 or 23503 (nothing leaks) ----------
select pg_temp.login_as('d4444444-4444-4444-4444-444444444444');
reset role;
create temp table ids as select id, body from public.comments;
grant select on ids to authenticated;
select pg_temp.login_as('d4444444-4444-4444-4444-444444444444');
select throws_ok($$ select pg_temp.post('stranger', (select id from ids where body = 'client reply')) $$, '42501', null,
  'a caller with no access replying to a reply gets 42501, not 23514');
select pg_temp.login_as('b2222222-2222-2222-2222-222222222222');
select throws_ok($$ select pg_temp.post('cross track', (select id from ids where body = 'Vocal too loud?'), null,
                                        '7b000000-0000-0000-0000-00000000000b', '5b000000-0000-0000-0000-00000000000b') $$,
  '23503', null, 'a reply on another track than its parent is refused, even on the replier''s own track');

-- ---------- Only the top-level comment resolves ----------
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select throws_ok($$ select public.resolve_comment(pg_temp.id_of('client reply')) $$, '42501', null, 'a reply can''t be resolved');
select throws_ok($$ select public.reopen_comment(pg_temp.id_of('client reply')) $$, '42501', null, 'a reply can''t be reopened');
select lives_ok($$ select public.resolve_comment(pg_temp.id_of('Vocal too loud?')) $$, 'the top-level comment resolves');
select pg_temp.login_as('e5555555-5555-5555-5555-555555555555');
select lives_ok($$ select pg_temp.post('late reply', pg_temp.id_of('Vocal too loud?')) $$, 'a resolved thread takes replies');
select isnt((select resolved_at from public.comments where body = 'Vocal too loud?'), null, '…and stays resolved');

-- ---------- A reply is deleted by its author only (Q1) ----------
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select throws_ok($$ select public.delete_comment(pg_temp.id_of('client reply')) $$, '42501', null,
  'a studio member can''t delete a client''s reply');
select pg_temp.login_as('e5555555-5555-5555-5555-555555555555');
select throws_ok($$ select public.delete_comment(pg_temp.id_of('client reply')) $$, '42501', null,
  'another client can''t delete a reply');
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select lives_ok($$ select public.delete_comment(pg_temp.id_of('client reply')) $$, 'the author deletes their reply');
select is((select count(*)::int from public.comments where body = 'client reply'), 0, '…and it is gone');

-- ---------- Deleting a parent with replies keeps the thread ----------
-- A pending email for the parent (Carol is a client, so her comment queued one per studio member). The outbox is
-- read as the test owner: no user can read it.
reset role;
select is((select count(*)::int from private.email_outbox o join public.comments c on c.id = o.comment_id
           where c.at_ms = 83000), 1, 'fixture: the parent has a pending email');
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select lives_ok($$ select public.delete_comment(pg_temp.id_of('Vocal too loud?')) $$, 'the author deletes a parent with replies');
select results_eq($$ select body is null, deleted_at is not null, author_user_id is null from public.comments where at_ms = 83000 $$,
  $$ values (true, true, true) $$, '…which stays with no text, a deleted mark and no author');
reset role;
select is((select count(*)::int from private.email_outbox o join public.comments c on c.id = o.comment_id
           where c.at_ms = 83000), 0, '…and its pending email is dropped');
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select throws_ok($$ select public.edit_comment((select id from public.comments where at_ms = 83000), 'back') $$, '42501', null,
  'nobody edits a deleted comment, not even its author');
select throws_ok($$ select pg_temp.post('to the deleted', (select id from public.comments where at_ms = 83000)) $$, '23514', null,
  'a deleted comment takes no new replies');
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select public.delete_comment(pg_temp.id_of('Pulled it down 1 dB'));
select is((select count(*)::int from public.comments where at_ms = 83000), 1, 'the placeholder stays while a reply is left');
select pg_temp.login_as('e5555555-5555-5555-5555-555555555555');
select public.delete_comment(pg_temp.id_of('late reply'));
select is((select count(*)::int from public.comments where at_ms = 83000), 0, 'the last reply takes the placeholder with it');
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select pg_temp.post('lonely', null, 5000);
select public.delete_comment(pg_temp.id_of('lonely'));
select is((select count(*)::int from public.comments where at_ms = 5000), 0, 'a comment without replies is still a hard delete');

-- ---------- Resolve all (Q2) ----------
select pg_temp.post('one', null, 1000);
select pg_temp.post('two', null, 2000);
select pg_temp.post('a reply', pg_temp.id_of('two'));
select pg_temp.post('other version', null, 1000, '7a000000-0000-0000-0000-00000000000c');
-- A deleted, unresolved parent kept for its reply: Resolve all leaves it alone.
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select pg_temp.post('to go', null, 9000);
select pg_temp.login_as('e5555555-5555-5555-5555-555555555555');
select pg_temp.post('kept reply', pg_temp.id_of('to go'));
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select public.delete_comment(pg_temp.id_of('to go'));
select throws_ok($$ select public.resolve_version_comments('7a000000-0000-0000-0000-00000000000a') $$, '42501', null,
  'a client can''t Resolve all');
select pg_temp.login_as('b2222222-2222-2222-2222-222222222222');
select throws_ok($$ select public.resolve_version_comments('7a000000-0000-0000-0000-00000000000a') $$, '42501', null,
  'another studio can''t Resolve all');
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select is(public.resolve_version_comments('7a000000-0000-0000-0000-00000000000a'), 2,
  'a member resolves the version''s open top-level comments and gets the count');
select results_eq($$ select body, resolved_at is not null, resolved_by_name from public.comments
                     where body in ('one', 'two', 'a reply', 'other version') order by body $$,
  $$ values ('a reply', false, null::text), ('one', true, 'A.G.'), ('other version', false, null), ('two', true, 'A.G.') $$,
  '…under their name, leaving replies and other versions alone');
select is((select resolved_at from public.comments where at_ms = 9000), null, '…and deleted placeholders alone');

-- ---------- A reply's author deletes it only while they may comment ----------
reset role;
update public.share_links set clients_can_comment = false where token = 'tok-alice-xxxxxxxxxxxxxxxxxxxxxxxxxxxx';
select pg_temp.login_as('e5555555-5555-5555-5555-555555555555');
select throws_ok($$ select public.delete_comment(pg_temp.id_of('kept reply')) $$, '42501', null,
  'with comments off, a client can''t delete their own reply');

select * from finish();
rollback;
