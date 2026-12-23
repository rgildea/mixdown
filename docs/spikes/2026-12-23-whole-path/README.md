# Spike #918: the whole path, as studio and client

- Date: 2026-12-23 (Sprint 20, epic #921)
- Question: can one project go from the first sign-in to paid delivery without anything blocking, confusing or slowing
  either side, and does anything stop the first invites?
- Status: **in progress**. The rehearsal on the local stack is done; production, Safari and the iPhone are not.

## What was walked, and where

| Where | What | State |
|---|---|---|
| Local stack, production build, Chromium | The whole path twice on `main` at a8ff007 (Sprint 19 included), through the UI only: invite email, welcome, New project (3 tracks), share with payment required, listen, comment, review, reply, v2, approve, release, mark as paid, download, approval record. One run had the studio at 1440 px and the client at iPhone 13 size, the other the reverse; two more runs with the themes swapped covered every step but the v2 upload | Done 2026-12-23 |
| Local stack, Mailpit | The invite, comment, review, all-approved, new-version and files-ready emails, with the waiting times skipped by backdating the queue | Done 2026-12-23 |
| Production | The same path from New project on, in RG's studio with one test project | Not started |
| Safari on a Mac, iPhone | RG's hand checks | Not started |

Production's public pages (home, sign in, terms, stats help) also load at both widths with no sideways scroll.

## Findings so far (rehearsal)

Nothing blocked the path. No page scrolled sideways at either width, and the browser console stayed free of errors on the local stack.

| # | Side | Finding | Rank |
|---|---|---|---|
| F1 | Client | After a new version, a returning client lands on "Welcome back" and then on track 1, already approved. The bar still says "Review sent · the studio has it". Only an "In review" tag in the track list shows that track 2 waits for them. | Gets in the way |
| F2 | Studio | "Get paid before files go out?" answered Yes at Share, then Release files asks Free download or Require payment again with nothing picked. ADR 0025 says the release starts from the Share answer, and RG accepted that fix in the December 15 review (S13). | Gets in the way |
| F3 | Client | On a phone, "Your files are ready" has no download in it. The buttons are in the track rows, below the whole player. (No Download all on a phone is ADR 0025's choice; where the pointer sits isn't.) | Small |
| F4 | Studio | After a review that asks for changes, the project opens on track 1, not on the track with the request. Overlaps #229. | Small |
