# #190 Mastering stats: the Stats panel, for the studio and clients

- Date: 2026-12-04 (Sprint 11, epic #472; ADR and mockups only, no app code)
- Status: **approved by RG 2026-12-04**: every recommendation below (ADR 0010 amendment accepted in the same PR)
- Builds on: #226 option B as approved (Stats button on the details line, the existing `Popover`; meter bridge beside
  the waveform), #310's match panel, and `docs/design-system.md`. Both themes, desktop and phone (390 px).

## Decisions for RG

| # | Question | Options | Decided (RG, 2026-12-04) |
| --- | --- | --- | --- |
| 1 | Which figures? | The eight drawn: LUFS-I, LUFS-S max, LRA, true peak, sample peak, PLR, PSR, DR | All eight; file info is #505 |
| 2 | Which DR? | **TT DR** (the DR meters' integer, `DR8`); crest factor; leave DR out | **TT DR** |
| 3 | Versions uploaded before this | **A** no backfill, sample peak stands in for the match rule; **B** no stand-in (matching off on those tracks); **C** backfill in this story | **A** (prod is wiped before the beta; #166 keeps the backfill) |
| 4 | Do clients see the #191 live meter? | Yes, like the stats; no, studio only | **Yes** |
| 5 | Help links | A link on **each label** plus one at the foot; one link only | **Each label** (opens the stat's own entry) |
| 6 | Flag a hot peak? | **Over 0** above 0.0 dBTP; flag from −1 dBTP; no flag | **Over 0** (−1 dBTP is explained on the help page, not flagged) |

The measurement details (standards, columns, constraints, who reads what) are in ADR 0010's new section,
"Mastering stats".

## Frames

- **Studio, desktop** ([dark](190-studio-desktop-dark.png), [light](190-studio-desktop-light.png)): the panel open from
  Stats. Three groups (Loudness, Peaks, Dynamics); each label names its measure (`Integrated LUFS-I`, `True peak`
  with dBTP after the value, `Sample peak` with dBFS); each label is a link to its help entry; the foot says how the
  figures were made and links the help page. Widened from 300 to 340 px.
- **Client, desktop** ([dark](190-client-desktop-dark.png), [light](190-client-desktop-light.png)): the same panel and
  words, with the meter bridge (decision 4).
- **Client, phone** ([dark](190-client-phone-dark.png), [light](190-client-phone-light.png)): the panel takes the
  card's width and, where it doesn't fit, scrolls inside (the Popover's rule today).
- **Every case** ([dark](190-states-dark.png), [light](190-states-light.png)): Over 0, Too short (under 3 s; DR under 6 s), Silent,
  uploaded before #190 (new rows "Not measured", one note), never measured.
- **#310's panel after the switch to true peak** ([dark](190-match-panel-dark.png), [light](190-match-panel-light.png)):
  TRUE PEAK column, −1 dBTP in the target note and footnote, and option A's stand-in marked with an asterisk.

The meter bridge is drawn still and only for context: its look is #226 B, its behaviour is #191.

## How the mockups were made

`mock.html` (static HTML with the design system's tokens, the same way as `docs/specs/310-loudness/`), shot in both
themes by `node docs/specs/190-mastering-stats/scripts/shoot.mjs` (Playwright). Made-up figures, consistent with each
other (PLR = true peak − LUFS-I, PSR = true peak − LUFS-S max).

Not checked: a 320 px phone, and how long the panel's labels get in other locales (we have one).
