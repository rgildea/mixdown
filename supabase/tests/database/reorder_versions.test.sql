-- Reorder the versions of a track (#248, ADR 0016). Run: npm run db:test
-- Versions start newest first (position = version_number); a member reorders with reorder_versions; a project guest,
-- another studio and anon can't; a stale or wrong list is refused (22023) and changes nothing; the raw API can't write
-- position; a new upload lands on top whatever position it sends; version numbers never change.
begin;
create extension if not exists pgtap with schema extensions;
select plan(20);
\ir helpers/app_reserves_storage.psql

-- Alice (engineer, owns the track), Bob (engineer, another studio), Carol (anonymous guest with the project's link).
select public.invite_user('alice@example.test'), public.invite_user('bob@example.test');
insert into auth.users (id, email, aud, role, is_anonymous) values
  ('a1111111-1111-1111-1111-111111111111', 'alice@example.test', 'authenticated', 'authenticated', false),
  ('b2222222-2222-2222-2222-222222222222', 'bob@example.test',   'authenticated', 'authenticated', false),
  ('c3333333-3333-3333-3333-333333333333', null,                 'authenticated', 'authenticated', true);
insert into public.projects (id, workspace_id, created_by, title)
  select '7a000000-0000-0000-0000-00000000000a', workspace_id, user_id, 'Alice Project'
  from public.workspace_members where user_id = 'a1111111-1111-1111-1111-111111111111';
-- Track S (three versions) and track T (one version, to try mixing another track's version into S's list).
insert into public.tracks (id, workspace_id, created_by, title, project_id)
  select v.id::uuid, p.workspace_id, p.created_by, v.t, p.id
  from public.projects p, (values ('7a000000-0000-0000-0000-0000000000a1', 'S'), ('7a000000-0000-0000-0000-0000000000a2', 'T')) v(id, t)
  where p.id = '7a000000-0000-0000-0000-00000000000a';
insert into public.share_links (project_id, token, created_by) values
  ('7a000000-0000-0000-0000-00000000000a', 'tok-reorderv-xxxxxxxxxxxxxxxxxxxxxxxxxx', 'a1111111-1111-1111-1111-111111111111');

create function pg_temp.login_as(uid uuid) returns void language sql as $$
  select set_config('role', 'authenticated', true),
         set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
$$;
-- Version n of a track (as whoever is logged in), with a fixed id; `pos` is what the insert asks for (ignored).
create function pg_temp.add_version(id uuid, track uuid, n int, pos int default null) returns void language sql as $$
  insert into public.versions (id, track_id, version_number, object_key, original_filename, name, mime_type, size_bytes, position)
  values (id, track, n, 'k/' || track || '/v' || n || '-' || gen_random_uuid() || '.wav', 'a.wav', 'a', 'audio/wav', 10, pos);
$$;
-- S's version numbers top of the list first, read past RLS (as the test runner): a refused call alone proves nothing.
create function pg_temp.picker() returns text language sql security definer as $$
  select string_agg('v' || version_number, ' ' order by position desc) from public.versions
  where track_id = '7a000000-0000-0000-0000-0000000000a1';
$$;

select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select pg_temp.add_version('7a000000-0000-0000-0000-0000000000b1', '7a000000-0000-0000-0000-0000000000a1', 1);
select pg_temp.add_version('7a000000-0000-0000-0000-0000000000b2', '7a000000-0000-0000-0000-0000000000a1', 2);
select pg_temp.add_version('7a000000-0000-0000-0000-0000000000b3', '7a000000-0000-0000-0000-0000000000a1', 3);
select pg_temp.add_version('7a000000-0000-0000-0000-0000000000c1', '7a000000-0000-0000-0000-0000000000a2', 1);
select is(pg_temp.picker(), 'v3 v2 v1', 'versions start newest first');

-- ---------- A member reorders ----------
select lives_ok($$ select public.reorder_versions('7a000000-0000-0000-0000-0000000000a1',
  array['7a000000-0000-0000-0000-0000000000b3', '7a000000-0000-0000-0000-0000000000b1', '7a000000-0000-0000-0000-0000000000b2']::uuid[]) $$,
  'a member reorders the versions');
select is(pg_temp.picker(), 'v3 v1 v2', 'the new order is saved, top first');
select is((select array_agg(position order by position) from public.versions where track_id = '7a000000-0000-0000-0000-0000000000a1'),
  array[1, 2, 3], 'positions are 1…n, no gaps');

-- ---------- A stale or wrong list is refused and changes nothing ----------
select throws_ok($$ select public.reorder_versions('7a000000-0000-0000-0000-0000000000a1',
  array['7a000000-0000-0000-0000-0000000000b1', '7a000000-0000-0000-0000-0000000000b2']::uuid[]) $$,
  '22023', null, 'a list missing a version is refused');
select throws_ok($$ select public.reorder_versions('7a000000-0000-0000-0000-0000000000a1',
  array['7a000000-0000-0000-0000-0000000000b1', '7a000000-0000-0000-0000-0000000000b1', '7a000000-0000-0000-0000-0000000000b2']::uuid[]) $$,
  '22023', null, 'a list of the right length with a duplicate is refused');
select throws_ok($$ select public.reorder_versions('7a000000-0000-0000-0000-0000000000a1',
  array['7a000000-0000-0000-0000-0000000000b1', '7a000000-0000-0000-0000-0000000000b2', '7a000000-0000-0000-0000-0000000000c1']::uuid[]) $$,
  '22023', null, 'a list with another track''s version is refused');
select throws_ok($$ select public.reorder_versions('7a000000-0000-0000-0000-0000000000a1',
  array['7a000000-0000-0000-0000-0000000000b1', '7a000000-0000-0000-0000-0000000000b2', null]::uuid[]) $$,
  '22023', null, 'a list with a null is refused');
select throws_ok($$ select public.reorder_versions('7a000000-0000-0000-0000-0000000000a1', null) $$,
  '22023', null, 'no list is refused');
select is(pg_temp.picker(), 'v3 v1 v2', '…and the order is unchanged');

-- ---------- The raw API can't write position (only the name has an update grant, #131) ----------
select throws_ok($$ update public.versions set position = 99 where id = '7a000000-0000-0000-0000-0000000000b2' $$,
  '42501', null, 'a member cannot write position directly');

-- ---------- Nobody else can reorder ----------
select pg_temp.login_as('b2222222-2222-2222-2222-222222222222');
select throws_ok($$ select public.reorder_versions('7a000000-0000-0000-0000-0000000000a1',
  array['7a000000-0000-0000-0000-0000000000b1', '7a000000-0000-0000-0000-0000000000b2', '7a000000-0000-0000-0000-0000000000b3']::uuid[]) $$,
  '42501', null, 'another studio cannot reorder');
select throws_ok($$ select public.reorder_versions('7a000000-0000-0000-0000-0000000000ff', array[]::uuid[]) $$,
  '42501', null, 'a track that does not exist gets the same error');

select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select is((public.redeem_share_link('tok-reorderv-xxxxxxxxxxxxxxxxxxxxxxxxxx') ->> 'project_id')::uuid, '7a000000-0000-0000-0000-00000000000a'::uuid,
  'the guest redeems the project link');
select throws_ok($$ select public.reorder_versions('7a000000-0000-0000-0000-0000000000a1',
  array['7a000000-0000-0000-0000-0000000000b1', '7a000000-0000-0000-0000-0000000000b2', '7a000000-0000-0000-0000-0000000000b3']::uuid[]) $$,
  '42501', null, 'a project guest cannot reorder');

reset role;
set local role anon;
select throws_ok($$ select public.reorder_versions('7a000000-0000-0000-0000-0000000000a1',
  array['7a000000-0000-0000-0000-0000000000b1', '7a000000-0000-0000-0000-0000000000b2', '7a000000-0000-0000-0000-0000000000b3']::uuid[]) $$,
  '42501', null, 'anon cannot call reorder_versions');
reset role;
select is(pg_temp.picker(), 'v3 v1 v2', 'the refused calls changed nothing');

-- ---------- A new upload lands on top, whatever position it asks for ----------
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select pg_temp.add_version('7a000000-0000-0000-0000-0000000000b4', '7a000000-0000-0000-0000-0000000000a1', 4, 1);
reset role;
select is(pg_temp.picker(), 'v4 v3 v1 v2', 'a new upload goes on top');
select is((select position from public.versions where id = '7a000000-0000-0000-0000-0000000000b4'), 4,
  'the position the insert asked for is ignored');
select is((select array_agg(version_number order by version_number) from public.versions where track_id = '7a000000-0000-0000-0000-0000000000a1'),
  array[1, 2, 3, 4], 'version numbers stay as uploaded');

select * from finish();
rollback;
