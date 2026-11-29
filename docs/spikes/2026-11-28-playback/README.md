# Spike: robust playback, lossless and lossy copies, HLS (#156)

Date: 2026-11-28 · Prototype and raw measurements in this folder · No app code or schema changed.
Decision: [ADR 0021](../../adr/0021-playback-copies-flac.md) (Accepted 2026-11-29, option A below).

## Question
Today the player streams each version's original upload (WAV or MP3) from a presigned R2 GET with range requests,
through `<audio crossorigin>` and a Web Audio `GainNode` (loudness matching). What should playback be so it starts
fast, seeks at once, survives a weak connection, switches versions at the same spot, stays lossless (#227), covers the
new upload formats (#24), and makes business sense? And does RG's direction hold: **every lossless upload plays back as
FLAC** (WAV/AIFF get a FLAC copy), MP3/AAC as uploaded, float sources as a 24-bit FLAC preview?

## Answer (short)
- **Keep lossless as the default, and keep playing the original WAV.** In Chromium a FLAC copy of a WAV started no
  faster, seeked and switched about **twice as slowly**, and stalled at the same speeds. It is only 20–30% smaller.
  RG's FLAC-for-all direction doesn't pay for itself for WAV (extra upload, storage and code for slower seeks).
- **Make a FLAC copy only for AIFF**, which Chrome and Firefox can't play at all. The engineer's browser does it during
  the upload: ~50 MB/s in a Worker with libflac.js (MIT, ~84 KB gzipped), bit-exact (same PCM MD5). Float AIFF gets the
  24-bit preview with a clipping note in our own words, shown only when samples actually clipped (the encoder counts them).
- **No HLS.** One file per version over range GETs started in under 0.6 s at 4 Mbit/s, with 1–2 requests. HLS adds a
  player library, per-segment signing and risk to the `GainNode` and the version switch, for no gain on 3–6 min songs.
- **Robust on a weak connection needs a lossy file.** At 1.6 Mbit/s, WAV and FLAC stalled 3–4 times in 12 s; AAC 256k
  started in 0.33 s, seeked in 0.05 s and never stalled. That's a later "data saver" story (switch to a labelled lossy
  copy when the lossless one stalls), which also makes download gating real (#92, #94). Not needed to ship #227 or #24.
- **Cost:** $0 new recurring cost for WAV/FLAC/MP3/AAC. AIFF copies add R2 storage at $0.015/GB-month after the free
  10 GB (100 five-minute AIFF versions ≈ 6 GB ≈ $0.09/month past the free tier). No compute bill: browsers encode.
- **Real devices (RG, 2026-11-29, see "Real devices"):** iPhone Safari and Chrome, and Firefox on the Mac, confirm
  option A. Every lossless format plays through the `GainNode` everywhere except AIFF in Firefox (hence the copy). Float
  WAV plays in all three. On the iPhone a FLAC started ~0.55 s faster than the WAV, the one place FLAC beat WAV. A real
  4-minute mix encoded in 0.8 s in Firefox (63% of the WAV) and in 17.5 s on the iPhone. AAC plays on the iPhone;
  Opus in WebM gave no sound.
- **Not measured:** desktop Safari (same WebKit engine as the iPhone), any throttled phone network, and playback of real music (only its encode was measured; the
  playback rows used the synthetic files).

## What was measured
Headless Chromium 158 (Playwright), Linux. Throttling via the DevTools protocol: **fast** 40 Mbit/s 20 ms RTT,
**good 4G** 12 Mbit/s 50 ms, **weak 4G** 4 Mbit/s 100 ms, **slow** 1.6 Mbit/s 150 ms. Audio served from a second origin
with CORS and HTTP range requests (like R2), played through one `<audio crossorigin preload="metadata">` →
`MediaElementAudioSourceNode` → `GainNode` (−4 dB) → `AnalyserNode`, so every number includes the loudness-matching path,
and "start" means the first non-silent sample out of the GainNode (proves CORS + Web Audio work for that format).

Test files: a 90 s synthetic 24-bit/48 kHz stereo "song" (`make-test-audio.mjs`): WAV (2.3 Mbit/s), 32-bit float WAV,
AIFF, FLAC (81% of the WAV: dynamic material), AAC 256k M4A, Opus 160k WebM. Plus a 3-minute loud limited master from
spike #73's generator (FLAC 71% of the WAV, 1.64 Mbit/s) for a 15 s sustained-play run.

### Start, stalls, seek (90 s file, 12 s of play, then a seek to 45 s)
| network | file | start | stalls in 12 s | seek | GETs per seek |
|---|---|---|---|---|---|
| good 4G | WAV 24-bit | 221 ms | 0 | 169 ms | 1 |
| good 4G | FLAC, no seek table | 224 ms | 0 | 583 ms | 6 |
| good 4G | FLAC, point every frame (85 ms) | 240 ms | 0 | 287 ms | 1 |
| good 4G | AAC 256k | 89 ms | 0 | 51 ms | 0 (buffered) |
| weak 4G | WAV 24-bit | 571 ms | 0 | 354 ms | 1 |
| weak 4G | WAV 32-bit float | 577 ms | 0 | 354 ms | 1 |
| weak 4G | FLAC, no seek table | 567 ms | 0 | 1,332 ms | 6 |
| weak 4G | FLAC, point every 10 s | 573 ms | 0 | 2,909 ms | 1 |
| weak 4G | FLAC, point every 1 s | 568 ms | 0 | 1,142 ms | 1 |
| weak 4G | FLAC, point every 0.25 s | 573 ms | 0 | 745 ms | 1 |
| weak 4G | FLAC, point every frame (85 ms) | 640 ms | 0 | 684 ms | 1 |
| weak 4G | AAC 256k | 181 ms | 0 | 46 ms | 0 (buffered) |
| weak 4G | Opus 160k | 175 ms | 0 | 87 ms | 0 (buffered) |
| slow | WAV 24-bit | 1,318 ms | 3 | 713 ms | 1 |
| slow | WAV 32-bit float | 1,317 ms | 4 | 700 ms | 1 |
| slow | FLAC, no seek table | 1,310 ms | 3 | 2,720 ms | 6 |
| slow | FLAC, point every 0.25 s | 1,311 ms | — | 1,688 ms | 1 |
| slow | AAC 256k | 331 ms | 0 | 51 ms | 0 (buffered) |
| slow | Opus 160k | 333 ms | 0 | 77 ms | 0 (buffered) |

Seek-table rows ran with 3 s of play, so their stall column only covers the 12 s runs ("—" = not measured). Raw rows: `results/*.jsonl` and
`results/chromium-seektable-dense.txt`. Runs repeated twice for the seek-table rows; repeats agreed within ~10 ms.

What it shows:
- **Start time is set by latency and the browser's start threshold, not file size**: WAV and FLAC start together.
- **FLAC seeks are slower than WAV's.** A WAV's byte offset is arithmetic. For FLAC, Chromium jumps to the seek point
  before the target and downloads forward, so the table's density matters: a 10 s table is worse than none (it lands up
  to 10 s early); points every 0.25 s get within ~2× of WAV. libFLAC's stream encoder (what libflac.js exposes) writes no
  table at all, so our writer must add one.
- **Sustained play (3-min loud master, 15 s):** at 1.6 Mbit/s the WAV stalled 3 times and played 11 s; the FLAC (1.64
  Mbit/s) played all 15 s on its initial buffer but sits right at the link speed, so a full song would stall too
  (the 90 s FLAC at 1.87 Mbit/s stalled 3 times in 12 s). At 4 Mbit/s and up nothing stalled.

### Switching versions at the same spot (today's way: swap `src`, seek back)
| network | FLAC (10 s table) → WAV | WAV → FLAC (10 s table) | AAC → FLAC |
|---|---|---|---|
| fast | 119 ms | 202 ms | 200 ms |
| good 4G | 371 ms | 579 ms | 588 ms |
| weak 4G | 874 ms | 1,599 ms | 1,592 ms |
| slow | 1,967 ms | 3,779 ms | 3,784 ms |

Every switch landed on the right time (±20 ms). Switching into FLAC costs about what a FLAC seek costs (this run used the
10 s table; a dense table should roughly halve it). Gapless switching is #159's job (keep loaded elements, crossfade);
smaller files don't change that design.

### Browser encoder (libflac.js 5.6, WASM, in a Worker, 2 MB slices)
| input | level | time | FLAC size | longest slice |
|---|---|---|---|---|
| 3-min loud master, 24-bit WAV, 51 MB | 0 | 0.67 s | 74.6% | 38 ms |
| same | 5 | 1.08 s | 71.5% | 63 ms |
| same | 8 | 3.55 s | 69.7% | 222 ms |
| same as 32-bit float WAV, 69 MB → 24-bit | 5 | 1.03 s | 53.6% of the float file | 35 ms |
| 90 s test file, 24-bit WAV, 26 MB | 5 | 0.48 s | 81.1% | 45 ms |

- **Bit-exact:** ffmpeg decodes the browser's FLAC to the same PCM MD5 as the WAV (`2b44…3f`), and libFLAC reports the
  same MD5. libFLAC's MD5 only covers what went into the encoder, so #24 also decodes the finished copy in the Worker
  and compares (that catches a bug in our header writer); here that check was done once, by hand, with ffmpeg.
- Level 5 is the sweet spot (level 8 is 3× slower for 2% smaller). A 300 MB WAV: ~6 s at level 5, off the main thread.
- The float source here came from 24-bit, so nothing clipped (`clipped: 0`); the encoder counts clipped samples
  exactly, which is a better trigger for the clipping warning than "sample peak above 0 dBFS".
- WebCodecs can't do this: Chromium reports `AudioEncoder` support for Opus only (no FLAC, no AAC on Linux).

### Real devices (RG, 2026-11-29)
Raw files: `results/device-ios-safari-*.json`, `device-ios-chrome-*.json`, `device-firefox-*.json`. The iPhone was on home
Wi-Fi to the Mac, unthrottled; Firefox ran on the Mac against localhost, so its times aren't comparable with the iPhone's.
One run each (two on the iPhone; the table shows the first unless a row says 2nd run).

| | iPhone Safari | iPhone Chrome | Firefox (Mac) |
|---|---|---|---|
| WAV 24-bit: start / seek | 1.17 s / 0.12 s (5 GETs to start) | 1.19 s / 0.11 s | 0.04 s / 0.10 s |
| FLAC 24-bit (0.25 s table): start / seek | 0.63 s / 0.12 s (2 GETs) | 0.65 s / 0.12 s | 0.11 s / 0.10 s |
| FLAC without a seek table | plays, 0.65 s / 0.12 s | plays, 0.60 s / 0.12 s | plays |
| AIFF | plays (1.35 s start) | plays (1.22 s) | **doesn't play** ("Failed to open media") |
| 32-bit float WAV | plays | plays | plays |
| AAC 256k M4A (2nd run) | plays, 0.74 s / 0.11 s | plays, 0.69 s / 0.12 s | plays |
| Opus WebM (2nd run) | **no sound through the GainNode in 20 s** (no error) | **no sound in 20 s** | plays |
| Switch FLAC→WAV / WAV→FLAC at 31 s | 1.09 s / 0.78 s | 1.12 s / 0.80 s | 0.03 s / 0.04 s |
| Sound through the `GainNode` | yes, every file that played | yes | yes |
| No stalls in 4 s of play | yes | yes | yes |
| WebCodecs `AudioEncoder` | yes | yes | no |

- **AIFF:** WebKit plays it and Firefox doesn't, as the ADR assumed. The FLAC copy is still needed.
- **Float WAV:** plays everywhere tested, so float WAV needs no 24-bit preview (ADR 0021's "if a browser can't" case
  didn't happen).
- **FLAC vs WAV on the iPhone:** the FLAC started ~0.55 s sooner and the switch into it was ~0.3 s quicker. WebKit opens a
  WAV with 5 range requests, a FLAC with 2. Seeks were equal. This is a start-time gain on fast Wi-Fi, one run each, and the
  first evidence for option B; not enough on its own to copy every WAV (see ADR 0021, Alternatives).
- **Second iPhone run (both browsers):** same playback numbers within ~0.15 s (AIFF and float WAV starts varied 0.7–1.5 s
  between runs), and now with the test files present: AAC plays; Opus in WebM gave no sound through the `GainNode` within 20 s and
  no error (the probe can't tell whether it never started or played silently). A lossy copy for iPhones (#295) should be
  AAC, the only lossy format that played; Opus in MP4 wasn't tested.
- **Real music encode on the iPhone (Safari and Chrome):** a 65 MB, ~3.8-minute 24-bit WAV took **17.5 s (3.7 MB/s)**,
  ~23× slower than the Mac, longest slice 0.59 s (in the Worker, so the page stays responsive). Both browsers produced
  the same MD5, ratio 55.7%, nothing clipped. A 300 MB AIFF uploaded from a phone would take ~80 s to encode, on top of
  the upload.
- **Real music encode (Firefox, Mac):** a 68.5 MB, ~3.9-minute 24-bit WAV mix encoded at level 5 in **0.81 s
  (84 MB/s)** to **63%** of the WAV, longest slice 33 ms, 946 seek points, nothing clipped. Faster than the Chromium
  container (~50 MB/s), and real music compresses better than the synthetic file (81%).

## Options compared
| | A. Originals, FLAC copy for AIFF only (recommended) | B. FLAC copy for every lossless upload (RG's direction) | C. Lossy stream (AAC/Opus) by default, lossless on request | D. HLS (segments, maybe adaptive) |
|---|---|---|---|---|
| Lossless by default | yes (exact file, SHA-256 on record) | yes (bit-exact copy, MD5 proof) | no | depends |
| Start / seek on 4 Mbit/s+ | 0.57 s / 0.35 s | 0.57 s / 0.75 s | 0.18 s / 0.05 s | similar to C, plus playlist round trip |
| Weak network (1.6 Mbit/s) | stalls | stalls | fine | fine (with a lossy rung) |
| AIFF in Chrome/Firefox | yes (copy) | yes (copy) | yes (copy) | yes |
| Engineer's upload | unchanged (AIFF +~75%) | every WAV/AIFF +~75% bytes | + a small lossy copy | + segments, playlist |
| Storage | AIFF copies only | ~1.75× every WAV/AIFF | +~10% (lossy) | +segments |
| Effort | small: encoder + 1 column set, AIFF only | medium | medium-large: lossy encoder (not uniform in browsers) or server job | large: hls.js/MSE, segment signing, GainNode/switch risk |
| Recurring cost | ~$0 | storage, still cents | ~$0 if browser-encoded, ~$5/month if a server job (not priced) | Class B ops per segment, likely a token proxy |

**Recommendation: A now; a data-saver lossy copy (the robust half of C) as a later story; never D for this product.**

## Answers to the issue's questions
**Delivery**
- *Progressive vs HLS:* progressive range GETs. See table D above. Safari plays HLS natively, but Chrome and Firefox
  need hls.js + MSE, and iPhones only got MSE (ManagedMediaSource) in iOS 17.1.
- *Start/seek on 3G/4G:* measured above. Dropped connections: the existing `useFreshAudioUrl` error path re-signs and
  retries; nothing in A changes it.
- *Preloading the other version for instant A/B:* #159 (keep loaded elements). Under A, a kept WAV element holds more
  bytes than a FLAC would; Chromium buffered only ~12–15 MB ahead per element in these runs, so memory looks bounded,
  but #159 should still cap how many elements it keeps.
- *Signing many segments:* not needed without HLS; one presigned GET per version, re-signed as today.

**Encoding**
- *Renditions:* the original (or AIFF's FLAC copy) for listening; a lossy ~256 kbit/s copy later for weak networks and
  gated downloads.
- *Lossless default or toggle:* default, for everyone (no toggle needed while nothing lossy is played). When the data
  saver exists, it is a labelled automatic fallback, maybe a paid-tier choice (#143).
- *Where transcoding runs:* the engineer's browser for FLAC (fast, exact, $0). For lossy later: decide in that story;
  WebCodecs Opus encoding exists in Chrome, Firefox desktop and Safari 26+ (not Firefox Android), AAC encoding isn't
  uniform, and a server job (#63) needs a monthly host.
- *Loudness:* measured from the original by the scanner (ADR 0010), unchanged. AIFF's copy is the same samples, so the
  numbers match. True peak stays with #63.

**RG's direction (#24 / #227 hypotheses)**
- *Every lossless upload as FLAC:* not for WAV (above); yes for AIFF. FLAC uploads play as uploaded.
- *AIFF needs a copy, ALAC out:* confirmed (`canPlayType("audio/aiff")` is empty in Chromium).
- *Float to 24-bit, no dither, clipping note:* works as described; show the warning when `clipped > 0`, in our own
  words (the behaviour follows Soneam's; the sentence isn't copied). 32-bit integer AIFF gets the same 24-bit preview. Float **WAV**
  plays natively in Chromium, so under A it stays truly lossless; float AIFF gets the preview. If the probe shows Safari or
  Firefox can't play float WAV, float WAV gets the preview too.
- *Who encodes FLAC:* the browser (numbers above). No server.
- *FLAC with `crossorigin` + `GainNode`, seeking via SEEKTABLE on iOS Safari:* works in Chromium (sound through the
  GainNode for every format); iOS not measured, run the probe. SEEKTABLE density matters (0.25 s).
- *Decoding FLAC/AAC for waveform at upload (#24):* `decodeAudioData` holds the whole song as float PCM; for FLAC
  uploads use a streaming WASM decoder (e.g. `@wasm-audio-decoders/flac`, MIT) in slices, like the WAV scanner. AIFF is
  scanned like WAV (#24's IFF walker).
- *Storage, WAV/AIFF stored twice:* only AIFF under A.

**Constraints**
- Loudness matching (#91): unchanged; every format produced sound through the GainNode with `crossorigin`.
- A/B at the same spot (#87): unchanged, measured above; #159 makes it gapless.
- Reference tracks (#141), phone page (#105): same pipeline, nothing new.
- Upload limit (500 MB) and resumable uploads (#21): unchanged. An AIFF copy is a second PUT under the same rules.
- Waveform peaks: from the original, as today.

**UX**
- While buffering: the native control's spinner, as today; the facelift (#226) can show it.
- Quality indicator: #227's label ("Lossless", "24-bit preview", "MP3 320k"). Needs a mockup.
- Before a copy is ready: there's no waiting state, because the AIFF copy is saved with the version in one finish.
- Errors: #38.

**Business value and cost**
- Storage and operations: above; cents at our scale, and only for AIFF.
- Lossless as a paid feature (#143): possible later by making the data saver the free default, but RG's credibility goal
  (clients hear exactly the upload) argues for lossless for everyone. That's a #143 call.
- Download protection: today anyone who can stream can save the original (#92). Only a lossy-only stream changes that,
  and that conflicts with lossless-by-default; gating downloads would mean the data saver is what clients stream until
  the engineer unlocks lossless. Leave to #92/#94.

## Stories this implies (filed 2026-11-29, after RG chose option A)
1. **#227 rewritten:** "Show what's playing: Lossless, 24-bit preview, or the codec" (label in the player, uses
   `mime_type` and the new `playback_kind`). `blocked` removed. Still `needs-design`.
2. **#24 updated:** AIFF gets the browser FLAC copy (encoder from this spike, dense seek table, MD5 checks, 24-bit
   preview above 24 bits with clip count); WAV, FLAC, MP3, AAC, M4A play as uploaded; ADR 0003/0010 amended when built.
   No longer blocked by #227.
3. **#295, `later` p2:** "Data saver: switch to a lossy copy when lossless playback stalls" (AAC/Opus ~256k, labelled,
   who-encodes decided there; ties to #92/#94/#143).
4. **#159:** unchanged in scope; the spike's switching numbers were added as a comment (FLAC seeks cost ~2× WAV's).
5. **Probe run: done 2026-11-29** (iPhone Safari and Chrome, Firefox on the Mac, one real WAV; "Real devices" above).
   #24 and #227 are no longer waiting on it.

## Run the probe (5 minutes, on RG's Mac)
```
cd docs/spikes/2026-11-28-playback
npm install          # libflac.js only; not part of the app's workspaces
npm run audio        # writes audio/ (synthetic test files, gitignored)
npm run serve        # prints a localhost URL and a Wi-Fi URL for the phone
```
Open the URL in Safari and Firefox on the Mac, and the Wi-Fi URL on the iPhone (same network). Tap **Run playback
tests**, then **Save results to the Mac** (writes `results/device-<browser>-<time>.json` on the Mac and prints the
path in the terminal) or **Copy results**, and paste them into #156. The phone opens the probe over plain http, where
browsers have no clipboard API, so Copy falls back to selecting the results box; if that fails too, press and hold in the
box, Select All, Copy. Anyone on the same Wi-Fi can post to the server while it runs, so stop it (Ctrl-C) once you have the
results, and check `results/` before committing. Under "Encode a WAV to FLAC", pick a real mix to see the true
FLAC size and the encode time on that device (the file stays on the device). `node run-chromium.mjs` reruns the
Chromium measurements (needs Playwright, as in the app).

Files: `flac-writer.js` (libflac.js wrapper: MD5 + seek table, float→24-bit with clip count), `encode-worker.js`,
`probe.html`, `serve.mjs` (range + CORS server, logs each GET, saves posted results), `make-test-audio.mjs`, `run-chromium.mjs`, `results/`.
