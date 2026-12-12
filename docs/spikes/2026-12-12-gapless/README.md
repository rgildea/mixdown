# Spike #609: gapless play-through across a project's tracks (for #432)

- Date: 2026-12-12 (Sprint 14, epic #605)
- Question: how can a project **play through** from one track to the next with no gap, on desktop and phone, so #432
  can be built in Sprint 15?
- Result: **Web Audio joins are sample-perfect in every browser tested; joins between `<audio>` elements are not**
  (about 10 ms in Chrome, 0.3 to 1.4 s in Safari). Recommendation **C**: the first track streams as today, and from
  there the album plays from decoded copies whose joins are scheduled to the sample. Draft
  [ADR 0029](../../adr/0029-album-play-through.md) (Proposed). Track-change mockups:
  [docs/specs/609-gapless](../../specs/609-gapless/README.md).

## How it was measured

[`probe.html`](probe.html) plays track A into track B five ways and records what Web Audio hears (an AudioWorklet on
the output). The test audio ([`make-test-audio.sh`](make-test-audio.sh)) is one unbroken 441 Hz tone (exactly 100
samples a cycle at 44.1 kHz) cut into two 6 s tracks at a sample boundary, then encoded as WAV, FLAC, MP3 (LAME 320k,
with its gapless header), AAC in M4A (ffmpeg, as our preview copies are made, ADR 0026) and raw AAC (ADTS). A perfect
join is an unbroken tone, so for each join the probe reports:

- **silence**: the longest stretch with no tone (ms);
- **jump**: the biggest sample-to-sample step against a clean tone's (1 = no click);
- **offset**: where B's tone sits against where A's would have gone on (samples, mod 100; 0 = perfect);
- **dip**: the quietest cycle (100% = no dip; a cross-fade between two copies out of step dips).

The five ways:

| Way | What it is |
|---|---|
| `ended` | Today's deck plus a play-on rule: each track its own element; the next `play()` on `ended`. |
| `swap` | One element; on `ended` the next URL goes on it (what iOS allows in the background). |
| `timed` | Two elements; the next started by a timer aimed at the first's end from its clock. |
| `buffers` | Web Audio: each track fetched and decoded whole, each started on the sample the last ends. |
| `handover` | The first track streams on an element; mid-track it hands over to its decoded copy, lined up to the sample by matching what the element just played against the copy; from there as `buffers`. |

Run it: `./make-test-audio.sh && node serve.mjs`, open the printed address (a phone on the same Wi-Fi too) and press
Run all. Headless: `node run-probe.mjs` (`BROWSER=webkit|firefox`), or `node run-safari.mjs` for real Safari through
safaridriver. Cloud sessions can't run WebKit or Safari, so those ran on GitHub's runners from a throwaway branch
(`s14/609-probe-run`, workflow not merged).

## Results

Silence at the join in ms (WAV / FLAC / MP3 / M4A). Full numbers in [`results/`](results/).

| Way | Chromium (Linux, headless) | Safari 27.2 (macOS runner) | WebKit (Playwright, macOS runner) | **iPhone, Safari (RG's, iOS 18.7)** |
|---|---|---|---|---|
| `ended` | 11 / 11 / 11 / 11 | 447 / 586 / 534 / 600 | 505 / 563 / 531 / 511 | 539 / 609 / 608 / 571 |
| `swap` | 8–20 | 615 / 615 / 636 / 670 (WAV 1,422) | 577–702 | 946 / 760 / 738 / 702 |
| `timed` | 0, but out of step (offset 8–36 samples, small clicks) | 328–548 | 478–528 | 505–622 |
| `buffers` | **0 / 0 / 0 / 0, offset 0** | **0 / 0 / 0 / 0, offset 0** | **0 / 0 / 0 / 0, offset 0** | **0 / 0 / 0**, M4A 14 (see below) |
| `handover` | **0 / 0 / 0 / 0, offset 0, no dip** | **0 / 0 / 0 / 0** in run 1; run 2: 0 / **5.3** / 0 / 0 (one FLAC hand-over missed) | blocked (`NotAllowedError`, autoplay policy in automation) | not in the saved run |

A real iPhone confirms the runners: **half a second to a second of silence** between elements, and sample-perfect
Web Audio joins for WAV, FLAC and MP3. Element gaps are an element's start-up time and nothing schedules them: they
can't be made zero.

**M4A on the iPhone**: decoded 616 samples (14 ms) longer than the source. iOS honours the edit list's start (the
encoder's priming) but not its end, so the encoder's end padding stays in. Our preview copies are M4A and they are what
clients hear on a phone, so the build **trims each decoded copy to the version's exact length**: the audio worker knows
how many samples it encoded (ADR 0026), and the original's length is measured at upload (ADR 0010); store it in
samples. With that, the join is exact everywhere. Firefox: see [Still open](#still-open).

**Raw AAC** (ADTS): 37 ms of silence at every join in Chromium (decoded 1,640 samples long) and 14 ms in Safari (472
samples of audio dropped at the start, 616 of padding left at the end), in every way, `buffers` included: an ADTS
stream has nowhere to say how much to trim.

**The hand-over missed once** in ten on Safari (run 2, FLAC: 5 ms of silence): the matching picked a wrong spot. The
build must check the match (a clear best score, else try again a moment later, else don't hand over and fall back to
play-on for that join), and test it on real music.

**Dip on M4A** (87–92%, `buffers` too): the AAC encode itself (the tone isn't reproduced exactly), not the join.

### Formats: which are truly gapless

Decoded lengths against the source (264,600 samples), Chromium and Safari alike:

| Format | Decoded | Gapless? |
|---|---|---|
| WAV, AIFF (played as its FLAC copy, ADR 0021), FLAC | exact | Yes |
| MP3 with a LAME/Xing header (LAME, most DAWs) | exact: both browsers trim encoder delay and padding | Yes |
| AAC in M4A (our preview copies, and most `.m4a` uploads) | exact on desktop; on iOS +616 samples at the end | Yes, once trimmed to the known length (iOS ignores the edit list's end) |
| Raw AAC (`.aac`, ADTS) | +1,640 samples | No: ~37 ms at each join |
| MP3 without a gapless header | not tested; nothing to trim by | Likely not |

So: **trim only to a length we already know.** The browsers trim what the file describes (except iOS at the end of an
M4A); the build cuts each decoded copy to the version's stored sample count, which costs nothing and covers iOS. Raw AAC and header-less MP3 can't be
trimmed reliably (encoders differ); the build should say plainly in the help that those formats leave a short gap.
Clients on Listen only hear the M4A preview copy, which is gapless.

## Options

| | A. Play on, not gapless | B. Decoded album | **C. Stream, then decoded (recommended)** |
|---|---|---|---|
| How | When a track ends, the next starts on an element (the deck moves up to the project page so it survives the track change) | Every track is downloaded and decoded whole, then played from Web Audio; joins scheduled to the sample | The first track streams on its element (instant start, as today); its decoded copy takes over mid-track by the aligned hand-over; every join after is scheduled to the sample |
| Join | ~10 ms (Chrome), 0.3–1.4 s (Safari) | Perfect | Perfect |
| First sound | Instant | After the whole first file downloads and decodes (a 5-minute WAV is ~86 MB) | Instant |
| Memory | Low | Each decoded track ~23 MB a minute (stereo float at 48 kHz): current + next | Same as B |
| Seeking, version switch | As today | Instant seeks; a version switch goes back to an element | As B |
| Extra download | None | None | The first track is fetched twice (streamed, then whole for decoding); R2 egress is free |
| Code | Small | Large: a decoded-player beside the element deck | Largest: B plus the hand-over |

Not taken further:
- **Media Source Extensions** (one element, tracks appended with trims): no WAV, no FLAC in Safari, needs
  fragmented MP4; the opposite of ADR 0021's "the original file plays".
- **Return to an element after the join** (decode only a few seconds either side): the join itself was perfect, but
  handing back from a buffer to an element can't be lined up (an element's start is only good to ~10 ms, and it can't
  be scheduled), which made 20 ms "phasey" dips (down to 30%) in the first prototype.

**Recommendation: C.** It is the only option that is both gapless and as instant as today. B's wait for the first
file is the deal-breaker for engineers playing lossless originals. The hand-over is the new risk: it worked to the
sample on Chromium and Safari, but only on a test tone and with one miss in ten on Safari; on music, matching is easier (a tone repeats every 100 samples,
music doesn't), and on silence it doesn't matter where the hand-over lands. The build keeps A's behaviour as the
fallback for a join it can't do gaplessly (a track over ~20 minutes, which isn't decoded; raw AAC; a decode that
fails).

All options cost **$0** a month: no new service, and R2 doesn't charge egress.

**Decided (RG, 2026-12-12): C, with the album downloaded to disk.** Once play starts, every playable track's file
downloads into the browser's Cache Storage (on disk), playing and next first; decodes and jumps read from there, and
still only two tracks are decoded in memory. So a join or a jump keeps working through a dead spot (RG's example: a
tunnel while driving). The cost is the listener's data (~400-600 MB for a 12-track lossless album); with Data saver on
(#646) the preview copies download instead. Comment at the join: B, stop at the end. No play-on setting. ADR 0029
Accepted.

## What the page does at a track change

Mockups from the real pages: [docs/specs/609-gapless](../../specs/609-gapless/README.md). Recommended:

- **The page follows the playing track**: title, version card, waveform, comments, review status, the playing row in
  the track list and the lock-screen title (Media Session), as if Next had been pressed, without stopping. The URL's
  `?track=` changes in place (replace, not a new history entry: Back still leaves the project).
- **Writing a comment at the join** (a draft with text, or the box focused): playback **stops at the end of the track**
  and says why; Play goes on with the next (mockup B). The alternative (A) keeps playing while the page stays with the
  comment, so the waveform and comments show one track while another plays.
- **No setting** (mockup "none"): an album plays on, a single stops at its end, the last track stops. The alternative is
  a Play on switch in the transport.
- **Loudness matching across tracks: off.** Album levels are the engineer's intent; matching stays between versions of
  one track, as today.
- **Previous / Next** become the same in-page change (no page load), so they're gapless-fast too.

## What changes

- ADR 0021 says each version is one progressive file played by an `<audio>` element. That stays the default; C adds
  decoded playback for play-through. ADR 0022 (changes re-render from the server) holds: the deck moving up to the
  project page keeps its audio through the `?track=` change the same way it keeps it through `refresh()`.
- So a new ADR rather than an amendment: [ADR 0029](../../adr/0029-album-play-through.md), Proposed.
- #432 is rewritten as the build story once Ryan picks (proposed text in the PR).

## iPhone with the screen locked (RG, 2026-12-12)

| Lock test (three 30 s tracks) | Locked iPhone |
|---|---|
| Web Audio buffers | Played a few seconds, a high glitch, then stopped |
| One element, swap, routed through Web Audio | Stopped about a second after locking |
| **Plain element, no Web Audio** (swap on `ended`) | **Kept playing** through the joins (with element gaps); lock-screen progress correct |
| **Web Audio buffers with `navigator.audioSession.type = "playback"`** | **Kept playing**; the lock-screen progress bar showed no time or length |
| Web Audio buffers plus a silent looping element | Stopped at once |

So iOS suspends Web Audio when the phone locks **unless the page declares a "playback" audio session**
([Audio Session API](https://www.w3.org/TR/audio-session/), Safari 16.4+). With it, decoded play-through keeps going
locked. The blank lock-screen bar is ours to fill: in decoded mode nothing is an `<audio>` element, so the page must
call `navigator.mediaSession.setPositionState()` itself (the app's `MediaSession` component already does this from the
element's time; it would read the deck's instead).

**The app today is fine.** It already sets `navigator.audioSession.type = "playback"` before its first
`AudioContext` (`use-loudness-match.ts`, for the iPhone's silent switch), and RG confirmed on mixdown.audio that a locked
iPhone keeps playing with the right lock-screen title, artist and length (2026-12-12). The build reuses that context.

## Still open

- **Firefox**: run on GitHub, results to add.
- Whether a locked iPhone's joins are gapless with the playback session (RG heard it keep playing; the recording on
  a phone over http is too coarse to measure a lock).
- Memory on an older iPhone with two long decoded tracks; the ~20-minute cut-off is a guess to check in the build.
