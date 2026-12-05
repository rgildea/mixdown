-- Preview copies (#455, ADR 0025; amends ADR 0003 and ADR 0021). Every version gets a lossy preview copy: AAC-LC in MP4
-- at 192 kbit/s, or MP3 at 192 kbit/s where the browser can't encode AAC. It's what clients on a "Preview until
-- release" project will hear (#427), never the original. Mockup B (#528): the original uploads and is saved first, then
-- the engineer's browser makes the copy and adds it to the saved row, so these columns are written by an UPDATE, once.
--
-- * Columns, all null or all set: preview_object_key `{workspace}/{track}/v{n}-{uuid}.preview.m4a` (or `.mp3`), the
--   original's key with its extension replaced; preview_size_bytes; preview_sha256 (storage's checksum, as sha256,
--   #170); preview_codec (`aac` | `mp3`, matching the key's extension).
-- * Members may update these four columns (the update grant was `name` only); the existing "members can rename
--   versions" policy keeps that to members of the track's workspace. private.guard_version_preview (before insert or
--   update) refuses a key outside the version's own folder and number, or not its original's stem (so the playback
--   and download routes never sign another track's object for it), and refuses changing or clearing a copy once set
--   (MX409: the second of two browsers making the same copy finds it already there).
-- * delete_version also returns preview_object_key, so the route deletes it from R2 with the version.
-- Reads use the existing versions policy: the copy is visible exactly when its version is.

alter table public.versions
  add column preview_object_key text unique,
  add column preview_size_bytes bigint constraint versions_preview_size_check check (preview_size_bytes > 0),
  add column preview_sha256 text constraint versions_preview_sha256_format check (preview_sha256 ~ '^[0-9a-f]{64}$'),
  add column preview_codec text constraint versions_preview_codec_check check (preview_codec in ('aac', 'mp3')),
  add constraint versions_preview_all_or_none check (
    num_nulls(preview_object_key, preview_size_bytes, preview_sha256, preview_codec) in (0, 4)),
  -- AAC lives in MP4 (.m4a), MP3 in .mp3.
  add constraint versions_preview_codec_matches_key check (
    preview_object_key is null
    or (preview_codec = 'aac' and preview_object_key like '%.preview.m4a')
    or (preview_codec = 'mp3' and preview_object_key like '%.preview.mp3'));

comment on column public.versions.preview_object_key is
  'The version''s lossy preview copy, {workspace}/{track}/v{n}-{uuid}.preview.m4a or .mp3 (the original''s key, new extension); null until the engineer''s browser has made it. ADR 0025, #455.';
comment on column public.versions.preview_size_bytes is 'Size of the preview copy. ADR 0025, #455.';
comment on column public.versions.preview_sha256 is
  'SHA-256 of the preview copy, 64 lowercase hex, checked by storage as for sha256 (#170). ADR 0025, #455.';
comment on column public.versions.preview_codec is
  'aac (AAC-LC in MP4, 192 kbit/s) or mp3 (192 kbit/s, where the browser can''t encode AAC). ADR 0025, #455.';

grant update (preview_object_key, preview_size_bytes, preview_sha256, preview_codec) on public.versions to authenticated;

-- ---------- The copy sits beside its original, and is set once ----------
create function private.guard_version_preview()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  ws uuid;
begin
  if tg_op = 'UPDATE' and old.preview_object_key is not null then
    if (new.preview_object_key, new.preview_size_bytes, new.preview_sha256, new.preview_codec)
       is distinct from (old.preview_object_key, old.preview_size_bytes, old.preview_sha256, old.preview_codec) then
      raise exception 'this version''s preview copy is already saved' using errcode = 'MX409';
    end if;
    return new;
  end if;
  if new.preview_object_key is null then
    return new;
  end if;
  -- Read past RLS (definer): the track's workspace, for the folder.
  select t.workspace_id into ws from public.tracks t where t.id = new.track_id;
  if ws is null
     or new.preview_object_key !~ (
       '^' || ws::text || '/' || new.track_id::text || '/v' || new.version_number::text
       || '-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.preview\.(m4a|mp3)$')
     or regexp_replace(new.preview_object_key, '\.preview\.(m4a|mp3)$', '')
        <> regexp_replace(new.object_key, '\.[a-z0-9]+$', '') then
    raise exception 'the preview copy must sit beside its version''s file' using errcode = '23514';
  end if;
  return new;
end;
$$;
comment on function private.guard_version_preview() is
  'Trigger function for versions_guard_preview: a preview copy''s key must be its version''s own file with .preview.m4a or .preview.mp3 for its extension, in its track''s folder under its number (23514), and a saved copy can''t be changed or cleared (MX409). ADR 0025, #455. See docs/database.md.';

create trigger versions_guard_preview
  before insert or update of preview_object_key, preview_size_bytes, preview_sha256, preview_codec on public.versions
  for each row execute function private.guard_version_preview();
comment on trigger versions_guard_preview on public.versions is
  'Before insert or an update of the preview columns: the copy sits beside its original, and is set once (private.guard_version_preview). ADR 0025, #455. See docs/database.md.';

-- ---------- Deleting a version returns the preview's key too ----------
create or replace function public.delete_version(version_id uuid)
returns jsonb language plpgsql security invoker set search_path = ''
as $$
declare
  vid uuid := delete_version.version_id;
  deleted record;
begin
  -- Track row first (the order reorder_versions uses). FOR NO KEY UPDATE needs the tracks update grant and policy, so a
  -- guest, a non-member, a version already gone, or anyone whose tracks update right was narrowed finds no row.
  perform 1 from public.tracks s
  where s.id = (select v.track_id from public.versions v where v.id = vid)
  for no key update;
  if not found then
    raise exception 'version not found or not allowed' using errcode = '42501';
  end if;

  delete from public.versions v where v.id = vid
  returning v.track_id, v.object_key, v.playback_object_key, v.preview_object_key into deleted;
  if not found then
    raise exception 'version not found or not allowed' using errcode = '42501';
  end if;

  return jsonb_build_object(
    'workspace_id', (select s.workspace_id from public.tracks s where s.id = deleted.track_id),
    'track_id', deleted.track_id,
    'object_key', deleted.object_key,
    'playback_object_key', deleted.playback_object_key,
    'preview_object_key', deleted.preview_object_key
  );
end;
$$;
comment on function public.delete_version(uuid) is
  'API (invoker): locks the track, deletes one version through RLS and the after-delete trigger, and returns {workspace_id, track_id, object_key, playback_object_key, preview_object_key} for the R2 deletes. ADR 0016, #138, ADR 0021, #305, ADR 0025, #455. See docs/database.md.';
