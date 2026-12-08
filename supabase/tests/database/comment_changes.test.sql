-- Comment edit, delete, resolve and reopen through definer functions (ADR 0013; #121, #122, #115).
-- Run: npm run db:test
begin;
create extension if not exists pgtap with schema extensions;
select plan(61);
\ir helpers/app_reserves_storage.psql

-- Personas: Alice (engineer, owns the track), Bob (engineer, another studio), Carol (client, author, active grant),
-- Erin (another client on the same track), Frank (client whose link was revoked), and anon (no session).
select public.invite_user('alice@example.test'), public.invite_user('bob@example.test');
insert into auth.users (id, email, aud, role, is_anonymous) values
  ('a1111111-1111-1111-1111-111111111111', 'alice@example.test', 'authenticated', 'authenticated', false),
  ('b2222222-2222-2222-2222-222222222222', 'bob@example.test',   'authenticated', 'authenticated', false),
  ('c3333333-3333-3333-3333-333333333333', null,                 'authenticated', 'authenticated', true),
  ('e5555555-5555-5555-5555-555555555555', null,                 'authenticated', 'authenticated', true),
  ('f6666666-6666-6666-6666-666666666666', null,                 'authenticated', 'authenticated', true),
  ('99999999-9999-9999-9999-999999999999', null,                 'authenticated', 'authenticated', true);
insert into public.profiles (user_id, display_name) values ('a1111111-1111-1111-1111-111111111111', 'A.G.');
-- Gina: a second member of Alice's studio with no profile yet (resolves as "Studio").
select public.invite_user('gina@example.test');
insert into auth.users (id, email, aud, role, is_anonymous) values
  ('a7777777-7777-7777-7777-777777777777', 'gina@example.test', 'authenticated', 'authenticated', false);

-- Each fixture track is a single: its project shares its id (ADR 0017).
insert into public.projects (id, workspace_id, created_by, title)
select '5a000000-0000-0000-0000-00000000000a', workspace_id, user_id, 'Alice Track'
from public.workspace_members where user_id = 'a1111111-1111-1111-1111-111111111111';
insert into public.tracks (id, workspace_id, created_by, title, project_id)
  select id, workspace_id, created_by, title, id from public.projects p
  where p.created_at = now() and not exists (select 1 from public.tracks s where s.id = p.id);
-- #138: the version-number trigger checks membership with no bypass, so fixtures insert versions as their owner.
select set_config('request.jwt.claims', json_build_object('sub', 'a1111111-1111-1111-1111-111111111111', 'role', 'authenticated')::text, true);
insert into public.versions (id, track_id, object_key, original_filename, name, mime_type, size_bytes, created_by) values
  ('7a000000-0000-0000-0000-00000000000a', '5a000000-0000-0000-0000-00000000000a', 'k/a.wav', 'a.wav', 'a', 'audio/wav', 10, 'a1111111-1111-1111-1111-111111111111');
select set_config('request.jwt.claims', '', true);

insert into public.workspace_members (workspace_id, user_id, role)
select workspace_id, 'a7777777-7777-7777-7777-777777777777', 'member'
from public.workspace_members where user_id = 'a1111111-1111-1111-1111-111111111111';

create function pg_temp.login_as(uid uuid) returns void language sql as $$
  select set_config('role', 'authenticated', true),
         set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
$$;

-- Grants: Frank on link one, which is then revoked (a track has one active link at a time); Carol and Erin on link
-- two. The orphan's author (999…) is deleted below.
insert into public.share_links (id, project_id, token, created_by) values
  ('11000000-0000-0000-0000-000000000001', '5a000000-0000-0000-0000-00000000000a', 'tok-one-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx', 'a1111111-1111-1111-1111-111111111111');
select pg_temp.login_as('f6666666-6666-6666-6666-666666666666');
select public.redeem_share_link('tok-one-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx');
reset role;
update public.share_links set revoked_at = now() where id = '11000000-0000-0000-0000-000000000001';
insert into public.share_links (id, project_id, token, created_by) values
  ('11000000-0000-0000-0000-000000000002', '5a000000-0000-0000-0000-00000000000a', 'tok-two-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx', 'a1111111-1111-1111-1111-111111111111');
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select public.redeem_share_link('tok-two-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx');
select pg_temp.login_as('e5555555-5555-5555-5555-555555555555');
select public.redeem_share_link('tok-two-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx');
reset role;

-- Comments, ids by author: c0 Carol, c1 Carol (to delete), a0 Alice, e0 Erin, f0 Frank, o0 orphan.
insert into public.comments (id, track_id, version_id, at_ms, body, author_user_id, author_name) values
  ('c0000000-0000-0000-0000-000000000000', '5a000000-0000-0000-0000-00000000000a', '7a000000-0000-0000-0000-00000000000a', 1000, 'Carol note', 'c3333333-3333-3333-3333-333333333333', 'C'),
  ('c1000000-0000-0000-0000-000000000000', '5a000000-0000-0000-0000-00000000000a', '7a000000-0000-0000-0000-00000000000a', 2000, 'Carol two', 'c3333333-3333-3333-3333-333333333333', 'C'),
  ('a0000000-0000-0000-0000-000000000000', '5a000000-0000-0000-0000-00000000000a', '7a000000-0000-0000-0000-00000000000a', 3000, 'Alice note', 'a1111111-1111-1111-1111-111111111111', 'A'),
  ('e0000000-0000-0000-0000-000000000000', '5a000000-0000-0000-0000-00000000000a', '7a000000-0000-0000-0000-00000000000a', 4000, 'Erin note', 'e5555555-5555-5555-5555-555555555555', 'E'),
  ('f0000000-0000-0000-0000-000000000000', '5a000000-0000-0000-0000-00000000000a', '7a000000-0000-0000-0000-00000000000a', 5000, 'Frank note', 'f6666666-6666-6666-6666-666666666666', 'F'),
  ('00000000-0000-0000-0000-0000000000ff', '5a000000-0000-0000-0000-00000000000a', '7a000000-0000-0000-0000-00000000000a', 6000, 'Orphan note', '99999999-9999-9999-9999-999999999999', 'O');
delete from auth.users where id = '99999999-9999-9999-9999-999999999999';

-- Everything but body and edited_at, to prove an edit touches nothing else.
create function pg_temp.fixed(cid uuid) returns text language sql as $$
  select row(track_id, version_id, at_ms, author_name, author_user_id, author_is_studio, created_at,
             resolved_at, resolved_by, resolved_by_name)::text
  from public.comments where id = cid
$$;
create temp table before_edit as select pg_temp.fixed('c0000000-0000-0000-0000-000000000000') as v;
grant select on before_edit to authenticated;
create function pg_temp.body(cid uuid) returns text language sql security definer as $$
  select body from public.comments where id = cid $$;
create function pg_temp.resolved(cid uuid) returns boolean language sql security definer as $$
  select resolved_at is not null from public.comments where id = cid $$;
create function pg_temp.exists_(cid uuid) returns boolean language sql security definer as $$
  select exists (select 1 from public.comments where id = cid) $$;

-- ================================ edit_comment ================================
select pg_temp.login_as('e5555555-5555-5555-5555-555555555555');
select throws_ok($$ select public.edit_comment('c0000000-0000-0000-0000-000000000000', 'by Erin') $$,
  '42501', null, 'edit: another client on the track cannot edit Carol''s comment');
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select throws_ok($$ select public.edit_comment('c0000000-0000-0000-0000-000000000000', 'by Alice') $$,
  '42501', null, 'edit: the studio cannot edit a client''s words');
select pg_temp.login_as('b2222222-2222-2222-2222-222222222222');
select throws_ok($$ select public.edit_comment('c0000000-0000-0000-0000-000000000000', 'by Bob') $$,
  '42501', null, 'edit: another workspace cannot edit');
select pg_temp.login_as('f6666666-6666-6666-6666-666666666666');
select throws_ok($$ select public.edit_comment('f0000000-0000-0000-0000-000000000000', 'by Frank') $$,
  '42501', null, 'edit: a revoked client cannot edit their own comment');
select is(pg_temp.body('f0000000-0000-0000-0000-000000000000'), 'Frank note', 'edit: …and it is unchanged');
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select throws_ok($$ select public.edit_comment('00000000-0000-0000-0000-0000000000ff', 'by Alice') $$,
  '42501', null, 'edit: nobody can edit a comment whose author''s account was deleted');
select throws_ok($$ select public.edit_comment('0d000000-0000-0000-0000-000000000000', 'x') $$,
  '42501', null, 'edit: a missing comment gives the same error as a forbidden one');
select is(pg_temp.body('c0000000-0000-0000-0000-000000000000'), 'Carol note', 'edit: refused edits left the text alone');

select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select throws_ok($$ select public.edit_comment('c0000000-0000-0000-0000-000000000000', '   ') $$,
  '23514', null, 'edit: an empty body is refused');
select throws_ok($$ select public.edit_comment('c0000000-0000-0000-0000-000000000000', repeat('x', 2001)) $$,
  '23514', null, 'edit: a body over 2000 characters is refused');
select is((select edited_at from public.edit_comment('c0000000-0000-0000-0000-000000000000', 'Carol note')), null,
  'edit: saving the same text is not an edit');
select lives_ok($$ select public.edit_comment('c0000000-0000-0000-0000-000000000000', '  Carol edited  ') $$,
  'edit: the author with an active grant can edit');
select is(pg_temp.body('c0000000-0000-0000-0000-000000000000'), 'Carol edited', 'edit: …the new text is saved, trimmed');
select isnt((select edited_at from public.comments where id = 'c0000000-0000-0000-0000-000000000000'), null,
  'edit: …and edited_at is set');
select is(pg_temp.fixed('c0000000-0000-0000-0000-000000000000'), (select v from before_edit),
  'edit: no other column changed (track, version, time, author, studio tag, created_at, resolve state)');

select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select lives_ok($$ select public.edit_comment('a0000000-0000-0000-0000-000000000000', 'Alice edited') $$,
  'edit: the engineer can edit their own comment');

-- ================================ resolve / reopen ================================
select pg_temp.login_as('e5555555-5555-5555-5555-555555555555');
select throws_ok($$ select public.resolve_comment('c0000000-0000-0000-0000-000000000000') $$,
  '42501', null, 'resolve: another client on the track cannot resolve Carol''s comment');
select pg_temp.login_as('b2222222-2222-2222-2222-222222222222');
select throws_ok($$ select public.resolve_comment('c0000000-0000-0000-0000-000000000000') $$,
  '42501', null, 'resolve: another workspace cannot resolve');
select pg_temp.login_as('f6666666-6666-6666-6666-666666666666');
select throws_ok($$ select public.resolve_comment('f0000000-0000-0000-0000-000000000000') $$,
  '42501', null, 'resolve: a revoked client cannot resolve their own comment');
select is(pg_temp.resolved('c0000000-0000-0000-0000-000000000000'), false, 'resolve: refused resolves changed nothing');

select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select lives_ok($$ select public.resolve_comment('c0000000-0000-0000-0000-000000000000') $$,
  'resolve: the author with an active grant can resolve');
select results_eq(
  $$ select resolved_at is not null, resolved_by, resolved_by_name, body from public.comments
     where id = 'c0000000-0000-0000-0000-000000000000' $$,
  $$ values (true, 'c3333333-3333-3333-3333-333333333333'::uuid, 'C', 'Carol edited') $$,
  'resolve: resolved_by is the caller, named as on the comment, and the text is unchanged');

-- Resolving it again, as the studio, keeps the first resolver.
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select lives_ok($$ select public.resolve_comment('c0000000-0000-0000-0000-000000000000') $$, 'resolve: the studio resolves it again');
select results_eq(
  $$ select resolved_by, resolved_by_name from public.comments where id = 'c0000000-0000-0000-0000-000000000000' $$,
  $$ values ('c3333333-3333-3333-3333-333333333333'::uuid, 'C') $$,
  'resolve: …which keeps the first resolver');

select pg_temp.login_as('f6666666-6666-6666-6666-666666666666');
select throws_ok($$ select public.reopen_comment('c0000000-0000-0000-0000-000000000000') $$,
  '42501', null, 'reopen: a revoked client cannot reopen');
select pg_temp.login_as('e5555555-5555-5555-5555-555555555555');
select throws_ok($$ select public.reopen_comment('c0000000-0000-0000-0000-000000000000') $$,
  '42501', null, 'reopen: another client cannot reopen it');
select pg_temp.login_as('b2222222-2222-2222-2222-222222222222');
select throws_ok($$ select public.reopen_comment('c0000000-0000-0000-0000-000000000000') $$,
  '42501', null, 'reopen: another workspace cannot reopen it');
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select lives_ok($$ select public.reopen_comment('c0000000-0000-0000-0000-000000000000') $$,
  'reopen: the author can reopen');
select results_eq(
  $$ select resolved_at, resolved_by, resolved_by_name from public.comments where id = 'c0000000-0000-0000-0000-000000000000' $$,
  $$ values (null::timestamptz, null::uuid, null::text) $$,
  'reopen: clears resolved_at, resolved_by and the name');

select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select lives_ok($$ select public.resolve_comment('e0000000-0000-0000-0000-000000000000') $$,
  'resolve: a studio member can resolve a client''s comment');
select results_eq(
  $$ select resolved_by, resolved_by_name from public.comments where id = 'e0000000-0000-0000-0000-000000000000' $$,
  $$ values ('a1111111-1111-1111-1111-111111111111'::uuid, 'A.G.') $$,
  'resolve: …named by their profile');
select pg_temp.login_as('e5555555-5555-5555-5555-555555555555');
select lives_ok($$ select public.reopen_comment('e0000000-0000-0000-0000-000000000000') $$,
  'reopen: the author can reopen what the studio resolved');
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select lives_ok($$ select public.resolve_comment('e0000000-0000-0000-0000-000000000000') $$, 'resolve: the studio resolves it again');
select lives_ok($$ select public.reopen_comment('e0000000-0000-0000-0000-000000000000') $$,
  'reopen: a studio member can reopen');
select pg_temp.login_as('a7777777-7777-7777-7777-777777777777');
select lives_ok($$ select public.resolve_comment('a0000000-0000-0000-0000-000000000000') $$,
  'resolve: another studio member can resolve a colleague''s comment');
select is((select resolved_by_name from public.comments where id = 'a0000000-0000-0000-0000-000000000000'), 'Studio',
  'resolve: …a member without a profile shows as "Studio"');
select lives_ok($$ select public.reopen_comment('a0000000-0000-0000-0000-000000000000') $$, 'reopen: …and reopen it');
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select lives_ok($$ select public.resolve_comment('00000000-0000-0000-0000-0000000000ff') $$,
  'resolve: the studio can resolve a comment whose author''s account was deleted');
select is(pg_temp.body('00000000-0000-0000-0000-0000000000ff'), 'Orphan note', 'resolve: …without touching its text');

-- ================================ direct writes ================================
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select throws_ok($$ update public.comments set body = 'direct' where id = 'c0000000-0000-0000-0000-000000000000' $$,
  '42501', null, 'direct update is refused for the author');
select throws_ok($$ update public.comments set resolved_at = now() $$, '42501', null, 'direct resolve is refused');
select throws_ok($$ delete from public.comments where id = 'c0000000-0000-0000-0000-000000000000' $$,
  '42501', null, 'direct delete is refused for the author');
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select throws_ok($$ update public.comments set body = 'direct' $$, '42501', null, 'direct update is refused for the studio');
select throws_ok($$ delete from public.comments $$, '42501', null, 'direct delete is refused for the studio');

-- ================================ delete_comment ================================
select pg_temp.login_as('e5555555-5555-5555-5555-555555555555');
select throws_ok($$ select public.delete_comment('c0000000-0000-0000-0000-000000000000') $$,
  '42501', null, 'delete: another client on the track cannot delete Carol''s comment');
select pg_temp.login_as('b2222222-2222-2222-2222-222222222222');
select throws_ok($$ select public.delete_comment('c0000000-0000-0000-0000-000000000000') $$,
  '42501', null, 'delete: another workspace cannot delete');
select pg_temp.login_as('f6666666-6666-6666-6666-666666666666');
select throws_ok($$ select public.delete_comment('f0000000-0000-0000-0000-000000000000') $$,
  '42501', null, 'delete: a revoked client cannot delete their own comment');
select is(pg_temp.exists_('f0000000-0000-0000-0000-000000000000'), true, 'delete: …and it is still there');
select is(pg_temp.exists_('c0000000-0000-0000-0000-000000000000'), true, 'delete: refused deletes removed nothing');

select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select is((select body from public.delete_comment('c1000000-0000-0000-0000-000000000000')), 'Carol two',
  'delete: the author with an active grant can delete, and gets the row back');
select is(pg_temp.exists_('c1000000-0000-0000-0000-000000000000'), false, 'delete: …and it is gone');
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select lives_ok($$ select public.delete_comment('e0000000-0000-0000-0000-000000000000') $$,
  'delete: a studio member can delete a client''s comment (moderation)');
select is(pg_temp.exists_('e0000000-0000-0000-0000-000000000000'), false, 'delete: …and it is gone');
select pg_temp.login_as('e5555555-5555-5555-5555-555555555555');
select throws_ok($$ select public.delete_comment('00000000-0000-0000-0000-0000000000ff') $$,
  '42501', null, 'delete: a client cannot delete a comment whose author''s account was deleted (null author is not "me")');
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select lives_ok($$ select public.delete_comment('00000000-0000-0000-0000-0000000000ff') $$,
  'delete: the studio can delete a comment whose author''s account was deleted');
select throws_ok($$ select public.delete_comment('e0000000-0000-0000-0000-000000000000') $$,
  '42501', null, 'delete: deleting it again gives the not-allowed error');

-- ================================ signed out ================================
-- Checked as privileges: the functions would refuse a null caller anyway, so a call couldn't tell the grant apart.
reset role;
select ok(not has_function_privilege('anon', 'public.edit_comment(uuid, text)', 'execute'), 'anon cannot execute edit_comment');
select ok(not has_function_privilege('anon', 'public.delete_comment(uuid)', 'execute'), 'anon cannot execute delete_comment');
select ok(not has_function_privilege('anon', 'public.resolve_comment(uuid)', 'execute'), 'anon cannot execute resolve_comment');
select ok(not has_function_privilege('anon', 'public.reopen_comment(uuid)', 'execute'), 'anon cannot execute reopen_comment');

-- ================================ constraint ================================
select throws_ok($$ update public.comments set resolved_by = 'a1111111-1111-1111-1111-111111111111'
                   where id = 'c0000000-0000-0000-0000-000000000000' $$,
  '23514', null, 'an open comment cannot have a resolver');

select * from finish();
rollback;
