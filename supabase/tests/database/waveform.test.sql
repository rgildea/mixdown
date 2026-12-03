-- Waveform peaks + duration on mix_versions (ADR 0010, issue #45). Run: npm run db:test
begin;
create extension if not exists pgtap with schema extensions;
select plan(44);

-- Fixtures: engineers Alice and Bob (separate studios), anonymous client Carol.
select public.invite_user('alice@example.test'), public.invite_user('bob@example.test');
insert into auth.users (id, email, aud, role, is_anonymous) values
  ('a1111111-1111-1111-1111-111111111111', 'alice@example.test', 'authenticated', 'authenticated', false),
  ('b2222222-2222-2222-2222-222222222222', 'bob@example.test',   'authenticated', 'authenticated', false),
  ('c3333333-3333-3333-3333-333333333333', null,                 'authenticated', 'authenticated', true);
-- Each fixture song is a single: its project shares its id (ADR 0017).
insert into public.projects (id, workspace_id, created_by, title)
  select '5a000000-0000-0000-0000-00000000000a', workspace_id, user_id, 'Alice Song'
  from public.workspace_members where user_id = 'a1111111-1111-1111-1111-111111111111';
insert into public.songs (id, workspace_id, created_by, title, project_id)
  select id, workspace_id, created_by, title, id from public.projects p
  where p.created_at = now() and not exists (select 1 from public.songs s where s.id = p.id);
insert into public.share_links (project_id, token, created_by) values
  ('5a000000-0000-0000-0000-00000000000a', 'tok-wave-xxxxxxxxxxxxxxxxxxxxxxxxxxxxx', 'a1111111-1111-1111-1111-111111111111');

create function pg_temp.login_as(uid uuid) returns void language sql as $$
  select set_config('role', 'authenticated', true),
         set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
$$;
-- Insert a version of Alice's song with the given duration and peaks (as whoever is logged in).
-- The number is the song's next one (#138: any other is refused with 23505 before CHECKs run); `n` only names
-- the key. A refused insert rolls the counter back, so the accepted ones are numbered 1, 2, 3… in order.
create function pg_temp.add_version(n int, dur int, p real[]) returns void language sql as $$
  insert into public.mix_versions (song_id, version_number, object_key, original_filename, name, mime_type, size_bytes, duration_ms, peaks)
  values ('5a000000-0000-0000-0000-00000000000a',
          (select s.next_version_number from public.songs s where s.id = '5a000000-0000-0000-0000-00000000000a'), 'k/a-v' || n || '.wav', 'a.wav', 'a', 'audio/wav', 10, dur, p);
$$;

-- ---------- Valid values ----------
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select lives_ok($$ select pg_temp.add_version(1, 215000, array[0, 0.5, 1]::real[]) $$,
  'a member can store duration and peaks with a new version');
select lives_ok($$ select pg_temp.add_version(2, null, null) $$,
  'duration and peaks are optional (unscannable files, older uploads)');
select lives_ok($$ select pg_temp.add_version(3, 24 * 60 * 60 * 1000, array_fill(0.25::real, array[4000])) $$,
  'the largest allowed duration and peak count are accepted');

-- ---------- Out-of-range values are rejected by the database, not just the app ----------
select throws_ok($$ select pg_temp.add_version(10, 0, null) $$, '23514', null, 'a zero duration is rejected');
select throws_ok($$ select pg_temp.add_version(11, -5, null) $$, '23514', null, 'a negative duration is rejected');
select throws_ok($$ select pg_temp.add_version(12, 24 * 60 * 60 * 1000 + 1, null) $$, '23514', null, 'a duration over 24 h is rejected');
select throws_ok($$ select pg_temp.add_version(13, 1000, '{}'::real[]) $$, '23514', null, 'an empty peaks list is rejected');
select throws_ok($$ select pg_temp.add_version(14, 1000, array_fill(0.25::real, array[4001])) $$, '23514', null, 'more than 4,000 peaks are rejected');
select throws_ok($$ select pg_temp.add_version(15, 1000, array[0.5, 1.01]::real[]) $$, '23514', null, 'a peak above 1 is rejected');
select throws_ok($$ select pg_temp.add_version(16, 1000, array[-0.1, 0.5]::real[]) $$, '23514', null, 'a negative peak is rejected');
select throws_ok($$ select pg_temp.add_version(17, 1000, array[0.5, null]::real[]) $$, '23514', null, 'a null peak is rejected');
select throws_ok($$ select pg_temp.add_version(18, 1000, array['NaN']::real[]) $$, '23514', null, 'a NaN peak is rejected');
select throws_ok($$ select pg_temp.add_version(19, 1000, array[[0.1, 0.2], [0.3, 0.4]]::real[]) $$, '23514', null, 'a 2-D peaks array is rejected');

-- ---------- Loudness (#65): one value per peak, −70…+6 LUFS ----------
create function pg_temp.add_loud(n int, p real[], l real[]) returns void language sql as $$
  insert into public.mix_versions (song_id, version_number, object_key, original_filename, name, mime_type, size_bytes, duration_ms, peaks, loudness)
  values ('5a000000-0000-0000-0000-00000000000a',
          (select s.next_version_number from public.songs s where s.id = '5a000000-0000-0000-0000-00000000000a'), 'k/a-v' || n || '.wav', 'a.wav', 'a', 'audio/wav', 10, 1000, p, l);
$$;
select lives_ok($$ select pg_temp.add_loud(4, array[0, 0.5, 1]::real[], array[-70, -14.3, 6]::real[]) $$,
  'a member can store loudness with a new version');
select lives_ok($$ select pg_temp.add_loud(5, array[0.5]::real[], null) $$,
  'loudness is optional (older uploads draw from peaks)');
select throws_ok($$ select pg_temp.add_loud(20, array[0.5, 0.5]::real[], array[-10]::real[]) $$, '23514', null, 'fewer loudness values than peaks are rejected');
select throws_ok($$ select pg_temp.add_loud(21, array[0.5]::real[], array[-10, -10]::real[]) $$, '23514', null, 'more loudness values than peaks are rejected');
select throws_ok($$ select pg_temp.add_loud(22, null, array[-10]::real[]) $$, '23514', null, 'loudness without peaks is rejected');
select throws_ok($$ select pg_temp.add_loud(23, array[0.5, 0.5]::real[], array[-10, -70.1]::real[]) $$, '23514', null, 'loudness below −70 is rejected');
select throws_ok($$ select pg_temp.add_loud(24, array[0.5, 0.5]::real[], array[-10, 6.1]::real[]) $$, '23514', null, 'loudness above +6 is rejected');
select throws_ok($$ select pg_temp.add_loud(25, array[0.5, 0.5]::real[], array[-10, null]::real[]) $$, '23514', null, 'a null loudness value is rejected');
select throws_ok($$ select pg_temp.add_loud(26, array[0.5]::real[], array['NaN']::real[]) $$, '23514', null, 'a NaN loudness value is rejected');
select throws_ok($$ select pg_temp.add_loud(27, array[0.5, 0.5, 0.5, 0.5]::real[], array[[-10, -10], [-10, -10]]::real[]) $$, '23514', null, 'a 2-D loudness array is rejected');

-- ---------- Integrated loudness and sample peak (#114) ----------
create function pg_temp.add_stats(n int, lufs real, peak real) returns void language sql as $$
  insert into public.mix_versions (song_id, version_number, object_key, original_filename, name, mime_type, size_bytes, integrated_lufs, sample_peak_dbfs)
  values ('5a000000-0000-0000-0000-00000000000a',
          (select s.next_version_number from public.songs s where s.id = '5a000000-0000-0000-0000-00000000000a'), 'k/a-v' || n || '.wav', 'a.wav', 'a', 'audio/wav', 10, lufs, peak);
$$;
select lives_ok($$ select pg_temp.add_stats(6, -9.4, -0.3) $$, 'a member can store integrated loudness and sample peak');
select lives_ok($$ select pg_temp.add_stats(7, null, -120) $$, 'a silent version stores a peak and no integrated loudness');
select lives_ok($$ select pg_temp.add_stats(8, -70, 24) $$, 'the bounds themselves are accepted');
select throws_ok($$ select pg_temp.add_stats(30, -70.1, -1) $$, '23514', null, 'integrated loudness below −70 LUFS is rejected');
select throws_ok($$ select pg_temp.add_stats(31, 6.1, -1) $$, '23514', null, 'integrated loudness above +6 LUFS is rejected');
select throws_ok($$ select pg_temp.add_stats(32, 'NaN', -1) $$, '23514', null, 'a NaN integrated loudness is rejected');
select throws_ok($$ select pg_temp.add_stats(33, -9, -120.1) $$, '23514', null, 'a sample peak below −120 dBFS is rejected');
select throws_ok($$ select pg_temp.add_stats(34, -9, 24.1) $$, '23514', null, 'a sample peak above +24 dBFS is rejected');
select throws_ok($$ select pg_temp.add_stats(35, -9, null) $$, '23514', null, 'integrated loudness without a sample peak is rejected');

-- ---------- Written once: no one can change them afterwards ----------
select throws_ok($$ update public.mix_versions set peaks = array[1]::real[], duration_ms = 1 where version_number = 1 $$,
  '42501', null, 'a member has no update grant on duration or peaks (only the name, #131)');
select throws_ok($$ update public.mix_versions set loudness = array[0, 0, 0]::real[] where version_number = 4 $$,
  '42501', null, '…nor on loudness');
select is((select duration_ms from public.mix_versions where version_number = 1), 215000,
  'a member cannot change a version''s duration or peaks after upload');
select is((select loudness from public.mix_versions where version_number = 4), array[-70, -14.3, 6]::real[],
  'a member cannot change a version''s loudness after upload');

-- ---------- Who can read them ----------
select pg_temp.login_as('b2222222-2222-2222-2222-222222222222');
select is((select count(*)::int from public.mix_versions where peaks is not null), 0,
  'another studio cannot read the peaks');

select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select is((select count(*)::int from public.mix_versions), 0, 'a client without a grant cannot read the peaks');
select is(public.redeem_share_link('tok-wave-xxxxxxxxxxxxxxxxxxxxxxxxxxxxx'), '5a000000-0000-0000-0000-00000000000a'::uuid,
  'the client redeems the share link');
select is((select peaks from public.mix_versions where version_number = 1), array[0, 0.5, 1]::real[],
  'a client with a grant reads the peaks');
select is((select duration_ms from public.mix_versions where version_number = 1), 215000,
  'a client with a grant reads the duration');
select is((select loudness from public.mix_versions where version_number = 4), array[-70, -14.3, 6]::real[],
  'a client with a grant reads the loudness');

select throws_ok($$ update public.mix_versions set peaks = array[0]::real[] where version_number = 1 $$,
  '42501', null, 'a client has no update grant on the peaks');
reset role;
select is((select peaks from public.mix_versions where version_number = 1), array[0, 0.5, 1]::real[],
  'a client cannot change the peaks');

select * from finish();
rollback;
