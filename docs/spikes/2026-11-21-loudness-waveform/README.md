# Spike: waveform bars from RMS or short-term loudness instead of sample peaks (#73, for #65)

Date: 2026-11-21 · Prototype in this folder · No production code or schema changed.

## Question
On a loud, limited master our waveform is a solid block (#65): `scan-audio.ts` stores the **sample peak**
per slice, and a limiter puts a peak near 0 dBFS in almost every slice. What should each bar measure,
and how should it be scaled, so the song's sections show the way a listener hears them? Can we compute
it where we compute peaks today (the engineer's browser at upload, ADR 0010)?

## Answer (short)
- **Measure:** per-slice **K-weighted loudness** (ITU-R BS.1770, the measure behind LUFS), shown as
  **momentary** loudness (a 400 ms window). Plain RMS is almost as good; K-weighting costs two extra
  filters per sample and matches what people hear (deep sub-bass counts less, presence range counts more).
- **Scale:** dB, relative to the track: its own 99th percentile is full height, and a window below that,
  sized to the track's spread but kept between **8 and 24 dB**, maps to 12–100 %. A squashed master gets a narrow
  window (sections show), a dynamic mix a wide one, and a quiet steady track isn't stretched into noise.
- **Where:** in the existing upload scanner. It's ~40 lines we own (two biquads + sums), no dependency.
  On a 300 MB, 18 min, 24-bit WAV in Chromium it takes **2.5 s instead of 1.5 s**.
- **Store** the raw per-slice loudness (not bar heights) in a new nullable column, so the window and
  scaling stay display-time choices we can tune without rescanning. That's an **ADR 0010 amendment** (below).
- **Not proven yet on real music.** The network here blocks music downloads, so every render below is
  from synthetic test songs. Before building, run `render.mjs` on RG's file (one command, see "Try it").

## What the options look like
Rendered by `render.mjs` from a synthetic song (`make-test-master.py`), limited +16 dB to −8.7 LUFS,
LRA 7.5 LU (a typical loud master). Row A reproduces #65: every bar at full height after the intro.
Dashed lines are the song's sections.

![Eight renders of the same loud master](render-loud-master.svg)

- **A, B (sample peaks):** flat. B (#65 option 1, stretch the stored peaks) can't help: once the intro is
  over, the peaks have almost no spread left to stretch.
- **C (RMS, linear):** sections appear, but small: a linear scale wastes most of the height.
- **D (loudness, fixed 20 LU window):** better, but a 20 LU window is too wide for a master whose
  sections differ by 3–8 LU.
- **E/F (RMS or momentary loudness, adaptive window):** intro, breakdown and outro clearly drop; the build
  swells into the chorus. This is the recommendation (F). E and F look alike here; they differ on
  bass-heavy material, which this synthetic song doesn't have.
- **G (short-term, 3 s):** smoother, but it smears anything shorter than 3 s (a drop, a stop), and comments
  are pinned to exact moments. Fine for an overview, worse for finding a spot.
- **H (F as bars, sample peak as an outline):** the DAW style (#65 option 4). Shows both "how loud it feels"
  and "where it clips". A design question for later, not needed to fix #65.

Verse and chorus come out close in this song because the limiter squashed them to similar loudness,
which is what limiting does. In real music the chorus is usually denser and brighter, so the K-weighted
difference tends to be larger; to confirm on RG's file.

**Quiet, sparse material** (#65's "don't stretch noise" check): a soft solo piece at −38 LUFS with a 6 s
pause of room noise at −60 dBFS. With the adaptive window (F) the notes draw as notes and the pause
stays at the floor; peak contrast stretch (B) instead turns each pluck into a spike.

![Eight renders of a quiet sparse piece](render-sparse-solo.svg)

One consequence to accept: every mix is scaled to itself, so a −38 LUFS piece fills the same height as a
−8 LUFS master. That's what Mixup.media's player does too (#65 screenshot), and it's what people want for
finding a spot. Absolute level belongs in a number (integrated LUFS), not the bar heights. Showing that
number is a separate idea, not part of this spike.

## The measures, briefly
| Measure | What it is | Loud master | Cost per sample |
|---|---|---|---|
| Sample peak (today) | max \|sample\| in the slice | flat: limiter keeps peaks at ~0 dBFS | 1 abs |
| RMS | √(mean of squares) in the slice or a window | shows sections | +1 multiply-add |
| Momentary loudness | BS.1770: K-weighting filter, then mean square over 400 ms, in LUFS | shows sections, weighted like hearing | +2 biquads (10 multiplies) |
| Short-term loudness | the same over 3 s | smooth overview, smears short events | same |

- **K-weighting** is a high-shelf (+4 dB above ~1.7 kHz) followed by a high-pass at ~38 Hz. Its coefficients
  are derived for any sample rate the way libebur128 does it, so 44.1/48/96 kHz all work.
- **Slice vs window:** we keep 2,000 slices (ADR 0010). A 3 min song has 90 ms slices, an 18 min one
  540 ms slices. We store each slice's own loudness. At display time, the 400 ms window is the energy
  average of the neighbouring slices (or just the slice itself, once slices are longer than 400 ms).
- **Checked against ffmpeg:** the prototype's integrated loudness and LRA match `ffmpeg -af ebur128`
  to within 0.1 LU on both test files (−8.7 LUFS / 7.5 LU; −20.1 LUFS / 12.0 LU), and a 1 kHz sine at
  −20 dBFS in both channels reads −20.0 LUFS at 44.1, 48 and 96 kHz (BS.1770's own sanity check). So the
  filter and the gating are right.

## Browser vs server
**Browser at upload (recommended now).** The WAV scanner already reads every sample in 4 MB chunks.
Adding RMS + K-weighting to the same loop (`bench.html`, Chromium, same chunking and yielding as `scan-audio.ts`):

| 300 MB, 18 min, 24-bit, 48 kHz stereo WAV | Peak only (today) | Peak + RMS + loudness |
|---|---|---|
| Total, desktop CPU | 1.5 s | 2.5 s |
| Longest chunk (main thread), desktop CPU | 25 ms | 50–60 ms |
| Total, CPU throttled 4× (slow laptop) | 5.7 s | 10.3 s |
| Longest chunk, throttled 4× | ~95 ms | ~200 ms |

- The scan runs during an upload that takes far longer (300 MB is ~50 s at 50 Mbit/s), so total time
  doesn't matter. Chunk length does: 50–60 ms crosses the 50 ms "long task" line. Fix either by halving
  the chunk to 2 MB or by moving the scan into a **Web Worker** (ADR 0010 already lists it as "later").
  A Worker is the better long-term home: zero main-thread work, and the code is a plain module.
- **MP3s** decode via `decodeAudioData` (at 44.1 kHz) as today; the same analyzer runs on the decoded
  channel data. The ~14 min MP3 cap from ADR 0010 is unchanged; loudness adds no memory.
- **Phones** never run the scan. They draw 2,000 stored numbers, which costs the same as today's peaks.
  The display-time windowing is 2,000 × a few additions.

**Server (#63, later).** Same numbers, no browser limits. Two easy routes: run this same module in a
Node job over a decoded stream, or run `ffmpeg -af ebur128=metadata=1,ametadata=print` and read the
momentary value every 100 ms. Either way the column format below stays the same, so #63 can take over
without a display change.

**Not chosen:** full `decodeAudioData` + an AudioWorklet meter (e.g. `loudness-worklet`) for WAVs:
it holds the whole decoded file in memory (~410 MB for 18 min at 48 kHz stereo float), which is exactly
what ADR 0010's chunked WAV scan avoids.

## Libraries looked at
| Library | License | What it does | Fit |
|---|---|---|---|
| [libebur128](https://github.com/jiixyj/libebur128) (C) | MIT | Reference EBU R128 implementation: momentary, short-term, integrated, LRA, true peak | Its K-weighting coefficient formula is what we use. C, so browser use would mean WASM. |
| [`ebur128`](https://docs.rs/ebur128) Rust crate (0.1.11) | MIT | Port of libebur128 | Same as above. Overkill for two biquads. |
| [`ebur128-wasm`](https://www.npmjs.com/package/ebur128-wasm) (3.0.0, last published 2023) | Apache-2.0 | EBU R128 in WebAssembly | Whole-file loudness values; adds a WASM build for no gain. |
| [`loudness-worklet`](https://github.com/lcweden/loudness-worklet) (2.1.0, Oct 2026) | MIT | BS.1770-5 AudioWorklet: momentary, short-term, integrated, LRA, true peak | Good, current. Needs the decoded file in an `OfflineAudioContext`, so not for 500 MB WAVs. A reference to test against. |
| [`lufs-web`](https://www.npmjs.com/package/lufs-web) (0.1.1) | MIT | Integrated LUFS, LRA, true peak | Whole-file numbers, not per slice; very new. |
| [`@domchristie/needles`](https://github.com/domchristie/needles) (0.0.2, 2022) | MIT | Real-time browser meter | Live metering, stale. |
| [BBC audiowaveform](https://github.com/bbc/audiowaveform) (C++ CLI) | GPL-3.0 | Min/max peak data and PNGs from audio files | Peaks only, no RMS or loudness. Usable on a server as a separate program for #63 peaks; don't bundle. |
| [waveform-data.js](https://github.com/bbc/waveform-data.js) / [peaks.js](https://github.com/bbc/peaks.js) | LGPL-3.0 | Read and draw audiowaveform data | Min/max only; we already draw with wavesurfer. |
| wavesurfer.js 8.1 (in use) | BSD-3-Clause | Draws given 0–1 values, `normalize` option | Computes nothing; we hand it the bar heights from F. |
| ffmpeg `ebur128` filter | LGPL-2.1+ (ffmpeg) | Momentary/short-term every 100 ms, integrated, LRA, true peak | The reference we checked against; the obvious server route for #63. |

**Recommendation: no dependency.** The useful part of a loudness library is the K-weighting filter and
the windowing, about 40 lines, and every library that does more either needs a fully decoded file or
gives whole-file numbers. Correctness is covered by tests against known values instead (see "If we build it").

## Proposal: ADR 0010 amendment (for RG to decide)
1. **Scanner:** `scan-audio.ts` also accumulates, per slice, the K-weighted mean square (summed over
   channels, BS.1770 L/R weights 1.0). Same loop, same 2,000 slices. Chunk drops to 2 MB (or the scan
   moves into a Worker).
2. **Schema:** new nullable `mix_versions.loudness real[]`: per-slice loudness in LUFS, rounded to 0.1,
   clamped to −70…+6 (−70 = silence), same length as `peaks`, `CHECK`-bounded like `peaks`. ~8 KB more
   per version. Same RLS as the row. `peaks` stays: it's still the honest "where does it clip" data and
   the fallback.
3. **Server Action:** `checkWaveform` validates `loudness` like `peaks` (type, range, length must equal
   `peaks.length`); invalid input is dropped, never fails the upload.
4. **Display:** `WaveformPlayer` gets one pure function `barHeights(loudness)`: energy-average over
   ~400 ms of neighbouring slices, then the adaptive dB window (99th percentile top, 8–24 dB span,
   12 % floor, 0 for silence). With `loudness` null (older uploads), it draws `peaks` as today. Same
   function on the song page and `/listen`.
5. **Existing mixes:** no backfill (nothing in production); re-upload to get the new waveform.

### Alternatives
- **Store bar heights (0–1) in the existing `peaks` column:** no migration, but it bakes the display
  choice into the data (any tweak means rescanning every file) and loses the peak data.
- **Plain RMS instead of K-weighted:** one fewer filter, almost the same picture on this test. But
  K-weighted is the standard, reads like a loudness meter, and can be checked against any LUFS tool.
- **Short-term (3 s) only:** smoother, hides short events. Store per slice and it's a display choice anyway.
- **Server only (wait for #63):** cleanest, but #63 is a much bigger job and #65 is visible today.

### If we build it
- Unit tests on synthetic data: a 1 kHz sine at −20 dBFS in both channels is ≈ −20 LUFS (BS.1770's own
  check, ±0.1); a loud constant signal plus a quiet section gives visibly different bar heights; digital
  silence gives 0; a steady quiet signal gives steady full bars, not noise.
- Same file in, values within 0.5 LU of `ffmpeg ebur128` momentary at a few timestamps.
- RG's file renders with visible sections (compare with the Mixup.media screenshot in #65).
- Lint, typecheck, build.

## Try it
Needs Node 22+ (and Python 3 + numpy + ffmpeg only to make the synthetic songs).
```sh
cd docs/spikes/2026-11-21-loudness-waveform
node render.mjs ~/path/to/mix.wav /tmp/mix.svg --title "RG test"   # any 16/24/32-bit PCM or float WAV
open /tmp/mix.svg                                                 # the eight rows above, for that file
ffmpeg -nostats -i ~/path/to/mix.wav -af ebur128 -f null - 2>&1 | tail -12   # compare I and LRA
```
- `make-test-master.py`: the synthetic songs (header has the ffmpeg limiter command; `--quiet` for the solo piece).
- `bench.html`: the browser timing. Serve the folder (`python3 -m http.server`), open it, pick a WAV.
- `loudness.mjs`: the analyzer and the scalings. Throwaway, not imported by the app.

Don't commit client audio or renders of unreleased music to this public repo.
