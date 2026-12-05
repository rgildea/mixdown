-- Preview copies (#455, ADR 0025). Run: npm run db:test
-- A member adds a version's preview copy after the version is saved (mockup B); the four columns are all set or all
-- null; the key must be the version's own file with .preview.m4a / .preview.mp3, matching the codec, in its own track
-- folder; a saved copy can't be changed or cleared; nobody else can set one; no other column opens up; delete_version
-- returns the copy's key.
begin;
create extension if not exists pgtap with schema extensions;
select plan(18);

select public.invite_user('alice@example.test');
select public.invite_user('bob@example.test');
insert into auth.users (id, email, aud, role, is_anonymous) values
  ('a1111111-1111-1111-1111-111111111111', 'alice@example.test', 'authenticated', 'authenticated', false),
  ('b2222222-2222-2222-2222-222222222222', 'bob@example.test', 'authenticated', 'authenticated', false);
-- Alice has two singles (a project shares its track's id, ADR 0017).
insert into public.projects (id, workspace_id, created_by, title)
  select p.id, m.workspace_id, m.user_id, 'Track'
  from (values ('5a000000-0000-0000-0000-00000000000a'::uuid), ('5a000000-0000-0000-0000-00000000000b'::uuid)) as p(id),
       public.workspace_members m where m.user_id = 'a1111111-1111-1111-1111-111111111111';
insert into public.tracks (id, workspace_id, created_by, title, project_id)
  select id, workspace_id, created_by, title, id from public.projects;

create function pg_temp.login_as(uid uuid) returns void language sql as $$
  select set_config('role', 'authenticated', true),
         set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
$$;
create function pg_temp.folder(track uuid) returns text language sql security definer as $$
  select s.workspace_id || '/' || s.id || '/' from public.tracks s where s.id = track;
$$;
create function pg_temp.next_number(track uuid) returns int language sql security definer as $$
  select next_version_number from public.tracks where id = track;
$$;
create function pg_temp.track_a() returns uuid language sql as $$ select '5a000000-0000-0000-0000-00000000000a'::uuid $$;
create function pg_temp.track_b() returns uuid language sql as $$ select '5a000000-0000-0000-0000-00000000000b'::uuid $$;
-- Saves the track's next version (a WAV) with this file stem, and no preview unless one is given.
create function pg_temp.add(track uuid, stem text, preview_key text default null, codec text default 'aac')
returns uuid language sql as $$
  insert into public.versions (track_id, version_number, object_key, original_filename, name, mime_type, size_bytes,
    preview_object_key, preview_size_bytes, preview_sha256, preview_codec)
  values (track, pg_temp.next_number(track), stem || '.wav', 'a.wav', 'a', 'audio/wav', 10,
    preview_key, case when preview_key is null then null else 7 end,
    case when preview_key is null then null else repeat('c', 64) end,
    case when preview_key is null then null else codec end)
  returning id;
$$;
create function pg_temp.stem(track uuid) returns text language sql as $$
  select pg_temp.folder(track) || 'v' || pg_temp.next_number(track) || '-' || gen_random_uuid();
$$;
create function pg_temp.set_preview(vid uuid, k text, codec text, sha text default repeat('d', 64)) returns int language sql as $$
  with u as (
    update public.versions set preview_object_key = k, preview_size_bytes = 9, preview_sha256 = sha, preview_codec = codec
    where id = vid returning 1)
  select count(*)::int from u;
$$;

select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
create temp table v (name text primary key, id uuid, stem text) on commit drop;
grant all on v to authenticated;
insert into v select 'one', pg_temp.add(pg_temp.track_a(), s), s from (select pg_temp.stem(pg_temp.track_a()) s) x;
insert into v select 'two', pg_temp.add(pg_temp.track_a(), s), s from (select pg_temp.stem(pg_temp.track_a()) s) x;
insert into v select 'keep', pg_temp.add(pg_temp.track_a(), s), s from (select pg_temp.stem(pg_temp.track_a()) s) x;
insert into v select 'other', pg_temp.add(pg_temp.track_b(), s), s from (select pg_temp.stem(pg_temp.track_b()) s) x;

-- ---------- Added after the save, beside the original ----------
select is((select preview_object_key from public.versions where id = (select id from v where name = 'one')), null,
  'a version is saved without a preview copy');
select is(pg_temp.set_preview((select id from v where name = 'one'), (select stem from v where name = 'one') || '.preview.m4a', 'aac'), 1,
  'a member adds an AAC preview copy beside the original');
select is((select preview_codec from public.versions where id = (select id from v where name = 'one')), 'aac', 'and reads it back');
select is(pg_temp.set_preview((select id from v where name = 'two'), (select stem from v where name = 'two') || '.preview.mp3', 'mp3'), 1,
  'an MP3 copy too');

-- ---------- Set once ----------
select throws_ok($$ select pg_temp.set_preview((select id from v where name = 'one'), (select stem from v where name = 'one') || '.preview.mp3', 'mp3') $$,
  'MX409', null, 'a saved copy can''t be replaced');
select throws_ok($$ update public.versions set preview_object_key = null, preview_size_bytes = null, preview_sha256 = null, preview_codec = null
  where id = (select id from v where name = 'one') $$, 'MX409', null, 'or cleared');
select lives_ok($$ select pg_temp.set_preview((select id from v where name = 'one'), (select stem from v where name = 'one') || '.preview.m4a', 'aac') $$,
  'writing the same copy again changes nothing and passes');

-- ---------- Only its own file's key ----------
select throws_ok($$ select pg_temp.set_preview((select id from v where name = 'other'), (select stem from v where name = 'one') || '.preview.m4a', 'aac') $$,
  '23514', null, 'another version''s copy key is refused');
select throws_ok($$ select pg_temp.set_preview((select id from v where name = 'other'), pg_temp.folder(pg_temp.track_b()) || 'v1-' || gen_random_uuid() || '.preview.m4a', 'aac') $$,
  '23514', null, 'a key in the right folder and number but another file''s stem is refused');
select throws_ok($$ select pg_temp.set_preview((select id from v where name = 'other'), replace((select stem from v where name = 'other'), pg_temp.folder(pg_temp.track_b()), pg_temp.folder(pg_temp.track_a())) || '.preview.m4a', 'aac') $$,
  '23514', null, 'a key in another track''s folder is refused');
select throws_ok($$ select pg_temp.set_preview((select id from v where name = 'other'), (select stem from v where name = 'other') || '.preview.mp3', 'aac') $$,
  '23514', null, 'an AAC copy must be .m4a');
select throws_ok($$ select pg_temp.set_preview((select id from v where name = 'other'), (select stem from v where name = 'other') || '.preview.ogg', 'aac') $$,
  '23514', null, 'no other extension');
select throws_ok($$ update public.versions set preview_object_key = (select stem from v where name = 'other') || '.preview.m4a'
  where id = (select id from v where name = 'other') $$, '23514', null, 'a key alone (all or none) is refused');
select throws_ok($$ select pg_temp.add(pg_temp.track_a(), pg_temp.stem(pg_temp.track_a()), pg_temp.folder(pg_temp.track_b()) || 'v9-' || gen_random_uuid() || '.preview.m4a') $$,
  '23514', null, 'an insert with a copy outside its folder is refused too');

-- ---------- Nothing else opens up ----------
select throws_ok($$ update public.versions set object_key = 'x' where id = (select id from v where name = 'other') $$,
  '42501', null, 'the original''s key still can''t be changed');

select pg_temp.login_as('b2222222-2222-2222-2222-222222222222');
select is(pg_temp.set_preview((select id from v where name = 'other'), (select stem from v where name = 'other') || '.preview.m4a', 'aac'), 0,
  'a member of another workspace can''t add a copy');

-- ---------- Deleting returns the key ----------
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select is((public.delete_version((select id from v where name = 'two')))->>'preview_object_key',
  (select stem from v where name = 'two') || '.preview.mp3', 'delete_version returns the preview copy''s key');
select is((public.delete_version((select id from v where name = 'one')))->>'preview_object_key',
  (select stem from v where name = 'one') || '.preview.m4a', 'for an AAC copy too');

select * from finish();
rollback;
