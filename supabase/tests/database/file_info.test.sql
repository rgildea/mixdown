-- File info per version (#505, ADR 0010 "File info"): sample rate, channels, bit depth for lossless files and average
-- bit rate for lossy ones, written once at insert. Run: npm run db:test
begin;
create extension if not exists pgtap with schema extensions;
select plan(24);
\ir helpers/app_reserves_storage.psql

select public.invite_user('alice@example.test');
insert into auth.users (id, email, aud, role, is_anonymous) values
  ('a1111111-1111-1111-1111-111111111111', 'alice@example.test', 'authenticated', 'authenticated', false),
  ('c3333333-3333-3333-3333-333333333333', null, 'authenticated', 'authenticated', true);
insert into public.projects (id, workspace_id, created_by, title)
  select '5a000000-0000-0000-0000-00000000000a', workspace_id, user_id, 'Alice Track'
  from public.workspace_members where user_id = 'a1111111-1111-1111-1111-111111111111';
insert into public.tracks (id, workspace_id, created_by, title, project_id)
  select id, workspace_id, created_by, title, id from public.projects;

create function pg_temp.login_as(uid uuid) returns void language sql as $$
  select set_config('role', 'authenticated', true),
         set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
$$;
-- Inserts the track's next version of this type with this file info (no playback copy).
create function pg_temp.add(mime text, rate int, ch int, fmt text, bits int, kbps int) returns void language sql as $$
  insert into public.versions (track_id, version_number, object_key, original_filename, name, mime_type, size_bytes,
                               sample_rate, channels, source_sample_format, source_bits, bit_rate_kbps)
  values ('5a000000-0000-0000-0000-00000000000a',
          (select s.next_version_number from public.tracks s where s.id = '5a000000-0000-0000-0000-00000000000a'),
          'k/a-' || gen_random_uuid(), 'a', 'a', mime, 10, rate, ch, fmt, bits, kbps);
$$;

select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');

-- ---------- Lossless: depth; lossy: bit rate ----------
select lives_ok($$ select pg_temp.add('audio/wav', 48000, 2, 'int', 24, null) $$, 'a 24-bit WAV stores its rate, channels and depth');
select lives_ok($$ select pg_temp.add('audio/wav', 96000, 2, 'float', 32, null) $$, 'a 32-bit float WAV, with no playback copy');
select lives_ok($$ select pg_temp.add('audio/flac', 44100, 6, 'int', 16, null) $$, 'a 5.1 FLAC');
select lives_ok($$ select pg_temp.add('audio/mpeg', 44100, 2, null, null, 320) $$, 'an MP3 stores its average bit rate');
select lives_ok($$ select pg_temp.add('audio/aac', 48000, 1, null, null, 128) $$, 'an AAC');
select lives_ok($$ select pg_temp.add('audio/mp4', 48000, 2, null, null, 256) $$, 'an M4A');
select lives_ok($$ select pg_temp.add('audio/wav', null, null, null, null, null) $$, 'all optional (header not read)');
select lives_ok($$ select pg_temp.add('audio/wav', 8000, 1, 'int', 1, null) $$, 'the low bounds are accepted');
select lives_ok($$ select pg_temp.add('audio/wav', 768000, 32, 'int', 32, null) $$, 'the high bounds are accepted');
select lives_ok($$ select pg_temp.add('audio/mpeg', null, null, null, null, 8) $$, 'the lowest bit rate');
select lives_ok($$ select pg_temp.add('audio/mpeg', null, null, null, null, 3200) $$, 'the highest bit rate');

select throws_ok($$ select pg_temp.add('audio/mpeg', 44100, 2, 'int', 16, null) $$, '23514', null, 'an MP3 can''t have a bit depth');
select throws_ok($$ select pg_temp.add('audio/mp4', 44100, 2, 'float', 32, null) $$, '23514', null, '…nor an M4A');
select throws_ok($$ select pg_temp.add('audio/wav', 44100, 2, 'int', 24, 1411) $$, '23514', null, 'a WAV can''t have a bit rate');
select throws_ok($$ select pg_temp.add('audio/flac', 44100, 2, 'int', 24, 900) $$, '23514', null, '…nor a FLAC');
select throws_ok($$ select pg_temp.add('audio/wav', 7999, 2, null, null, null) $$, '23514', null, 'a sample rate under 8 kHz is refused');
select throws_ok($$ select pg_temp.add('audio/wav', 768001, 2, null, null, null) $$, '23514', null, 'a sample rate over 768 kHz is refused');
select throws_ok($$ select pg_temp.add('audio/wav', 48000, 0, null, null, null) $$, '23514', null, 'zero channels are refused');
select throws_ok($$ select pg_temp.add('audio/wav', 48000, 33, null, null, null) $$, '23514', null, 'more than 32 channels are refused');
select throws_ok($$ select pg_temp.add('audio/mpeg', null, null, null, null, 7) $$, '23514', null, 'a bit rate under 8 kbps is refused');
select throws_ok($$ select pg_temp.add('audio/mpeg', null, null, null, null, 3201) $$, '23514', null, 'a bit rate over 3200 kbps is refused');
select throws_ok($$ select pg_temp.add('audio/wav', 48000, 2, 'int', null, null) $$, '23514', null, 'a format without a depth is refused');

-- ---------- Written once; read like the row ----------
select throws_ok($$ update public.versions set sample_rate = 44100, channels = 1, bit_rate_kbps = 64 where version_number = 1 $$,
  '42501', null, 'a member has no update grant on the file info');
select is((select sample_rate || '/' || channels || '/' || source_bits from public.versions where version_number = 1), '48000/2/24',
  'the member reads it back');

select * from finish();
rollback;
