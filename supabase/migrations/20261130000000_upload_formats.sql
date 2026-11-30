-- #24: FLAC, AAC and M4A uploads (ADR 0003, ADR 0021). One canonical MIME type per accepted extension
-- (upload-rules.ts). audio/aiff is allowed now so #305 (AIFF uploads) needs no second widening.
-- audio/x-wav stays: rows from before the canonical type may hold it.
alter table public.mix_versions drop constraint mix_versions_mime_type_check;
alter table public.mix_versions add constraint mix_versions_mime_type_check
  check (mime_type in ('audio/wav', 'audio/x-wav', 'audio/mpeg', 'audio/flac', 'audio/aac', 'audio/mp4', 'audio/aiff'));
