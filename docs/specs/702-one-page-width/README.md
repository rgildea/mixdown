# #702 One page width

Mockups for the one-column pages (Profile and Release files here; Delivery, Approval record, help and Terms follow the
same rule). Today Profile is a 448 px column at the left of the 1280 shell and Release files is a 960 px column centred in
it, so the title jumps sideways between pages (UI/UX review #627, finding S3). Frames are the real pages on the local
stack at 1440 x 900 (the review's desktop width) and 390 (iPhone 13), with each option drawn by changing their markup
(`mock.spec.ts`: copy it into `apps/web/e2e/`, run it, delete it). Half size here; full size is in the project Library
under `702-one-page-width/`.

**Start with `702-compare-titles-dark.png`:** the top of Projects, Profile and Release files for today, A and B, with a
red line at the wordmark's left edge.

Status: **A picked by RG (card, 2026-12-17).**

## The pick
- **A, the header stays; the column starts at the wordmark (recommended)** (`702-*-A-*`): the shell stays 1280 on every
  page, as `docs/design-system.md` (Size) says, so the header never moves. One-column pages are a `max-w-shell` (960)
  column with no `mx-auto`, so the back link and title start at the wordmark's x, as on Projects and the project page.
  At 1440 the right 320 px of the shell is empty. Profile's cards grow from 448 to 960; their fields keep today's width.
- **B, these pages narrow the whole shell to 960** (`702-*-B-*`): header and page are one 960 column, centred, so the
  title lines up with the wordmark on the page itself, as RG's 2026-12-05 rule ("960 one-column layout, header too")
  first read. Cost: the wordmark, Profile link and Sign out jump 160 px between Projects (1280) and these pages, the
  jump this story exists to stop, moved into the header.

No third option: centring a 960 column under a 1280 header is today's Release files, which RG's rule rules out.

## Both
- Phone: the same in A and B (`702-*-A-phone-*`), and the same as today: every page is full width with a 16 px gutter.
- Print of the Approval record is unchanged: print already drops the shell padding (`print:p-0`).
- No migration; layout classes only (`apps/web/src/app/profile/`, the `max-w-shell` pages).
