-- The 500 MB upload cap (ADR 0003) is held by the database too (#781), as docs/database.md already said it was.
-- Until now only the signed PUT and upload-rules.ts held it: a member inserting a versions row through the table grant
-- could claim up to 2 GB (reserve_storage's per-item backstop, shared with extra delivery files) for a file no PUT
-- could have stored. The bounds are upload-rules.ts's MAX_UPLOAD_BYTES and MAX_COPY_BYTES; the parity probes
-- (apps/web/parity/limits.spec.ts) fail if either side changes alone.
-- * versions.size_bytes: 1 byte to 500 MiB (524288000).
-- * versions.playback_size_bytes (an AIFF's FLAC copy, #305): 1 byte to 500 MiB + 1% + 1 MiB (530579456), since
--   incompressible audio makes the copy slightly larger than the AIFF's PCM.
-- Every row the app stored passed both caps at its PUT, so the checks apply to the rows already there.

alter table public.versions drop constraint versions_size_bytes_check;
alter table public.versions add constraint versions_size_bytes_check
  check (size_bytes > 0 and size_bytes <= 524288000);
comment on constraint versions_size_bytes_check on public.versions is
  'The upload cap (ADR 0003, #781): upload-rules.ts MAX_UPLOAD_BYTES.';

alter table public.versions drop constraint versions_playback_size_check;
alter table public.versions add constraint versions_playback_size_check
  check (playback_size_bytes > 0 and playback_size_bytes <= 530579456);
comment on constraint versions_playback_size_check on public.versions is
  'The AIFF playback copy cap (ADR 0021, #305, #781): upload-rules.ts MAX_COPY_BYTES.';
