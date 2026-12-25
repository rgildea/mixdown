-- What each client played of each version (ADR 0033 points 7, 8 and 10 to 12, #454). Run: npm run db:test
-- A client adds only to their own total, on a version their live grant covers, and reads nothing. A member's play stores
-- nothing, and a member reads only their own studio's. A revoked, closed or locked link records nothing.
begin;
create extension if not exists pgtap with schema extensions;
select plan(28);
\ir helpers/app_reserves_storage.psql

-- Fixtures: engineers Alice and Bob (separate studios), anonymous clients Carol (who typed her name) and Dan. Alice has
-- two projects with a version each; the clients' link is for the first.
select public.invite_user('alice@example.test'), public.invite_user('bob@example.test');
insert into auth.users (id, email, aud, role, is_anonymous, raw_user_meta_data) values
  ('a1111111-1111-1111-1111-111111111111', 'alice@example.test', 'authenticated', 'authenticated', false, '{}'),
  ('b2222222-2222-2222-2222-222222222222', 'bob@example.test',   'authenticated', 'authenticated', false, '{}'),
  ('c3333333-3333-3333-3333-333333333333', null,                 'authenticated', 'authenticated', true, '{"display_name": " Carol "}'),
  ('d4444444-4444-4444-4444-444444444444', null,                 'authenticated', 'authenticated', true, '{}');
insert into public.projects (id, workspace_id, created_by, title)
  select p.id::uuid, m.workspace_id, m.user_id, p.title
  from public.workspace_members m,
       (values ('45400000-0000-0000-0000-00000000000a', 'Shared'), ('45400000-0000-0000-0000-00000000000b', 'Other')) as p (id, title)
  where m.user_id = 'a1111111-1111-1111-1111-111111111111';
insert into public.tracks (id, project_id, workspace_id, created_by, title)
  select t.id::uuid, p.id, p.workspace_id, p.created_by, 'Track'
  from public.projects p
  join (values ('45400000-0000-0000-0000-0000000000a2', 'Shared'), ('45400000-0000-0000-0000-0000000000b2', 'Other')) as t (id, title) on t.title = p.title
  where p.id::text like '454%';
-- The version-number trigger checks membership with no bypass, so fixtures insert versions as their owner (#138).
select set_config('request.jwt.claims', json_build_object('sub', 'a1111111-1111-1111-1111-111111111111', 'role', 'authenticated')::text, true);
insert into public.versions (id, track_id, version_number, object_key, original_filename, name, mime_type, size_bytes, created_by, duration_ms)
values
  ('45400000-0000-0000-0000-0000000000a3', '45400000-0000-0000-0000-0000000000a2', 1, 'plays/a.wav', 'a.wav', 'a', 'audio/wav', 10, 'a1111111-1111-1111-1111-111111111111', 60000),
  ('45400000-0000-0000-0000-0000000000b3', '45400000-0000-0000-0000-0000000000b2', 1, 'plays/b.wav', 'b.wav', 'b', 'audio/wav', 10, 'a1111111-1111-1111-1111-111111111111', 60000);
select set_config('request.jwt.claims', '', true);
insert into public.share_links (id, project_id, token, created_by) values
  ('45400000-0000-0000-0000-0000000000a1', '45400000-0000-0000-0000-00000000000a', 'tok-play-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 'a1111111-1111-1111-1111-111111111111');

create function pg_temp.login_as(uid uuid) returns void language sql as $$
  select set_config('role', 'authenticated', true),
         set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
$$;
create function pg_temp.play(ms int) returns void language sql as $$
  select public.record_version_play('45400000-0000-0000-0000-0000000000a3', ms) $$;
-- Past RLS: the plays recorded, and one person's total.
create function pg_temp.plays() returns int language sql security definer as $$
  select count(*)::int from public.version_plays $$;
create function pg_temp.heard(uid uuid) returns bigint language sql security definer as $$
  select heard_ms from public.version_plays where user_id = uid $$;

-- ---------- Who records a play ----------
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select pg_temp.play(1000);
select is(pg_temp.plays(), 0, 'a stranger with no grant records nothing');
select public.redeem_share_link('tok-play-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
select pg_temp.play(1000);
select is(pg_temp.heard('c3333333-3333-3333-3333-333333333333'), 1000::bigint, 'a client''s play is recorded');
select pg_temp.play(15000);
select is(pg_temp.heard('c3333333-3333-3333-3333-333333333333'), 16000::bigint, 'the next save adds to the same total');
select is(pg_temp.plays(), 1, 'one row per client and version');
select public.record_version_play('45400000-0000-0000-0000-0000000000b3', 1000);
select is(pg_temp.plays(), 1, 'a version in a project the client''s link doesn''t cover records nothing');
select throws_ok($$ select pg_temp.play(-1000) $$, '22023', null, 'nothing can be taken off a total');
select throws_ok($$ select pg_temp.play(0) $$, '22023', null, 'a play of no time is refused');
select throws_ok($$ select pg_temp.play(null) $$, '22023', null, 'a play with no time is refused');

select pg_temp.login_as('d4444444-4444-4444-4444-444444444444');
select public.redeem_share_link('tok-play-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
select pg_temp.play(2000);
select is(pg_temp.heard('c3333333-3333-3333-3333-333333333333'), 16000::bigint, 'another client''s play leaves the first one''s total alone');
select is(pg_temp.heard('d4444444-4444-4444-4444-444444444444'), 2000::bigint, 'and is recorded as their own');

select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select pg_temp.play(1000);
select is(pg_temp.plays(), 2, 'a studio member''s play stores nothing');
-- A grant held from before joining the studio doesn't make a member a client.
reset role;
insert into public.project_access (project_id, user_id, share_link_id) values
  ('45400000-0000-0000-0000-00000000000a', 'a1111111-1111-1111-1111-111111111111', '45400000-0000-0000-0000-0000000000a1');
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select pg_temp.play(1000);
select is(pg_temp.plays(), 2, 'nor does a studio member''s who also holds a grant');

-- ---------- Who reads it ----------
select is((select count(*)::int from public.version_plays), 2, 'the studio reads its clients'' plays');
select results_eq(
  $$ select version_id, e ->> 'name', (e ->> 'heard_ms')::int
     from public.project_plays('45400000-0000-0000-0000-00000000000a'), jsonb_array_elements(plays) e order by 3 desc $$,
  $$ values ('45400000-0000-0000-0000-0000000000a3'::uuid, 'Carol', 16000), ('45400000-0000-0000-0000-0000000000a3'::uuid, null, 2000) $$,
  'project_plays names who typed a name, trimmed');
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select is((select count(*)::int from public.version_plays), 0, 'a client reads nothing, not even their own total');
select is_empty($$ select * from public.project_plays('45400000-0000-0000-0000-00000000000a') $$, 'nor through project_plays');
select pg_temp.login_as('b2222222-2222-2222-2222-222222222222');
select is((select count(*)::int from public.version_plays), 0, 'another studio reads nothing');
select is_empty($$ select * from public.project_plays('45400000-0000-0000-0000-00000000000a') $$, 'nor through project_plays (another studio)');

-- ---------- Only through the function ----------
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select throws_ok($$ insert into public.version_plays (version_id, user_id, heard_ms)
  values ('45400000-0000-0000-0000-0000000000b3', 'c3333333-3333-3333-3333-333333333333', 1) $$, '42501', null, 'a client cannot insert a play directly (raw API)');
select throws_ok($$ update public.version_plays set heard_ms = 1 $$, '42501', null, 'nor change one');
select throws_ok($$ delete from public.version_plays $$, '42501', null, 'nor delete one');
reset role;
set local role anon;
select throws_ok($$ select public.record_version_play('45400000-0000-0000-0000-0000000000a3', 1000) $$, '42501', null, 'signed-out callers cannot call record_version_play');
select throws_ok($$ select * from public.project_plays('45400000-0000-0000-0000-00000000000a') $$, '42501', null, 'nor project_plays');

-- ---------- A link that isn't live records nothing ----------
reset role;
update public.share_links set password_set_at = now() where id = '45400000-0000-0000-0000-0000000000a1';
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select pg_temp.play(1000);
select is(pg_temp.heard('c3333333-3333-3333-3333-333333333333'), 16000::bigint, 'a client who has not typed the new password records nothing');

reset role;
update public.share_links set password_set_at = null where id = '45400000-0000-0000-0000-0000000000a1';
set local session_replication_role = replica; -- a past closing date, which the guard refuses to set
update public.share_links set expires_at = now() - interval '1 minute' where id = '45400000-0000-0000-0000-0000000000a1';
set local session_replication_role = origin;
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select pg_temp.play(1000);
select is(pg_temp.heard('c3333333-3333-3333-3333-333333333333'), 16000::bigint, 'a closed link records nothing');

reset role;
update public.share_links set expires_at = null, revoked_at = now() where id = '45400000-0000-0000-0000-0000000000a1';
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select pg_temp.play(1000);
select is(pg_temp.heard('c3333333-3333-3333-3333-333333333333'), 16000::bigint, 'a revoked link records nothing, and keeps what was played');

-- ---------- Kept with the client and the version ----------
reset role;
delete from auth.users where id = 'd4444444-4444-4444-4444-444444444444';
select is(pg_temp.plays(), 1, 'deleting a client''s account deletes their plays');
delete from public.projects where id = '45400000-0000-0000-0000-00000000000a';
select is(pg_temp.plays(), 0, 'deleting the project deletes them all');

select * from finish();
rollback;
