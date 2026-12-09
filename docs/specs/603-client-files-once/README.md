# #603 Client page: each released track once

Mockups for the client's review page once files are released. Today it lists the tracks twice: the **"Your files are
ready"** card (#583, flow review #541 option A) with a Download per file, and the review **track list** below the
player (play, review status, Withdraw mine). Frames are the real page on the local stack, with each option drawn by
changing its markup (`mock.spec.ts`: copy it into `apps/web/e2e/`, run it, delete it). Named
`603-<option>-<device>-<theme>.png`, phone dark only; full size is in the project Library under `603-client-files-once/`.
`603-today-*` is the page as it is. Same names as #541 (Paper Lanterns, J.M.).
Status: **A picked by RG (card, 2026-12-09)**; built in PR #604. Singles keep their one file in the card.

## The pick
- **A, downloads in the track list (recommended)** (`603-A-*`): the card keeps only its heading, summary and
  **Download all** (computers only, ADR 0025). Each track row in the track list gets its own Download button, in a FILE
  column. A line under the list points to the checksums on the approval record. Why: the track list is already there,
  playing and showing the review, and on a phone, where there's no Download all, the client downloads each track from
  the row they already use. This is close to #541's option B, which lost to A; what's new is that the card remains as
  a banner for Download all, so the files still lead the page.
- **B, the Files card replaces the track list** (`603-B-*`): after release, the track list goes. Each file row plays
  its track (the open one marked as the list marks it) and downloads it, and shows the review line under the file name.
  Changing a verdict or Withdraw mine moves behind "Change your review". Cost: after a release, the review controls are
  one step further away.
- **C, keep both, fold the files** (`603-C-*`): the card shrinks to its heading line, with each file behind an
  "Each file" disclosure. The smallest change, but the list is still there twice once opened.

## Both A and B
- **Extra files** (#358) aren't tracks. In A they stay as rows in the banner card under Download all. In B they follow
  the tracks in the one list, as today. (These frames have none.)
- **Locked** (Require payment): A shows a padlock in each row's FILE column, and B shows it in each file row, as the
  card does today. **Withdrawn**: the card's one line, and no FILE column.
- No migration: the page already reads everything.
