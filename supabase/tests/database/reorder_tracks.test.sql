-- Reorder the tracks of a project (#261, ADR 0016). Run: npm run db:test
-- A member reorders with reorder_tracks; a project guest, another studio and anon can't; a stale or wrong list is
-- refused (22023) and changes nothing; position has no column grant, so the raw API can't write it; new tracks still
-- append after a reorder.
begin;
create extension if not exists pgtap with schema extensions;
select plan(19);

-- Alice (engineer, owns the project), Bob (engineer, another studio), Carol (anonymous guest with the project's link).
select public.invite_user('alice@example.test'), public.invite_user('bob@example.test');
insert into auth.users (id, email, aud, role, is_anonymous) values
  ('a1111111-1111-1111-1111-111111111111', 'alice@example.test', 'authenticated', 'authenticated', false),
  ('b2222222-2222-2222-2222-222222222222', 'bob@example.test',   'authenticated', 'authenticated', false),
  ('c3333333-3333-3333-3333-333333333333', null,                 'authenticated', 'authenticated', true);
insert into public.projects (id, workspace_id, created_by, title)
  select '6a000000-0000-0000-0000-00000000000a', workspace_id, user_id, 'Alice Album'
  from public.workspace_members where user_id = 'a1111111-1111-1111-1111-111111111111';
-- Bob's own project, with one track, to try mixing a foreign track into Alice's list.
insert into public.projects (id, workspace_id, created_by, title)
  select '6b000000-0000-0000-0000-00000000000b', workspace_id, user_id, 'Bob Single'
  from public.workspace_members where user_id = 'b2222222-2222-2222-2222-222222222222';
-- Three tracks in order A, B, C (the insert trigger appends: positions 1, 2, 3).
insert into public.tracks (id, workspace_id, created_by, title, project_id)
  select '6a000000-0000-0000-0000-0000000000a1'::uuid, workspace_id, created_by, 'A', id from public.projects where id = '6a000000-0000-0000-0000-00000000000a';
insert into public.tracks (id, workspace_id, created_by, title, project_id)
  select '6a000000-0000-0000-0000-0000000000a2'::uuid, workspace_id, created_by, 'B', id from public.projects where id = '6a000000-0000-0000-0000-00000000000a';
insert into public.tracks (id, workspace_id, created_by, title, project_id)
  select '6a000000-0000-0000-0000-0000000000a3'::uuid, workspace_id, created_by, 'C', id from public.projects where id = '6a000000-0000-0000-0000-00000000000a';
insert into public.tracks (id, workspace_id, created_by, title, project_id)
  select '6b000000-0000-0000-0000-0000000000b1'::uuid, workspace_id, created_by, 'X', id from public.projects where id = '6b000000-0000-0000-0000-00000000000b';
insert into public.share_links (project_id, token, created_by) values
  ('6a000000-0000-0000-0000-00000000000a', 'tok-reorder-xxxxxxxxxxxxxxxxxxxxxxxxxxx', 'a1111111-1111-1111-1111-111111111111');

create function pg_temp.login_as(uid uuid) returns void language sql as $$
  select set_config('role', 'authenticated', true),
         set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
$$;
-- The project's titles in position order, read past RLS (as the test runner): a refused call alone proves nothing.
create function pg_temp.running_order() returns text language sql security definer as $$
  select string_agg(title, '' order by position, created_at) from public.tracks
  where project_id = '6a000000-0000-0000-0000-00000000000a';
$$;

select is(pg_temp.running_order(), 'ABC', 'tracks start in the order they were added');

-- ---------- A member reorders ----------
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select lives_ok($$ select public.reorder_tracks('6a000000-0000-0000-0000-00000000000a',
  array['6a000000-0000-0000-0000-0000000000a3', '6a000000-0000-0000-0000-0000000000a1', '6a000000-0000-0000-0000-0000000000a2']::uuid[]) $$,
  'a member reorders the tracks');
select is(pg_temp.running_order(), 'CAB', 'the new order is saved');
select is((select array_agg(position order by position) from public.tracks where project_id = '6a000000-0000-0000-0000-00000000000a'),
  array[1, 2, 3], 'positions are 1…n, no gaps');

-- ---------- A stale or wrong list is refused and changes nothing ----------
select throws_ok($$ select public.reorder_tracks('6a000000-0000-0000-0000-00000000000a',
  array['6a000000-0000-0000-0000-0000000000a1', '6a000000-0000-0000-0000-0000000000a2']::uuid[]) $$,
  '22023', null, 'a list missing a track is refused');
select throws_ok($$ select public.reorder_tracks('6a000000-0000-0000-0000-00000000000a',
  array['6a000000-0000-0000-0000-0000000000a1', '6a000000-0000-0000-0000-0000000000a1', '6a000000-0000-0000-0000-0000000000a2', '6a000000-0000-0000-0000-0000000000a3']::uuid[]) $$,
  '22023', null, 'a list naming a track twice is refused');
select throws_ok($$ select public.reorder_tracks('6a000000-0000-0000-0000-00000000000a',
  array['6a000000-0000-0000-0000-0000000000a1', '6a000000-0000-0000-0000-0000000000a1', '6a000000-0000-0000-0000-0000000000a2']::uuid[]) $$,
  '22023', null, 'a list of the right length with a duplicate is refused');
select throws_ok($$ select public.reorder_tracks('6a000000-0000-0000-0000-00000000000a',
  array['6a000000-0000-0000-0000-0000000000a1', '6a000000-0000-0000-0000-0000000000a2', '6b000000-0000-0000-0000-0000000000b1']::uuid[]) $$,
  '22023', null, 'a list with another project''s track is refused');
select throws_ok($$ select public.reorder_tracks('6a000000-0000-0000-0000-00000000000a',
  array['6a000000-0000-0000-0000-0000000000a1', '6a000000-0000-0000-0000-0000000000a2', null]::uuid[]) $$,
  '22023', null, 'a list with a null is refused');
select throws_ok($$ select public.reorder_tracks('6a000000-0000-0000-0000-00000000000a', null) $$,
  '22023', null, 'no list is refused');
select is(pg_temp.running_order(), 'CAB', '…and the order is unchanged');

-- ---------- position has no column grant ----------
select throws_ok($$ update public.tracks set position = 9 where id = '6a000000-0000-0000-0000-0000000000a1' $$,
  '42501', null, 'a member cannot write position directly');

-- ---------- Nobody else can ----------
select pg_temp.login_as('b2222222-2222-2222-2222-222222222222');
select throws_ok($$ select public.reorder_tracks('6a000000-0000-0000-0000-00000000000a',
  array['6a000000-0000-0000-0000-0000000000a1', '6a000000-0000-0000-0000-0000000000a2', '6a000000-0000-0000-0000-0000000000a3']::uuid[]) $$,
  '42501', null, 'another studio cannot reorder');
select throws_ok($$ select public.reorder_tracks('6a000000-0000-0000-0000-0000000000ff', array[]::uuid[]) $$,
  '42501', null, 'a project that does not exist gets the same error');

select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select is((public.redeem_share_link('tok-reorder-xxxxxxxxxxxxxxxxxxxxxxxxxxx') ->> 'project_id')::uuid, '6a000000-0000-0000-0000-00000000000a'::uuid,
  'the guest redeems the project link');
select throws_ok($$ select public.reorder_tracks('6a000000-0000-0000-0000-00000000000a',
  array['6a000000-0000-0000-0000-0000000000a1', '6a000000-0000-0000-0000-0000000000a2', '6a000000-0000-0000-0000-0000000000a3']::uuid[]) $$,
  '42501', null, 'a project guest cannot reorder');

reset role;
set local role anon;
select throws_ok($$ select public.reorder_tracks('6a000000-0000-0000-0000-00000000000a',
  array['6a000000-0000-0000-0000-0000000000a1', '6a000000-0000-0000-0000-0000000000a2', '6a000000-0000-0000-0000-0000000000a3']::uuid[]) $$,
  '42501', null, 'anon cannot call reorder_tracks');
reset role;
select is(pg_temp.running_order(), 'CAB', 'the refused calls changed nothing');

-- ---------- A new track still appends after a reorder ----------
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
insert into public.tracks (workspace_id, created_by, title, project_id)
  select workspace_id, 'a1111111-1111-1111-1111-111111111111', 'D', id from public.projects where id = '6a000000-0000-0000-0000-00000000000a';
reset role;
select is(pg_temp.running_order(), 'CABD', 'a new track goes to the end');

select * from finish();
rollback;
