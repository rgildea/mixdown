-- A delivery render declared before it uploads (#585, ADR 0025). Run: npm run db:test
-- A member saves a new version with delivers_for_version_id set at insert (finishUpload); it never becomes current, so
-- the approved version stays current. A plain new version still becomes current (#90). The render must stand for a
-- version of its own track (the composite foreign key), and a guest still can't add versions.
begin;
create extension if not exists pgtap with schema extensions;
select plan(7);
\ir helpers/app_reserves_storage.psql

select public.invite_user('alice@example.test');
insert into auth.users (id, email, aud, role, is_anonymous) values
  ('a1111111-1111-1111-1111-111111111111', 'alice@example.test', 'authenticated', 'authenticated', false),
  ('c3333333-3333-3333-3333-333333333333', null,                 'authenticated', 'authenticated', true);
insert into public.projects (id, workspace_id, created_by, title)
  select '58500000-0000-0000-0000-00000000000a', workspace_id, user_id, 'Single'
  from public.workspace_members where user_id = 'a1111111-1111-1111-1111-111111111111';
insert into public.tracks (id, workspace_id, created_by, title, project_id)
  select v.id::uuid, p.workspace_id, p.created_by, v.t, p.id
  from public.projects p, (values ('58500000-0000-0000-0000-0000000000a1', 'A'), ('58500000-0000-0000-0000-0000000000b1', 'B')) v(id, t)
  where p.id = '58500000-0000-0000-0000-00000000000a';
insert into public.share_links (project_id, token, created_by) values
  ('58500000-0000-0000-0000-00000000000a', 'tok-render-at-upload-xxxxxxxxxxxxxxxxx', 'a1111111-1111-1111-1111-111111111111');

create function pg_temp.login_as(uid uuid) returns void language sql as $$
  select set_config('role', 'authenticated', true),
         set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
$$;
-- As finishUpload saves one: the next number, and (for a render) the version it stands for.
create function pg_temp.add_version(id uuid, track uuid, n int, delivers_for uuid) returns void language sql as $$
  insert into public.versions (id, track_id, version_number, object_key, original_filename, name, mime_type, size_bytes,
                               sha256, delivers_for_version_id)
  values (id, track, n, 'k.wav', 'f' || n || '.wav', 'f' || n, 'audio/wav', 10 * n, repeat(n::text, 64), delivers_for);
$$;
create function pg_temp.current_of(track uuid) returns uuid language sql security definer as $$
  select current_version_id from public.tracks where id = track;
$$;

select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select pg_temp.add_version('78500000-0000-0000-0000-0000000000a1', '58500000-0000-0000-0000-0000000000a1', 1, null);
select pg_temp.add_version('78500000-0000-0000-0000-0000000000b1', '58500000-0000-0000-0000-0000000000b1', 1, null);
select is(pg_temp.current_of('58500000-0000-0000-0000-0000000000a1'), '78500000-0000-0000-0000-0000000000a1'::uuid,
  'v1 is current');

select lives_ok($$ select pg_temp.add_version('78500000-0000-0000-0000-0000000000a2', '58500000-0000-0000-0000-0000000000a1', 2,
                                              '78500000-0000-0000-0000-0000000000a1') $$,
  'a member saves v2 as the delivery render of v1');
select is(pg_temp.current_of('58500000-0000-0000-0000-0000000000a1'), '78500000-0000-0000-0000-0000000000a1'::uuid,
  '…and v1 stays current: a render saved at upload never becomes current');
select is((select delivers_for_version_id from public.versions where id = '78500000-0000-0000-0000-0000000000a2'),
  '78500000-0000-0000-0000-0000000000a1'::uuid, '…and v2 stands for v1');

select throws_ok($$ select pg_temp.add_version('78500000-0000-0000-0000-0000000000a3', '58500000-0000-0000-0000-0000000000a1', 3,
                                               '78500000-0000-0000-0000-0000000000b1') $$,
  '23503', null, 'a render cannot stand for another track''s version');

select pg_temp.add_version('78500000-0000-0000-0000-0000000000a3', '58500000-0000-0000-0000-0000000000a1', 3, null);
select is(pg_temp.current_of('58500000-0000-0000-0000-0000000000a1'), '78500000-0000-0000-0000-0000000000a3'::uuid,
  'a new mix for review (v3, no render mark) becomes current, as before');

select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select public.redeem_share_link('tok-render-at-upload-xxxxxxxxxxxxxxxxx');
select throws_ok($$ select pg_temp.add_version('78500000-0000-0000-0000-0000000000a4', '58500000-0000-0000-0000-0000000000a1', 4,
                                               '78500000-0000-0000-0000-0000000000a1') $$,
  '42501', null, 'a guest cannot add a render');

select * from finish();
rollback;
