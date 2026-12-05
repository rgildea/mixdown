# Sprint 12 mockup pass: delivery (#455, #427, #103, #358, #359)

- Date: 2026-12-05 (Sprint 12, epic #527; mockups only, no app code). Issue #528.
- Status: **approved** (RG, 2026-12-05): B for 1 and 2, 3 to 5 as drawn
- Follows ADR 0025 (accepted 2026-12-03) and its answers; `docs/design-system.md`; the two panes from 1280 px (#471).
- Every frame in dark and light, desktop (1280) and phone (iPhone 13). Here: desktop in both themes and phone in dark,
  at half size in `frames/`. All four of each, full size: the project's Library, `528-delivery/`.
- Made on the local stack with `scripts/seed.spec.ts` (an approved album, a single, a project never shared), then
  `scripts/mock.mjs`: the real pages with injected markup in the design tokens. Copy is a proposal, in our own words.
- Not drawn: the stretch stories #492 (help page) and #526 (horizontal meter on desktop). They can follow in this PR.

## Decisions for RG

| # | Story | Question | Options | Recommendation |
| --- | --- | --- | --- | --- |
| 1 | #103 + #358 | Where does the studio release files? | **A** a dialog from a **Release files** button in the project header; **B** its own page (`/projects/:id/delivery`) | **B** |
| 2 | #455 | When is the preview copy made? | **A** before the upload, as AIFF's FLAC copy is today; **B** after: the original uploads and plays first | **B** |
| 3 | #103 | Does a delivery render become the current version? | One treatment: **no** (ADR 0025's recommendation); it shows as "Delivery render" | Approve as drawn |
| 4 | #427 | First-share questions and the client's player per mode | One treatment | Approve as drawn |
| 5 | #359 | The client's files on the review link | One treatment: a **Files** card above the player | Approve as drawn |

## 1. Release files (#103, #358): dialog or page

Both show the same content in the same order: **Tracks** (one row per track: the version that goes out, picked from a
menu, its file size and SHA-256 and why it's the default: "Approved by J.M." or "Delivery render of approved v2"; an
unapproved track gets a warning and still goes out, never blocked), **Extra files** (#358), and **Payment**: Free
download or Require payment, two choices with neither picked, so Release stays disabled until the studio picks one.
On a Listen only project, Require payment says that clients already hear full quality before they pay (ADR 0025).
On an Open project (downloads on before release), which the database refuses with Require payment, the choice is
disabled with "To require payment, turn off “Allow downloads before release” in Share first"
([desktop dark](frames/103-release-B-page-open-desktop-dark.png), [light](frames/103-release-B-page-open-desktop-light.png)).

| Frame | A · dialog | B · page |
| --- | --- | --- |
| Ready to release | [desktop dark](frames/103-release-A-dialog-ready-desktop-dark.png), [light](frames/103-release-A-dialog-ready-desktop-light.png), [phone](frames/103-release-A-dialog-ready-phone-dark.png) | [desktop dark](frames/103-release-B-page-ready-desktop-dark.png), [light](frames/103-release-B-page-ready-desktop-light.png), [phone](frames/103-release-B-page-ready-phone-dark.png) |
| No payment choice yet | [desktop](frames/103-release-A-dialog-nochoice-desktop-dark.png), [phone](frames/103-release-A-dialog-nochoice-phone-dark.png) | [desktop](frames/103-release-B-page-nochoice-desktop-dark.png), [phone](frames/103-release-B-page-nochoice-phone-dark.png) |
| Version menu open | [desktop](frames/103-release-A-dialog-picker-desktop-dark.png) | [desktop](frames/103-release-B-page-picker-desktop-dark.png) |
| Extras uploading, retrying, too big (#358) | [desktop](frames/103-release-A-dialog-uploading-desktop-dark.png), [phone](frames/103-release-A-dialog-uploading-phone-dark.png) | [desktop](frames/103-release-B-page-uploading-desktop-dark.png), [phone](frames/103-release-B-page-uploading-phone-dark.png) |
| After release: withdraw, release again | [desktop](frames/103-released-A-dialog-desktop-dark.png), [phone](frames/103-released-A-dialog-phone-dark.png) | [desktop](frames/103-released-B-page-desktop-dark.png), [phone](frames/103-released-B-page-phone-dark.png) |

**Why B.** Extra files can be gigabytes and take minutes (#21 retries a failed upload by itself): a page can stay open while they upload, has
room for the per-track list on a phone (the dialog becomes a sheet taller than the screen), and is where the delivery
lives afterwards (released state, withdraw, release again, and later the download log #360). It also gives the
delivery a URL to come back to. B is drawn in the one-column 960 px layout, header included (RG's rule for a dense
page that isn't two panes, #533). **What B costs:** one more route and a step away from the tracks; A keeps everything on
the project page. Either way, uploads keep going if the studio leaves (the app-wide queue, #365).

**Extra files (#358), the same in A and B.** A drop zone ("any type, up to 2 GB each"), the project's total against
20 GB, and one row per file: uploading (bar, bytes, time left, Cancel), retrying when the connection drops ("Retrying (1 of 2)", the
file starts again; after two failed retries "Upload failed" with Try again; ADR 0003, Ryan OK 2026-12-05, replacing
the approved Paused/Resume row), done (size and SHA-256, Remove), and refused when over 2 GB (the error names the file and the
cap; going over the 20 GB total gets the same kind of line). Release waits until every upload has finished.

**On the project page (both options).**
- Header: **Release files** joins Share. On a project with approvals it takes the one amber action and Add track steps
  down to secondary; once released it reads **● Delivered** (green dot, like Share's), opening the delivery.
  [desktop](frames/103-deliver-instead-desktop-dark.png).
- **"Deliver v3 instead of approved v2"** ([desktop dark](frames/103-deliver-instead-desktop-dark.png),
  [light](frames/103-deliver-instead-desktop-light.png), [phone](frames/103-deliver-instead-phone-dark.png)): right
  after a new version of an approved track uploads, a line under its row asks whether it's the file to deliver in the
  approved version's place (a re-render, new tags) or a new mix for review. "New mix for review" dismisses it and
  changes nothing.
- **Released** ([desktop dark](frames/103-released-page-desktop-dark.png), [light](frames/103-released-page-desktop-light.png),
  [phone](frames/103-released-page-phone-dark.png)): "Delivered Dec 5" in the meta line; each row's status says which
  version was delivered ("Delivered v3 for approved v2"); a newer version gets the line **"v3 is newer than delivered
  v2. Release again to send it."**

## 2. Preview copy on the upload row (#455)

[A desktop dark](frames/455-upload-A-desktop-dark.png), [light](frames/455-upload-A-desktop-light.png),
[phone](frames/455-upload-A-phone-dark.png); [B desktop dark](frames/455-upload-B-desktop-dark.png),
[light](frames/455-upload-B-desktop-light.png), [phone](frames/455-upload-B-phone-dark.png).

- **A · copy first.** "Making a preview copy… 42%", then the upload, as AIFF's FLAC copy works today. One flow, but
  every upload waits for the encode before a byte goes up, on every project.
- **B · original first.** The original uploads as today and plays at once ("v4 uploaded"); then "Making a preview
  copy… 42%" on the same row, and the copy uploads. Until it's in, clients on a Preview project don't get that
  version (ADR 0025: never the original), and everyone else hears it straight away.

**Why B.** Most projects aren't on Preview, so they shouldn't wait for a copy they don't use yet; the studio can listen
while it encodes. **What B costs:** a second step to keep alive ("Keep this tab open"), and on a Preview project the
version reaches clients a few seconds later. If the tab closes before the copy is made, the version stays without one:
clients on a Preview project can't play it, and a project can't be switched to Preview while a current version lacks a
copy (ADR 0025). The row then says **Preview copy missing** with **Make it now**, which makes the copy from the
original in the browser ([desktop dark](frames/455-copy-missing-desktop-dark.png),
[light](frames/455-copy-missing-desktop-light.png), [phone](frames/455-copy-missing-phone-dark.png)). A server encode
(#451) would remove this case. AIFF keeps its FLAC copy first (it can't play without it).

## 3. A delivery render isn't the current version (#103)

Drawn as ADR 0025 recommends: marking v3 as Low Tide's delivery render leaves v2 current (what clients review), and the
player names v3 "Delivery render" ([released page](frames/103-released-page-desktop-dark.png)). The record shows both
files by hash. If you'd rather a render became current, say so; nothing else in the frames changes.

## 4. What clients get before release (#427)

**First share** (a project never shared): the Share dialog asks two questions before it makes the link.
- Unanswered: Create share link is disabled ("Answer the first question…").
  [desktop dark](frames/427-first-share-unanswered-desktop-dark.png), [light](frames/427-first-share-unanswered-desktop-light.png),
  [phone](frames/427-first-share-unanswered-phone-dark.png)
- **Get paid? Yes** → clients hear the preview; the downloads question is hidden.
  [desktop](frames/427-first-share-paid-preview-desktop-dark.png), [phone](frames/427-first-share-paid-preview-phone-dark.png)
- Yes, then "Let them hear full quality" → a caution, and downloads shown but **disabled** with the hint "Turn off
  “Get paid” to allow downloads". [desktop](frames/427-first-share-paid-lossless-desktop-dark.png),
  [phone](frames/427-first-share-paid-lossless-phone-dark.png)
- **No**, downloads on → a caution that clients can download and pass files on before release.
  [desktop](frames/427-first-share-free-downloads-desktop-dark.png), [phone](frames/427-first-share-free-downloads-phone-dark.png)
- On a project where "Get paid" is No, while a delivery released with Require payment waits for payment, "Allow downloads before release" is disabled with "Not while the
  released files wait for payment. Mark the delivery paid, or withdraw it, first." (the database refuses `open` then).
  [desktop](frames/427-share-live-unpaid-desktop-dark.png), [phone](frames/427-share-live-unpaid-phone-dark.png)
- Later, the same two questions sit in the live link's dialog under "What clients get before release".
  [desktop dark](frames/427-share-live-desktop-dark.png), [light](frames/427-share-live-desktop-light.png),
  [phone](frames/427-share-live-phone-dark.png)

**The client's player.** Open is today's page (Download shown). **Listen only:** no Download, nothing else changes
([desktop](frames/427-client-listen-desktop-dark.png), [phone](frames/427-client-listen-phone-dark.png)); the page
doesn't announce a lock that isn't one. **Preview:** no Download, the format tag reads "Preview 192k", and one line
says "You're hearing a preview copy (192 kbit/s). Full-quality files come when Northside Studio releases them."
([desktop dark](frames/427-client-preview-desktop-dark.png), [light](frames/427-client-preview-desktop-light.png),
[phone](frames/427-client-preview-phone-dark.png)).

## 5. The client's files (#359)

A **Files** card at the top of the left pane, above the player: once there's a delivery it's what the client came back
for. Each file with its name and size and its own Download; **Download all (zip)** on desktop (built in the browser,
#384); on a phone, per-file downloads only (ADR 0025).
- Released: [desktop dark](frames/359-client-released-desktop-dark.png), [light](frames/359-client-released-desktop-light.png),
  [phone](frames/359-client-released-phone-dark.png)
- Ready once paid: files listed with a lock, no downloads.
  [desktop](frames/359-client-paid-desktop-dark.png), [phone](frames/359-client-paid-phone-dark.png)
- Withdrawn: one line, no files. [desktop](frames/359-client-withdrawn-desktop-dark.png), [phone](frames/359-client-withdrawn-phone-dark.png)
- None: today's page, unchanged.

On a phone the card is long (9 files) and pushes the player down; if that bothers you, the build can fold it after
five rows ("Show all 9").
