# 0029. Album play-through: one deck per project page, joins scheduled in Web Audio

- Status: Proposed
- Date: 2026-12-12
- Spike: #609, [write-up](../spikes/2026-12-12-gapless/README.md)

**Value:** a project plays through like the record it will be: segues and crossfaded albums sound right, and a client
hears the sequence and the gaps as released (#432, pre-private-beta). **Cost:** a second way of playing audio beside the
`<audio>` deck (decoded copies in Web Audio), ~23 MB of memory a minute for each of up to two decoded tracks, and the
first track fetched twice. No recurring cost: no new service, R2 egress is free. The guarantees we have (originals play
as uploaded, ADR 0021; audio survives a refresh, ADR 0022; storage never streams through Next.js, ADR 0003) hold.

## Context
Each track is its own page (`?track=`) with its own `PlaybackDeck` (#159) and `<audio>`; Next is a navigation, and
nothing happens when a track ends. Spike #609 measured joins: starting the next `<audio>` when one ends leaves ~10 ms of
silence in Chrome and 0.3 to 1.4 s in Safari, and no element can be started on a given sample. Web Audio buffers
started back to back join to the sample in Chromium and Safari, and both browsers trim MP3 (LAME header) and M4A (edit
list) padding exactly. Decoding a whole file before the first sound would make every start wait for the download.

## Decision
1. **One deck per project page.** The deck moves from the track card up to the project page (studio and review link),
   so it survives a change of `?track=`. A track change (play-on, Previous, Next, a click in the track list while
   playing) changes the URL in place and the page shows the new track; audio never stops for it.
2. **Stream first, then decoded.** The track the listener starts plays on its element, as today. While it plays, the
   deck fetches and decodes it and the next playable track (its current version; for a client, the copy they're served
   under ADR 0025/0026). Once decoded, the element hands over to its decoded copy: the deck matches the last ~50 ms the
   element played against the copy to find the exact sample, starts the copy there and cross-fades over 20 ms. Every
   later track is decoded ahead and started on the sample the last one ends (`AudioBufferSourceNode.start(when)`).
   A jump to any track that isn't the decoded next one (a click on track 4 while track 1 plays, Previous) is a fresh
   start: the decoded copies are dropped, the picked track streams on its element at once, and the hand-over repeats.
   A seek inside the playing track keeps its decoded copies: before the hand-over the element seeks as today; after
   it the deck restarts the copy at the new sample (from memory, no buffering) and schedules the next track again.
3. **Each decoded copy is cut to the version's exact length** in samples (stored at upload for originals, ADR 0010, and
   by the audio worker for preview copies, ADR 0026): iOS keeps an M4A's end padding (spike: 14 ms at each join).
4. **At most two decoded tracks** (playing and next), released as they're passed. A track over **20 minutes** isn't
   decoded: its joins fall back to starting the next element on `ended` (not gapless). So does any join whose decode
   fails, and raw AAC (ADTS), which can't be trimmed.
5. **What follows the playing track**: title, version, waveform, comments, review status, the playing row, Media Session.
   A comment being written stops play at the end of its track (spike mockup B). No play-on setting. No loudness
   matching across tracks.
6. A version switch inside a track works as today (the deck cross-fades to that version's element); that track's
   decoded copy is dropped, and the next join is made again by a hand-over.

## Alternatives considered
- **Play on without gapless** (next element on `ended`): small, but up to a second of silence in Safari; kept as the
  fallback.
- **Decode everything, no streaming**: gapless and simpler, but the first sound waits for the whole first file (a
  5-minute WAV is ~86 MB).
- **Media Source Extensions**: no WAV, no FLAC in Safari, needs fragmented MP4 copies of every upload.
- **Decoded only around each join, back to the element after**: a buffer-to-element hand-back can't be lined up (an
  element can't start on a given sample), which dipped audibly in the prototype.

## Consequences
- The waveform, transport, meter and comment timestamps read the time from the deck, not from an `<audio>` element.
  The deck gets a small media-like interface over both (wavesurfer.js ships one for Web Audio playback, a precedent).
- Two downloads of the first track; mobile clients on Listen only download the small AAC preview.
- Memory: two decoded tracks of 5 minutes are ~230 MB. To check on an older iPhone in the build.
- iOS suspends Web Audio when the phone locks unless the page declares `navigator.audioSession.type = "playback"`;
  with it, decoded play-through kept playing on a locked iPhone (RG, 2026-12-12). The app already sets it before its first
  `AudioContext` (`use-loudness-match.ts`), and the deck reuses that context; and feeds the lock screen's position itself (`mediaSession.setPositionState`), since no element is
  playing.
- Tests: the probe's join measurement becomes an E2E check in Chromium (gapless) and WebKit on GitHub.

## Changelog
| Date | Change | Why |
|---|---|---|
| 2026-12-12 | Created (Proposed). | Spike #609. |
