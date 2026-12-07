# #492 Help page: what the stats mean

- Date: 2026-12-07 (Sprint 12 stretch, epic #527; mockups only, no app code)
- Status: **approved by RG 2026-12-07** (layout B; decisions 2 and 3 as recommended; copy as drawn)
- Builds on: the #190 Stats panel as approved (each label a link to its entry, "What these numbers mean" at the foot,
  opening in a new tab: `docs/specs/190-mastering-stats/`, decision 5), the #505 FILE group, the #191 live meter, the
  `/terms` page as the pattern for a public page, and `docs/design-system.md`. Both themes, desktop and phone (390 px).

## Decisions for RG

| # | Question | Options | Recommended (decided) |
| --- | --- | --- | --- |
| 1 | Layout | **A** one reading column like `/terms` (680 px), contents as a grid under the intro; **B** the 960 px reading layout with a sticky contents rail on the left | **B**: about 20 entries, and someone arriving at `#true-peak` from the panel still sees every other figure and where they are. On a phone A and B are the same. **Decided: B** (RG, 2026-12-07). |
| 2 | Entries beyond #190's eight figures | Also the FILE group (#505) and the live meter's readouts (#191); #190's only | **Decided: also FILE and the meter** (RG, 2026-12-07): they're in the same card and clients see them. FILE labels link like the others; the meter's readouts don't (small and moving), the panel's foot link covers them. |
| 3 | Worked example (a mock Stats panel with each part pointed out)? | Yes; no | **Decided: no** (RG, 2026-12-07): each label lands on its own entry, and the "Not an engineer?" box answers "should I worry?". |

Not a question: the page is `/help/stats`, standalone and public (signed out and from a review link), like `/terms`;
the marketing site (#152) is later and can link to it. There is no `/help` index yet. Anchors are the Stats panel's row
keys (`#integrated`, `#true-peak`, `#dr`, …) so the build links each row by its key.

## Frames

- **A, top** ([dark](A-top-dark.png), [light](A-top-light.png)) and **opened from the panel** at `#true-peak`
  ([dark](A-true-peak-dark.png), [light](A-true-peak-light.png)): the entry is highlighted (accent surface and rule)
  and scrolled to the top.
- **B, top** ([dark](B-top-dark.png), [light](B-top-light.png)) and **at `#true-peak`**
  ([dark](B-true-peak-dark.png), [light](B-true-peak-light.png)): the rail stays in view and marks the entry.
- **Phone** ([top dark](phone-top-dark.png), [top light](phone-top-light.png), [at #true-peak dark](phone-true-peak-dark.png),
  [light](phone-true-peak-light.png)): contents in two columns, each entry's rows stacked.

Each entry: the label exactly as the panel shows it (with its measure and unit), one plain sentence, then up to three
rows: how we measure it (the standard in one line), typical values, what it doesn't tell you. Groups follow the panel's
order (File, Loudness, Peaks, Dynamics), then the live meter and the states with no figure (Too short, Silent, Not
measured, Loudness not measured).

## The copy

The draft words are in the frames (and in `mock.html`'s `GROUPS`). They are our own, and each "how we measure it" is
checked against `src/lib/loudness-rules.ts`, `meter-rules.ts`, `file-info-rules.ts` and ADR 0010 (for example the
"Too short" lengths: 0.4 s for LUFS-I and PLR, 3 s for LUFS-S, LRA and PSR, 6 s for DR). The typical values are
rough, widely quoted ranges, not rules; RG may want to change them. The streaming figures (most services about
−14 LUFS, Apple Music about −16) are as published at the end of 2026 and can change.

## How the mockups were made

`mock.html` (static HTML with the design system's tokens, like `docs/specs/190-mastering-stats/`), shot in both themes
by `node docs/specs/492-help-page/scripts/shoot.mjs` (Playwright). The theme switch and wordmark are drawn roughly.

Not checked: a 320 px phone.
