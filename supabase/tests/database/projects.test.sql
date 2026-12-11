-- Projects (ADR 0017, #199). Run: npm run db:test
-- Ids are captured as the owner (postgres) so a refused write proves the refusal, not an empty match.
begin;
create extension if not exists pgtap with schema extensions;
select plan(42);

-- Fixtures: engineers Alice and Bob (separate studios), anonymous client Carol (a guest of Alice's track A1).
select public.invite_user('alice@example.test'), public.invite_user('bob@example.test');
insert into auth.users (id, email, aud, role, is_anonymous) values
  ('a1111111-1111-1111-1111-111111111111', 'alice@example.test', 'authenticated', 'authenticated', false),
  ('b2222222-2222-2222-2222-222222222222', 'bob@example.test',   'authenticated', 'authenticated', false),
  ('c3333333-3333-3333-3333-333333333333', null,                 'authenticated', 'authenticated', true);

create temp table fx (k text primary key, v uuid);
grant select on fx to authenticated;
insert into fx select 'alice_ws', workspace_id from public.workspace_members where user_id = 'a1111111-1111-1111-1111-111111111111';
insert into fx select 'bob_ws',   workspace_id from public.workspace_members where user_id = 'b2222222-2222-2222-2222-222222222222';

-- Alice: project PA (tracks A1, A2) and project PB (track B1); Bob: project PX.
insert into public.projects (id, workspace_id, created_by, title, artist) values
  ('aa000000-0000-0000-0000-0000000000aa', (select v from fx where k = 'alice_ws'), 'a1111111-1111-1111-1111-111111111111', 'Night drive', 'The Vales'),
  ('ab000000-0000-0000-0000-0000000000ab', (select v from fx where k = 'alice_ws'), 'a1111111-1111-1111-1111-111111111111', 'Other', null),
  ('bb000000-0000-0000-0000-0000000000bb', (select v from fx where k = 'bob_ws'),   'b2222222-2222-2222-2222-222222222222', 'Bob project', null);
update public.project_studio_notes set client_name = 'J.M.' where project_id = 'aa000000-0000-0000-0000-0000000000aa';
insert into public.tracks (id, workspace_id, created_by, title, project_id) values
  ('a1000000-0000-0000-0000-0000000000a1', (select v from fx where k = 'alice_ws'), 'a1111111-1111-1111-1111-111111111111', 'A1', 'aa000000-0000-0000-0000-0000000000aa'),
  ('b1000000-0000-0000-0000-0000000000b1', (select v from fx where k = 'alice_ws'), 'a1111111-1111-1111-1111-111111111111', 'B1', 'ab000000-0000-0000-0000-0000000000ab');
insert into public.tracks (id, workspace_id, created_by, title, project_id) values
  ('a2000000-0000-0000-0000-0000000000a2', (select v from fx where k = 'alice_ws'), 'a1111111-1111-1111-1111-111111111111', 'A2', 'aa000000-0000-0000-0000-0000000000aa');
insert into public.share_links (project_id, token, created_by) values
  ('aa000000-0000-0000-0000-0000000000aa', 'tok-projects-a1-xxxxxxxxxxxxxxxxxxxxxx', 'a1111111-1111-1111-1111-111111111111');

create function pg_temp.login_as(uid uuid) returns void language sql as $$
  select set_config('role', 'authenticated', true),
         set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
$$;

-- ---------- Structure, trigger and backfill rules ----------
select is((select count(*)::int from public.project_studio_notes
  where project_id in ('aa000000-0000-0000-0000-0000000000aa', 'ab000000-0000-0000-0000-0000000000ab', 'bb000000-0000-0000-0000-0000000000bb')),
  3, 'creating a project creates its studio notes row');
select is((select array_agg(position order by title) from public.tracks where project_id = 'aa000000-0000-0000-0000-0000000000aa'),
  array[1, 2], 'new tracks append to the end of their project');
select is((select count(*)::int from public.tracks where project_id is null), 0, 'every track belongs to a project');
insert into public.tracks (workspace_id, created_by, title, project_id, position) values
  ((select v from fx where k = 'bob_ws'), 'b2222222-2222-2222-2222-222222222222', 'X1', 'bb000000-0000-0000-0000-0000000000bb', 99);
select is((select position from public.tracks where title = 'X1'), 1, 'an insert cannot choose its position: a new track always appends');
select hasnt_column('public', 'tracks', 'client_name', 'tracks.client_name moved to project_studio_notes');
select throws_ok(
  $$ insert into public.tracks (workspace_id, created_by, title, project_id)
     values ((select v from fx where k = 'alice_ws'), 'a1111111-1111-1111-1111-111111111111', 'Cross', 'bb000000-0000-0000-0000-0000000000bb') $$,
  '23503', null, 'a track cannot point at another workspace''s project (composite FK, even as the owner)');

-- ---------- Alice (member) ----------
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select is((select count(*)::int from public.projects where id in
  ('aa000000-0000-0000-0000-0000000000aa', 'ab000000-0000-0000-0000-0000000000ab', 'bb000000-0000-0000-0000-0000000000bb')),
  2, 'a member reads only their workspace''s projects');
select is((select client_name from public.project_studio_notes where project_id = 'aa000000-0000-0000-0000-0000000000aa'),
  'J.M.', 'a member reads their project''s client name');
select is((select count(*)::int from public.project_studio_notes where project_id = 'bb000000-0000-0000-0000-0000000000bb'),
  0, 'a member cannot read another workspace''s notes');
select lives_ok(
  $$ insert into public.projects (workspace_id, title) select v, 'Returning' from fx where k = 'alice_ws' returning id $$,
  'a member can create a project and read it back (insert … returning, with the notes trigger)');
select is((select count(*)::int from public.project_studio_notes n join public.projects p on p.id = n.project_id where p.title = 'Returning'),
  1, 'the notes row exists for a project the member just created');
select lives_ok(
  $$ with p as (insert into public.projects (workspace_id, title) select v, 'Single' from fx where k = 'alice_ws' returning id, workspace_id)
     insert into public.tracks (workspace_id, title, project_id) select workspace_id, 'Single', id from p returning id $$,
  'a member can create a project and its first track in one statement (insert … returning on tracks)');
select throws_ok(
  $$ insert into public.projects (workspace_id, title) select v, 'Sneaky' from fx where k = 'bob_ws' $$,
  '42501', null, 'a member cannot create a project in another workspace');
select throws_ok(
  $$ insert into public.projects (workspace_id, title, created_by) select v, 'Spoofed', 'b2222222-2222-2222-2222-222222222222' from fx where k = 'alice_ws' $$,
  '42501', null, 'a member cannot create a project as someone else');
select lives_ok(
  $$ update public.projects set title = 'Night drive (EP)', artist = null where id = 'aa000000-0000-0000-0000-0000000000aa' $$,
  'a member can edit a project''s title and artist');
select lives_ok(
  $$ update public.project_studio_notes set client_name = null where project_id = 'aa000000-0000-0000-0000-0000000000aa' $$,
  'a member can clear a project''s client name');
select throws_ok($$ update public.projects set workspace_id = (select v from fx where k = 'bob_ws') where id = 'ab000000-0000-0000-0000-0000000000ab' $$,
  '42501', null, 'a member cannot move a project to another workspace');
select throws_ok($$ update public.projects set created_by = 'b2222222-2222-2222-2222-222222222222' where id = 'ab000000-0000-0000-0000-0000000000ab' $$,
  '42501', null, 'a member cannot change a project''s created_by');
select throws_ok($$ update public.project_studio_notes set project_id = 'ab000000-0000-0000-0000-0000000000ab' where project_id = 'aa000000-0000-0000-0000-0000000000aa' $$,
  '42501', null, 'a member cannot change notes.project_id');
select throws_ok($$ update public.project_studio_notes set workspace_id = (select v from fx where k = 'bob_ws') where project_id = 'aa000000-0000-0000-0000-0000000000aa' $$,
  '42501', null, 'a member cannot change notes.workspace_id');
select throws_ok($$ delete from public.project_studio_notes where project_id = 'aa000000-0000-0000-0000-0000000000aa' $$,
  '42501', null, 'notes cannot be deleted directly (they go with the project)');
select throws_ok(
  $$ insert into public.project_studio_notes (project_id, workspace_id, client_name) values ('bb000000-0000-0000-0000-0000000000bb', (select v from fx where k = 'bob_ws'), 'x') $$,
  '42501', null, 'a member cannot insert notes into another workspace');

-- ---------- Bob (other workspace) ----------
select pg_temp.login_as('b2222222-2222-2222-2222-222222222222');
select is((select count(*)::int from public.projects where workspace_id = (select v from fx where k = 'alice_ws')),
  0, 'another workspace''s member sees none of Alice''s projects');
update public.projects set title = 'Hijacked' where id = 'aa000000-0000-0000-0000-0000000000aa';
update public.project_studio_notes set client_name = 'Hijacked' where project_id = 'aa000000-0000-0000-0000-0000000000aa';
delete from public.projects where id = 'ab000000-0000-0000-0000-0000000000ab';
select throws_ok(
  $$ insert into public.tracks (workspace_id, title, project_id) values ((select v from fx where k = 'bob_ws'), 'Into Alice', 'aa000000-0000-0000-0000-0000000000aa') $$,
  '23503', null, 'a member cannot add a track to another workspace''s project');
reset role;
select is((select title from public.projects where id = 'aa000000-0000-0000-0000-0000000000aa'), 'Night drive (EP)',
  'another workspace''s member cannot rename the project');
select is((select client_name from public.project_studio_notes where project_id = 'aa000000-0000-0000-0000-0000000000aa'), null,
  'another workspace''s member cannot update its notes');
select is((select count(*)::int from public.projects where id = 'ab000000-0000-0000-0000-0000000000ab'), 1,
  'another workspace''s member cannot delete the project');

-- The update rule on notes, on its own: today Bob can't even read the row, so the select policy alone would refuse the
-- update above. Let him read it for this check only, so a loosened update policy fails here.
create policy "test only: everyone reads notes" on public.project_studio_notes for select to authenticated using (true);
select pg_temp.login_as('b2222222-2222-2222-2222-222222222222');
update public.project_studio_notes set client_name = 'Hijacked' where project_id = 'aa000000-0000-0000-0000-0000000000aa';
reset role;
drop policy "test only: everyone reads notes" on public.project_studio_notes;
select is((select client_name from public.project_studio_notes where project_id = 'aa000000-0000-0000-0000-0000000000aa'), null,
  'another workspace''s member cannot update notes even where they could read them');

-- ---------- Carol (guest of project aa, #20) ----------
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select is((select count(*)::int from public.projects), 0, 'before redeeming, a client sees no project');
select is((public.redeem_share_link('tok-projects-a1-xxxxxxxxxxxxxxxxxxxxxx') ->> 'project_id')::uuid, 'aa000000-0000-0000-0000-0000000000aa'::uuid, 'the client redeems the project link');
select is((select array_agg(title) from public.projects), array['Night drive (EP)'], 'a project guest reads their project and no other');
select is((select count(*)::int from public.project_studio_notes), 0, 'a project guest reads no studio notes');
select is((select count(*)::int from public.tracks where project_id = 'aa000000-0000-0000-0000-0000000000aa'), 2,
  'a project guest reads every track of the project');
select throws_ok($$ insert into public.projects (workspace_id, title) select v, 'Guest' from fx where k = 'alice_ws' $$,
  '42501', null, 'a guest cannot create a project');
update public.projects set title = 'Guest edit' where id = 'aa000000-0000-0000-0000-0000000000aa';
delete from public.projects where id = 'aa000000-0000-0000-0000-0000000000aa';
reset role;
select is((select title from public.projects where id = 'aa000000-0000-0000-0000-0000000000aa'), 'Night drive (EP)',
  'a guest cannot edit or delete the project');
update public.share_links set revoked_at = now() where token = 'tok-projects-a1-xxxxxxxxxxxxxxxxxxxxxx';
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select is((select count(*)::int from public.projects), 0, 'revoking the project''s link cuts off the guest''s project');
reset role;

-- ---------- anon ----------
set local role anon;
select throws_ok($$ select count(*) from public.projects $$, '42501', null, 'anon cannot read projects');
select throws_ok($$ select count(*) from public.project_studio_notes $$, '42501', null, 'anon cannot read studio notes');
reset role;

-- ---------- Deleting a project ----------
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select lives_ok($$ delete from public.tracks where id = 'b1000000-0000-0000-0000-0000000000b1' $$, 'a member deletes a project''s last track');
select is((select count(*)::int from public.projects where id = 'ab000000-0000-0000-0000-0000000000ab'), 1,
  'deleting the last track keeps the (now empty) project');
select lives_ok($$ delete from public.projects where id = 'aa000000-0000-0000-0000-0000000000aa' $$, 'a member deletes their project');
reset role;
select is((select count(*)::int from public.tracks where project_id = 'aa000000-0000-0000-0000-0000000000aa')
  + (select count(*)::int from public.share_links where project_id = 'aa000000-0000-0000-0000-0000000000aa')
  + (select count(*)::int from public.project_studio_notes where project_id = 'aa000000-0000-0000-0000-0000000000aa'),
  0, 'deleting a project deletes its tracks, its links and its notes');

select * from finish();
rollback;
