# Flow review: delivery and download (#541)

- Date: 2026-12-07 (Sprint 13, epic #580; the sprint's one design pass). Spike: write-up and mockups, no app code.
- Status: **approved** (RG, 2026-12-07): A for choice 1 (card), and the six single treatments as drawn.
- Flow: a project is approved → the studio releases files (ADR 0025, #103, #358, #94) → the client downloads them
  (#359). Part of #536 (critical flows before the private beta, #145). Same method as #535.
- Walked on the local stack with the code on `main` after Sprint 12 (#581): an album of five tracks, four approved and
  one with changes asked, shared Listen only, released free with two extra files; a single shared with Get paid = Yes
  (clients hear the preview), released with Require payment, then marked paid; the album's delivery withdrawn.
- Frames here: desktop (1280) in dark and light, phone (iPhone 13) in dark, at half size. Every frame full size, phone
  light too: the project Library, `541-delivery-flow/`. Brief states (under a second) were held open by slowing the
  request in the script and shot once, desktop dark.
- Scripts: `scripts/seed.spec.ts` (data), `scripts/walk.mjs` then `scripts/walk2.mjs` (the walk; the first run stopped
  at step 11 because a returning client lands on the link's landing page, which is finding 9, so the second part opens
  the review page directly), `scripts/rerelease.mjs` and `scripts/mock.mjs` (mockups: the real pages with injected
  markup in the design tokens). Copy is a proposal, in our own words.
  The scripts are a record of the walk: they use absolute paths from the cloud session that made them (`/tmp/s541/`,
  `/home/user/mixdown/`, audio in `/tmp/claude-0/audit/audio/`), so edit those to re-run them.

## Decision for RG

| # | Question | Options | Recommendation |
| --- | --- | --- | --- |
| 1 | Where does the client find the released files? | **A** one "Your files are ready" card that leads the page, above the track; **B** no card: a short banner, and each file in its track's row | **A** |
| 2 | Everything else (findings 1 to 8 and 10 to 14) | One treatment each, below | Approve as drawn |

## The states, in order

Each: what it's for, and whether it's **jarring** (layout jump, flash, content moving), **useless** (shows nothing the
person needs) or fine.

### Studio

| # | State | Frames | What it's for | Verdict |
| --- | --- | --- | --- | --- |
| S1 | Project page, approvals in: **Release files** is the amber action, "4 of 5 approved" | [desktop](before/01-studio-approved-desktop-dark.png), [light](before/01-studio-approved-desktop-light.png), [phone](before/01-studio-approved-phone-dark.png) | Says the project is ready to deliver | Fine |
| S2 | A re-render of an approved track uploading, then just uploaded: v3 becomes **Current** and "in review", the count drops to **3 of 5 approved**, a preview line and the question "Is v3 the file to deliver…?" appear | [uploading](before/05a-studio-render-uploading-desktop-dark.png), [just uploaded](before/05b-studio-render-just-uploaded-desktop-dark.png), [question](before/05c-studio-render-question-desktop-dark.png) ([light](before/05-studio-render-question-desktop-light.png), [phone](before/05-studio-render-question-phone-dark.png)) | Lets the studio say a new file is the delivery render | **Jarring** (finding 1) |
| S3 | **Deliver v3 instead**: "Saving…", then v2 is current again, the count goes back to 4 of 5, the player keeps v3 ("Delivery render", **Make v3 current**) and the Comments card drops ~110 px | [saving](before/06a-studio-render-saving-desktop-dark.png), [after](before/06b-studio-render-marked-desktop-dark.png) ([light](before/06-studio-render-marked-desktop-light.png), [phone](before/06-studio-render-marked-phone-dark.png)) | Puts "current" back where it was | **Jarring** (findings 1, 2) |
| S4 | Release files page: tracks with the version going out, extra files, payment with nothing picked, Release disabled with a hint | [desktop](before/07-studio-release-form-desktop-dark.png), [light](before/07-studio-release-form-desktop-light.png), [phone](before/07-studio-release-form-phone-dark.png); [version menu](before/08a-release-version-menu-desktop-dark.png) | Pick what goes out and on what terms | Fine |
| S5 | Free picked; extra files uploading (Release waits), then done | [free](before/08b-release-free-picked-desktop-dark.png), [uploading](before/08c-release-extras-uploading-desktop-dark.png), [done](before/08d-release-extras-done-desktop-dark.png) | Extras with the delivery | **Content moves** (finding 3) |
| S6 | "Releasing…", then the **Delivery** page: Released, the items with their hashes, Withdraw…, Done, Release again… | [releasing](before/09a-releasing-desktop-dark.png), [released](before/09b-released-desktop-dark.png) ([light](before/09-studio-delivery-desktop-light.png), [phone](before/09-studio-delivery-phone-dark.png)) | The record | **Dead end** (finding 4): nothing says the client hasn't been told, or how to tell them |
| S7 | **Done** → project page: "Delivered Dec 7" tag, ● Delivered in the header, each status "Delivered v1" | [desktop](before/10-studio-project-delivered-desktop-dark.png), [light](before/10-studio-project-delivered-desktop-light.png), [phone](before/10-studio-project-delivered-phone-dark.png) | Where the project stands | Fine; the delivered state is said three times (finding 5) |
| S8 | Require payment on the single: form, then Delivery with **Waiting for payment** and **Mark as paid**; the project page says "Delivered Dec 7 · waiting for payment", "Delivered v1" and ● Waiting for payment, and a "Note from the latest review: No note" card | [form](before/13a-single-release-required-desktop-dark.png), [delivery](before/13-studio-single-waiting-desktop-dark.png) ([light](before/13-studio-single-waiting-desktop-light.png), [phone](before/13-studio-single-waiting-phone-dark.png)), [project](before/14-studio-single-project-waiting-desktop-dark.png) ([phone](before/14-studio-single-project-waiting-phone-dark.png)) | Payment held | **Said three times**, and an empty note card (finding 5) |
| S9 | Marked paid | [desktop](before/16-studio-single-paid-desktop-dark.png), [phone](before/16-studio-single-paid-phone-dark.png) | Unlocks the client | Fine |
| S10 | **Withdraw…** confirm, then the page silently becomes a blank **Release files** form; the project page goes back to S1 with no trace | [confirm](before/18a-withdraw-confirm-desktop-dark.png), [after](before/18b-after-withdraw-desktop-dark.png), [project](before/20-studio-project-withdrawn-desktop-dark.png) | Stop downloads | **Useless** feedback (finding 6) |

### Client

| # | State | Frames | What it's for | Verdict |
| --- | --- | --- | --- | --- |
| C1 | Before release (the single, on the preview): "You're hearing a lower-quality preview…", no Download | [desktop](before/03-client-before-single-preview-desktop-dark.png), [light](before/03-client-before-single-preview-desktop-light.png), [phone](before/03-client-before-single-preview-phone-dark.png) | Listen and review | Fine |
| C2 | Released, but **nothing tells the client**: no email (that's #456) and the link they were given opens the same "shared mixes with you · Listen" landing as on day one | [landing desktop](before/11a-client-link-landing-after-release-desktop-dark.png), [phone](before/11a-client-link-landing-after-release-phone-dark.png) | Getting back in | **Useless** (finding 9) |
| C3 | Review page, released: a **Files** card of 7 rows above the player, under the "01 Low Tide" heading; the player moves down ~500 px (on a phone, a full screen); the review card still asks to **Submit review** ("1 not reviewed"); no Download all | [desktop](before/11-client-after-release-album-desktop-dark.png), [light](before/11-client-after-release-album-desktop-light.png), [phone](before/11-client-after-release-album-phone-dark.png) | Download | **Jarring** and half-useful (findings 7, 8, 10) |
| C4 | A file's Download: the button disables briefly, then the browser saves `low_tide_master_gapless.mp3`; the page doesn't change, and the same happened on the phone emulation (real iPhone Safari not checked) | [busy](before/12a-client-download-busy-desktop-dark.png), [after](before/12b-client-after-download-desktop-dark.png) | Download one file | Fine; 7 clicks for an album (finding 10) |
| C5 | Require payment, unpaid: "Ready once paid", files with a lock; the player still says **"Full-quality files come when Northside Studio releases them"**, but they were released | [desktop](before/15-client-single-locked-desktop-dark.png), [light](before/15-client-single-locked-desktop-light.png), [phone](before/15-client-single-locked-phone-dark.png) | Tell them it's waiting on payment | **Contradicts itself** (finding 11) |
| C6 | Paid: Files card with Download **and** the player's own Download for the same file | [desktop](before/17-client-single-paid-desktop-dark.png), [phone](before/17-client-single-paid-phone-dark.png) | Download | Two buttons for one file (finding 8) |
| C7 | Withdrawn: one line in the Files card | [desktop](before/19-client-withdrawn-desktop-dark.png), [phone](before/19-client-withdrawn-phone-dark.png) | Say why the files went | Fine |

## Findings

1. **A re-render flips the track into review and back** (S2, S3). Uploading v3 of an approved track makes it current
   and "in review", drops the approved count, shows a preview line, then asks what it was. Answering puts everything
   back. The question comes after the damage. On a real project the client could open the link in between and see a
   track waiting for their review.
2. **The player keeps the render after it stops being current** (S3): "Make v3 current" appears and the Comments card
   drops ~110 px.
3. **Extra files swap places when they finish** (S5): while uploading, the list is in pick order (artwork, credits);
   when done, newest first (credits, artwork).
4. **Release ends in a dead end** (S6). The studio's real next step is telling the client, and the page says nothing
   about it: no link to copy, no word on whether anyone gets an email (#456 will send one, but only to addresses that
   opted in, #262), and no place for who downloaded what (#360).
5. **The delivered state is said three times on the project page** (S7, S8): a meta tag, the header button and each
   status cell; on a single with Require payment, two tags and the button. The single also shows a "Note from the latest
   review: No note" card.
6. **Withdraw gives no feedback** (S10): the page turns into an empty release form, as if nothing had ever been
   released. The record keeps it, but nothing on screen does.
7. **The Files card shifts the whole page** (C3): seven rows land above the player on a page the client has used for
   weeks, under the "01 Low Tide" heading, though it's about the whole project.
8. **Two ways to download the same file** (C3, C6): the Files card's row and the player's Download.
9. **The link doesn't know the files are out** (C2): a client coming back, including from #456's email, sees "shared
   mixes with you · Listen" and has to press Listen to find the files.
10. **The page still asks for a review after delivery** (C3), and an album takes one click per file (Download all is
   #384; ADR 0025: on phones, one file at a time).
11. **Locked copy contradicts itself** (C5): the player promises files "when the studio releases them" after release.
12. **The client isn't told how to pay** (C5): Mixdown takes no money (ADR 0025), and the studio has nowhere to say
   "invoice sent" or how. Not drawn: a later idea (a note to the client on release), filed separately if RG wants it.
13. No email at release: expected, it's #456 (Mailpit had none). Not a flow defect, but the flow is incomplete without
   it, which is why the studio's "Released" panel (finding 4) says who will be emailed.
14. Fine as they are: the release form (tracks, warnings on unapproved tracks, payment with no default), the
   Waiting for payment panel, the withdrawn line on the client's page, the download itself.

## The proposed flow

**Studio:** approved → (a re-render is declared **before** it uploads) → Release files page → **Released to J.M.**
panel with the link and who gets emailed, downloads under it (#360 fills it) → project page says "Delivered" once →
Withdraw leaves a line that says it happened.

**Client:** the link (or #456's email) lands on "Your files … are ready" → the review page leads with the files, Download
all on a computer → the review folds to one line → locked says "once paid", not "once released".

### 1. The client's released files: A or B

| | A · one Files card that leads | B · files in the track sheet |
| --- | --- | --- |
| Frames | [desktop dark](mockups/A-client-released-desktop-dark.png), [light](mockups/A-client-released-desktop-light.png), [phone](mockups/A-client-released-phone-dark.png) | [desktop dark](mockups/B-client-released-desktop-dark.png), [light](mockups/B-client-released-desktop-light.png), [phone](mockups/B-client-released-phone-dark.png) |
| What | "Your files are ready" across the full width, **above** the track heading (it's the project's, not the track's), Download all (30 MB) on a computer, then each file | A one-line green banner with Download all; a download button at the end of each track row; extra files as rows under the tracks |
| Page jump on release | One card arrives above everything, the player moves down once | Small: a banner and a button per row; the player barely moves |
| Phone | Files first, then the player; no Download all ("one at a time on a phone", ADR 0025) | The banner, then each file in its row |
| Costs | The player is below the fold on a phone once released | The file name and size aren't shown (the row has the title); the delivered file can differ from the version the row plays (a delivery render), which the row has to explain |

**Why A.** After release the page's job changes from reviewing to collecting. A says so at the top, keeps each file's
name and size together, and doesn't mix "the version you're hearing" with "the file you're getting" in one row, which B
would have to explain whenever a delivery render or an unapproved track goes out. A's cost (one jump, on the one visit
where the files are new) is the point of the visit.

Both: the player's own Download goes once files are released (finding 8), and **Your review** folds to one line, "You
approved 4 tracks and asked for changes on Coda, Dec 7. Change your review" (finding 10). Reviews stay possible (a
release doesn't close them); they just stop leading.

### 2. One treatment each

- **The link after release** (finding 9): [desktop](mockups/client-landing-desktop-dark.png),
  [light](mockups/client-landing-desktop-light.png), [phone](mockups/client-landing-phone-dark.png). "Your files for
  Paper Lanterns are ready", "Northside Studio released 7 files (30 MB) on Dec 7", **Open your files**. Locked: "…ready
  once paid". Withdrawn: the landing as today. **Only for a visitor whose own session already holds a grant on the
  link's project**, read through RLS as that user: cookie-less visitors, link previews (chat apps unfurling the link)
  and anyone without a grant keep today's generic landing, which shows only whether the link is live and the studio
  name (#20, #80). No new anon-callable function returns the project's title or delivery state for a token; a
  token-only path would be an ADR question for RG (ADR 0005, 0020).
- **Locked until paid** (finding 11): [desktop](mockups/client-locked-desktop-dark.png),
  [light](mockups/client-locked-desktop-light.png), [phone](mockups/client-locked-phone-dark.png). "Your files are ready
  once paid", "you don't need to do anything else on this page"; the player: "until the studio marks your payment as
  received".
- **Released to J.M.** (finding 4): [desktop](mockups/studio-released-next-desktop-dark.png),
  [light](mockups/studio-released-next-desktop-light.png), [phone](mockups/studio-released-next-phone-dark.png). On the
  Delivery page, above the record: what clients see, who Mixdown emails (the count of opted-in addresses, masked; "nobody
  opted in, so tell J.M. yourself" when none), the link with **Copy link**, and **Downloads** (#360 fills it; "No
  downloads yet" until then). The email line ships with #456; before it, the panel says only "tell J.M. yourself".
- **A re-render is declared before it uploads** (findings 1, 2): [desktop](mockups/studio-upload-asks-desktop-dark.png),
  [light](mockups/studio-upload-asks-desktop-light.png), [phone](mockups/studio-upload-asks-phone-dark.png). Upload vN
  on an approved track asks first: "The file to deliver instead of v1" (stays out of review, v1 stays current and
  approved) or "A new mix for review". Nothing flips and back; the after-upload question goes. Same choice, same
  function (`mark_delivery_render`), asked earlier. The player stays on the current version.
- **The project header says it once** (finding 5): [desktop](mockups/studio-header-once-desktop-dark.png),
  [light](mockups/studio-header-once-desktop-light.png), [phone](mockups/studio-header-once-phone-dark.png). The header
  button (● Delivered / ● Waiting for payment) carries it; the meta tag goes; the status cells keep "Delivered v3 for
  approved v2" (per track, so it's information, not repetition); the empty "No note" card doesn't render.
- **Withdrawn leaves a line** (finding 6): [desktop](mockups/studio-withdrawn-desktop-dark.png),
  [light](mockups/studio-withdrawn-desktop-light.png). "Withdrawn Dec 7, 22:14 by R.G. J.M. can't download the files any
  more; 3 downloads happened before that." (the count with #360). The drawn count is made up.
- **Extra files keep their order** (finding 3): the order they were added in, before and after the upload. No frame.

## Build stories this would become

- The client's side (choice 1, landing, locked copy, review folded, one Download): one story, `needs-design` off once
  RG picks. Download all itself stays #384.
- The studio's side (Released panel, header once, withdrawn line, extra-file order): one story; the email line joins
  #456, the Downloads list joins #360.
- Declare a re-render before upload: one story (it moves the #103 question earlier; no schema change expected, as
  `mark_delivery_render` already exists).

Not drawn: how the client pays (finding 12), a later idea.
