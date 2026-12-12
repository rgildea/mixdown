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

| Way | Chromium (Linux, headless) | Safari 27.2 (macOS runner) | WebKit (Playwright, macOS runner) |
|---|---|---|---|
| `ended` | 11 / 11 / 11 / 11 | 447 / 586 / 534 / 600 | 505 / 563 / 531 / 511 |
| `swap` | 8–20 | 615 / 615 / 636 / 670 (WAV 1,422) | 577–702 |
| `timed` | 0, but out of step (offset 8–36 samples, small clicks) | 328–548 | 478–528 |
| `buffers` | **0 / 0 / 0 / 0, offset 0** | **0 / 0 / 0 / 0, offset 0** | **0 / 0 / 0 / 0, offset 0** |
| `handover` | **0 / 0 / 0 / 0, offset 0, no dip** | **0 / 0 / 0 / 0, offset 0, no dip** | blocked (`NotAllowedError`, autoplay policy in automation) |

The macOS runners are slow virtual machines, so Safari's element gaps on a real Mac are likely shorter, but they are
an element's start-up time and nothing schedules them: they can't be made zero. Firefox and an iPhone:
see [Still open](#still-open).

**Raw AAC** (ADTS): 37 ms of silence at every join, in every way, `buffers` included: its decoded length is 1,640
samples longer than the source (priming and padding), and an ADTS stream has nowhere to say how much to trim.

**Dip on M4A** (87–92%, `buffers` too): the AAC encode itself (the tone isn't reproduced exactly), not the join.

### Formats: which are truly gapless

Decoded lengths against the source (264,600 samples), Chromium and Safari alike:

| Format | Decoded | Gapless? |
|---|---|---|
| WAV, AIFF (played as its FLAC copy, ADR 0021), FLAC | exact | Yes |
| MP3 with a LAME/Xing header (LAME, most DAWs) | exact: both browsers trim encoder delay and padding | Yes |
| AAC in M4A (our preview copies, and most `.m4a` uploads) | exact: ffmpeg's edit list is honoured | Yes |
| Raw AAC (`.aac`, ADTS) | +1,640 samples | No: ~37 ms at each join |
| MP3 without a gapless header | not tested; nothing to trim by | Likely not |

So: **don't trim ourselves.** The browsers already trim what the file describes. Raw AAC and header-less MP3 can't be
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
sample on Chromium and Safari, but only on a test tone; on music, matching is easier (a tone repeats every 100 samples,
music doesn't), and on silence it doesn't matter where the hand-over lands. The build keeps A's behaviour as the
fallback for a join it can't do gaplessly (a track over ~20 minutes, which isn't decoded; raw AAC; a decode that
fails).

All options cost **$0** a month: no new service, and R2 doesn't charge egress.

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

## Still open

- **iPhone** (real device, Ryan): the joins, and whether Web Audio keeps playing **with the screen locked** (WebKit bug
  [261554](https://bugs.webkit.org/show_bug.cgi?id=261554), AudioContext suspended on lock, was fixed in iOS 17.5).
  If a locked iPhone stops Web Audio, C still works unlocked, and a locked phone falls back to A's one-element swap,
  which keeps playing in Safari ([WebKit 261858](https://bugs.webkit.org/show_bug.cgi?id=261858) breaks it only for
  Home Screen apps). On a phone over plain http the probe uses the older ScriptProcessor (AudioWorklet needs https),
  whose own timing adds small clicks to the recording; listen rather than trust its jump numbers there.
- **Firefox**: run on GitHub, results to add.
- Memory on an older iPhone with two long decoded tracks; the ~20-minute cut-off is a guess to check in the build.
