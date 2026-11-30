-- The AIFF's own sample format (#227, ADR 0021): float or integer, and its bit depth, read from the AIFF's header by
-- the engineer's browser when it makes the FLAC playback copy (#305). The what's-playing tooltip and the studio's clip
-- note then say exactly what the studio uploaded ("32-bit float", "32-bit integer") instead of "above 24 bits".
-- Written once with the copy in finishUpload's insert, like the copy's other columns (no update grant).
--
-- * Set for every new AIFF version and null for every other format (all or none with the copy's key), and consistent
--   with playback_kind: lossless exactly when the AIFF is integer of 24 bits or less (pcm-format.ts `isPreview`).
-- * NOT VALID: AIFF versions saved before this migration (#305 shipped hours earlier) have no format and keep none; the
--   player falls back to "above 24 bits" for them. Every row written from now on is checked.

alter table public.mix_versions
  add column source_sample_format text
    constraint mix_versions_source_sample_format_check check (source_sample_format in ('int', 'float')),
  add column source_bits smallint
    constraint mix_versions_source_bits_check check (source_bits between 1 and 64);

alter table public.mix_versions
  add constraint mix_versions_source_format_with_copy check (
    num_nulls(source_sample_format, source_bits, playback_object_key) in (0, 3)) not valid,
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
