# #609 What the page does at a track change (for #432)

- Date: 2026-12-12 (spike #609, Sprint 14; mockups only, no app code). Design is allowed for this spike (RG,
  2026-12-12), despite the design freeze.
- Status: **decided** (RG, 2026-12-12): B, stop at the end of the track; no play-on setting
- Builds on: the track page as it is (two panes at 1280, #471; player card #226; live meter #526; range comments
  #139), both themes. Spike write-up: [docs/spikes/2026-12-12-gapless](../../spikes/2026-12-12-gapless/README.md).

## Not a question: the page follows the playing track

When a track ends and the next starts, the page becomes the next track's page, exactly as if Next had been pressed,
without the audio stopping: the title and "Track 3 of 3", the version card and its waveform, the meter, the comments,
the playing row in the track list (and the client's review row), and the lock-screen title. The URL's `?track=`
changes in place. No banner or toast: the change is the moving row and the new title. Nothing is drawn for it beyond
today's page:

| | Desktop dark | Desktop light | Phone dark | Phone light |
|---|---|---|---|---|
| The last seconds of track 2 | [dark](end-desktop-dark.png) | [light](end-desktop-light.png) | | |
| A moment later: track 3 playing | [dark](after-desktop-dark.png) | [light](after-desktop-light.png) | [dark](after-phone-dark.png) | [light](after-phone-light.png) |
| The client's page, track 3 playing | [dark](client-after-desktop-dark.png) | | [dark](client-after-phone-dark.png) | |

## Question 1: someone is writing a comment when the track ends

A draft with text in it, or the box focused, at the join.

| Option | What happens | For | Against |
| --- | --- | --- | --- |
| **A** Play on, page stays | The audio goes on into track 3; the page stays on track 2 with the draft, and a strip says what's playing with "Go to it" | Never breaks the flow of the album | The waveform, playhead and comments show one track while another plays; Play/Pause and the time then belong to a track that isn't on screen |
| **B** Stop at the end (recommended) | Play stops at the end of track 2 with one line saying why; Play goes on with track 3 | The page always matches what you hear; you're clearly listening closely to this track | The album stops; one more press |

| | Desktop dark | Desktop light | Phone dark | Phone light |
|---|---|---|---|---|
| A | [dark](draftA-desktop-dark.png) | [light](draftA-desktop-light.png) | | |
| B | [dark](draftB-desktop-dark.png) | [light](draftB-desktop-light.png) | [dark](draftB-phone-dark.png) | [light](draftB-phone-light.png) |

A is drawn a moment before the end (still playing) with the strip as it would appear once track 3 takes over.

## Question 2: is play-on a setting?

| Option | What it is | For | Against |
| --- | --- | --- | --- |
| **None** (recommended) | An album always plays on; a single, and the last track, stop at the end | Nothing to learn; it's what every music player does with an album | No way to stop after each track except Pause |
| **Switch** | A "Play on" switch beside Next, on by default, remembered in this browser | An engineer checking one track over and over can turn it off | One more control in a row we just simplified (#226); a setting most people never touch |

Switch: [dark](toggle-desktop-dark.png), [light](toggle-desktop-light.png). "None" is today's transport (the frames
above).

## How the mockups were made

The real pages on the local stack, seeded by [`scripts/seed.spec.ts`](scripts/seed.spec.ts) (three 150 s synthetic
tracks, a Listen only link), driven to a moment by [`scripts/mock.mjs`](scripts/mock.mjs): play, seek, type a draft,
and inject the strip, the line or the switch in the design tokens. Track 3's frames are track 3's page, which is what
the page becomes. Copy is a proposal in our own words. The test audio is a tone, so the waveforms are flat.
