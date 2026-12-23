# Spike #918: the whole path, as studio and client

- Date: 2026-12-23 (Sprint 20, epic #921)
- Question: can one project go from the first sign-in to paid delivery without anything blocking, confusing or slowing
  either side, and does anything stop the first invites?
- Answer: **nothing blocks a project, and nothing stops the first invites.** Five findings get in the way. Fix #928
  before the invites if there is time: it is small, and it is about getting paid.
- Status: done

## What was walked, and where

| Where | What | State |
|---|---|---|
| Production, studio, desktop, light | New project with 3 generated tracks, share with payment required, reply, version 2, release, mark as paid. RG did the first steps by hand in Safari; release and mark as paid were done in RG's Chrome | Done |
| Production, client, phone and desktop size, Chromium | Listen, comment, approve two tracks and ask for changes on one, come back for version 2 and approve it, see the files locked, then download. Every downloaded file, and every file in the zip, is identical to the one uploaded | Done |
| Production, Safari on a Mac | RG: gapless playback, Escape while a change is saving | Done; one bug, #924 |
| Production, email | RG: the comment and review emails arrived | Done; one finding, F8 |
| Production, iPhone | RG: picking a file, commenting while a track plays, playing on with the phone locked, downloading a track into Files | Done; nothing to fix |
| Local stack, production build, Chromium | The whole path twice on `main` at a8ff007, through the UI only, from the invite email and welcome on. One run had the studio on desktop and the client on a phone, the other the reverse; two more runs with the themes swapped covered every step but the version 2 upload | Done |
| Local stack, Mailpit | The invite, comment, review, all-approved, new-version and files-ready emails, with the waiting times skipped by backdating the queue | Done |

Walked **only on the local stack**: the invite email and first sign-in, the studio on a phone, the studio in the dark
theme, the approval record, and the studio's list of who downloaded what. No page scrolled sideways at either width, and nothing failed in the client's browser on production.

## Findings

**Blocks a project:** none.

| # | Side | Finding | Rank | Where it went |
|---|---|---|---|---|
| F1 | Client | After a new version, a returning client lands on "Welcome back" and then on track 1, already approved. The bar still says "Review sent". Only an "In review" tag shows that track 2 waits for them, and the studio's reply is hidden under an earlier version. | Gets in the way | #927, Later |
| F2 | Studio | "Get paid before files go out?" answered Yes at Share, then Release files asks again with nothing picked. ADR 0025 says the release starts from the Share answer, and RG accepted that fix in the December 15 review (S13). | Gets in the way | #928, Later |
| F3 | Client | On a phone, "Your files are ready" has no download in it. The buttons are in the track rows, below the whole player. (No Download all on a phone is ADR 0025's choice.) | Small | #929, Later |
| F4 | Studio | After a review that asks for changes, the project opens on track 1, not on the track with the request. | Small | Not filed: noted on #229, whose mockup should settle it |
| F5 | Studio | In Safari, Escape while Edit details is saving closes the dialog, and the page shows the old values until a reload. The change is saved. | Small | #924, Later |
| F6 | Both | The boxes for replying to and editing a comment show two focus outlines. | Small | #925, Later |
| F7 | Studio | Status badges on the track sheet don't line up when only some have a reviewer's name after them. | Small | #926, Later |
| F8 | Studio | One client review sent three emails: the review at once, then a comment email per track ten minutes later. The review email only counts the comments, so it can't replace them as it is. | Gets in the way | #931, Later |
| F9 | Studio | The Delivery page, with Mark as paid and Withdraw, is only reachable through the small status tag on the project page. RG had to look for it twice. | Gets in the way | #933, Later |
| F10 | Studio | Deleting a project whose files are released stops with an error. The studio has to find the Delivery page, withdraw, and start the delete again. | Gets in the way | #934, Later |

Dropped: a gap of about a second between tracks after seeking to near the end of a track on a slow network. The next
track had no time to load, and playing through from the start was gapless.

Dropped: the iPhone's lock screen showed no track details for the review link, though the sound carried on. The link was
to be opened in a private tab, and Safari leaves the title out there on purpose
([WebKit change 231866](https://trac.webkit.org/r231866)). The studio page showed them, the review page sends the same
details, and an E2E test covers that.
