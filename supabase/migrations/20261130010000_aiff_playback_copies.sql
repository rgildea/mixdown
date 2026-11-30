-- AIFF playback copies (#305, ADR 0021; amends ADR 0003). Chrome and Firefox can't play AIFF, so the engineer's browser
-- makes a FLAC copy at upload; listeners play the copy and the AIFF stays the version's file (its SHA-256, #170).
-- finishUpload writes both objects in one insert, so a version row still never changes after it is written (there is no
-- update grant on these columns: the rename grant is `name` only).
--
-- * Columns, all null for every non-AIFF version and all set for an AIFF one (CHECKs):
--   playback_object_key `{workspace}/{song}/v{n}-{uuid}.play.flac`, playback_size_bytes, playback_sha256 (storage's
--   checksum, as sha256), pcm_md5 (the PCM MD5 both browser checks agreed on), playback_kind (`lossless`, or
--   `preview_24bit` for a float or 32-bit AIFF) and playback_clipped_samples (always 0 for a lossless copy).
-- * The copy must sit in the version's own song folder under its own number (claim_version_number, which already reads
--   the song's workspace): a member can't point a version's playback at another song's or workspace's object, which
--   the playback route would then sign. object_key itself stays unconstrained here, as before (ADR 0003).
-- * delete_version also returns playback_object_key, so the route deletes both objects from R2.
-- Reads use the existing mix_versions policy: the copy is visible exactly when its version is.

alter table public.mix_versions
  add column playback_object_key text unique,
  add column playback_size_bytes bigint constraint mix_versions_playback_size_check check (playback_size_bytes > 0),
  add column playback_sha256 text constraint mix_versions_playback_sha256_format check (playback_sha256 ~ '^[0-9a-f]{64}$'),
  add column pcm_md5 text constraint mix_versions_pcm_md5_format check (pcm_md5 ~ '^[0-9a-f]{32}$'),
  add column playback_kind text constraint mix_versions_playback_kind_check check (playback_kind in ('lossless', 'preview_24bit')),
  add column playback_clipped_samples bigint
    constraint mix_versions_playback_clipped_check check (playback_clipped_samples >= 0),
  -- All or none.
  add constraint mix_versions_playback_all_or_none check (
    num_nulls(playback_object_key, playback_size_bytes, playback_sha256, pcm_md5, playback_kind, playback_clipped_samples)
      in (0, 6)),
  -- Only an AIFF has a copy, and an AIFF always has one (it would play nowhere but Safari without it).
  add constraint mix_versions_playback_only_aiff check ((mime_type = 'audio/aiff') = (playback_object_key is not null)),
  -- A lossless copy clips nothing.
  add constraint mix_versions_playback_lossless_unclipped check (playback_kind <> 'lossless' or playback_clipped_samples = 0);

comment on column public.mix_versions.playback_object_key is
  'An AIFF version''s FLAC playback copy, {workspace}/{song}/v{n}-{uuid}.play.flac; null for every other format. ADR 0021, #305.';
comment on column public.mix_versions.playback_size_bytes is 'Size of the playback copy. ADR 0021, #305.';
comment on column public.mix_versions.playback_sha256 is
  'SHA-256 of the playback copy, 64 lowercase hex, checked by storage as for sha256 (#170). ADR 0021, #305.';
comment on column public.mix_versions.pcm_md5 is
  'MD5 of the copy''s PCM in FLAC''s layout, checked in the engineer''s browser: equal to the AIFF''s own samples (lossless), or of the quantized 24-bit preview. ADR 0021, #305.';
comment on column public.mix_versions.playback_kind is
  'lossless (an AIFF of 24 bits or less) or preview_24bit (float or 32-bit integer, rounded to 24-bit, no dither). ADR 0021, #305.';
comment on column public.mix_versions.playback_clipped_samples is
  'Samples clipped making a 24-bit preview (0 for lossless); the studio sees a note when above 0. ADR 0021, #305.';

-- ---------- The copy sits in its version's own folder ----------
create or replace function private.claim_version_number()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  ws uuid;
  nxt int;
begin
  -- Authorization first: BEFORE ROW triggers run ahead of the insert policy's WITH CHECK, so without this a
  -- non-member or a share-link client would learn that a song exists and its counter, and lock its row.
  select s.workspace_id into ws from public.songs s where s.id = new.song_id;
  if ws is null or not private.is_member(ws) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  -- NO KEY UPDATE, as make_new_version_current: the FK check on song_id holds KEY SHARE on this row.
  select s.next_version_number into nxt from public.songs s where s.id = new.song_id for no key update;
  if new.version_number is distinct from nxt then
    raise exception 'version % is taken; the next is %', new.version_number, nxt using errcode = 'unique_violation';
  end if;
  -- An AIFF's playback copy (#305): only a key this upload could have been issued, so the playback route never signs
  -- another song's or workspace's object for this version.
  if new.playback_object_key is not null and new.playback_object_key !~ (
       '^' || ws::text || '/' || new.song_id::text || '/v' || new.version_number::text
       || '-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.play\.flac$') then
    raise exception 'the playback copy must be in this version''s folder' using errcode = '23514';
  end if;
  update public.songs s set next_version_number = nxt + 1 where s.id = new.song_id;
  -- On top of the list (#248), under the same lock as reorder_versions.
  select coalesce(max(v.position), 0) + 1 into new.position from public.mix_versions v where v.song_id = new.song_id;
  return new;
end;
$$;
comment on function private.claim_version_number() is
  'Trigger function for mix_versions_claim_number: refuses non-members (42501), locks the song, refuses any number but songs.next_version_number (23505), refuses a playback copy key outside the version''s own folder (23514), bumps the counter and puts the upload on top (position). ADR 0016, #138, #248, ADR 0021, #305. See docs/database.md.';

-- ---------- Deleting a version returns the copy's key too ----------
create or replace function public.delete_version(version_id uuid)
returns jsonb language plpgsql security invoker set search_path = ''
as $$
declare
  vid uuid := delete_version.version_id;
  deleted record;
begin
  -- Song row first (the order reorder_versions uses). FOR NO KEY UPDATE needs the songs update grant and policy, so a
  -- guest, a non-member, a version already gone, or anyone whose songs update right was narrowed finds no row.
  perform 1 from public.songs s
  where s.id = (select v.song_id from public.mix_versions v where v.id = vid)
  for no key update;
  if not found then
    raise exception 'version not found or not allowed' using errcode = '42501';
  end if;

  delete from public.mix_versions v where v.id = vid
  returning v.song_id, v.object_key, v.playback_object_key into deleted;
  if not found then
    raise exception 'version not found or not allowed' using errcode = '42501';
  end if;

  return jsonb_build_object(
    'workspace_id', (select s.workspace_id from public.songs s where s.id = deleted.song_id),
    'song_id', deleted.song_id,
    'object_key', deleted.object_key,
    'playback_object_key', deleted.playback_object_key
  );
end;
$$;
comment on function public.delete_version(uuid) is
  'API (invoker): locks the song, deletes one version through RLS and the after-delete trigger, and returns {workspace_id, song_id, object_key, playback_object_key} for the R2 deletes. ADR 0016, #138, ADR 0021, #305. See docs/database.md.';
