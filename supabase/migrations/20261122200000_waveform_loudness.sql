-- Per-slice loudness for the waveform (ADR 0010 loudness amendment, issue #65).
-- K-weighted loudness (ITU-R BS.1770) in LUFS for each waveform slice, measured in the engineer's browser at
-- upload in the same pass as `peaks`. The page draws bars from it on a dB scale relative to the mix, so a
-- limited master isn't a flat block. Nullable: older uploads (and MP3s we can't decode) draw from `peaks`.
-- Same RLS as the row; still no UPDATE grant on it, so it is written once, at insert, by a member.
-- (integrated_lufs and sample_peak_dbfs from the same amendment come with #114.)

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

comment on column public.mix_versions.loudness is 'Per-slice K-weighted loudness in LUFS (−70…+6, same slices as peaks), measured in the browser at upload (ADR 0010, #65).';
