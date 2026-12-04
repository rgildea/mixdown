-- Mastering stats per version (#190, ADR 0010 "Mastering stats", accepted 2026-12-04): four figures measured in the
-- engineer's browser at upload, in the same scan as the peaks, loudness and sample peak. PLR and PSR are worked out
-- when read, never stored. Same RLS as the row (members and live grantees read it); still no UPDATE grant on any of
-- them (only `name`, #131), so they're written once, at insert, by a member. Versions uploaded before this keep nulls:
-- no backfill (option A; #166 stays later).
--
-- No trigger or function: constraints and comments only. NaN is refused by every range CHECK, because NaN sorts above
-- every number in Postgres.

alter table public.versions
  add column short_term_max_lufs real
    constraint versions_short_term_max_lufs_range check (short_term_max_lufs between -70 and 6),
  add column loudness_range_lu real
    constraint versions_loudness_range_lu_range check (loudness_range_lu between 0 and 70),
  add column true_peak_dbtp real
    constraint versions_true_peak_dbtp_range check (true_peak_dbtp between -120 and 30),
  add column dr smallint
    -- Clipped audio reads below 0 (a square wave about −3).
    constraint versions_dr_range check (dr between -10 and 60),
  -- All four come from the same scan as the sample peak, so none is stored without it, and true peak is never below it
  -- (the scanner keeps max(oversampled, sample)).
  add constraint versions_mastering_stats_need_peak check (
    (short_term_max_lufs is null and loudness_range_lu is null and true_peak_dbtp is null and dr is null)
    or sample_peak_dbfs is not null
  ),
  add constraint versions_true_peak_at_least_sample_peak check (
    true_peak_dbtp is null or true_peak_dbtp >= sample_peak_dbfs
  );

comment on column public.versions.short_term_max_lufs is
  'Short-term loudness max, LUFS-S (EBU Tech 3341: loudest 3 s window, every 100 ms, ungated), measured in the browser at upload (ADR 0010, #190). Null: under 3 s, silent, or uploaded before #190.';
comment on column public.versions.loudness_range_lu is
  'Loudness range, LRA in LU (EBU Tech 3342: 3 s windows gated at −70 LUFS and −20 LU, 95th minus 10th percentile), measured in the browser at upload (ADR 0010, #190). Null: under 3 s, silent, or uploaded before #190.';
comment on column public.versions.true_peak_dbtp is
  'True peak, dBTP (ITU-R BS.1770-4 Annex 2: 4× oversampling below 176.4 kHz), never below the sample peak; −120 when silent. Measured in the browser at upload (ADR 0010, #190). Null: uploaded before #190 (the loudness match then uses the sample peak).';
comment on column public.versions.dr is
  'Dynamic range by the TT DR method (written DR8): per channel, second-highest 3 s block peak over the RMS×√2 of the loudest 20 % of blocks, channels averaged, rounded. Measured in the browser at upload (ADR 0010, #190). Null: under 6 s, silent, or uploaded before #190.';
