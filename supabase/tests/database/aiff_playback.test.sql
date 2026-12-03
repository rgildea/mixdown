-- AIFF playback copies (#305, ADR 0021). Run: npm run db:test
-- An AIFF version always has its FLAC copy and nothing else has one; the copy's columns are all set or all null; the
-- copy's key must sit in the version's own song folder under its own number (so the playback route never signs another
-- song's or workspace's object); the columns can't be changed after insert; delete_version returns the copy's key.
begin;
create extension if not exists pgtap with schema extensions;
select plan(36);

select public.invite_user('alice@example.test');
select public.invite_user('bob@example.test');
insert into auth.users (id, email, aud, role, is_anonymous) values
  ('a1111111-1111-1111-1111-111111111111', 'alice@example.test', 'authenticated', 'authenticated', false),
  ('b2222222-2222-2222-2222-222222222222', 'bob@example.test', 'authenticated', 'authenticated', false);
-- Alice has two singles (a project shares its song's id, ADR 0017); Bob has one.
insert into public.projects (id, workspace_id, created_by, title)
  select p.id, m.workspace_id, m.user_id, 'Song'
  from (values ('5a000000-0000-0000-0000-00000000000a'::uuid), ('5a000000-0000-0000-0000-00000000000b'::uuid)) as p(id),
       public.workspace_members m where m.user_id = 'a1111111-1111-1111-1111-111111111111';
insert into public.projects (id, workspace_id, created_by, title)
  select '5b000000-0000-0000-0000-00000000000c', workspace_id, user_id, 'Bob song'
  from public.workspace_members where user_id = 'b2222222-2222-2222-2222-222222222222';
insert into public.songs (id, workspace_id, created_by, title, project_id)
  select id, workspace_id, created_by, title, id from public.projects;

create function pg_temp.login_as(uid uuid) returns void language sql as $$
  select set_config('role', 'authenticated', true),
         set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
$$;
create function pg_temp.folder(song uuid) returns text language sql security definer as $$
  select s.workspace_id || '/' || s.id || '/' from public.songs s where s.id = song;
$$;
create function pg_temp.next_number(song uuid) returns int language sql security definer as $$
  select next_version_number from public.songs where id = song;
$$;
create function pg_temp.song_a() returns uuid language sql as $$ select '5a000000-0000-0000-0000-00000000000a'::uuid $$;

-- Inserts song A's next version with this MIME type and playback copy key; the other copy columns are filled when the
-- key is (`with_md5` false leaves pcm_md5 out), `kind` and `clipped` as given. The AIFF's own format (#227) defaults to
-- one that fits the kind (16-bit integer for lossless, 32-bit float for a preview); `fmt` 'none' leaves it out.
create function pg_temp.add(mime text, copy_key text, kind text default 'lossless', clipped bigint default 0, md5 text default repeat('a', 32), with_md5 boolean default true,
  fmt text default null, bits int default null)
returns void language sql as $$
  insert into public.mix_versions (song_id, version_number, object_key, original_filename, name, mime_type, size_bytes,
    playback_object_key, playback_size_bytes, playback_sha256, pcm_md5, playback_kind, playback_clipped_samples,
    source_sample_format, source_bits)
  select pg_temp.song_a(), pg_temp.next_number(pg_temp.song_a()),
         pg_temp.folder(pg_temp.song_a()) || 'v' || pg_temp.next_number(pg_temp.song_a()) || '-' || gen_random_uuid() || '.aiff',
         'a.aiff', 'a', mime, 10,
         copy_key,
         case when copy_key is null then null else 7 end,
         case when copy_key is null then null else repeat('b', 64) end,
         case when copy_key is null or not with_md5 then null else md5 end,
         case when copy_key is null then null else kind end,
         case when copy_key is null then null else clipped end,
         case when fmt = 'none' or (copy_key is null and fmt is null) then null
              else coalesce(fmt, case when kind = 'preview_24bit' then 'float' else 'int' end) end,
         case when fmt = 'none' or (copy_key is null and fmt is null) then null
              else coalesce(bits, case when kind = 'preview_24bit' then 32 else 16 end) end;
$$;
-- The key this version's copy must have: song A's folder, its next number.
create function pg_temp.good_key() returns text language sql as $$
  select pg_temp.folder(pg_temp.song_a()) || 'v' || pg_temp.next_number(pg_temp.song_a()) || '-' || gen_random_uuid() || '.play.flac';
$$;

select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');

-- ---------- Only AIFF, always AIFF, all or none ----------
select lives_ok($$ select pg_temp.add('audio/aiff', pg_temp.good_key()) $$, 'a member saves an AIFF with its lossless copy');
select lives_ok($$ select pg_temp.add('audio/aiff', pg_temp.good_key(), 'preview_24bit', 1204) $$,
  'a 24-bit preview with clipped samples');
select lives_ok($$ select pg_temp.add('audio/aiff', pg_temp.good_key(), 'preview_24bit', 0) $$, 'a preview that clipped nothing');
select is((select count(*)::int from public.mix_versions where playback_object_key is not null), 3, 'the member reads them back');
select throws_ok($$ select pg_temp.add('audio/aiff', null) $$, '23514', null, 'an AIFF without a copy is refused');
select throws_ok($$ select pg_temp.add('audio/wav', pg_temp.good_key()) $$, '23514', null, 'a WAV with a copy is refused');
select throws_ok($$ select pg_temp.add('audio/flac', pg_temp.good_key()) $$, '23514', null, 'a FLAC with a copy is refused');
select lives_ok($$ select pg_temp.add('audio/wav', null) $$, 'a WAV without one is fine');
select throws_ok($$ select pg_temp.add('audio/aiff', pg_temp.good_key(), with_md5 => false) $$, '23514', null,
  'a copy without its PCM MD5 is refused (all or none)');
select throws_ok($$ select pg_temp.add('audio/aiff', pg_temp.good_key(), 'lossless', 1) $$, '23514', null,
  'a lossless copy can''t have clipped samples');
select throws_ok($$ select pg_temp.add('audio/aiff', pg_temp.good_key(), 'preview_24bit', -1) $$, '23514', null,
  'a negative clip count is refused');
select throws_ok($$ select pg_temp.add('audio/aiff', pg_temp.good_key(), 'lossy') $$, '23514', null, 'an unknown kind is refused');
select throws_ok($$ select pg_temp.add('audio/aiff', pg_temp.good_key(), md5 => upper(repeat('a', 32))) $$, '23514', null,
  'the PCM MD5 is 32 lowercase hex');

-- ---------- The AIFF's own format (#227) ----------
select lives_ok($$ select pg_temp.add('audio/aiff', pg_temp.good_key(), 'preview_24bit', 0, fmt => 'int', bits => 32) $$,
  'a 32-bit integer AIFF''s preview');
select lives_ok($$ select pg_temp.add('audio/aiff', pg_temp.good_key(), 'lossless', fmt => 'int', bits => 24) $$,
  'a 24-bit AIFF is lossless');
select throws_ok($$ select pg_temp.add('audio/aiff', pg_temp.good_key(), fmt => 'none') $$, '23514', null,
  'a new AIFF without its format is refused');
select throws_ok($$ select pg_temp.add('audio/wav', null, fmt => 'int', bits => 16) $$, '23514', null,
  'a WAV with an AIFF format is refused');
select throws_ok($$ select pg_temp.add('audio/aiff', pg_temp.good_key(), 'lossless', fmt => 'float', bits => 32) $$, '23514', null,
  'a float AIFF can''t be called lossless');
select throws_ok($$ select pg_temp.add('audio/aiff', pg_temp.good_key(), 'lossless', fmt => 'int', bits => 32) $$, '23514', null,
  'nor a 32-bit integer one');
select throws_ok($$ select pg_temp.add('audio/aiff', pg_temp.good_key(), 'preview_24bit', fmt => 'int', bits => 24) $$, '23514', null,
  'a 24-bit integer AIFF can''t be called a preview');
select throws_ok($$ select pg_temp.add('audio/aiff', pg_temp.good_key(), 'preview_24bit', fmt => 'float', bits => 16) $$, '23514', null,
  'float is 32 or 64 bits');
select throws_ok($$ select pg_temp.add('audio/aiff', pg_temp.good_key(), 'preview_24bit', fmt => 'double', bits => 64) $$, '23514', null,
  'the format is int or float');
select throws_ok($$ update public.mix_versions set source_bits = 64 where source_sample_format = 'float' $$,
  '42501', null, 'a member can''t change the format after upload');

-- An AIFF saved before #227 (a copy, no format), made as the old code did: the insert trigger is what refuses it now.
reset role;
alter table public.mix_versions disable trigger mix_versions_claim_number;
insert into public.mix_versions (id, song_id, version_number, position, object_key, original_filename, name, mime_type, size_bytes,
    playback_object_key, playback_size_bytes, playback_sha256, pcm_md5, playback_kind, playback_clipped_samples)
  select '1e000000-0000-0000-0000-000000000001', '5a000000-0000-0000-0000-00000000000b', 7, 1,
         pg_temp.folder('5a000000-0000-0000-0000-00000000000b') || 'v7-' || gen_random_uuid() || '.aiff', 'old.aiff', 'old', 'audio/aiff', 10,
         pg_temp.folder('5a000000-0000-0000-0000-00000000000b') || 'v7-' || gen_random_uuid() || '.play.flac', 7, repeat('b', 64),
         repeat('a', 32), 'preview_24bit', 3;
alter table public.mix_versions enable trigger mix_versions_claim_number;
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
insert into public.mix_versions (id, song_id, version_number, object_key, original_filename, name, mime_type, size_bytes)
  select '1e000000-0000-0000-0000-000000000002', '5a000000-0000-0000-0000-00000000000b', 1,
         pg_temp.folder('5a000000-0000-0000-0000-00000000000b') || 'v1-' || gen_random_uuid() || '.wav', 'new.wav', 'new', 'audio/wav', 10;
select lives_ok($$ update public.mix_versions set name = 'Renamed' where id = '1e000000-0000-0000-0000-000000000001' $$,
  'an AIFF saved before #227 can still be renamed');
select is((select name from public.mix_versions where id = '1e000000-0000-0000-0000-000000000001'), 'Renamed',
  '…and the new name is saved');
select lives_ok($$ select public.reorder_versions('5a000000-0000-0000-0000-00000000000b',
    array['1e000000-0000-0000-0000-000000000001', '1e000000-0000-0000-0000-000000000002']::uuid[]) $$,
  '…and its song''s versions reordered');
select is((select position from public.mix_versions where id = '1e000000-0000-0000-0000-000000000001'), 2,
  '…and the new order is saved');

-- ---------- The copy sits in its own version's folder ----------
select throws_ok($$ select pg_temp.add('audio/aiff',
    '5b000000-0000-0000-0000-00000000000c/x/v' || pg_temp.next_number(pg_temp.song_a()) || '-' || gen_random_uuid() || '.play.flac') $$,
  '23514', null, 'a copy key in another workspace is refused');
select throws_ok($$ select pg_temp.add('audio/aiff',
    pg_temp.folder('5a000000-0000-0000-0000-00000000000b') || 'v' || pg_temp.next_number(pg_temp.song_a()) || '-' || gen_random_uuid() || '.play.flac') $$,
  '23514', null, 'a copy key in another song of the same workspace is refused');
select throws_ok($$ select pg_temp.add('audio/aiff',
    pg_temp.folder(pg_temp.song_a()) || 'v1-' || gen_random_uuid() || '.play.flac') $$,
  '23514', null, 'a copy key under another version''s number is refused');
select throws_ok($$ select pg_temp.add('audio/aiff',
    pg_temp.folder(pg_temp.song_a()) || 'v' || pg_temp.next_number(pg_temp.song_a()) || '-' || gen_random_uuid() || '.wav') $$,
  '23514', null, 'a copy key that isn''t .play.flac is refused');
select throws_ok($$ select pg_temp.add('audio/aiff', pg_temp.good_key() || E'\nx') $$, '23514', null,
  'a copy key with a trailing line is refused');

-- ---------- Written once ----------
select throws_ok($$ update public.mix_versions set playback_object_key = 'k' where playback_object_key is not null $$,
  '42501', null, 'a member can''t repoint a copy after upload');
select throws_ok($$ update public.mix_versions set playback_clipped_samples = 0 where playback_kind = 'preview_24bit' $$,
  '42501', null, 'nor change its clip count');

-- ---------- Deleting a version returns the copy's key ----------
select is(
  (select public.delete_version(id) ->> 'playback_object_key' from public.mix_versions where version_number = 1 and song_id = pg_temp.song_a()),
  (select playback_object_key from public.mix_versions where version_number = 1 and song_id = pg_temp.song_a()),
  'delete_version returns the copy''s key, so the route deletes it from storage');
select is(
  (select public.delete_version(id) -> 'playback_object_key' from public.mix_versions where mime_type = 'audio/wav' and song_id = pg_temp.song_a()),
  'null'::jsonb, '…and null for a version without one');

select * from finish();
rollback;
