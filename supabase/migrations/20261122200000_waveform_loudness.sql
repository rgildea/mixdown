-- Loudness per mix version (ADR 0010 loudness amendment): per-slice loudness for the waveform (#65), and the
-- version's integrated loudness and sample peak (#114, for loudness-matched playback #91).
-- K-weighted loudness (ITU-R BS.1770) in LUFS for each waveform slice, measured in the engineer's browser at
-- upload in the same pass as `peaks`. The page draws bars from it on a dB scale relative to the mix, so a
-- limited master isn't a flat block. Nullable: older uploads (and MP3s we can't decode) draw from `peaks`.
-- Same RLS as the row; still no UPDATE grant on it, so it is written once, at insert, by a member.

alter table public.mix_versions
  add column loudness real[]
    -- One flat list, −70…+6 LUFS (−70 = silence), no nulls, one value per peak. NaN sorts above every
    -- number in Postgres, so `<= 6` rejects it; `array_position(…, null)` catches null elements, which
    -- `all (…)` alone would let through. Needs peaks: the bars and the fallback share their slices.
    -- `loudness is null or (…)`: without it, `peaks is not null` makes the check FALSE (not null) for rows with
    -- neither, and every upload without a waveform would fail.
    constraint mix_versions_loudness_shape check (
      loudness is null or (
        array_ndims(loudness) = 1
        and peaks is not null
        and cardinality(loudness) = cardinality(peaks)
        and array_position(loudness, null) is null
        and -70 <= all (loudness)
        and 6 >= all (loudness)
      )
    );

-- Whole-version numbers (#114). Integrated loudness is BS.1770 gated, null when nothing passes the −70 LUFS
-- gate (silence). Sample peak is max |sample| over all channels; float WAVs can exceed 0 dBFS. NaN is
-- rejected because it sorts above every number in Postgres.
alter table public.mix_versions
  add column integrated_lufs real
    constraint mix_versions_integrated_lufs_range check (integrated_lufs between -70 and 6),
  add column sample_peak_dbfs real
    constraint mix_versions_sample_peak_dbfs_range check (sample_peak_dbfs between -120 and 24),
  -- The pair is stored together: an integrated value without its peak can't be used for matching (#91).
  add constraint mix_versions_integrated_lufs_needs_peak check (integrated_lufs is null or sample_peak_dbfs is not null);

comment on column public.mix_versions.loudness is 'Per-slice K-weighted loudness in LUFS (−70…+6, same slices as peaks), measured in the browser at upload (ADR 0010, #65).';
comment on column public.mix_versions.integrated_lufs is 'Integrated loudness (ITU-R BS.1770, LUFS) of the version, measured in the browser at upload (ADR 0010, #114). Null: silent or not measured.';
comment on column public.mix_versions.sample_peak_dbfs is 'Sample peak (dBFS, not true peak) of the version, measured in the browser at upload (ADR 0010, #114).';
