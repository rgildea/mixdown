-- File info per version (#505, ADR 0010 "File info", accepted 2026-12-04): the file's sample rate, channels, and bit
-- depth (WAV, AIFF, FLAC) or average bit rate (MP3, AAC, M4A), read from its header by the engineer's browser at upload.
-- The Stats panel shows them to everyone who can play the version. Same RLS as the row; still no UPDATE grant on any of
-- them (only `name`, #131), so they're written once, at insert, by a member. Versions uploaded before this keep nulls:
-- no backfill (as #190's option A).
--
-- `source_sample_format` / `source_bits` (#227) widen from "an AIFF with its playback copy" to every lossless upload,
-- so one place holds a file's depth. An AIFF's copy still needs them (claim_version_number, unchanged), and the
-- copy-kind rule still holds wherever there's a copy.
--
-- No trigger or function: constraints and comments only. NaN can't reach an integer column.

alter table public.versions
  drop constraint versions_source_format_only_copy,
  drop constraint versions_source_format_kind;

alter table public.versions
  add constraint versions_source_format_lossless check (
    source_sample_format is null or mime_type in ('audio/wav', 'audio/aiff', 'audio/flac')),
  add constraint versions_source_format_kind check (
    source_sample_format is null
    or playback_object_key is null
    or playback_kind = case when source_sample_format = 'float' or source_bits > 24 then 'preview_24bit' else 'lossless' end),
  add column sample_rate integer
    constraint versions_sample_rate_range check (sample_rate between 8000 and 768000),
  add column channels smallint
    constraint versions_channels_range check (channels between 1 and 32),
  add column bit_rate_kbps smallint
    constraint versions_bit_rate_kbps_range check (bit_rate_kbps between 8 and 3200),
  add constraint versions_bit_rate_lossy check (
    bit_rate_kbps is null or mime_type in ('audio/mpeg', 'audio/aac', 'audio/mp4'));

comment on column public.versions.source_sample_format is
  'The file''s sample format, int or float, from its header at upload, for WAV, AIFF and FLAC (#505; AIFF since #227). Null for MP3/AAC/M4A, a header the browser couldn''t read, and versions uploaded before #505. ADR 0010, ADR 0021.';
comment on column public.versions.source_bits is
  'The file''s bit depth (float: 32 or 64), from its header at upload; set and null exactly as source_sample_format. ADR 0010, ADR 0021, #227, #505.';
comment on column public.versions.sample_rate is
  'The file''s own sample rate in Hz, from its header at upload (not the 44.1 kHz the scan decodes at). Null: header not read, or uploaded before #505. ADR 0010, #505.';
comment on column public.versions.channels is
  'The file''s channel count, from its header at upload. Null: header not read, or uploaded before #505. ADR 0010, #505.';
comment on column public.versions.bit_rate_kbps is
  'MP3, AAC and M4A only: the average bit rate in kbps, the audio''s bytes (tags and artwork left out) over its length, worked out in the browser at upload. Null: not measured, or uploaded before #505. ADR 0010, #505.';
