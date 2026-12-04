# Sprint 11 mockup pass: player card (#226 + #405), theme switch (#242), single title and record note (#466)

- Date: 2026-12-04 (Sprint 11, epic #472; mockups only, no app code)
- Status: **waiting for RG** (four picks, below)
- Respects: full-width decision A (#471: two panes from 1280 px, drawn in), the audit's accepted changes (#462-#465,
  drawn in), and `docs/design-system.md`. Both themes, desktop and phone (iPhone 13, 390 px).

## Decisions for RG

| # | Question | Options | Recommendation |
| --- | --- | --- | --- |
| 1 | Where do the live meter (#191) and the version's stats (#190) sit in the player? | **A** readout strip under the transport; **B** meter bridge beside the waveform, stats behind a Stats button | **B** |
| 2 | Where is the theme switch (#242)? | **A** a button in every page's header (studio and client); **B** Profile for engineers, the footer for clients | **A**, with System kept, stored in a cookie (no migration) |
| 3 | Where does a review's note go on the approval record (#466)? | **A** on the first track it covers, the others point to it; **B** a Reviews block above the tracks | **B** |
| 4 | A single's title (#466) | One treatment, as the issue describes: the status joins the meta line, the repeated title row goes | Approve as drawn |

#405 is fixed the same way in A and B (below), so it isn't a separate pick.

## 1. Player card (#226 + #405)

Most of #226 already shipped with #105: our own transport (Previous / Play / Next, time, volume, Match). What's left is
the card around it, and it has to make room for #190 and #191. Both options draw the same made-up numbers (LUFS-I and
sample peak are the versions' real ones).

**Side by side:** studio desktop ([dark](compare/player-studio-desktop-dark.png), [light](compare/player-studio-desktop-light.png)),
studio phone with 3 versions and with 1 ([dark](compare/player-studio-phone-dark.png), [light](compare/player-studio-phone-light.png)),
client ([dark](compare/player-client-dark.png), [light](compare/player-client-light.png)). B's Stats panel open: the
project's Library, `226-player-facelift/player/studio-album-B-stats-*.png`.

**What's the same in A and B (the #405 fix).** The version's name shows once: in the picker, or with one version as the
head's label (`v1 Final, vocal up`), so there's no blank row. Download moves up to that row (an icon button on a phone).
Under it, one details line: the file name (studio only, and only when it differs from the version's name, which is the
file name by default), length, size and the what's-playing tag. On a phone a long file name is cut in the middle, so the
end and the extension stay. The separate `−15.6 LUFS · −6.4 dBFS` line goes: those numbers move into the stats.

**What differs:**

- **A · Readout strip.** A sunken strip under the transport: "At playhead" (L/R bars on −48…0 with peak hold, then
  peak in dBTP, short-term and momentary LUFS) and "This version" (LUFS-I, true peak, sample peak, LRA, PLR, PSR, DR).
  Everything visible without a click. The waveform keeps its full 790 px.
- **B · Meter bridge.** A vertical L/R meter beside the well, the well's height, with the three live readouts next to
  it, like a console's meter bridge. The version's stats are behind a **Stats** button on the details line (the existing
  `Popover`: a table, "Measured at upload"). On a phone the meter becomes two thin bars under the well.

| Measured (dark) | Today | A | B |
| --- | --- | --- | --- |
| Card height, studio desktop | 382 px | 440 px | 346 px |
| Card height, studio phone (3 versions) | 616 px | 892 px | 700 px |
| Waveform width at 1280 px | 790 px | 790 px | about 630 px |

**Why B.** The meter is the thing that moves while you listen, so it belongs next to the waveform, and the stats are
read once per version, so one click is fine. B makes the card shorter than today on desktop, adds about 80 px on a phone
(A adds 280), and reads as studio gear rather than a dashboard. A's horizontal bars under a metrics panel are also close
to the competitor reference #191 names, which we said we wouldn't copy. **What B costs:** the waveform is about a fifth
shorter at 1280 px (630 against 790), and the stats take a click.

**Not decided here:** whether clients see the meter or the stats. The client's card is drawn without both (A and B look
the same for a client); the ADR 0010 amendment for #190 settles who sees what.

## 2. Theme switch (#242)

Dark becomes the default everywhere, whatever the OS; the person can pick Light or System.
[desktop dark](compare/theme-desktop-dark.png), [light](compare/theme-desktop-light.png);
[phone dark](compare/theme-phone-dark.png), [light](compare/theme-phone-light.png).

- **A · Header switch.** A small button with a half-filled circle in the header of every page, the studio's and the
  client's, opening a menu: Dark, Light, System ("Follows your device"). On a phone it stays top right, beside the
  wordmark. One control, in the same place for everyone.
- **B · Profile and footer.** Engineers get an Appearance card in Profile (Dark | Light | System); clients get the same
  three in the review page's footer, beside "Mixdown beta".

**Why A.** A client reviewing in a bright office is the main reason for Light, and A puts it where they'll see it; B's
footer is below a long page on a phone. One control also means one thing to build and test. **Answers to the issue's
open questions:** keep System (some people want the OS to decide), and store the choice in a cookie only, so the server
renders the right theme with no flash and nothing changes in the database. It follows the browser, not the person.

## 3. Approval record: a review's note once (#466)

[desktop dark](compare/record-desktop-dark.png), [light](compare/record-desktop-light.png);
[phone dark](compare/record-phone-dark.png), [light](compare/record-phone-light.png).

- **A · On the first track.** The note stays on the first track the review covers; the other tracks' rows say "Same
  review as 01 Low Tide, with its note".
- **B · Reviews block.** A Reviews card above the tracks: each review once, with when, who, what it decided ("4 tracks:
  2 approved, 2 changes requested") and its note. The track rows keep the verdicts, without the note.

**Why B.** A review is one event, and the note is about the whole project, so it reads best once, on its own. It stays
clear with several reviews, and the track tables get shorter. A keeps each track's history complete on its own but
still makes the reader jump. Same treatment on the client's record and in print.

## 4. A single's title once (#466)

[desktop dark](compare/single-dark.png), [light](compare/single-light.png); [phone dark](compare/single-phone-dark.png),
[light](compare/single-phone-light.png). The track's heading row ("Slow Burn ✎ · In review") goes when the track's title
is the project's; the status tag joins the project's meta line. The client's single page doesn't repeat the title today,
so it doesn't change. Its rename pencil goes with the row: Rename moves into the single's ⋯ menu in the player.

## How the mockups were made

The design audit's local data (`docs/specs/398-design-audit/scripts/`: a 5-track album, a single, a client's comments
and review), then [`scripts/`](scripts/): the real pages on the local stack, rearranged in the browser with injected
styles that use the design system's tokens. `player.mjs` (the player card), `theme-single-record.mjs` (#242, #466),
`compare.mjs` (the side-by-side sheets). The Glasshouse version is renamed "Final, vocal up" with a long file name in
the mockup only, to show the one-version case with a name that differs from its file. Every single shot, both themes,
is in the project's Library under `226-player-facelift/`.

Not checked: the meter's look while moving (the mockups are still frames), and 320 px phones.
