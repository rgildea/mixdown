-- Range comments (ADR 0013 "Range comments", #139): end_ms checks and comments_within_version. Run: npm run db:test
begin;
create extension if not exists pgtap with schema extensions;
select plan(16);
\ir helpers/app_reserves_storage.psql

-- Fixtures: engineer Alice; anonymous clients Carol (has Alice's link) and Dave (no link). Alice's track has v1 with a
-- stored duration of 1:00 and v2 with none (no waveform, ADR 0010).
select public.invite_user('alice@example.test');
insert into auth.users (id, email, aud, role, is_anonymous) values
  ('a1111111-1111-1111-1111-111111111111', 'alice@example.test', 'authenticated', 'authenticated', false),
  ('c3333333-3333-3333-3333-333333333333', null,                 'authenticated', 'authenticated', true),
  ('d4444444-4444-4444-4444-444444444444', null,                 'authenticated', 'authenticated', true);
insert into public.projects (id, workspace_id, created_by, title)
select '5a000000-0000-0000-0000-00000000000a', workspace_id, user_id, 'Alice Track'
from public.workspace_members where user_id = 'a1111111-1111-1111-1111-111111111111';
insert into public.tracks (id, workspace_id, created_by, title, project_id)
  select id, workspace_id, created_by, title, id from public.projects where id = '5a000000-0000-0000-0000-00000000000a';
-- The version-number trigger checks membership with no bypass, so fixtures insert versions as their owner (#138).
select set_config('request.jwt.claims', json_build_object('sub', 'a1111111-1111-1111-1111-111111111111', 'role', 'authenticated')::text, true);
insert into public.versions (id, track_id, version_number, object_key, original_filename, name, mime_type, size_bytes, created_by, duration_ms) values
  ('7a000000-0000-0000-0000-00000000000a', '5a000000-0000-0000-0000-00000000000a', 1, 'k/a.wav', 'a.wav', 'a', 'audio/wav', 10, 'a1111111-1111-1111-1111-111111111111', 60000);
insert into public.versions (id, track_id, version_number, object_key, original_filename, name, mime_type, size_bytes, created_by, duration_ms) values
  ('7c000000-0000-0000-0000-00000000000c', '5a000000-0000-0000-0000-00000000000a', 2, 'k/c.wav', 'c.wav', 'c', 'audio/wav', 10, 'a1111111-1111-1111-1111-111111111111', null);
select set_config('request.jwt.claims', '', true);
insert into public.share_links (project_id, token, created_by) values
  ('5a000000-0000-0000-0000-00000000000a', 'tok-alice-xxxxxxxxxxxxxxxxxxxxxxxxxxxx', 'a1111111-1111-1111-1111-111111111111');

create function pg_temp.login_as(uid uuid) returns void language sql as $$
  select set_config('role', 'authenticated', true),
         set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
$$;
-- A comment on Alice's track: v1 (1:00 long) unless another version is named.
create function pg_temp.post(at_ms int, end_ms int, body text, version uuid default '7a000000-0000-0000-0000-00000000000a')
returns uuid language sql as $$
  insert into public.comments (track_id, version_id, at_ms, end_ms, body, author_name)
  values ('5a000000-0000-0000-0000-00000000000a', version, at_ms, end_ms, body, 'X') returning id
$$;

-- ---------- A client: the range rules ----------
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select public.redeem_share_link('tok-alice-xxxxxxxxxxxxxxxxxxxxxxxxxxxx');
select lives_ok($$ select pg_temp.post(1000, 2000, 'exactly 1 s') $$, 'a range exactly 1 s long is accepted');
select lives_ok($$ select pg_temp.post(59000, 60000, 'to the end') $$, 'a range ending exactly at the duration is accepted');
select lives_ok($$ select pg_temp.post(60000, null, 'last frame') $$, 'a point exactly at the duration is accepted');
select throws_ok($$ select pg_temp.post(1000, 1999, 'too short') $$, '23514', null, 'a range shorter than 1 s is refused');
select throws_ok($$ select pg_temp.post(5000, 4000, 'backwards') $$, '23514', null, 'a range ending before its start is refused');
select throws_ok($$ select pg_temp.post(null, 2000, 'end alone') $$, '23514', null, 'an end without a start is refused');
select throws_ok($$ select pg_temp.post(50000, 60001, 'past end') $$, '23514', null, 'a range past the version''s duration is refused');
select throws_ok($$ select pg_temp.post(60001, null, 'point past end') $$, '23514', null, 'a point past the version''s duration is refused');
select lives_ok($$ select pg_temp.post(0, 86400000, 'no duration', '7c000000-0000-0000-0000-00000000000c') $$,
  'a version with no stored duration takes any range up to 24 h');
select throws_ok($$ select pg_temp.post(0, 86400001, 'over a day', '7c000000-0000-0000-0000-00000000000c') $$,
  '23514', null, '…but not past 24 h');

-- ---------- Fixed once posted (Q3) ----------
select throws_ok($$ update public.comments set end_ms = 3000 where body = 'exactly 1 s' $$, '42501', null,
  'a range cannot be changed directly');
select public.edit_comment((select id from public.comments where body = 'exactly 1 s'), 'edited text');
select is((select array[at_ms, end_ms] from public.comments where body = 'edited text'), array[1000, 2000],
  'edit_comment changes the text and leaves the range alone');

-- ---------- A member: the same duration rule ----------
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select lives_ok($$ select pg_temp.post(10000, 20000, 'studio range') $$, 'a member can post a range');
select throws_ok($$ select pg_temp.post(59500, 60500, 'studio past end') $$, '23514', null,
  'a member''s range past the duration is refused too');

-- ---------- No access: the insert policy refuses, never the duration check (no length leaks) ----------
select pg_temp.login_as('d4444444-4444-4444-4444-444444444444');
select throws_ok($$ select pg_temp.post(60001, null, 'stranger') $$, '42501', null,
  'a caller with no access gets 42501 for a time past the end, not 23514');
select throws_ok($$ select pg_temp.post(1000, 2000, 'stranger range') $$, '42501', null,
  'a caller with no access cannot post a range');

select * from finish();
rollback;
