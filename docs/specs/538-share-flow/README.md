# Flow review: share with the client (#538)

- Date: 2026-12-09 (Sprint 14, epic #605; first half of the sprint's design pass). Spike: write-up and mockups, no app
  code.
- Status: **approved**. Choice 1 **B** (RG, card 2026-12-10 02:35 UTC); the client-page treatments as drawn (RG,
  2026-12-10 03:10 UTC), except the "changed the password" page, dropped (see below). Two wordings changed after the
  Claude review of PR #614 and were approved by RG at 03:23 UTC ("fix them"): the revoked review page and the closed
  page (neither names the studio). The C5 frames still show the old closed-page line; the text below wins.
- Flow: the Share dialog (#463, #427, #230, #262) → the link and its message → what the client lands on (`/s/{token}`,
  #20, #80, #380, #583) → the review page. Part of #536 (critical flows before the private beta, #145). Same method as
  #535 and #541.
- Also the design for **#608** (closing date) and **#428** (password): ADR 0028 left the layout and wording to this
  review (points 3, 7, 14). Both builds wait on the pick here.
- Walked on the local stack with the code on `main` after ADR 0028 and the ADR 0013 amendment (#612, #613): a
  three-track project, studio "Northside Studio", shared Listen only, a message saved, then revoked and shared again.
- Frames here: desktop (1280) dark and light, phone (iPhone 13) dark. Every frame, phone light too: the project
  Library, `538-share-flow/`. Brief states were held open by slowing the request in the script and shot once.
- Scripts: `scripts/seed.spec.ts` (data), `scripts/walk.mjs` (the walk: `all`, then `revoke`), `scripts/relink.mjs`
  (a new link after the revoke, for the mockups), `scripts/mock.mjs` (mockups: the real pages with injected markup in
  the design tokens). Copy is a proposal, in our own words. Paths in them are from the cloud session that made them
  (`/tmp/s538/`, `/home/user/mixdown/`). To re-run: `npm run db:start` and `npm run dev`; put three MP3s in
  `/tmp/s538/audio/` (`a.mp3`, `b.mp3`, `c.mp3`); copy `seed.spec.ts` into `apps/web/e2e/` and run it alone, then
  delete the copy; `node walk.mjs all`, `node walk.mjs revoke`, `node relink.mjs`; and, because `mock.mjs` imports
  `528-delivery/scripts/common.mjs`, which reads `/tmp/claude-0/audit/paths.json` when loaded, first create that file
  with `{}` in it. Then `node mock.mjs <out-dir>`.

## Decision for RG

| # | Question | Options | Recommendation |
| --- | --- | --- | --- |
| 1 | How is the Share dialog laid out, now that password and closing date join it? | **A** set it up, then share (two views); **B** one view: the link on top, every setting a one-line row | **B** (picked, RG 2026-12-10) |
| 2 | Everything else (the client's password, closed and returning pages, "Open until", wording) | One treatment each, below | Approved (RG 2026-12-10): as drawn, minus the changed-password page; revoked and closed wording as written below |

## The states, in order

Each: what it's for, and whether it's **jarring** (layout jump, flash, content moving), **useless** (shows nothing the
person needs) or fine.

### Studio

| # | State | Frames | What it's for | Verdict |
| --- | --- | --- | --- | --- |
| S1 | Project page, not shared: Share (icon) beside Release files and the amber Add track | [desktop](before/01-project-unshared-desktop-dark.png), [light](before/01-project-unshared-desktop-light.png), [phone](before/01-project-unshared-phone-dark.png) | Start sharing | Fine |
| S2 | Share dialog, first time: a three-sentence intro (including how revoking works, before a link exists), "Before you share", Get paid with nothing picked, the downloads switch, Create share link disabled, **Done** beside it | [desktop](before/02-dialog-first-desktop-dark.png), [light](before/02-dialog-first-desktop-light.png), [phone](before/02-dialog-first-phone-dark.png) | Answer what clients get before the link exists (#427) | Fine, wordy (finding 6) |
| S3 | Yes or No picked: a line on what clients hear; Yes hides the downloads switch | [Yes](before/03a-picked-yes-desktop-dark.png), [No](before/03b-picked-no-desktop-dark.png), [No + preview](before/03c-no-preview-desktop-dark.png), [phone](before/03b-picked-no-phone-dark.png) | | Fine |
| S4 | **Creating…**, then the live link: the dialog grows from ~340 px to ~800 px and re-centres, so every section moves; on a phone the sheet passes the screen and Done goes below it | [creating](before/04a-creating-desktop-dark.png), [created](before/04b-created-desktop-dark.png) | Make the link | **Jarring** (finding 1) |
| S5 | The live dialog: the link, **Copy link** (secondary) beside **Revoke**, what clients get, "Client emails: No client has asked for emails yet", the message box with its own Save, the Comments switch, Done. No amber action | [desktop](before/07-dialog-live-desktop-dark.png), [light](before/07-dialog-live-desktop-light.png), [phone](before/07-dialog-live-phone-dark.png), whole sheet: [desktop](before/07w-dialog-live-whole-desktop-dark.png), [phone](before/07w-dialog-live-whole-phone-dark.png) | Copy the link; manage it | **Useless order** (findings 2, 3, 4) |
| S6 | Copy link → "Copied" | [desktop](before/05-copied-desktop-dark.png) | | Fine |
| S7 | The message: typed ("Not saved"), **Saving…**, "Saved". The hint says changes show "on their next visit" | [typed](before/06a-message-typed-desktop-dark.png), [saving](before/06b-message-saving-desktop-dark.png), [saved](before/06c-message-saved-desktop-dark.png) | Tell the client what to listen for | Two save models in one dialog (finding 3) |
| S8 | Done → project page, Share with the green dot | [desktop](before/08-project-shared-desktop-dark.png), [light](before/08-project-shared-desktop-light.png), [phone](before/08-project-shared-phone-dark.png) | Says the link is live | Fine |
| S9 | The studio opens its own link: "This is your share link. This is the page your client sees." → Preview as client → the review page with the "Client preview" line | [own link](before/09-own-link-desktop-dark.png), [phone](before/09-own-link-phone-dark.png), [preview](before/10-preview-as-client-desktop-dark.png) | Check what the client gets | **Says something untrue** (finding 9) |
| S10 | Revoke: a browser `confirm()`, then the dialog drops back to the create form under "What clients get before release", with no word that a link was revoked; the dot goes | [after](before/17-dialog-after-revoke-desktop-dark.png) | Cut the link off | **No trace** (finding 5) |

### Client

| # | State | Frames | What it's for | Verdict |
| --- | --- | --- | --- | --- |
| C1 | Landing: "Northside Studio shared mixes with you", "No account needed. Listen in your browser.", Listen, terms. On desktop the heading wraps with "you" alone on line two | [desktop](before/11-landing-desktop-dark.png), [light](before/11-landing-desktop-light.png), [phone](before/11-landing-phone-dark.png) | One tap that signs in anonymously and redeems (no side effects on load, ADR 0005) | Fine; the widow (finding 10) |
| C2 | **Opening…**, then the review page: header, "From Northside Studio", the title, the studio's message, the player. No flash: the page paints complete | [opening](before/12a-opening-desktop-dark.png), [first paint](before/12b-review-first-paint-desktop-dark.png), [loaded](before/12c-review-loaded-top-desktop-dark.png), [phone](before/12c-review-loaded-top-phone-dark.png); whole page [desktop](before/13-review-page-desktop-dark.png), [light](before/13-review-page-desktop-light.png), [phone](before/13-review-page-phone-dark.png) | Listen and review (the rest is #539) | Fine |
| C3 | The same client opens the link again: the same landing and Listen, as on day one | [desktop](before/14-landing-returning-desktop-dark.png), [phone](before/14-landing-returning-phone-dark.png) | Getting back in | **Useless** step (finding 7) |
| C4 | An engineer from another studio, signed in: "Signed in as … The mixes will be added to this account." | [desktop](before/15-landing-other-engineer-desktop-dark.png) | | Fine |
| C5 | A mangled link: "This link isn't valid" | [desktop](before/16-landing-invalid-desktop-dark.png) | | Fine |
| C6 | Revoked: the link says "This link is no longer active. Ask for a new one."; the review page the client bookmarked says "This mix isn't available. The link may have been revoked…" | [landing](before/18-landing-revoked-desktop-dark.png), [phone](before/18-landing-revoked-phone-dark.png), [review page](before/19-review-after-revoke-desktop-dark.png) | Say it's over | **Two wordings for one fact** (finding 8) |
| — | Mailpit: no email to the client at any step | | The studio sends the link itself | Expected (finding 11) |

## Findings

1. **The dialog jumps on Create** (S4): it grows by ~460 px and re-centres; every section moves. On a phone the sheet
   passes the screen, so Done and the message box are out of sight right after the link appears.
2. **The job after Create has no main action** (S5). The studio's next step is copying the link, but Copy link is a
   secondary button with **Revoke** one finger away, and the dialog has no amber action at all.
3. **The settings that shape the client's first visit come after the link** (S5, S7). The message and the Comments
   switch only exist once the link does, below the fold on a phone; a studio that copies and sends at once has sent a
   link before seeing the message box. The message saves with its own button while every other setting saves on
   change, and the hint admits changes show only "on their next visit".
4. **An empty section on a new link** (S5): "Client emails: No client has asked for emails yet" can't have anything in
   it the moment the link is made. It's management, not sharing.
5. **Revoke leaves no trace** (S10): a browser `confirm()` (the app's other dialogs are its own), then the create form
   as if nothing had been shared.
6. **The intro is long and early** (S2): three sentences, one about revoking, before a link exists. "Done" beside a
   disabled Create acts as Cancel.
7. **A returning client taps Listen every visit** (C3): the landing ignores that their session already holds the grant
   (#583 fixed this only once files are released). ADR 0028 point 11 already says a caller with a live grant gets Open
   with no password field.
8. **Revoked reads two ways** (C6): "This link is no longer active" on the link, "This mix isn't available" on the
   review page ("mix" predates ADR 0024's words). The review page can't know the visitor was revoked, so only its
   wording can change (treatment below).
9. **The studio's own link page says "This is the page your client sees"** (S9), but the client sees a different page
   (C1). The studio has no way to see the landing.
10. **Widowed heading** (C1): "Northside Studio shared mixes with / you" on desktop.
11. Fine as they are, and kept: one link per project, the Get paid question before the first link, the line on what
    clients hear, Copied, the green dot, Opening…, the review page's first paint, the invalid and other-engineer
    landings. No email from Mixdown at share: expected (the studio sends the link; #428 also rules out the password in
    any email).
12. **Coming with #608 and #428, nowhere to go today**: a password (set, "Password on", Change, Remove, the client's
    prompt, wrong, too many tries, asked again after a change), a closing date (pick a day, the closed page, "Closed on
    {date}" in the dialog, "Open until {date}" for the client, the warning when released files would close too).
    Adding four rows of fields to S5 as it is makes finding 1 worse.

## The proposed flow

**Studio:** Share → set what the client gets, and optionally a password, a closing date, a message → Create link →
Copy link is the amber action → Done. Later visits open on the link with every setting visible as it stands, Revoke
at the bottom, away from Copy.

**Client:** the link → the landing (with a password field when there is one, also after the studio changes it) → the review page, "Open until {date}"
under the title when there's a date → next time, "Welcome back to {project}" and Open → when the date passes, "This
link closed on {date}"; when revoked, "no longer active" on the link and a neutral "This page isn't available" on the review page.

### 1. The Share dialog: A or B (RG picked B)

| | A · set it up, then share | B · one view, a row per setting |
| --- | --- | --- |
| Frames | first share: [desktop](mockups/A1-setup-first-desktop-dark.png), [light](mockups/A1-setup-first-desktop-light.png), [phone](mockups/A1-setup-first-phone-dark.png); ready: [desktop](mockups/A2-link-ready-desktop-dark.png), [light](mockups/A2-link-ready-desktop-light.png), [phone](mockups/A2-link-ready-phone-dark.png); settings later: [desktop](mockups/A3-settings-desktop-dark.png), [light](mockups/A3-settings-desktop-light.png) | first share: [desktop](mockups/B1-first-desktop-dark.png), [light](mockups/B1-first-desktop-light.png), [phone](mockups/B1-first-phone-dark.png); live: [desktop](mockups/B2-live-desktop-dark.png), [light](mockups/B2-live-desktop-light.png), [phone](mockups/B2-live-phone-dark.png); a row open: [desktop](mockups/B3-password-open-desktop-dark.png), [phone](mockups/B3-password-open-phone-dark.png); closed: [desktop](mockups/B4-closed-desktop-dark.png), [light](mockups/B4-closed-desktop-light.png) |
| What | A form first: what clients get, then password, closes, message and comments as open fields, Create link. Then a second view, "Your link is ready": the link, **Copy link** (amber), the settings as tags (Full quality, Password on, Open until Dec 20…), **Change settings**, Revoke link… at the bottom. Change settings opens the form again with Save | One view, always. The top slot is "No link yet" with **Create link**, then the link with **Copy link** (amber) in the same slot. Below, every setting is one line with its value and an action (Password: None · Add / On · Change · Remove; Closes: Never · Set a date / End of Sun, Dec 20 · Change · Clear; Message: first words · Edit; Comments switch). A row opens in place to edit; each saves on its own |
| Jump on Create | None inside a view, but the whole dialog swaps from a tall form to a short card | Small: the slot fills, the rows stay put (two short lines appear: the note under Get paid, Client emails) |
| Order | Forces message, password and date before the link exists | Allows them before (draft, sent with Create link, as Get paid is today) and after; nothing forces them |
| Later visits | Open on the short card; a setting is two taps away (Change settings, then the field) | Open on the same view; every setting's state is readable at once, one tap to change |
| Costs | Two views and a Save to build; settings are out of sight once shared | Long on a phone (about 1.5 screens with everything set); the open row has to stay inside the sheet |

**Why B.** With a password and a closing date in play, the studio most often opens Share to check or change something
("is the password on? when does it close?"), not to fill a form. B answers that at a glance and keeps one place, one
save model (each row saves itself, the message included) and no second view. A's guarantee that the message comes
first is real, but B allows the same order without forcing it on a studio that just wants the link.

Both: **Revoke link…** moves to the bottom-left, away from Copy, with the app's own confirm dialog; afterwards the slot
says "You revoked the old link on Dec 9; anyone who has it sees 'no longer active'" above Create link (finding 5).
Client emails show only once someone has opted in (finding 4). The intro is one sentence (finding 6). Before a link,
the button is **Cancel**, not Done.

Closing date picker: the browser's own date field (`<input type="date">`), "closes at the end of that day, your time"
(ADR 0028 point 3), and a **Clear**. When files are released, a warning under it: "Released files close with the link"
(point 5). Closed: the button loses its dot (point 14) and the dialog says "Closed on Tue, Dec 8" with Change and Clear
([B4](mockups/B4-closed-desktop-dark.png)).

Password field: typed in clear with Hide (the studio has to send it on), "6 to 64 characters, case-sensitive. Clients
type it once in each browser. Use a phrase: a common word can be guessed." (point 12 asks the hint to say so). Once
set: "On" with Change and Remove; Change warns that everyone already in types the new one (point 10).

### 2. One treatment each (client)

- **Password on the landing** (#428): [desktop](mockups/C1-landing-password-desktop-dark.png),
  [light](mockups/C1-landing-password-desktop-light.png), [phone](mockups/C1-landing-password-phone-dark.png). "They
  added a password. Type the one they gave you." One field, Listen. Wrong:
  [desktop](mockups/C2-landing-wrong-desktop-dark.png), [phone](mockups/C2-landing-wrong-phone-dark.png), "That isn't
  the password. Check it with Northside Studio." Too many tries: [desktop](mockups/C3-landing-wait-desktop-dark.png),
  "Too many wrong passwords on this link. Try again in 12 minutes." (the time from `retry_after`).
- **Asked again after a change** (#428, ADR 0028 point 10): **dropped** (RG, 2026-12-10: a lot of work for a slight
  benefit). A client whose grant is locked by a new password reaches `/s/{token}` (through `my_link_state` from the
  review page) and sees the ordinary password prompt above, C1. No extra read, no extra page. The drawn frame
  ([desktop](mockups/C4-password-changed-desktop-dark.png)) is kept only as a record.
- **Closed** (#608): [desktop](mockups/C5-closed-desktop-dark.png), [light](mockups/C5-closed-desktop-light.png),
  [phone](mockups/C5-closed-phone-dark.png). "This link closed on Dec 8. The studio set it to close then. Ask them
  to reopen it if you still need it." (The frames say "Northside Studio"; changed after review: `share_link_studio_name`
  returns null once a link has expired, and changing that definer function isn't worth it.) From `/s/{token}` and,
  through `my_link_state`, from the review page.
- **Open until** (#608, point 7): [desktop](mockups/C7-review-open-until-desktop-dark.png),
  [light](mockups/C7-review-open-until-desktop-light.png), [phone](mockups/C7-review-open-until-phone-dark.png). In the
  title's meta line: "The Hollow Pines · 3 tracks · Open until Dec 20 · Approval record".
- **Returning client** (finding 7): [desktop](mockups/C6-returning-desktop-dark.png),
  [phone](mockups/C6-returning-phone-dark.png). "Welcome back to Paper Lanterns", "From Northside Studio · open until
  Dec 20", **Open** straight to the review page (no redeem). Only for a session whose own grant on this link is live
  (`share_link_granted_project`, as #583); everyone else gets C1.
- **Revoked, the app's words** (finding 8; changed after the Claude review of PR #614, no frame): the review page
  can't tell a revoked visitor from someone who never had a grant or typed a wrong address (after a revoke the grant
  isn't live, so RLS hides the project and studio, and ADR 0028 point 4 keeps it a 404). So it doesn't claim the link
  was revoked, and it names no studio: "This page isn't available. The link may have been revoked or closed. Open the
  share link you were sent again, or ask for a new one." Only "mix" changes (ADR 0024 words) and the closed case is
  added. The landing keeps "This link is no longer active. Ask for a new one." Naming the studio here would need an ADR
  0028 amendment (a definer read for a revoked grantee), not a build choice.
- **Studio's own link** (finding 9): [desktop](mockups/S1-own-link-desktop-dark.png). "J.M. first sees a short page
  with your studio name and a Listen button, then the review page." Preview as client stays.
- **No widow** (finding 10): headings on the link pages balance their lines (`text-wrap: balance`), as in every C frame.

## Build stories this would become

- **#608 closing date** and **#428 password** take their dialog rows and client pages from choice 1 and the
  treatments above (`needs-design` off once RG picks).
- **The dialog rework** (layout per choice 1, Revoke moved with its own confirm and trace, Copy link as the main
  action, Client emails only when there are some, the shorter intro, message saving like the other settings): one
  story, built **before** #608 and #428 so they add rows to the new layout rather than to today's. No schema change.
- **The client's link pages** (returning client, one revoked wording, own-link copy, balanced headings): one small
  story; it can ride with #608, which rewrites the landing's states anyway.
