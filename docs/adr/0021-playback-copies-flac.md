# 0021. Playback: lossless originals by default, a FLAC copy only for AIFF, one progressive file, no HLS

- Status: Accepted
- Date: 2026-11-28
- Decided by: Ryan (2026-11-29: option A, originals by default and a FLAC copy for AIFF only)
- Spike: [#156](https://github.com/rgildea/mixdown/issues/156), write-up and measurements in `docs/spikes/2026-11-28-playback/`
- Amends (built in #305): ADR 0003 (a second object for AIFF versions) and ADR 0010 (the AIFF's PCM is hashed at upload)

## Context
Today every version plays its original upload (WAV or MP3, up to 500 MB) through one `<audio crossorigin>` element
from a presigned R2 GET with HTTP range requests, routed through a Web Audio `GainNode` for loudness matching
(ADR 0003, ADR 0010). WAV playback is already lossless.

- #24 adds AIFF, FLAC, AAC and M4A uploads. **AIFF doesn't play in Chrome or Firefox.**
- #227 wants every listener to hear the lossless audio, and the player to say what is playing.
- RG's direction to test (2026-11-27; not adopted on 2026-11-29, see Alternatives): every lossless upload plays back as FLAC (WAV/AIFF get a FLAC
  copy), MP3/AAC play as uploaded, the original is always kept, 32-bit float becomes a 24-bit FLAC preview
  (round to nearest, no dither) with a clipping note in our own words. ALAC is out.

The spike measured start, seek, stalls and version switching for WAV, FLAC (with seek tables of different density and
without one), AAC, Opus and MP3, through the same `crossorigin` + `GainNode` path, in Chromium on four simulated
networks (40, 12, 4 and 1.6 Mbit/s), and built a browser FLAC encoder with libflac.js (WASM). Findings that drive this
ADR (numbers in the spike write-up):
- **A FLAC copy of a WAV doesn't play better than the WAV in Chromium.** Start time was the same (0.57 s at 4 Mbit/s
  for both). Seeking was about twice as slow (0.69–0.75 s vs 0.35 s at 4 Mbit/s, with the densest seek table; 2.9 s with
  a 10 s table), and so was switching versions at the same spot. Both stalled at 1.6 Mbit/s. The copy is 20–30% smaller.
- **Only a lossy file is robust on a weak connection:** at 1.6 Mbit/s AAC 256k started in 0.33 s, seeked in 0.05 s and
  never stalled; WAV and FLAC stalled 3–4 times in 12 s.
- **The browser encodes FLAC fast and exactly:** ~50 MB of WAV per second in a Worker (a 300 MB WAV in ~6 s), decoding
  to the same PCM MD5 as the source.

## Decision
**Listeners hear the lossless file by default: the original for WAV and FLAC (and MP3/AAC/M4A as uploaded). Only
AIFF, which Chrome and Firefox can't play, gets a FLAC playback copy, encoded in the engineer's browser during the
upload. Delivery stays one file per version over presigned range GETs: no HLS. A lossy copy for weak networks is a
separate later story.**

Details:
- **WAV:** plays as uploaded, as today, including 32-bit float WAV, which played in Chromium, Firefox and iPhone Safari
  and Chrome (probe, 2026-11-29). No 24-bit preview for WAV.
- **AIFF copy encoder:** libflac.js 5.6 (MIT; libFLAC is BSD), WASM build, in a Web Worker loaded only on the upload
  form (~84 KB gzipped). It reads the file in the scanner's 2 MB slices at compression level 5. libFLAC's stream encoder
  leaves the MD5 empty and writes no seek table, so our wrapper (`flac-writer.js` in the spike) writes the header:
  STREAMINFO with the MD5, and a SEEKTABLE with a point every 0.25 s (~22 KB for 5 minutes; Chromium downloads forward
  from the point before the target, so sparse points made seeks slower than no table at all).
- **Proof the copy is lossless:** two checks, both in the Worker before upload. (1) The Worker computes the MD5 of the
  AIFF's PCM straight from the file's bytes (a path apart from the encoder's own sample conversion) in FLAC's canonical
  layout (signed, little-endian, at the encoded bit depth, interleaved; AIFF is big-endian, so it is byte-swapped
  first), and it must equal the MD5 libFLAC reports for what it encoded. (2) The finished copy, header included, is
  decoded again with libflac.js's decoder: STREAMINFO must state that MD5, libFLAC's own MD5 check must pass, and the
  MD5 of the decoded PCM (computed by us) must match too. Check 2 catches a bug in our own header writer, which check 1 can't. If either fails, the copy is dropped
  and the upload is refused with "This AIFF couldn't be prepared for playback. Export it as WAV or FLAC." (an AIFF
  without a copy plays nowhere but Safari). The header writer has unit tests (STREAMINFO MD5 bytes, SEEKTABLE layout) in
  `unit/flac-encoder.spec.ts`. Like peaks (ADR 0010), the MD5s come from the engineer's browser; a server-side check
  would need a decode job (#63). For a 24-bit preview (below) the source can't be hashed at 24 bits without the same
  quantizing, so check 1 doesn't apply: only check 2 runs (the decoded copy matches what was encoded), and `pcm_md5`
  holds the MD5 of the quantized 24-bit PCM (`playback_kind = preview_24bit` says which it is).
- **AIFF above 24 bits (32/64-bit float, 32-bit integer):** quantized to 24-bit, round to nearest, no dither (RG), and
  played as a 24-bit preview, never called lossless. (FLAC can hold 32-bit integer since libFLAC 1.4, but browser
  decoders aren't known to play it, so this ADR doesn't rely on it.) The encoder counts the samples it had to clip
  (float above full scale, or a 32-bit integer rounding past the 24-bit maximum). The engineer sees a note that it's a
  24-bit preview, and a clipping warning only if any sample clipped. The behaviour follows Soneam's; the wording is
  ours, written with the #24 / #227 mockup.
- **Upload flow:** for AIFF, the original and the copy upload in parallel, each with its own presigned PUT (copy key
  `{workspace}/{song}/v{n}-{uuid}.play.flac`, SHA-256 signed in as #170), and one `finishUpload` saves both, so a
  version row never changes after insert.
- **Schema:** nullable `mix_versions` columns `playback_object_key`, `playback_size_bytes`, `playback_sha256`,
  `pcm_md5`, `playback_kind` (`lossless` | `preview_24bit`) and `playback_clipped_samples`, with CHECKs like the existing
  ones (same key prefix, all-or-none), plus the AIFF's own `source_sample_format` (`int` | `float`) and `source_bits`
  from its header (#227), so the player can name what a preview was made from. *(Since #505, ADR 0010 "File info": these two columns hold every WAV, AIFF and FLAC upload's own format, not only an AIFF's; an AIFF still needs them, and the copy-kind CHECK applies only where there's a copy.)* Same RLS as the row. Playback (page render and `GET /api/mixes/:id/playback`)
  signs the copy's key when there is one, else the original's. `crossorigin`, the `GainNode` and version switching
  don't change.
- **What the player says (#227, mockup A):** "Lossless" for WAV, FLAC and an AIFF's copy; "24-bit preview" for
  an AIFF above 24 bits, whose tooltip names the source ("32-bit float", "64-bit float", or "32-bit" for integer, as the upload hint says it); the codec for MP3 and AAC. Nothing a listener hears is a lossy copy of a lossless upload.
- **FLAC uploads (#24)** play as uploaded, with or without a seek table (slower seeks, never broken).
- **Later, not in this ADR:** a lossy "data saver" copy (AAC or Opus ~256 kbit/s) that the player switches to, labelled,
  when the lossless file stalls; it also makes download gating meaningful (#92, #94). Who encodes it is that story's
  choice: lossy encoding in the browser isn't uniform yet (Opus in WebM gave no sound through the `GainNode` on the iPhone in the probe, so iPhones need AAC, the only lossy
  format that played there; WebCodecs Opus is in Chrome, Firefox desktop and Safari 26+;
  AAC encoding is missing in Chromium on Linux and in Firefox), and a server job (#63) costs a monthly host.
  *(Since #455, ADR 0025 "Preview copy": every version gets a lossy preview copy, AAC-LC in MP4 at 192 kbit/s from
  WebCodecs, or MP3 at 192 kbit/s where AAC can't be encoded, made in the engineer's browser after the upload is saved.
  It plays only for clients of a "Preview until release" project (#427); members and every other client still hear
  the lossless file, so "nothing a listener hears is a lossy copy of a lossless upload" holds outside Preview. The
  copy's MP4 carries an edit list for the encoder's priming, measured in the browser, so its timeline matches the
  original's (#159). The data-saver switch can reuse it later.)*

## Alternatives considered
- **A FLAC copy for every lossless upload (RG's direction):** one lossless format for playback, 20–30% less data for
  clients, and the same MD5 proof for every version. But in Chromium it started no faster than the WAV, seeked and
  switched about twice as slowly, and stalled at the same speeds, while every WAV upload sends ~75% more bytes and
  stores ~75% more (cost below). It doesn't buy robustness; only a lossy file does. Revisit if Safari or a real-music
  test (probe) shows FLAC beating WAV there. The probe on the iPhone (2026-11-29) did once: a FLAC started ~0.55 s
  faster than the WAV (0.63 s vs 1.17 s on fast Wi-Fi; WebKit opens a WAV with 5 range requests, a FLAC with 2), and
  seeks were equal. A start-time gain only, synthetic audio, one run each; Ryan kept option A on 2026-11-29 and the new
  trigger is clients on phones finding starts slow, or a real-music playback test showing a bigger gap.
- **HLS or DASH segments (with or without adaptive bitrate):** built for long video and live. Progressive files started
  in under 0.6 s at 4 Mbit/s. HLS needs hls.js + Media Source Extensions in Chrome and Firefox, a signed URL per segment
  (or a token proxy, which puts a server in the audio path), and complicates the `GainNode` and the same-spot version
  switch. Revisit only for long-form audio or adaptive bitrate.
- **Server-side transcoding job (#63):** handles every format and could verify copies itself, but it's a new always-on
  service (roughly $5/month for a small host; not priced for this ADR, so not recommended), a queue, and a write path
  that bypasses the no-update policy without a service-role key. The browser does AIFF→FLAC in seconds.
- **Reject AIFF instead of copying it:** no encoder at all, but #24 asked for AIFF, and mastering engineers export it.

## Consequences
- Lossless playback stays the default and stays exact for WAV and FLAC: the client hears the file whose SHA-256 is on
  record (#170). AIFF plays everywhere: integer AIFF up to 24 bits through a copy whose PCM MD5 matches the
  original's, anything above 24 bits through a labelled 24-bit preview.
- WAV uploads, the common case, gain no extra upload time or storage.
- AIFF uploads take longer (the copy is ~70–80% of the AIFF again, uploaded in parallel) and store ~1.75× the AIFF.
- **Recurring cost:** R2 storage $0.015/GB-month after the free 10 GB, no egress fee, only for AIFF copies (100
  five-minute AIFF versions add ~6 GB, about $0.09/month past the free tier). One extra Class A PUT per AIFF upload
  (1M free per month). Encoding compute $0. Playback stays 1–2 range GETs to start and about 1 per seek (Class B,
  10M free per month).
- **Weak connections (under ~2.5 Mbit/s for a 24/48 WAV) still stall**, as today, until the data-saver story.
- Real devices (RG ran the probe, 2026-11-29): on iPhone Safari and Chrome and Firefox on the Mac, WAV, float WAV and
  FLAC (with or without a seek table) played through the `GainNode`. AIFF played on the iPhone but not in Firefox, as
  assumed. A real 4-minute WAV encoded in the browser in 0.8 s on the Mac (63% of its size) and in 17.5 s on the iPhone
  (3.7 MB/s), so an AIFF uploaded from a phone spends roughly a quarter-second per MB encoding; the upload form should show
  progress for it. Desktop Safari wasn't run (same
  engine as the iPhone; Ryan OK'd skipping it). Playback was measured with synthetic files only; only the encode used
  real music.

## Changelog
| Date | Change | Why |
|---|---|---|
| 2026-11-28 | Created (Proposed) from spike #156. | RG's FLAC-for-all direction (#227, #24) tested in Chromium: no playback gain for WAV, needed for AIFF. |
| 2026-11-29 | 32-bit integer AIFF also becomes a 24-bit preview; the PCM MD5 uses FLAC's canonical layout; the finished copy is decoded and checked too; our own warning wording, not Soneam's; previews skip check 1 and store the quantized PCM's MD5 (PR #287). | Claude review of PR #287 (4 lows). |
| 2026-11-29 | Accepted by Ryan as drafted: originals + FLAC copy for AIFF only, over a FLAC copy for every lossless upload (option A in the spike's options table). | Spike #156 numbers (PR #287). PR #296 |
| 2026-11-29 | Wording only: the summary says "a clipping note in our own words", not "Soneam's clipping note" (no decision changes). | Public repo: no copied competitor wording (#301). PR #302 |
| 2026-11-29 | Probe results from real devices: float WAV plays everywhere tested, so the "float WAV preview if a browser can't play it" case is dropped; the iPhone's faster FLAC start is noted under Alternatives. Decision unchanged. | RG's probe run on iPhone Safari/Chrome and Firefox (spike README, "Real devices"); Ryan OK'd keeping option A and skipping desktop Safari (2026-11-29). PR #304 |
| 2026-11-30 | Built (#305): check 1's MD5 is computed in the Worker from the AIFF's bytes, beside the encoder, not by the waveform scanner; check 2 uses libflac.js's decoder and also requires STREAMINFO to state the MD5; the copy's SHA-256 is hashed in the Worker. | The Worker already reads every sample once for the encoder, so the file is read once; a zeroed STREAMINFO MD5 would make libFLAC skip its own check. PR (this one) |
| 2026-11-30 | Added `source_sample_format` and `source_bits` (the AIFF's own format, from its header at upload) so the #227 tooltip and clip note name it exactly; checked against `playback_kind`; required on insert by `claim_version_number`, so AIFFs saved before keep none (and stay editable). | The stored `preview_24bit` can't tell 32-bit float from 32-bit integer; Ryan chose storing it over saying "above 24 bits" (decision card, 2026-11-30). PR (this one) |
| 2026-12-04 | `source_sample_format` / `source_bits` widened to every lossless upload (WAV, AIFF, FLAC) by ADR 0010 "File info" (#505); the "only with a copy" CHECK becomes "only lossless types", and the copy-kind CHECK applies only where there's a copy. | One place holds a file's depth for the Stats panel's FILE group (Ryan's pick, 2026-12-04). PR #512 |
| 2026-12-05 | Every version also gets a lossy preview copy (AAC in MP4, or MP3), made in the browser after the upload (ADR 0025); it plays only for Preview clients, so lossless playback for everyone else is unchanged; the priming is written as an MP4 edit list so a switch at the same spot holds (#455). | ADR 0025's Preview until release needs a copy that isn't the master. PR (this one) |
