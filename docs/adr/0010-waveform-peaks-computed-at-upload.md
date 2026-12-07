# 0010. Waveform peaks, loudness and duration computed in the browser at upload, stored on the mix version

- Status: Accepted (mastering stats amendment for #190 accepted 2026-12-04; file info amendment for #505 accepted 2026-12-04)
- Date: 2026-11-21
- Decided by: Ryan (accepted as drafted, 2026-11-21; loudness amendment decided at the Week 3 kickoff, 2026-11-22; mastering stats amendment accepted 2026-12-04; file info amendment accepted 2026-12-04)

## Context
Week 2 needs a waveform on the song page and on the client's listen page (#45), and Week 2 S5 pins
comments to timestamps on it (#46). Mixes are WAV, AIFF, FLAC, MP3, AAC or M4A up to **500 MB** (ADR 0003; FLAC, AAC and M4A from #24, AIFF from #305); a 24-bit stereo
48 kHz WAV of 300 MB is about 18 minutes. Clients often open the link on a phone.

A waveform needs two things: **peaks** (one loudness value per slice of the song) and the **duration**.
The #3 review of the old repos also asked us to store each mix's duration, so comment timestamps can be
validated against it and the player can show the length before audio loads.

wavesurfer.js (the plan's choice, used by the old repos) draws from given peaks + duration and plays
through an existing `<audio>` element. With both supplied, it doesn't fetch or decode the file at all
(checked in the v8.1 source: `load()` skips the fetch when peaks are passed), so playback keeps
streaming from the presigned GET URL with range requests, exactly as today.

## Decision
**The engineer's browser computes peaks and duration from the local file while it uploads, and
`finishUpload` stores them on the `mix_versions` row. Pages hand them to wavesurfer.js with the
existing signed `<audio>` URL. Nobody downloads or decodes the whole file to see a waveform.**

Details:
- **WAV:** walk the RIFF chunks to `fmt ` and `data` (PCM 8/16/24/32-bit integer, 32/64-bit float, and
  `WAVE_FORMAT_EXTENSIBLE` wrapping those), then scan the samples in 2 MB `File.slice()` chunks (4 MB before the loudness amendment), yielding between chunks. No
  `decodeAudioData`, constant memory. Duration comes from the header (data bytes ÷ byte rate), so
  it's exact. Spike (peaks only, 4 MB chunks): a 300 MB 24-bit stereo WAV took **2.1 s** in Chromium, each chunk ~30 ms
  (under the 50 ms "long task" line), so the tab stays responsive during the upload.
- **AIFF and AIFF-C** (#305): the same streamed scan, through the same chunk walker (`pcm-format.ts`): COMM and SSND
  instead of `fmt ` and `data`, big-endian samples (or `sowt` little-endian, `fl32`/`fl64` float). Compressed AIFF-C is
  refused on pick. The AIFF's **PCM is also hashed** (MD5, in FLAC's canonical layout) while its FLAC playback copy is
  encoded in a Worker, and compared with the copy's (ADR 0021). Like the peaks, that MD5 is the engineer's browser's
  word, saved as `mix_versions.pcm_md5`.
- **MP3, AAC, M4A and FLAC** (the last three from #24): `decodeAudioData` on the file, with the peak loop in slices that yield. Decoding holds the
  whole file as float32 PCM at 44.1 kHz (~21 MB per stereo minute, whatever the bitrate), so the cap is
  on the **decoded size**: the duration is first read from the MP3's metadata by an audio element (no
  decode), and files that would decode to over 300 MB (~14 min of stereo; the channel count is read from the FLAC,
  ADTS or M4A header, stereo if it doesn't say, so ~4.5 min of 5.1) get no waveform. A file cap per
  format is a backstop: 40 MB for MP3, AAC and M4A, 200 MB for FLAC (~14 min of 24/48 stereo FLAC is ~120–180 MB). A
  browser without the codec (Firefox on Linux without system AAC) fails the decode, and the mix gets no waveform. Duration from the decoded buffer. A 19.6 MB, 8 min MP3: longest main-thread
  pause ~145 ms. Server-side peaks (#63) would lift this limit.
- **Peaks format:** **2,000 values**, one channel (the louder of L/R in each slice), each 0–1,
  rounded to 3 decimals. Enough for a page up to ~1,000 px wide at 2× density; zooming is not in v1.
- **Schema (new migration):** `mix_versions.duration_ms int` (1 ms … 24 h) and
  `mix_versions.peaks real[]` (1–4,000 values, each between 0 and 1), both **nullable**, enforced by
  `CHECK` constraints. About 8 KB per version. Same RLS as the row: anyone who may read the mix version
  (members, active grantees) may read its waveform; only members write it, only at insert.
- **Server Action:** `finishUpload` takes an optional `waveform: { durationMs, peaks }`, validates type,
  range and length (untrusted input, as for every argument), rounds peaks to 3 decimals (so values too
  small for `real` can't fail the insert), and inserts them with the row. Invalid input is dropped.
- **Never blocks the upload:** "Finishing…" waits at most 10 s for the scan after the upload itself is
  done, then saves the mix without a waveform.
- **Missing peaks** (rows uploaded before this change, a WAV variant we can't parse such as ADPCM, an MP3
  over ~14 min, or a scan that didn't finish in time): the upload still succeeds with nulls, and the page shows the plain `<audio>` player
  as today. No "decode it in the browser" fallback, because that downloads the whole file first.
- **Player:** `wavesurfer.js` 8.1 (BSD-3), one shared Client Component used by both pages, created with
  `media: <the audio element>`, `peaks`, `duration`, click and drag to seek. The `<audio controls>` stays
  as the keyboard- and screen-reader-accessible control.

### Loudness (amendment, Week 3: #65 waveform, #91 loudness-matched playback)
Sample peaks make a limited master a flat block (#65), and switching versions needs every version at the
same loudness (#91). Spike #73 (`docs/spikes/2026-11-21-loudness-waveform/`) settled the measurement;
the rest was decided at the Week 3 kickoff.

- **Scanner:** the same pass that computes peaks also accumulates, per slice, the **K-weighted** mean
  square (ITU-R BS.1770, channel weights 1.0), plus **integrated loudness** (BS.1770 gating: 400 ms
  blocks every 100 ms, −70 LUFS absolute and −10 LU relative gates) and the **sample peak** of the whole
  version (max |sample| over all channels, before rounding). Our own ~40 lines, no dependency; K-weighting
  coefficients are derived per sample rate as libebur128 does. WAV chunks drop from 4 MB to **2 MB**, so no
  chunk passes ~50 ms (the spike measured 50–60 ms at 4 MB). No Web Worker yet. MP3s are measured from the
  decoded audio, within the same ~14 min cap.
- **Sample peak, not true peak** (replaced by the mastering stats amendment below, #190: true peak is now measured in
  the browser). True peak (4× oversampling) costs several times the scan and would need
  a Worker. The −1 dB ceiling below covers typical intersample overs. True peak comes with server-side
  analysis (#63, `ffmpeg ebur128`), in a new column, without changing this one.
- **Schema (new migration):** three nullable columns on `mix_versions`, `CHECK`-bounded like `peaks`,
  same RLS as the row (written only at insert):
  - `loudness real[]`: per-slice loudness in LUFS, rounded to 0.1, clamped to −70…+6 (−70 = silence), the
    same length as `peaks`.
  - `integrated_lufs real`: −70…+6, rounded to 0.1; null when the whole version is below the gate.
  - `sample_peak_dbfs real`: −120…+24 (float WAVs can exceed 0 dBFS), rounded to 0.1.
  `finishUpload`'s `waveform` argument gains `loudness`, `integratedLufs` and `samplePeakDbfs`, validated
  like `peaks` (type, range, `loudness.length === peaks.length`). Invalid values are dropped, never fail the upload.
- **Waveform display:** one pure function turns `loudness` into bar heights: energy average over ~400 ms
  of neighbouring slices, then a dB window from the track's 99th percentile down 8–24 dB (sized to its
  spread), mapped to 12–100 %, 0 for silence. Each mix is scaled to itself, and playback gain never changes
  the bars. With `loudness` null (older uploads), bars come from `peaks` as before. Same on the song page
  and `/listen`.
- **Loudness-matched playback:** gains are computed at read time from the stored numbers, never stored,
  because they change whenever a version is added:
  - Ceiling `C = −1 dB` (sample peak; −1 dBTP on true peak since the mastering stats amendment below), boost cap `B = +12 dB`, both **for boosts only** (#310): a version played at
    0 dB or lower can't clip from our gain. Each version's headroom is `h_v = min(max(0, C − P_v), B)`, where `L_v` is
    `integrated_lufs` and `P_v` is `sample_peak_dbfs`. Target `T = min(max over versions of L_v, min over versions of
    (L_v + h_v))`; gain `g_v = T − L_v`, rounded to 0.1 dB. So the **loudest version plays at 0 dB**, each quieter one
    is raised to meet it as far as its headroom allows, and only when one can't come all the way up are the louder
    ones lowered to meet it (`T` then sits between the versions' levels). No version is lowered unless it is louder
    than `T`, none is raised past its headroom, and none peaks over `C` because of a boost.
  - `matchGains` also returns the target, one line on what set it, and a plain-words reason per version ("Lowered to
    meet v1, which has only 0.7 dB of headroom."), so what the player says can't drift from the gains it applies.
  - Matching **applies only** when a song has 2 or more versions and every version has both numbers.
    Otherwise every version plays at its real level, and the engineer sees a note naming the unmeasured
    version. No backfill for now, and an upload always adds a new version (it never re-measures an old one), so a
    song with a pre-amendment version stays unmatched until a backfill exists (#166, `later`).
  - Where it applies, a toggle in the player, **on by default** for clients and engineers alike, shows the
    applied offset ("Match loudness −4.2 dB", or "real level" when off or not yet applied) and is remembered per browser (`localStorage`). Off = 0 dB gain.
    The offset is a button (#310) that opens a floating panel over the player (its height never changes): the target
    LUFS-I and what set it, each version's LUFS-I (BS.1770-4), sample peak (dBFS) and gain with its reason, and a
    footnote on the rule. **Clients see the same panel, numbers included**, so the review link now sends each version's
    `integrated_lufs` and `sample_peak_dbfs` (until #310 they got only the gain). The engineer also sees the picked
    version's LUFS and peak under its name. Songs where matching doesn't apply show no toggle.
  - Gain is applied with **Web Audio**: `MediaElementAudioSourceNode` → `GainNode` → destination, because
    `volume` can't exceed 1 and iOS ignores it. The player keeps one element per version heard (#159), so each has its
    own source node and the gain of its own version; a second GainNode before it carries the ~20 ms crossfade at a
    switch. Since #191 the graph is built on **every** song, matched or not (at 0 dB where matching doesn't
    apply), because the live meter reads its samples (below); until then only matched songs had it. The `AudioContext` starts or resumes on the first press in the player
    (waveform or native controls: autoplay rules need the gesture itself, and the `play` event can come too late on
    Safari). The element is routed into it only once it is running; until then it plays at its real level, and the
    toggle says "real level" rather than a gain it isn't applying. A context the browser suspends mid-song (iOS on
    lock or in the background) is resumed on `statechange` (at most once while the page is hidden, so it can't flip
    back and forth on a locked phone) and when the page is visible again; whether iOS keeps a
    routed song playing on the lock screen is checked on a device (#91). The browser can't unplug an element from Web Audio, so turning the toggle off sets
    the gain to 0 dB. Where `navigator.audioSession` exists (Safari), set its `type` to `"playback"` so the
    iPhone silent switch doesn't mute Web Audio.
  - The audio element gets `crossorigin="anonymous"` on **every** song, matched or not, so there's one playback
    path: Web Audio only receives a cross-origin file's samples when it was fetched with CORS (otherwise the
    graph outputs silence, with no error). See ADR 0003.

### Mastering stats (amendment, Sprint 11: #190, accepted 2026-12-04)
**Accepted by Ryan, 2026-12-04, with every recommendation below.** It replaces the "Sample peak, not true peak"
bullet and the match rule's ceiling above (each marked). #190 asks for a fuller
set of figures per version (Ryan's first priority: LUFS-I, true peak, sample peak, DR, PLR, PSR; he also asked to consider
LUFS-S), shown to engineers and clients alike (Ryan, 2026-12-04), every number labelled with the measure it is
(2026-11-29 note), each linking to the help page (#492). Mockups: `docs/specs/190-mastering-stats/`.

- **What is measured at upload, in the same browser scan** (no new pass over the file, no server):
  | Figure (label in the UI) | Stored as | How |
  |---|---|---|
  | Integrated (LUFS-I) | `integrated_lufs` (exists) | As above: BS.1770-4, gated. |
  | Short-term max (LUFS-S) | `short_term_max_lufs real`, −70…+6 | Loudest 3 s window: the mean of 30 consecutive 100 ms blocks the meter already keeps (EBU Tech 3341), every 100 ms, no gate. |
  | Loudness range (LRA) | `loudness_range_lu real`, 0…70 | EBU Tech 3342 on the same 3 s windows: absolute gate −70 LUFS, relative gate −20 LU, then the 95th minus the 10th percentile. |
  | True peak (dBTP) | `true_peak_dbtp real`, −120…+30 | BS.1770-4 Annex 2: each channel oversampled 4× with the Annex's 48-tap interpolating filter (4 phases of 12 taps) at every rate below 176.4 kHz, and not oversampled from 176.4 kHz up. One filter for every rate: at 88.2/96 kHz 4× is more than the Annex asks (it allows 2×), costs more only on rare hi-res files, and needs no second filter; the largest absolute value, and never below the sample peak (`max(oversampled, sample)`, so the CHECK below holds). |
  | Sample peak (dBFS) | `sample_peak_dbfs` (exists) | Unchanged. |
  | Dynamic range (DR) | `dr smallint`, −10…60 | The "TT DR" method of the DR meters engineers know (integer, written `DR8`): per channel, 3 s blocks of unweighted samples; each block's RMS (×√2, so a full-scale sine reads 0 dB) and peak; the loudest 20 % of blocks by RMS; DR = the second-highest block peak over **all** full blocks minus the RMS of the loudest 20 %, in dB; the channels' mean, rounded. The partial last block doesn't count. Clipped audio can go below 0 (a square wave reads about −3), hence the bound. Null with fewer than 2 full blocks (under 6 s). Not K-weighted, not oversampled. |
  - Each is rounded to 0.1 (DR to a whole number). `short_term_max_lufs` and `loudness_range_lu` are null for a version under 3 s,
    and `dr` under 6 s (each shown "Too short"); all three are null when silent ("Silent"); `true_peak_dbtp` is −120 for silence, like the sample peak.
  - **Worked out when read, never stored:** PLR (peak to loudness) = true peak − LUFS-I; PSR (peak to short-term) =
    true peak − LUFS-S max. They change if either input does, so they live in one pure function beside `matchGains`.
  - **DR's definition is a choice** (#190 asked for one): TT DR because it is the number engineers and mastering forums
    already quote; crest factor (peak − RMS over the whole file) is one line but no meter shows it that way, and LRA
    already covers loudness spread. The label says `DR` and the help page names the method.
  - **Not now:** momentary max (the live meter, #191, shows momentary), file info (sample rate, bit depth, channels,
    format; second priority on #190): its own story, #505, since `source_sample_format`, `source_bits` and
    `mime_type` already cover most of it.
- **Cost of true peak in the browser.** *(As built: true peak and DR add ~20–30 ms to a 2 MB chunk of 24-bit stereo, so the
  scan stays on the main thread; decoded files yield every 2^17 frames instead of 2^19. The Annex table's worst-case
  gain is ~2.02, so a stretch is skipped only when nothing it reads is within ~6 dB of the best so far.)* Oversampling is ~48 multiply-adds per sample per channel, several times the
  K-weighting. The scanner skips a stretch exactly (no approximation) when `max|x|` over the stretch **plus the 11 samples either
  side** (the filter's reach) times the filter's worst-case gain, the **largest Σ|h| over its 4 phases** (not its DC
  gain), can't beat the true peak found so far, which leaves most of a song unoversampled. The build measures the 300 MB WAV
  from the original spike: if any 2 MB chunk passes ~50 ms, the scan moves into a Web Worker (the playback copy's
  Worker, ADR 0021, is the pattern; decoded MP3/AAC/M4A/FLAC channels are transferred to it). That move is a build detail,
  not a new decision. $0: no server, no new service.
- **Schema (one new migration):** the four columns above on `versions`, nullable, `CHECK`-bounded, each with a
  `comment on` naming its measure and standard. Plus `true_peak_dbtp is null or (sample_peak_dbfs is not null and
  true_peak_dbtp >= sample_peak_dbfs)`, and the other three need `sample_peak_dbfs` (same scan). Written only at insert,
  like the others: no update grant, so a member can't rewrite them later. Same RLS as the row. `finishUpload`'s
  `waveform` argument gains `shortTermMaxLufs`, `loudnessRangeLu`, `truePeakDbtp` and `dr`, each validated (type, range)
  and dropped when invalid, never failing the upload. Validation also applies the cross-column rules, so a payload the
  CHECKs would refuse never reaches the insert: when the sample peak is dropped (today `checkWaveform` drops it with an
  invalid LUFS-I), all four new fields are dropped too, and a true peak below the sample peak is dropped alone. Unit
  tests in `apps/web/unit/` cover both cases, beside the pgTAP tests of the CHECKs. `npm run db:types` after.
- **Who sees them: everyone who can play the version.** Studio and clients get the same Stats panel with the same labels
  (Ryan, 2026-12-04); the client's review page adds the four columns to its explicit select. Nothing new leaves the
  studio: the figures describe audio the client already streams and can download. E2E: an anonymous review-link session
  sees the stats, and the review page's version payload has exactly the listed fields.
- **The live meter (#191): clients see it too.** It reads the audio the client's own browser is already playing, so it
  exposes nothing, and showing the stats but not the meter would be an odd split in the same card (#226 B: meter bridge
  beside the waveform for everyone). It meters the version as uploaded, before the match gain, so its peak agrees with
  the Stats panel. How it's built (AnalyserNode or AudioWorklet, ballistics) is #191's own call.
  **As built (#191):** each element's source also feeds a send, and only the audible element's send is connected to one
  bus (so a stereo element heard earlier can't make a mono one read as two channels), read by an `AudioWorklet` that only copies blocks of 1,024 frames to the page; the maths runs on the page
  (`meter-rules.ts`, the #190 true-peak filter and K-weighting) and the bars move without React re-renders. The worklet
  is loaded from source text (a Blob URL) so no bundler setting is needed. Bars: true peak per channel, instant rise,
  20 dB fall in 1.5 s, a 1.5 s peak hold, red over when it would read above 0.0 dBTP (as the Stats panel), cleared on
  the next play. Readouts: the highest true peak of the last 1.5 s (below the bars' −48 floor too), short-term (3 s) and momentary (400 ms) LUFS, ungated, 10 times a second.
- **Help links (#492):** each label in the Stats panel links to its entry (`/help/stats#true-peak`, …) and the panel's
  foot links the page; they open in a new tab so playback isn't cut. The page is #492's, and so are the links: until it
  ships the labels are plain text (Ryan, 2026-12-04, at the build), so no client meets a page that isn't there.
  *(As built, #492: the page is public at `/help/stats`; each Stats panel row, the FILE group's included, links
  `/help/stats#<row key>`, and the page also explains the live meter's readouts and the states with no figure. Its words
  live in `lib/stats-help.ts`, unit-tested against the panel's own rows so a label can't drift.)*
- **Loudness match switches to true peak** (Ryan, 2026-12-01, #310): the ceiling becomes `C = −1 dBTP`, with
  `P_v = true_peak_dbtp`; the panel's PEAK column becomes TRUE PEAK and its footnote names true peak. Everything else in
  the rule is unchanged.
- **Versions uploaded before this amendment** have no true peak (or the other three). Decided (option A): **no
  backfill now**, because production holds only test data and is wiped before the private beta; in the match rule such a
  version's **sample peak stands in** for its true peak, marked in the panel ("* sample peak, dBFS"), so matching keeps
  working on existing tracks; its Stats panel says "Not measured" on the new rows. The backfill stays #166 (later).
  Not chosen: option B, no stand-in, such a version counts as unmeasured and matching turns off for its track (today's note).
  Not chosen: option C, backfill in this story (the engineer's browser re-reads the original from R2 and a definer function fills
  null columns once): a second write path and roughly a second PR.
- **Tests:** the pure parts in `src/lib/loudness-rules.ts` with unit tests on generated signals (a sine whose peak falls
  between samples for true peak; EBU Tech 3341/3342 test-signal shapes for LUFS-S and LRA; an intersample peak that straddles a 2 MB chunk and a skipped stretch, so the skip bound is proved exact; DR on a sine and a
  square), pgTAP for the new constraints and the absent update grant, E2E as above.

### File info (amendment, Sprint 11: #505, accepted 2026-12-04)
**Accepted by Ryan, 2026-12-04, with every recommendation below** (shown in a FILE group at the top of the Stats panel, mockup A). #505 shows each version's format, sample rate, bit depth (or bit rate) and channels in the
Stats panel, so engineers and clients can check they got the right export. Mockups and the options:
`docs/specs/505-file-info/`.

- **Read from the file's header in the engineer's browser at upload**, beside the scan (no server, $0). The scan
  can't supply it: FLAC, MP3, AAC and M4A are decoded at 44.1 kHz, so the file's own rate must come from its header.
  A pure reader in `src/lib/file-info.ts` (beside `audio-content.ts`'s `headerChannels`), with unit tests on byte buffers:
  | Format | Sample rate, channels | Depth / rate |
  |---|---|---|
  | WAV | `fmt ` chunk (as `readWavFormat`) | bits, int or float (`WAVE_FORMAT_EXTENSIBLE` too: its valid bits, e.g. 24 in 32-bit slots) |
  | AIFF | `COMM` (as `readAiffFormat`) | bits, int or float (as today) |
  | FLAC | `STREAMINFO`: 20 bits of rate, 3 of channels − 1 | 5 bits of bits per sample − 1; always int |
  | MP3 | the first frame header after any ID3v2 tag: rate from version and index, mono or not from the channel mode | bit rate (below) |
  | AAC (ADTS) | the first frame: sampling-frequency index, channel configuration | bit rate (below) |
  | M4A | the sound sample entry (rate 16.16, channel count, as `headerChannels`) | bit rate (below) |
  An RF64/BW64 WAV, or a header we can't read, stores nulls ("Not measured"). HE-AAC's sample entry can state the core
  rate (half the output rate); the reader checks the AudioSpecificConfig in `esds` for SBR and, where it can't tell,
  stores null rather than a wrong rate. HE-AAC v2 codes a mono core and plays in stereo, so a mono AAC that may be
  HE-AAC stores no channel count (type 29 stores 2; in an M4A whose config can't tell, the sample entry's count is used unless it is 1).
- **Bit rate (MP3, AAC, M4A):** the audio's bytes × 8 over the duration, rounded to whole kbps: the file minus its
  ID3v2 (front) and ID3v1/APE (end) tags for MP3 and AAC, the `mdat` box for M4A. VBR reads true, and artwork doesn't
  inflate it. Labelled "average". Null when the duration is null (no scan).
- **Schema (one migration), option "widen" (recommended):** `source_sample_format` and `source_bits` describe every
  WAV, AIFF and FLAC upload, not only the AIFF with a copy: the "only with a copy" and copy-kind CHECKs apply only where
  `playback_object_key` is set, and `claim_version_number`'s "an AIFF needs its sample format" rule stays. New nullable
  columns: `sample_rate integer` (8000…768000), `channels smallint` (1…32), `bit_rate_kbps smallint` (8…3200, only for
  `audio/mpeg`, `audio/aac`, `audio/mp4`; `source_*` only for the lossless types). Insert-only like the stats (no update
  grant), validated in `finishUpload` and dropped when invalid, never failing the upload. `comment on` each; pgTAP for
  the CHECKs; `docs/database.md` and `database_rules.test.sql` for the changed trigger rules if any; `db:types`.
  Not recommended: four new columns beside `source_*`, which would leave an AIFF's depth in two places.
- **Format** comes from `mime_type` (every version has it): WAV, AIFF, FLAC, MP3, AAC, "M4A (AAC)".
- **Who sees it:** everyone who can play the version, in the same Stats panel (as #190); the review page's explicit
  select gains the new columns. A file's format says nothing a client can't learn by downloading it.
- **Older versions:** no backfill (as #190's option A); their rows say "Not measured", with the panel's existing note.
  When only the rate or channels is missing (an AIFF from before #505, or a header that doesn't say), a note says
  either may be why.

## Alternatives considered
- **Decode in the browser on every view** (cut-list fallback in #9): the viewer downloads all 300 MB
  before the waveform appears, and decoded 18 min stereo float audio is ~400 MB of RAM, enough to kill a
  phone tab. Fine for 5 MB MP3s, wrong for the files engineers actually send.
- **Compute on a server** (Vercel function, or a queue worker after upload): a function would have to
  download up to 500 MB and ship an audio decoder within its time and memory limits, and a worker is the
  upload "post-processor" the old repos built and never finished (lessons #3). More moving parts, for
  the same numbers the engineer's browser can produce in 2 s from a file it already has.
- **Peaks as a JSON object in R2 next to the audio:** another key, another signed URL and fetch per
  view, and it can drift from the DB row. In Postgres it's one column, covered by the existing RLS and
  written atomically with the row.

## Consequences
- The waveform appears with the page; audio still streams on demand. Works the same on the share page.
- Peaks and duration are **supplied by the engineer's browser**, so a member could store wrong values.
  That only misdraws their own studio's song; the DB constraints bound the size and range. Comment
  timestamps (#46) are validated against `duration_ms`, **which can be null**: #46 must handle that
  explicitly (e.g. no upper bound check, or fall back to the audio element's duration), never via a CHECK
  like `ts <= duration_ms`, which passes when the duration is null.
- Existing dev/test uploads have no waveform until re-uploaded (no backfill: nothing in production yet).
- Week 3 versions reuse the same upload step, so every new version gets peaks for free.
- Ryan's preference was server-side peaks; this ADR is the Week 2 step. **#63** (later, needs an ADR)
  tracks an async server job that measures every format with no size or length limit.
- Loudness adds ~24 bytes plus ~8 KB per version, and about 1 s to a 300 MB scan on a desktop CPU (spike #73).
  Uploads from before the amendment draw from peaks and turn matching off for their song until backfilled (#166).
- Values are supplied by the engineer's browser, like peaks: a wrong value only mis-levels or misdraws that
  studio's own song, within the CHECK bounds.
- **All playback** now depends on R2 answering CORS for the page's origin (as uploads already do): a missing origin
  makes the audio fail to load on every song (the existing error path), so adding a production domain must update
  the bucket CORS (ADR 0003, #16).
- Later, if needed: a Web Worker for the scan (only if the ~2 MB chunks prove janky on slow laptops),
  more peak resolution for zoom, and RF64 for WAVs over 4 GB (above our 500 MB limit anyway).

## Changelog
| Date | Change | Why |
|---|---|---|
| 2026-11-21 | Created (Proposed). | #45 asks for an ADR before building the waveform. |
| 2026-11-21 | Accepted by Ryan as drafted. | — |
| 2026-11-21 | Body updated to what shipped: RIFF chunk walk, 8-bit and 64-bit float WAV, `waveform` argument shape, peak rounding, MP3 cap 20 MB with yielding, 10 s scan grace, null-duration note for #46. | Bot review of PR #60 (MP3 decode could freeze/crash the tab; 1e-50 failed the insert; ADR drifted from code). |
| 2026-11-21 | MP3 cap changed from 20 MB file size to 300 MB estimated decoded size (~14 min), from the metadata duration. Later issue #63 for server-side peaks. | Bot re-review of PR #60: a size cap doesn't bound decoded memory (a 20 MB 128 kbps stereo MP3 decodes to ~460 MB). Ryan chose this fix for now. |
| 2026-11-22 | Loudness amendment: per-slice K-weighted `loudness`, `integrated_lufs` and `sample_peak_dbfs` measured in the scanner (2 MB chunks); loudness-based bars; loudness-matched playback via Web Audio with a −1 dB ceiling, +12 dB cap built into the target, `crossorigin` on every song, toggle on by default, only for songs with 2+ measured versions. Decided by Ryan at the Week 3 kickoff (PR #112). | #65 (flat waveform on loud masters), #91 (fair A/B between versions); spike #73. Ryan decided no playback spike was needed. Bot review of PR #112: the cap broke matching, and the `crossorigin` scope was unclear. |
| 2026-11-22 | #91 build: the `AudioContext` starts on a press in the player (not the `play` event), and the element is routed only once the context runs (PR #164). | Bot review of PR #164: Safari may not count `play` as a gesture, and routing into a suspended context plays silence. |
| 2026-11-23 | Unmeasured versions: corrected "re-uploading measures it" (an upload adds a new version); the rule stays, backfill is #166 (PR #164). | Bot review of PR #164; RG kept the rule and asked for a backfill issue (2026-11-22). |
| 2026-11-23 | Toggle label as built ("Match loudness −4.2 dB" / "real level"); a suspended context is resumed mid-song (PR #164). | Bot review of PR #164: the ADR's example label differed from mockup A; iOS may suspend Web Audio on lock. |
| 2026-11-23 | The `statechange` resume happens at most once while the page is hidden; a new hidden period gets one again (PR #164). | Bot review of PR #164: avoid flipping the context back and forth on a locked phone (accepted trade-off: after a second suspension on the lock screen the song stays silent until the page is visible). |
| 2026-11-29 | Seamless switching: one element per version heard, each with its own source node and gain, plus a fade node for the switch's crossfade (PR #309). | #159: switching versions without a gap needs the next version on its own element; an element can only be connected to Web Audio once. |
| 2026-11-30 | AIFF is scanned like WAV (shared IFF chunk walker, big-endian samples), and its PCM MD5 is computed for the playback copy's checks (#305). | ADR 0021 said this ADR would cover the scanner hashing AIFF PCM. The MD5 runs in the copy's Worker, beside the encoder, so the file is read once for both. PR (this one) |
| 2026-11-30 | FLAC, AAC and M4A are measured like MP3 (`decodeAudioData`), with a 200 MB file cap for FLAC (40 MB for the others) under the same 300 MB decoded cap, which now counts the channels in the file's header (#24, PR #316). | The 40 MB MP3 cap would skip almost every FLAC; a streaming WASM FLAC decoder is more code and a dependency for the same 14-minute limit. |
| 2026-11-30 | Loudness match rule (#310): the ceiling and cap apply to boosts only; the loudest version stays at 0 dB, quieter ones are raised within their headroom, and louder ones are lowered only when a quieter one can't come up. `matchGains` returns the target and a reason per version, shown in a panel that clients see too (with LUFS-I and sample peak). Decided by Ryan 2026-11-29, mockup A (PR #312). | On a preview with two versions, matching turned both down: the old shared target kept every version under −1 dBFS, including the ones being lowered, so masters peaking near 0 dBFS were always cut, and nothing said why. PR (this one) |
| 2026-12-04 | Proposed: mastering stats (#190). Measured at upload in the same scan: LUFS-S max, LRA (EBU Tech 3342), true peak (BS.1770-4 Annex 2, 4× oversampling) and DR (TT method), four nullable insert-only columns; PLR and PSR worked out when read; studio and clients see the same Stats panel and the #191 meter; the match ceiling becomes −1 dBTP; older versions: sample peak stands in, no backfill (options for Ryan). | #190 (Ryan's first-priority set, 2026-11-25), clients see the stats (2026-12-04), match on true peak (2026-12-01). PR (this one). |
| 2026-12-04 | Proposed amendment tightened: DR bound −10…60, its blocks and "Too short" under 6 s spelled out; validation applies the cross-column CHECK rules; the true-peak skip bound stated exactly (±11 samples, largest per-phase Σ\|h\|); one 4× filter below 176.4 kHz. | Claude review of PR #504 (3 lows), fixed at Ryan's OK. |
| 2026-12-04 | Mastering stats amendment ACCEPTED by Ryan with every recommendation: the eight figures (file info its own story), TT DR, older versions option A (no backfill, sample peak stands in), clients see the #191 meter, a help link on each label, "Over 0" only above 0.0 dBTP. | Ryan's review of PR #504. |
| 2026-12-04 | Built (#190): as accepted, plus: help links wait for #492 (labels plain until then, RG); the scan stays on the main thread (~20–30 ms per 2 MB chunk for true peak and DR); a silent channel is left out of DR's mean; a version under 400 ms says "Too short" for LUFS-I, not "Silent". | Build of #190. PR (this one). |
| 2026-12-04 | Live meter built (#191): the Web Audio graph is now built on every song (0 dB where matching doesn't apply), since the meter taps it; an `AudioWorklet` copies the audible element's samples (before the match gain) to the page, which runs the #190 true-peak filter and K-weighting; ballistics as in the #191 Design section. | Build of #191: the meter needs the samples on singles too, and an `AnalyserNode` can't promise every sample for exact true peak and loudness windows. PR (this one). |
| 2026-12-04 | Proposed: file info (#505). Format, sample rate, bit depth or average bit rate, and channels read from the header in the browser at upload; `source_*` widened to every lossless upload, plus `sample_rate`, `channels`, `bit_rate_kbps`; shown in the Stats panel to everyone; no backfill. | #505 pulled into Sprint 11 at Ryan's ask (2026-12-04). PR (this one). |
| 2026-12-04 | File info amendment ACCEPTED by Ryan: mockup A (FILE group in the Stats panel), storage "widen", average bit rate for lossy files. | Ryan's picks on PR #512. |
| 2026-12-04 | Built (#505): as accepted. The reader is `file-info.ts` (pure apart from its reader); the rules and wording `file-info-rules.ts`. A float WAV now stores its format too (no copy needed). AAC with a core rate of 24 kHz or below and no explicit SBR (any ADTS file, implicit SBR in M4A, an M4A without a readable `esds`) stores no rate, since it may be HE-AAC at twice that (Claude review, medium). When the loudness scan can't read a file, the panel still shows the FILE group, and its message says "Loudness not measured". A mono AAC that may be HE-AAC v2 stores no channel count, and a missing rate or channel count gets its own note (Claude review, lows, Ryan OK). | Build of #505. PR #512. |
| 2026-12-07 | Help links built (#492): `/help/stats` (public), every Stats panel label links its entry, the foot links the page, new tab. | Build of #492, PR #569. |
