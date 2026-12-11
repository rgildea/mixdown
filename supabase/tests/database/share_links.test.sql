-- Share links + client grants (ADR 0005, #43), per project since #20 (ADR 0017). Run: npm run db:test
begin;
create extension if not exists pgtap with schema extensions;
select plan(43);
-- Fixtures backdate closing dates, which the share_links_check_closing_date guard refuses (#608; tested in
-- link_closing_date.test.sql). Rolled back with the rest.
alter table public.share_links disable trigger share_links_check_closing_date;
\ir helpers/app_reserves_storage.psql

-- Fixtures: engineers Alice and Bob (separate studios), anonymous client Carol.
select public.invite_user('alice@example.test'), public.invite_user('bob@example.test');
insert into auth.users (id, email, aud, role, is_anonymous) values
  ('a1111111-1111-1111-1111-111111111111', 'alice@example.test', 'authenticated', 'authenticated', false),
  ('b2222222-2222-2222-2222-222222222222', 'bob@example.test',   'authenticated', 'authenticated', false),
  ('c3333333-3333-3333-3333-333333333333', null,                 'authenticated', 'authenticated', true),
  ('d4444444-4444-4444-4444-444444444444', null,                 'authenticated', 'authenticated', true);

create temp table fx (k text primary key, v uuid);
grant select on fx to authenticated;
insert into fx select 'alice_ws', workspace_id from public.workspace_members where user_id = 'a1111111-1111-1111-1111-111111111111';
insert into fx select 'bob_ws',   workspace_id from public.workspace_members where user_id = 'b2222222-2222-2222-2222-222222222222';
-- Each fixture track is a single: its project shares its id (ADR 0017).
insert into public.projects (id, workspace_id, created_by, title) values
  ('5a000000-0000-0000-0000-00000000000a', (select v from fx where k = 'alice_ws'), 'a1111111-1111-1111-1111-111111111111', 'Alice Track'),
  ('5b000000-0000-0000-0000-00000000000b', (select v from fx where k = 'bob_ws'),   'b2222222-2222-2222-2222-222222222222', 'Bob Track');
insert into public.tracks (id, workspace_id, created_by, title, project_id)
  select id, workspace_id, created_by, title, id from public.projects p
  where p.created_at = now() and not exists (select 1 from public.tracks s where s.id = p.id);
-- #138: the version-number trigger checks membership with no bypass, so fixtures insert versions as their owner.
select set_config('request.jwt.claims', json_build_object('sub', 'a1111111-1111-1111-1111-111111111111', 'role', 'authenticated')::text, true);
insert into public.versions (track_id, object_key, original_filename, name, mime_type, size_bytes, created_by) values
  ('5a000000-0000-0000-0000-00000000000a', 'k/a.wav', 'a.wav', 'a', 'audio/wav', 10, 'a1111111-1111-1111-1111-111111111111');
select set_config('request.jwt.claims', '', true);
-- Another of Alice's projects, never shared.
insert into public.projects (id, workspace_id, created_by, title)
  select '5c000000-0000-0000-0000-00000000000c', v, 'a1111111-1111-1111-1111-111111111111', 'Alice Other' from fx where k = 'alice_ws';
insert into public.tracks (id, workspace_id, created_by, title, project_id)
  select id, workspace_id, created_by, title, id from public.projects where id = '5c000000-0000-0000-0000-00000000000c';

create function pg_temp.login_as(uid uuid) returns void language sql as $$
  select set_config('role', 'authenticated', true),
         set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
$$;
create function pg_temp.carol_sees_alice_track() returns int language sql as $$
  select count(*)::int from public.tracks where id = '5a000000-0000-0000-0000-00000000000a';
$$;

-- ---------- Engineers manage links for their own tracks only ----------
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
-- Regression: the app creates tracks with `insert ... returning`, which needs the read policy to see the new row.
select lives_ok($$ with p as (insert into public.projects (workspace_id, title) select v, 'Returning test' from fx where k = 'alice_ws' returning id, workspace_id)
                   insert into public.tracks (workspace_id, title, project_id) select workspace_id, 'Returning test', id from p returning id $$,
  'a member can create a track and read it back in the same statement (insert ... returning)');
select lives_ok($$ insert into public.share_links (project_id, token) values ('5a000000-0000-0000-0000-00000000000a', 'tok-alice-1-xxxxxxxxxxxxxxxxxxxxxxxxxx') $$,
  'a member can create a link for their project');
select throws_ok($$ insert into public.share_links (project_id, token) values ('5a000000-0000-0000-0000-00000000000a', 'tok-alice-2-xxxxxxxxxxxxxxxxxxxxxxxxxx') $$,
  '23505', null, 'only one active link per project');
select throws_ok($$ insert into public.share_links (project_id, token) values ('5b000000-0000-0000-0000-00000000000b', 'tok-evil-xxxxxxxxxxxxxxxxxxxxxxxxxxxxx') $$,
  '42501', null, 'a member cannot create a link for another studio''s project');
select throws_ok($$ insert into public.share_links (project_id, token, created_by) values ('5a000000-0000-0000-0000-00000000000a', 'tok-spoof-xxxxxxxxxxxxxxxxxxxxxxxxxxxx', 'b2222222-2222-2222-2222-222222222222') $$,
  '42501', null, 'a link cannot be created as someone else');
select throws_ok($$ insert into public.share_links (project_id, token) values ('5a000000-0000-0000-0000-00000000000a', 'aaaa') $$,
  '23514', null, 'tokens must look like generated tokens (format check)');
select throws_ok($$ update public.share_links set token = 'tok-changed-xxxxxxxxxxxxxxxxxxxxxxxxxx' $$,
  '42501', null, 'the token cannot be changed (only revoked_at is updatable)');
select is((select count(*)::int from public.share_links), 1, 'a member sees their project''s link (and can re-copy it)');

select pg_temp.login_as('b2222222-2222-2222-2222-222222222222');
select is((select count(*)::int from public.share_links), 0, 'another studio cannot see the link or its token');

-- Capture the link id as an admin so later "attack" inserts use a real id (not a select that RLS empties).
reset role;
insert into fx select 'alice_link', id from public.share_links where token = 'tok-alice-1-xxxxxxxxxxxxxxxxxxxxxxxxxx';

-- ---------- A client without a grant sees nothing ----------
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select is(pg_temp.carol_sees_alice_track(), 0, 'before redeeming, a client cannot read the track');
select is((select count(*)::int from public.share_links), 0, 'clients cannot read share links');
select is(public.redeem_share_link('not-a-real-token'), null, 'a bogus token redeems to nothing');
select is((select count(*)::int from public.project_access), 0, '…and creates no grant');

-- ---------- Redeeming grants read access to exactly that track ----------
select is((public.redeem_share_link('tok-alice-1-xxxxxxxxxxxxxxxxxxxxxxxxxx') ->> 'project_id')::uuid, '5a000000-0000-0000-0000-00000000000a'::uuid,
  'redeeming a valid link returns the project');
select is(pg_temp.carol_sees_alice_track(), 1, 'after redeeming, the client can read the track');
select is((select count(*)::int from public.versions), 1, '…and its versions');
select is((select count(*)::int from public.tracks where id = '5b000000-0000-0000-0000-00000000000b'), 0, '…but no other track');
select is((select count(*)::int from public.projects), 1, '…and reads that one project, no other');
-- Checked live (ADR 0017): a track Alice adds to the project after Carol redeemed is visible to Carol at once.
reset role;
insert into public.tracks (id, workspace_id, created_by, title, project_id)
  select '5a000000-0000-0000-0000-0000000000a2', workspace_id, created_by, 'Alice Track 2', id from public.projects
  where id = '5a000000-0000-0000-0000-00000000000a';
select set_config('request.jwt.claims', json_build_object('sub', 'a1111111-1111-1111-1111-111111111111', 'role', 'authenticated')::text, true);
insert into public.versions (track_id, object_key, original_filename, name, mime_type, size_bytes, created_by) values
  ('5a000000-0000-0000-0000-0000000000a2', 'k/a2.wav', 'a2.wav', 'a2', 'audio/wav', 10, 'a1111111-1111-1111-1111-111111111111');
select set_config('request.jwt.claims', '', true);
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select is((select count(*)::int from public.tracks where project_id = '5a000000-0000-0000-0000-00000000000a'), 2,
  'a track added after redeeming is readable by the project''s guest');
select is((select count(*)::int from public.versions), 2, '…with its versions');
select is((select count(*)::int from public.tracks where id = '5c000000-0000-0000-0000-00000000000c'), 0,
  'a guest of one project cannot read a track in another project of the same studio');
select throws_ok($$ insert into public.tracks (workspace_id, title, project_id) select v, 'x', gen_random_uuid() from fx where k = 'alice_ws' $$,
  '42501', null, 'a client cannot create tracks');
select throws_ok($$ insert into public.versions (track_id, object_key, original_filename, name, mime_type, size_bytes)
                   values ('5a000000-0000-0000-0000-00000000000a', 'k/evil.wav', 'e.wav', 'e', 'audio/wav', 1) $$,
  '42501', null, 'a client cannot add versions');
select throws_ok($$ insert into public.project_access (project_id, user_id, share_link_id)
                   values ('5b000000-0000-0000-0000-00000000000b', 'c3333333-3333-3333-3333-333333333333',
                           (select v from fx where k = 'alice_link')) $$,
  '42501', null, 'a client cannot grant themselves access directly');
update public.share_links set revoked_at = now();
reset role;
select is((select count(*)::int from public.share_links where project_id = '5a000000-0000-0000-0000-00000000000a' and revoked_at is not null), 0, 'a client cannot revoke links');

-- ---------- Grants are private ----------
select pg_temp.login_as('b2222222-2222-2222-2222-222222222222');
select is((select count(*)::int from public.project_access), 0, 'another studio cannot see grants on Alice''s project');
update public.share_links set revoked_at = now();
reset role;
select is((select count(*)::int from public.share_links where project_id = '5a000000-0000-0000-0000-00000000000a' and revoked_at is not null), 0, 'another studio cannot revoke Alice''s link');
select pg_temp.login_as('d4444444-4444-4444-4444-444444444444');
select is((select count(*)::int from public.project_access), 0, 'one client cannot see another client''s grant');
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select is((select count(*)::int from public.project_access), 1, 'the studio sees grants on its own project');

-- ---------- Revoking cuts off everyone who used the link ----------
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
update public.share_links set revoked_at = now() where project_id = '5a000000-0000-0000-0000-00000000000a';
-- A revoked link can't be updated at all (#230's update policy covers active links only), so un-revoking changes nothing.
update public.share_links set revoked_at = null where project_id = '5a000000-0000-0000-0000-00000000000a';
select is((select bool_and(revoked_at is not null) from public.share_links where project_id = '5a000000-0000-0000-0000-00000000000a'),
  true, 'revoking is final: a member cannot un-revoke a link');
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select is(pg_temp.carol_sees_alice_track(), 0, 'after revoking, the client loses access');
select is((select count(*)::int from public.versions), 0, '…including to the versions');
select is((select count(*)::int from public.tracks), 0, 'revoking the project''s link cuts off every track');
select is((select count(*)::int from public.projects), 0, '…and the project');
select is(public.redeem_share_link('tok-alice-1-xxxxxxxxxxxxxxxxxxxxxxxxxx'), null, 'a revoked link cannot be redeemed');

-- A new link restores access for whoever redeems it.
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
insert into public.share_links (project_id, token) values ('5a000000-0000-0000-0000-00000000000a', 'tok-alice-3-xxxxxxxxxxxxxxxxxxxxxxxxxx');
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select isnt(public.redeem_share_link('tok-alice-3-xxxxxxxxxxxxxxxxxxxxxxxxxx'), null, 'a new link can be redeemed');
select is(pg_temp.carol_sees_alice_track(), 1, 'and restores access');

-- ---------- Expired links grant nothing ----------
reset role;
update public.share_links set expires_at = now() - interval '1 minute' where token = 'tok-alice-3-xxxxxxxxxxxxxxxxxxxxxxxxxx';
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select is(pg_temp.carol_sees_alice_track(), 0, 'an expired link no longer grants access');
select is((select count(*)::int from public.versions), 0, '…including to the versions');

-- ---------- Members don't get client grants; signed-out callers can't redeem ----------
reset role;
update public.share_links set expires_at = null where token = 'tok-alice-3-xxxxxxxxxxxxxxxxxxxxxxxxxx';
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select isnt(public.redeem_share_link('tok-alice-3-xxxxxxxxxxxxxxxxxxxxxxxxxx'), null, 'a member opening their own link works');
select is((select count(*)::int from public.project_access where user_id = 'a1111111-1111-1111-1111-111111111111'), 0, '…without creating a client grant');
select set_config('request.jwt.claims', '{}', true);
select throws_ok($$ select public.redeem_share_link('tok-alice-3-xxxxxxxxxxxxxxxxxxxxxxxxxx') $$,
  '42501', 'Sign in required', 'redeem refuses a caller with no user (the function''s own check)');
reset role;
set local role anon;
select throws_ok($$ select public.redeem_share_link('tok-alice-3-xxxxxxxxxxxxxxxxxxxxxxxxxx') $$, '42501', null, 'signed-out callers cannot redeem (no execute privilege)');

select * from finish();
rollback;
