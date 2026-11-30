-- The AIFF's own sample format (#227, ADR 0021): float or integer, and its bit depth, read from the AIFF's header by
-- the engineer's browser when it makes the FLAC playback copy (#305). The what's-playing tooltip and the studio's clip
-- note then say exactly what the studio uploaded ("32-bit float", "32-bit"; the upload hint's wording) instead of "above 24 bits".
-- Written once with the copy in finishUpload's insert, like the copy's other columns (no update grant).
--
-- * Both or neither; only on a version with a playback copy (an AIFF); consistent with playback_kind: lossless exactly
--   when the AIFF is integer of 24 bits or less (pcm-format.ts `isPreview`). Plain CHECKs, valid for every row.
-- * Required on INSERT of an AIFF by claim_version_number (the before-insert trigger that already checks the copy's
--   key), not by a CHECK: AIFF versions saved before this migration (#305 shipped hours earlier) have no format and keep
--   none (the player says "above 24 bits"), and a CHECK would also refuse every later UPDATE of them (rename, reorder).

alter table public.mix_versions
  add column source_sample_format text
    constraint mix_versions_source_sample_format_check check (source_sample_format in ('int', 'float')),
  add column source_bits smallint
    constraint mix_versions_source_bits_check check (source_bits between 1 and 64);

alter table public.mix_versions
  add constraint mix_versions_source_format_pair check (num_nulls(source_sample_format, source_bits) in (0, 2)),
  add constraint mix_versions_source_format_only_copy check (source_sample_format is null or playback_object_key is not null),
  -- Float is 32 or 64 bits (fl32/fl64); integer AIFF is 1 to 32 bits.
  add constraint mix_versions_source_format_bits check (
    source_sample_format is null
    or (source_sample_format = 'float' and source_bits in (32, 64))
    or (source_sample_format = 'int' and source_bits <= 32)),
  add constraint mix_versions_source_format_kind check (
    source_sample_format is null
    or playback_kind = case when source_sample_format = 'float' or source_bits > 24 then 'preview_24bit' else 'lossless' end);

comment on column public.mix_versions.source_sample_format is
  'An AIFF''s sample format, int or float, from its header at upload; null for other formats and for AIFFs saved before #227. ADR 0021, #227.';
comment on column public.mix_versions.source_bits is
  'An AIFF''s bit depth (float: 32 or 64), from its header at upload; null as for source_sample_format. ADR 0021, #227.';

-- ---------- A new AIFF must state its format ----------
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
  -- A new AIFF states its own format (#227), so the player can name it. Only on insert: older AIFFs have none.
  if new.playback_object_key is not null and new.source_sample_format is null then
    raise exception 'an AIFF version needs its sample format' using errcode = '23514';
  end if;
  update public.songs s set next_version_number = nxt + 1 where s.id = new.song_id;
  -- On top of the list (#248), under the same lock as reorder_versions.
  select coalesce(max(v.position), 0) + 1 into new.position from public.mix_versions v where v.song_id = new.song_id;
  return new;
end;
$$;
comment on function private.claim_version_number() is
  'Trigger function for mix_versions_claim_number: refuses non-members (42501), locks the song, refuses any number but songs.next_version_number (23505), refuses a playback copy key outside the version''s own folder, or an AIFF without its sample format (23514), bumps the counter and puts the upload on top (position). ADR 0016, #138, #248, ADR 0021, #305, #227. See docs/database.md.';
