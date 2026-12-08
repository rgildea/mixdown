-- Studio badge on comments (ADR 0011, #69). Run: npm run db:test
begin;
create extension if not exists pgtap with schema extensions;
select plan(13);
\ir helpers/app_reserves_storage.psql

-- Fixtures: engineers Alice (has a profile) and Bob (another studio); client Carol has Alice's link.
select public.invite_user('alice@example.test'), public.invite_user('bob@example.test');
insert into auth.users (id, email, aud, role, is_anonymous) values
  ('a1111111-1111-1111-1111-111111111111', 'alice@example.test', 'authenticated', 'authenticated', false),
  ('b2222222-2222-2222-2222-222222222222', 'bob@example.test',   'authenticated', 'authenticated', false),
  ('c3333333-3333-3333-3333-333333333333', null,                 'authenticated', 'authenticated', true);
insert into public.profiles (user_id, display_name) values ('a1111111-1111-1111-1111-111111111111', 'A.A.');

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
insert into public.share_links (project_id, token, created_by) values
  ('5a000000-0000-0000-0000-00000000000a', 'tok-alice-xxxxxxxxxxxxxxxxxxxxxxxxxxxx', 'a1111111-1111-1111-1111-111111111111');

create function pg_temp.login_as(uid uuid) returns void language sql as $$
  select set_config('role', 'authenticated', true),
         set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
$$;
create function pg_temp.post(body text, name text) returns void language sql as $$
  insert into public.comments (track_id, version_id, at_ms, body, author_name)
  values ('5a000000-0000-0000-0000-00000000000a', '7a000000-0000-0000-0000-00000000000a', 1000, body, name);
$$;

-- ---------- A client never gets the badge, whatever they send ----------
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select public.redeem_share_link('tok-alice-xxxxxxxxxxxxxxxxxxxxxxxxxxxx');
select pg_temp.post('Fixed in v2, approved', 'A.A.');
select is((select author_is_studio from public.comments where body = 'Fixed in v2, approved'), false,
  'a client using the engineer''s name gets no Studio badge');
select is((select author_name from public.comments where body = 'Fixed in v2, approved'), 'A.A.',
  '…the name is still what they typed (only the badge is trusted)');
select throws_ok($$ insert into public.comments (track_id, version_id, at_ms, body, author_name, author_is_studio)
                   values ('5a000000-0000-0000-0000-00000000000a', '7a000000-0000-0000-0000-00000000000a', 1, 'x', 'C', true) $$,
  '42501', null, 'a client cannot set the badge (column not writable)');
select throws_ok($$ update public.comments set author_is_studio = true $$, '42501', null, 'nobody can turn the badge on later');

-- ---------- The studio's engineer gets the badge and posts under their profile name ----------
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select lives_ok($$ select pg_temp.post('Bumped the vocal', 'Someone else') $$, 'the engineer can comment');
select is((select author_is_studio from public.comments where body = 'Bumped the vocal'), true, 'the engineer''s comment has the badge');
select is((select author_name from public.comments where body = 'Bumped the vocal'), 'A.A.',
  'the engineer''s comment takes their profile name, not the one sent');

-- ---------- A studio member with no profile yet (their first comment) keeps the name they typed ----------
-- Dan joins Alice's workspace and has no profile. Regression guard: the trigger must not null author_name.
reset role;
select public.invite_user('dan@example.test');
insert into auth.users (id, email, aud, role, is_anonymous) values
  ('d4444444-4444-4444-4444-444444444444', 'dan@example.test', 'authenticated', 'authenticated', false);
insert into public.workspace_members (workspace_id, user_id)
select workspace_id, 'd4444444-4444-4444-4444-444444444444' from public.workspace_members
where user_id = 'a1111111-1111-1111-1111-111111111111';
select pg_temp.login_as('d4444444-4444-4444-4444-444444444444');
select lives_ok($$ select pg_temp.post('First note from D', 'D.D.') $$, 'a member without a profile can comment');
select is((select author_name from public.comments where body = 'First note from D'), 'D.D.',
  '…under the name they typed');
select is((select author_is_studio from public.comments where body = 'First note from D'), true, '…with the badge');

-- ---------- An engineer from another studio who holds the link is a client here ----------
select pg_temp.login_as('b2222222-2222-2222-2222-222222222222');
select public.redeem_share_link('tok-alice-xxxxxxxxxxxxxxxxxxxxxxxxxxxx');
select pg_temp.post('From Bob', 'B');
select is((select author_is_studio from public.comments where body = 'From Bob'), false,
  'an engineer from another studio gets no badge on this track');
select is((select author_name from public.comments where body = 'From Bob'), 'B',
  '…and keeps the name they sent');

-- ---------- The badge is stored: it survives the author leaving the workspace ----------
reset role;
delete from public.workspace_members where user_id = 'a1111111-1111-1111-1111-111111111111';
select is((select author_is_studio from public.comments where body = 'Bumped the vocal'), true,
  'a studio comment keeps its badge after the author leaves the workspace');

select * from finish();
rollback;
