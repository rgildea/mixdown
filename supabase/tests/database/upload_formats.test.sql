-- Upload formats (#24, ADR 0003): versions.mime_type takes one canonical type per accepted extension
-- (upload-rules.ts), plus the legacy audio/x-wav; size_bytes is at most 500 MB (#781, MAX_UPLOAD_BYTES). An AIFF needs its playback copy (aiff_playback.test.sql, #305). Run: npm run db:test
begin;
create extension if not exists pgtap with schema extensions;
select plan(13);
\ir helpers/app_reserves_storage.psql

select public.invite_user('alice@example.test');
insert into auth.users (id, email, aud, role, is_anonymous) values
  ('a1111111-1111-1111-1111-111111111111', 'alice@example.test', 'authenticated', 'authenticated', false);
-- A single: its project shares its id (ADR 0017).
insert into public.projects (id, workspace_id, created_by, title)
  select '5a000000-0000-0000-0000-00000000000a', workspace_id, user_id, 'Formats'
  from public.workspace_members where user_id = 'a1111111-1111-1111-1111-111111111111';
insert into public.tracks (id, workspace_id, created_by, title, project_id)
  select id, workspace_id, created_by, title, id from public.projects where id = '5a000000-0000-0000-0000-00000000000a';

select set_config('role', 'authenticated', true),
       set_config('request.jwt.claims', json_build_object('sub', 'a1111111-1111-1111-1111-111111111111', 'role', 'authenticated')::text, true);

-- Insert the track's next version with this MIME type and size.
create function pg_temp.add_version(mime text, size bigint default 10) returns void language sql as $$
  insert into public.versions (track_id, version_number, object_key, original_filename, name, mime_type, size_bytes)
  select '5a000000-0000-0000-0000-00000000000a', next_version_number,
         'k/v' || next_version_number || '-' || gen_random_uuid(), 'a.x', 'a', mime, size
  from public.tracks where id = '5a000000-0000-0000-0000-00000000000a';
$$;

select lives_ok($$ select pg_temp.add_version('audio/wav') $$, 'WAV is accepted');
select lives_ok($$ select pg_temp.add_version('audio/mpeg') $$, 'MP3 is accepted');
select lives_ok($$ select pg_temp.add_version('audio/flac') $$, 'FLAC is accepted');
select lives_ok($$ select pg_temp.add_version('audio/aac') $$, 'AAC (ADTS) is accepted');
select lives_ok($$ select pg_temp.add_version('audio/mp4') $$, 'M4A is accepted');
select throws_ok($$ select pg_temp.add_version('audio/aiff') $$, '23514', null,
  'an AIFF without its playback copy is refused (#305; with one: aiff_playback.test.sql)');
select lives_ok($$ select pg_temp.add_version('audio/x-wav') $$, 'the legacy WAV type is still accepted');
select throws_ok($$ select pg_temp.add_version('audio/ogg') $$, '23514', null, 'an unknown audio type is rejected');
select throws_ok($$ select pg_temp.add_version('audio/x-flac') $$, '23514', null,
  'a non-canonical alias is rejected: the app stores one type per format');
select throws_ok($$ select pg_temp.add_version('text/html') $$, '23514', null, 'a non-audio type is rejected');


-- ---------- At most 500 MB (#781) ----------
select lives_ok($$ select pg_temp.add_version('audio/wav', 524288000) $$, 'a file of exactly 500 MB is accepted');
select throws_ok($$ select pg_temp.add_version('audio/wav', 524288001) $$, '23514', null,
  'a file one byte over 500 MB is refused, though reserve_storage allows 2 GB an item');
select throws_ok($$ select pg_temp.add_version('audio/wav', 0) $$, '23514', null, 'an empty file is refused');

select * from finish();
rollback;
