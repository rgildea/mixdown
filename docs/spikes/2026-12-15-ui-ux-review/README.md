# Visual design (UI) and UX review of the whole site (#627)

**Date:** 2026-12-15 | **Themes:** dark, light | **Widths:** desktop 1440, phone 390 (iPhone 13) | **Status:** RG accepted
every finding on 2026-12-15 except C5 (dropped); S11 was already filed as #266. Nothing here is built. The build stories
are listed under "Build stories"; mockups come with each story that needs one.

One list of findings, UI and UX, studio then client then shared. Each has a severity (how much it gets in a user's
way) and a one-line recommendation. RG's pick is in each table's last column.

## Summary

**Findings:** 35 | **High:** 5 | **Medium:** 13 | **Low:** 17

The pieces are good: the player, the track sheet, the dialogs and both themes are consistent and calm, and nothing is
broken. What gets in the way is between the pieces:

1. **The client's page asks for the review far from where they listen, and shows three different pages after it's
   sent** (C2, C3, C4, C6). This is what #624 was drawn for; it still stands, with two additions.
2. **The project header mixes status and actions, and its amber button is often not the next step** (S4, S5, S6). One
   change fixes these and the 320/390 px overflow (#683, D2).
3. **Two forms do one job** (New project, Add a track), on pages that leave two thirds of a desktop screen empty (S2,
   S3). #534 and #535 stand as one story.
4. **The Projects list doesn't say what needs the studio** (S7, S8): a released project and one waiting for payment
   look like any other, and on a phone the list shows no status at all (#694).
5. **Leftovers that a first invited user would see** (S20 the home page's "Hello, universe!", S1 "No mix uploaded yet"
   beside a running upload).

## What works (keep)

- **The player card** in both themes: the waveform is the largest thing on the page, comment pins and ranges read
  at a glance, the transport is clear, A/B sits where the version is.
- **The two-line track rows** (#621): title, one quiet line of facts, status at the right. Long titles truncate
  cleanly on a phone.
- **Dialogs**: Edit details, Archive, Delete, Record a review and the "what is this file?" ask on a delivered track
  are short, say what will happen, and name their buttons after the action.
- **The client's Submit dialog**: it reads back the review in words before sending.
- **The link pages** (new, password, closed): one sentence, one button, no account. The closed page says what
  happened and what to do.
- **The Approval record**: reads like a document, prints, explains "guest" and the file hash at the foot.
- **Light theme** is a real equal: no page looked worse in light, and no token was missing.

## Studio

| # | Finding | Severity | Recommendation | Accept / Drop |
|---|---------|----------|----------------|---------------|
| S1 | Right after "Create project and upload 8 tracks", the player slot says "No mix uploaded yet. Upload the first mix…" with an Upload mix button, while the same track's row says "Finishing…" ([shot](shots/s1-uploading.png)). | High | While a track's first upload runs, its player slot shows that upload (name, progress, Cancel), never the empty state. | **Accept** (RG, 2026-12-15) |
| S2 | New project and Add a track are two different forms for one job: New project has our drop zone and a list of files with titles; Add a track has the browser's raw file field ("Choose Files, No file chosen") and its own page ([shot](shots/s3-add-track.png)). | Medium | One "add files" component for both, opened as a dialog over the page you're on (#534, #535). | **Accept** (RG, 2026-12-15) |
| S3 | New project, Add a track and Profile are a 450 to 630 px column at the left of the 1280 shell; Release files, Delivery and Approval record are 960 px, centred. Three widths and two alignments, and the page title jumps sideways between pages. | Medium | One rule: forms are dialogs (S2); the pages that stay use the 960 column, starting at the header's left edge on every page. | **Accept** (RG, 2026-12-15) |
| S4 | The header's amber button isn't the next step. A single in review has amber "Add track" (rare on a single) ([shot](shots/s4-single-primary.png)); an album with 4 of 8 approved and changes requested has amber "Release files"; a released project has none. | Medium | Amber follows the project's life: no tracks, Add track; not shared, Share; every track approved, Release files; otherwise none in the header. | **Accept** (RG, 2026-12-15) |
| S5 | "Delivered" and "Waiting for payment" are a status drawn as a button, beside Share, each with the same green or amber dot. With "Waiting for payment" the row is 413 px wide on a 390 px phone and scrolls sideways ([shot](shots/s5-paid-phone.png)); at 320 px ⋯ is off screen (#683, D2). | High | Delivery status becomes a Tag on the meta line that links to Delivery; the header keeps Share, Add track and ⋯ (plus Release files when it's the next step), and the row wraps. Closes #683 and D2. | **Accept** (RG, 2026-12-15) |
| S6 | The track heading says the number twice ("01 Low Tide … Track 1 of 8"), and the title again in the highlighted row and in the version name ("01 Low Tide mix3"). | Low | Drop "Track 1 of 8"; the sheet's highlighted row already says where you are. | **Accept** (RG, 2026-12-15) |
| S7 | Projects list: STATUS only knows review states. A released project says "Approved", one waiting for payment says "In review" ([shot](shots/s7-projects.png)). UPDATED is a date, so a day's work all reads "Dec 15, 2026". Nothing shows open comments. | Medium | STATUS shows the furthest state (In review, Changes requested, Approved, Waiting for payment, Released); UPDATED is relative ("2 h ago") until a week old; add the open comment count to the line under the title. Takes in #616. | **Accept** (RG, 2026-12-15) |
| S8 | Projects list on a phone: the long title runs off the card, and TRACKS, STATUS and UPDATED are gone, so the list shows no status at all ([shot](shots/s8-projects-phone.png), #694). | High | Two-line rows on a phone, like the track sheet: title (ellipsis), then artist, track count and the status tag. The ⋯ of #615 goes at the row's end. | **Accept** (RG, 2026-12-15) |
| S9 | A track with no mix shows "Upload mix" twice (the player slot and its row), against "one way per action on screen". | Low | Keep the player slot's button; the row keeps its ⋯. | **Accept** (RG, 2026-12-15) |
| S10 | An empty project says "Add the first track, or delete the project." It offers Share with nothing to share, and doesn't show that files can be dropped there (they can). | Low | The empty state is the drop zone ("Drop mixes here, or choose files"); Share appears once a track has a mix. | **Accept** (RG, 2026-12-15) |
| S11 | A studio answer to a client's comment is a new comment at wherever the playhead is (0:00 in the walk), not under the comment it answers. With several comments the conversation can't be followed. | Medium | Already filed as #266 (reply to a comment, one level deep, `later`). Nothing new to file; this finding is one more reason to schedule it. | Already filed: #266 (RG, 2026-12-15) |
| S12 | The Share dialog is nine sections in one scroll: about 860 px tall on desktop, over two screens on a phone, with the link, payment, downloads, emails, password, closing date, message and comments all at one weight ([shot](shots/s12-share.png)). | Medium | #619 as approved (link on top, one row per setting). No change to its design. | **Accept** (RG, 2026-12-15) |
| S13 | "Get paid before files go out?" is asked at Share, then Release files asks Free download or Require payment again with nothing picked, even after "Yes". | Medium | Release files starts on the answer given at Share; the question is asked once. Add to #619. | **Accept** (RG, 2026-12-15) |
| S14 | The version picker shows each version's name and, under it, its file name, which is the same words plus ".mp3". Versions uploaded the same day all carry the same date. | Low | Show the file line only when it differs from the name (the rule the player's details line already uses); add the time when two versions share a date. | **Accept** (RG, 2026-12-15) |
| S15 | Comments pane: three filters (This version, All versions, Open) and a Show resolved switch sit over a list of one to three comments; the switch is top right on desktop and under the list on a phone. | Low | Show the filters once a track has a second version or a resolved comment; keep the switch on the filters' row at both widths. | **Accept** (RG, 2026-12-15) |
| S16 | Release files and Delivery print a file hash on every row ("sha ab37ce…7bb1"). It's the least used fact on the page and the widest. Delivery, a page, ends with a "Done" button that only goes back. | Low | Hashes live on the Approval record and behind a "Details" line; drop Done (the back link is there). | **Accept** (RG, 2026-12-15) |
| S17 | Profile: two cards, each with its own Save, one amber and one not. The Studio name hint says "and later in the emails they get"; the emails exist now. | Low | One form, one Save; fix the hint. | **Accept** (RG, 2026-12-15) |
| S18 | Record a review: a long track title pushes its Approve / Request changes pair onto its own line at the left, so one row breaks the column. | Low | The title wraps; the buttons stay at the right. | **Accept** (RG, 2026-12-15) |
| S19 | Sign in has no wordmark and no theme switch; every other page has both. | Low | The link pages' header on Sign in. | **Accept** (RG, 2026-12-15) |
| S20 | The home page still says "Hello, universe! … Week 2: the core loop. …". It's what an invited person sees at mixdown.audio. | High | Do #378 (home page) before the first invite; at the least replace the two lines. | **Accept** (RG, 2026-12-15) |

## Client

| # | Finding | Severity | Recommendation | Accept / Drop |
|---|---------|----------|----------------|---------------|
| C1 | The link page says "{Studio} shared mixes with you" but not what: no project, no artist. A client with two links can't tell them apart before tapping. | Low | Add the project title and artist under the heading when the link has no password. The build story checks ADRs 0005 and 0028 for what a password link may show before the password. | **Accept** (RG, 2026-12-15: show the project name on the link page) |
| C2 | On a phone the review is far from the listening. With 8 tracks, Submit review is about 1,500 px down and the comments list about 1,800 px, under the review card and the email ask ([shot](shots/c2-client-first.png)). | High | #624 as approved (verdict in the player, a bar at the bottom with Submit review). No change to its design. | **Accept** (RG, 2026-12-15) |
| C3 | After a review the page has three shapes. Straight after sending: a "Review sent" line, an email card and "Want to add something?" ([shot](shots/c3-after-submit.png)). After a reload on a part-reviewed album: the open review card again with an amber Submit review and old picks ([shot](shots/c3-after-reload.png)). After a reload when all is approved: "Your review … Change your review". | Medium | One state after sending, the same on reload: what you sent and when, and one "Change your review". Part of #624. | **Accept** (RG, 2026-12-15) |
| C4 | A reviewed row says it three times: "Approved by J.M.", "Withdraw mine", "You approved this mix". On a phone that's three lines a row, and the red "Withdraw mine" is the loudest thing in every row ([shot](shots/c4-files-phone.png)). | Medium | One line per row ("Approved · you"); withdrawing lives in Change your review. Removes D6 (the 16 px target). Add to #624. | **Accept** (RG, 2026-12-15) |
| C5 | The client's player carries the studio's instruments: an always-on L/R meter with dBTP and LUFS readouts, Match loudness with a "0.0 dB" readout, the format tag and file size. Before play that's about 90 px of empty meter and dashes; on a phone "Momentary" wraps to its own line. | Medium | For clients the live meter and Match readout move behind Stats (RG decided on 2026-12-04 that clients see stats; this keeps that). The studio's player is unchanged. RG's call: it removes something built on purpose. | **Drop** (RG, 2026-12-15: the client sees the meter) |
| C6 | "Request changes" needs a comment on that track. The message appears in the row, but the composer is at the top of the page and belongs to another track; the client has to tap the track's title, scroll up, comment, scroll back ([shot](shots/c6-request-changes.png)). | Medium | Request changes opens the comment field for that track where the client is. Add to #624 (its bar makes this natural). | **Accept** (RG, 2026-12-15) |
| C7 | First comment on a phone: Your name, the time pill, "+ End at 0:04" and the hint "Play to where it ends, then tap. Or post it as a point." all appear at once. | Low | Show the hint after "+ End at" is tapped, not before. | **Accept** (RG, 2026-12-15) |
| C8 | Files card on a phone: extra file names are cut at the end ("Harbour Lights - credi…", "Harbour Lights - cove…"), which hides the part that tells them apart. | Low | Cut in the middle and keep the end, as the player's file name does. | **Accept** (RG, 2026-12-15) |
| C9 | #620: the client's sheet still has the old columns (TRK, TITLE, LENGTH, YOUR REVIEW), not the studio's two-line rows. | Low | Fold into #624, which redraws these rows anyway; close #620. | **Accept** (RG, 2026-12-15) |

## Shared

| # | Finding | Severity | Recommendation | Accept / Drop |
|---|---------|----------|----------------|---------------|
| X1 | `faint` text is under 4.5:1 where people read it: column headers, meter scale, "Not downloaded yet", "guest", the Terms line, placeholders (D3). | Medium | Accept D3: read text uses `subtle`; `faint` is decoration only. One token story with X2 and X3. | **Accept** (RG, 2026-12-15) |
| X2 | Field borders are hard to see at rest (D4, 1.5 to 1.7:1). | Low | Accept D4: fields use `line-active`. | **Accept** (RG, 2026-12-15) |
| X3 | Not-yet-played waveform bars and resolved pins are under 3:1 (D5). | Low | Accept D5, checked by eye in both themes: the waveform is the page's main picture. | **Accept** (RG, 2026-12-15) |
| X4 | Reordering needs a drag or the keyboard (D1). | Medium | Accept D1: Move up and Move down in the track's ⋯ menu and on Manage versions rows. No layout change. | **Accept** (RG, 2026-12-15) |
| X5 | B flips A/B from anywhere on the page (D7). | Low | Accept D7: B works while focus is in the player card. | **Accept** (RG, 2026-12-15) |
| X6 | `docs/design-system.md`, Screens: still describes a Song page at `/songs/[id]` and "Post comment is primary on the listen page"; neither is true now. | Low | Rewrite Screens with the first build story that touches it. | **Accept** (RG, 2026-12-15) |

## The folded stories

| Story | Verdict | Why |
|-------|---------|-----|
| #619 Share dialog, one view | **Stands**, plus S13 | S12 is what it was drawn for. |
| #624 Client review where you listen | **Stands**, plus C3, C4, C6, C9 | C2 is the biggest problem on the client's side. |
| #534 Add track and New project as dialogs | **Stands**, and takes in #535 | S1, S2: one flow from drop to finished uploads, as a dialog. #534 is the build story. |
| #535 Spike: one New project flow | **Closed, answered here** | Its findings are S1, S2, S9 and S10, built in #534. |
| #540 Flow review, new version round | **Drop as a review** | The round worked in the walk (upload v2, the "what is this file?" ask, the client's A/B). What it found is S11 and S14. |
| #620 Client sheet title column | **Close into #624** | C9. |
| #683 Header row at 320 px | **Fixed by S5** | |
| #694 Projects list on a phone | **Fixed by S8** (its ellipsis part can go ahead today, as the issue says) | |
| D1 to D7 (accessibility) | D1, D3, D4, D5, D7 accept (X1 to X5); D2 by S5; D6 by C4 | |

## Build stories

Filed on 2026-12-15 after RG accepted the findings, in the order I'd build them. Which sprint each goes in is for the
Sprint 16 kickoff. Those marked "mockup" carry `needs-design` until RG approves one at his real width.

| Order | Story | Findings | Mockup |
|-------|-------|----------|--------|
| 1 | #696 Project header: status as a tag, amber follows the next step, row wraps | S4, S5, S6 (fixes #683, D2) | Needed |
| 2 | #624 Client review where you listen | C2, plus C3, C4, C6, C9 (fixes D6; #620 closed into it) | Approved; a frame for each addition |
| 3 | #534 One add-files dialog for New project and Add track | S1, S2, S9, S10 (#535 closed into it) | Needed |
| 4 | #697 Projects list: real status, relative dates, phone rows | S7, S8 (takes in #616, the layout half of #694) | Needed |
| 5 | #619 Share dialog, one view | S12, plus S13 | Approved |
| 6 | #698 Contrast tokens | X1, X2, X3 (D3, D4, D5) | Before and after, by eye |
| 7 | #699 Move up and Move down for tracks and versions | X4 (D1) | None: menu items |
| 8 | #700 Studio small fixes | S14 to S19 | Before and after |
| 9 | #701 Client and shared small fixes | C1, C7, C8, X5 (D7), X6 | One frame for C1 |
| 10 | #702 One page width | S3 | Needed, after #534 |
| Before the first invite | #378 Home page | S20 | Needed (already filed) |

Not a new story: S11 is #266 (replies, already filed). Dropped: C5. Closed by this review: #535, #540, #620.

## Not covered

- **Mixup and Soneam, dense but clear** (the issue's References). Not studied in this pass: their logged-in screens
  need RG's screenshots (kept out of the repo), which he is sending (said 2026-12-15). With them, S7, S12 and C5 are where the comparison would help most.
- **Emails**: none were rendered. The local walk queued them but the worker didn't send inside the session, so the
  six emails still need a look in a real mail client (already on RG's list from #677).
- **Loading and error states**, the upload progress beyond its first second, unsubscribe with a real token, and
  Download all's zip on a computer were not walked.
- **A real phone.** Everything was Chromium at an iPhone 13's size, not Safari.
- The local test audio was MP3 only, so the lossless tags and a 24-bit preview weren't on screen.

## How it was done

- Local stack, production build, seeded by driving the real forms: an 8-track album (three versions of one track, two
  of another), a single, a project with a long title and artist, an empty project, a released EP with two extra
  files, a single released with payment required, a password link, a closed link and an archived project.
- Walked as a client on a phone first: link, Listen, play, a comment at a time, a whole-mix comment, verdicts, a
  refused Submit, a comment on the refused track, Submit, the record. Then a desktop client: a dragged range comment,
  Approve all. Then the studio: reply, resolve, release, mark for payment, archive.
- 32 pages in both themes at 1440 and 390 px, and 16 dialogs, menus and popovers at both widths: 159 screenshots.
  They, the walk's 48 step shots and the scripts are in the project files (`627-ui-ux-review/`), not in the repo; the
  12 in `shots/` are the ones this page links.
- Judged with the `design-critique` and `ux-copy` skills against `docs/design-system.md` and the page-layout rule.
