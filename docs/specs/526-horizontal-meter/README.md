# #526 Live meter: horizontal bars on desktop too

- Date: 2026-12-07 (Sprint 12 stretch, epic #527; mockups only, no app code)
- Status: **RG picked A** (card, 2026-12-07)
- Builds on: the #191 live meter as built (the #226 B meter bridge on desktop, two thin bars on a phone), #510's fixed
  readout widths, the #471 two-pane layout at 1280 px, and `docs/design-system.md`. Both themes.

## The question

Every option drops the vertical bridge on desktop, puts the phone's two horizontal bars and scale under the waveform,
and gives the waveform back the bridge's width (about 180 px at 1280). What differs is **where the three readouts
(Peak, Short-term, Momentary) go**:

| Option | Readouts | For | Against |
| --- | --- | --- | --- |
| **A** | In a row under the bars, exactly as on a phone | One meter layout on every screen (the desktop markup goes); what RG liked on the phone | About 30 px taller than B; the row sits left with empty space to its right on a wide card |
| **B** | In a fixed column to the right of the bars | Readouts in one place you can glance at, as today's bridge has them; no extra row | Still two layouts (a phone has no room for the column); bars about 200 px shorter |
| **C** | Moved into the Stats panel, under a LIVE group | The quietest card: bars only | Hidden unless the panel is open, and the panel is a popover that closes when you click elsewhere, so in practice nobody would read them while listening |

**Recommended: A. Decided: A** (RG, 2026-12-07). It's the issue's aim (one layout, the one RG preferred), it deletes the most code, and the extra
row is short. Whatever the choice, values arriving never move the waveform or the bars (#510: fixed-width readouts, and
the E2E width check runs on desktop and phone). B's Short-term and Momentary would get their LUFS unit back (the phone
row hides it to fit).

Not drawn: the bars in the card's header row. The header already holds the file name, Download, Upload and the ⋯ menu,
and on the client's page the version picker; thin bars there would be about 160 px long and read as decoration.

## Frames

Card only, playing (bars, hold ticks and readouts at fixed levels); "over" is the left channel above 0.0 dBTP.

| | Dark | Light |
| --- | --- | --- |
| Today, 1280 | [dark](today-desktop-dark.png) | [light](today-desktop-light.png) |
| Today, 1024 | [dark](today-narrow-dark.png) | [light](today-narrow-light.png) |
| A, 1280 | [dark](A-desktop-dark.png) | [light](A-desktop-light.png) |
| A, 1280, over | [dark](A-desktop-over-dark.png) | [light](A-desktop-over-light.png) |
| A, 1024 | [dark](A-narrow-dark.png) | [light](A-narrow-light.png) |
| B, 1280 | [dark](B-desktop-dark.png) | [light](B-desktop-light.png) |
| B, 1280, over | [dark](B-desktop-over-dark.png) | [light](B-desktop-over-light.png) |
| B, 1024 | [dark](B-narrow-dark.png) | [light](B-narrow-light.png) |
| C, 1280 (Stats open) | [dark](C-desktop-dark.png) | [light](C-desktop-light.png) |
| C, 1280, over | [dark](C-desktop-over-dark.png) | [light](C-desktop-over-light.png) |
| C, 1024 | [dark](C-narrow-dark.png) | [light](C-narrow-light.png) |
| Phone (unchanged under A and B) | [dark](phone-dark.png) | [light](phone-light.png) |

## How the mockups were made

The real track page on the local stack (data from `scripts/seed.spec.ts`), with the live meter's own phone markup shown
on desktop by injected CSS and fixed levels written into the CSS variables it draws from (`scripts/mock.mjs`). The
playhead and time are set by hand. No app code changed. The script targets the meter's markup from before the #526
build, so it records how the frames were made rather than re-running against later code.
