# Flow review: the client's review (#539)

- Date: 2026-12-10 (Sprint 14, epic #605; second half of the sprint's design pass, after #538). Spike: write-up and
  mockups, no app code.
- Status: choice 1 **approved**: **B** (RG, 2026-12-10 04:09 UTC), and the other findings and the fixes under "Both" as written. The range-comment treatment for #139 (section 2) was added after and approved with one change: drag works on phones too, beside "+ End at" (RG, 2026-12-10).
- Flow: the client opens the link → listens → comments → Submit review (approve or request changes), phone first. Part
  of #536 (critical flows before the private beta, #145). Same method as #535, #541 and #538. The link pages themselves
  (landing, password, closed, returning) were settled in #538 and aren't redone here.
- Walked on the local stack with the code on `main` after #538 (PR #614): studio "Northside Studio", a three-track
  album "Paper Lanterns" (Low Tide at v2) and a single "Northern Line", both shared Listen only with a message, opened
  by a new client with no account.
- Frames here: desktop (1280) dark, phone (iPhone 13) dark, and desktop light for the whole-page states. Every frame,
  phone light too: the project Library, `539-client-review-flow/`. Brief states (Opening…, Posting…, Sending…) were
  held open by slowing the request in the script.
- Scripts: `scripts/seed.spec.ts` (data, one set per variant), `scripts/walk.mjs` (`album`, then `single`),
  `scripts/probe.mjs` (does playback carry over to the next track), `scripts/mock.mjs` (mockups: the real pages driven
  to a state, then injected markup in the design tokens). Copy is a proposal, in our own words. Paths in them are from
  the cloud session that made them (`/tmp/s539/`, `/home/user/mixdown/`). To re-run: `npm run db:start` and
  `npm run dev`; put three MP3s in `/tmp/s539/audio/` (`a.mp3`, `b.mp3`, `c.mp3`, 150 s each); copy `seed.spec.ts`
  into `apps/web/e2e/` and run it once per variant (`V=desktop-dark`, `desktop-light`, `phone-dark`, `phone-light`),
  then delete the copy; `node walk.mjs album`, `node walk.mjs single`. `mock.mjs` wipes every review and comment in the
  local database before each frame, and imports `528-delivery/scripts/common.mjs`, which reads
  `/tmp/claude-0/audit/paths.json` when loaded: create that file with `{}` in it first. Then `node mock.mjs <out-dir>`.

## Decision for RG

| # | Question | Options | Recommendation |
| --- | --- | --- | --- |
| 1 | Where does the client give their verdicts and send the review? | **A** keep the page as it is (sheet, then a review card below the player) and fix its seams; **B** review where you listen: the open track's verdict in the player, a bar at the bottom with Submit review on every track, the note in the send dialog | **B** (picked, RG 2026-12-10) |
| 2 | How does a commenter mark a stretch of the mix (#139)? | One treatment: drag, plus "+ End at {playhead}" for touch and keyboard, a thin bar on the rail once posted | Approved, with drag on phones too; a drag works either way and no longer scrubs (RG 2026-12-10) |

Both options carry the fixes listed under "Both" below.

## The states, in order

Each: what it's for, and whether it's **jarring** (layout jump, flash, content moving), **useless** (shows nothing the
person needs) or fine.

| # | State | Frames | What it's for | Verdict |
| --- | --- | --- | --- | --- |
| C1 | The link's landing (#538's subject): "Northside Studio shared mixes with you", Listen | [desktop](before/01-landing-desktop-dark.png), [light](before/01-landing-desktop-light.png), [phone](before/01-landing-phone-dark.png) | One tap in | Fine (settled in #538) |
| C2 | **Opening…**, then the review page's first paint: complete, no flash | [opening](before/02-opening-desktop-dark.png), [first paint](before/03-first-paint-desktop-dark.png), [phone](before/03-first-paint-phone-dark.png) | | Fine |
| C3 | The first view: "From Northside Studio", the title, "Approval record", the studio's message, the track heading, the player. On desktop the track sheet starts at the bottom edge and the review card is off screen; on a phone the sheet is a screen down and **Submit review** about two and a half | [desktop](before/04-review-top-desktop-dark.png), [phone](before/04-review-top-phone-dark.png); whole page [desktop](before/04w-review-whole-desktop-dark.png), [light](before/04w-review-whole-desktop-light.png), [phone](before/04w-review-whole-phone-dark.png) | Listen; know what's asked | **The job is out of sight** (finding 1) |
| C4 | Playing; the version menu (v2 current, v1) | [playing](before/05-playing-desktop-dark.png), [phone](before/05-playing-phone-dark.png), [menu](before/05b-version-menu-desktop-dark.png), [phone](before/05b-version-menu-phone-dark.png) | | Fine |
| C5 | Seek, then the comment box: the first time it asks "Your name" above it; the time pill | [seeked](before/06-seeked-desktop-dark.png), [open](before/07-composer-open-desktop-dark.png), [phone](before/07-composer-open-phone-dark.png), [typed](before/08-composer-typed-desktop-dark.png), [phone](before/08-composer-typed-phone-dark.png) | Say what should change, at a time | Fine |
| C6 | **Posting…**, then the comment. Desktop: in Comments beside the player. Phone: Comments is the last card on the page, under the sheet, the review card and the email line, about two and a half screens down; the only sign is the pin on the waveform and "1 comment ↓" | [posting](before/09-posting-desktop-dark.png), [posted](before/10-posted-desktop-dark.png), [phone](before/10-posted-phone-dark.png); whole page [desktop](before/10w-posted-whole-desktop-dark.png), [phone](before/10w-posted-whole-phone-dark.png) | | **Out of sight on a phone** (finding 2) |
| C7 | Another track from the sheet: the music stops and the page jumps to the top. The player's Next (link) keeps playing (`probe.mjs`) | [sheet](before/11-sheet-desktop-dark.png), [switching](before/12a-track-switching-desktop-dark.png), [track 2](before/12b-track-2-desktop-dark.png), [phone](before/12b-track-2-phone-dark.png) | Move through the album | **Jarring** (finding 3) |
| C8 | Verdicts: Approve on Low Tide, Request changes on Paper Lanterns, its "Say what should change" line; the review card counts them | [desktop](before/13-verdicts-desktop-dark.png), [phone](before/13-verdicts-phone-dark.png), [card](before/14-review-card-desktop-dark.png), [phone](before/14-review-card-phone-dark.png) | | Fine |
| C9 | Submit with a request and no reason: the line goes red, and focus jumps to the open track's comment box, which opens a draft pinned at 0:00. On a phone the review card scrolls away; the draft is still open after the review is sent | [desktop](before/15-missing-reason-desktop-dark.png), [phone](before/15-missing-reason-phone-dark.png) | Make them say why | **Jarring** (finding 4) |
| C10 | The confirm dialog: the verdicts, the note quoted, "Your name" filled from the comment (#513), Submit review; **Sending…** | [desktop](before/16-confirm-desktop-dark.png), [phone](before/16-confirm-phone-dark.png), [sending](before/17-sending-desktop-dark.png) | Check before it goes | Fine |
| C11 | Sent: the sheet turns to STATUS (Approved · J.M. · **Withdraw mine**), then a green "Review sent to the studio. Thanks, J.M.", a "Want to hear when the next version is up?" card, a "Want to add something?" card, and the page's own "Want an email…? Email me" line again | [desktop](before/18-sent-desktop-dark.png), [phone](before/18-sent-phone-dark.png); whole page [desktop](before/18w-sent-whole-desktop-dark.png), [light](before/18w-sent-whole-desktop-light.png), [phone](before/18w-sent-whole-phone-dark.png) | Say it went; offer emails | **Three boxes, the email ask twice** (finding 5) |
| C12 | Email on: the "You'll get an email" card appears below "Want to add something?", where the ask was above it; Start another review | [desktop](before/18c-email-on-desktop-dark.png), [phone](before/18c-email-on-phone-dark.png), [another](before/18d-another-review-desktop-dark.png), [phone](before/18d-another-review-phone-dark.png) | | **Moves** (finding 5) |
| C13 | Back later (the page again): no trace of the review as one thing. "Your review · 2 not reviewed", the toggles back on the track they asked changes on, Submit review; only the small lines under each title say what was sent | [desktop](before/19-back-review-top-desktop-dark.png), whole page [desktop](before/19w-back-review-whole-desktop-dark.png), [light](before/19w-back-review-whole-desktop-light.png), [phone](before/19w-back-review-whole-phone-dark.png) | See where things stand | **Forgets** (finding 6) |
| C14 | The link again: the landing and Listen, as on day one | [desktop](before/20-back-link-desktop-dark.png), [phone](before/20-back-link-phone-dark.png) | | Fixed by #538's returning page (with #608) |
| C15 | The approval record | [desktop](before/21-record-desktop-dark.png), [phone](before/21-record-phone-dark.png) | Proof of what was approved | Fine |
| C16 | A single: the review card holds "This mix v1" and the toggle; Approve, the dialog ("01 Northern Line"), sent: the card goes and leaves a bare "Approved · A.V. · Withdraw mine" line above the two cards | [top](before/30-single-top-desktop-dark.png), [whole](before/30w-single-whole-desktop-dark.png), [phone](before/30w-single-whole-phone-dark.png), [approve](before/31-single-approve-desktop-dark.png), [dialog](before/32-single-confirm-desktop-dark.png), [sent](before/33w-single-sent-whole-desktop-dark.png), [phone](before/33w-single-sent-whole-phone-dark.png) | | Finding 5 again; "01" on a single (finding 7) |
| — | Mailpit: the studio's review email arrives (#171); nothing to the client unless they ask | | | Expected |

## Findings

1. **The job is out of sight** (C3). What the client is asked to do (mark each track, send one review) lives in the
   sheet and the review card under the player. On desktop the sheet starts at the bottom edge; on a phone Submit
   review is about two and a half screens down, under the meter, the transport and the comment box. Only the studio's
   message, if there is one, says what's wanted.
2. **A comment posted on a phone lands out of sight** (C6). Comments is the page's last card; nothing near the box says
   it went, other than the pin and "1 comment ↓" at the track heading.
3. **Moving to a track from the sheet stops the music and jumps to the top** (C7), while the player's Next keeps
   playing in place. Listening down an album through the sheet means scrolling back after every tap.
4. **A missing reason opens a comment** (C9). Submit sends focus to the comment box, which starts a draft at 0:00 (a
   pin on the waveform) the client didn't ask for, and pulls the review card off screen on a phone. The draft stays
   open after the review goes.
5. **After sending, three boxes and the email ask twice** (C11, C12, C16): a green line, an email card, a "Want to add
   something?" card, and the page's own email line under them. Turning emails on moves its card below the other. On
   a single the review card disappears entirely.
6. **The page forgets the review** (C13). "Review sent" lasts one page view; next time the review card asks again
   with the toggles back on, and the client can't see at a glance that they already sent one, or when.
7. Small: the single's dialog numbers its one track "01"; "Approval record" shows before anything is reviewed (it then
   lists every track as "not reviewed yet", which is true; kept).
8. Fine as they are, and kept: the first paint, Opening…, the version menu, Next playing through, the name asked once
   (#513), the dialog's summary, Sending…, the sheet's status after sending, the approval record. The meter, Stats and
   Match loudness on the client's page are RG's call (#190, #191): not reopened here.

## The proposed flow

**Client:** the link → the review page: the open track's player, with **its own verdict** right there → comment at a
time → the next track (the music and the page stay put) → **Submit review**, always in reach → one dialog: the
verdicts, a note (needed when a request has no comment), the name → sent: one line that says so, stays on later
visits, and offers **Change**. One email ask, once.

### 1. Where the review lives: A or B (RG picked B)

| | A · keep the page, fix its seams | B · review where you listen, send from a bar |
| --- | --- | --- |
| Frames | sent: [desktop](mockups/A1-sent-desktop-dark.png), [light](mockups/A1-sent-desktop-light.png), [phone](mockups/A1-sent-phone-dark.png); back later: [desktop](mockups/A2-back-later-desktop-dark.png), [light](mockups/A2-back-later-desktop-light.png), [phone](mockups/A2-back-later-phone-dark.png); posted on a phone: [phone](mockups/A3-posted-phone-dark.png), [desktop](mockups/A3-posted-desktop-dark.png) | first view: [desktop](mockups/B1-first-desktop-dark.png), [light](mockups/B1-first-desktop-light.png), [phone](mockups/B1-first-phone-dark.png); marked: [desktop](mockups/B2-marked-desktop-dark.png), [light](mockups/B2-marked-desktop-light.png), [phone](mockups/B2-marked-phone-dark.png); send: [desktop](mockups/B3-send-desktop-dark.png), [light](mockups/B3-send-desktop-light.png), [phone](mockups/B3-send-phone-dark.png), a request with no reason: [desktop](mockups/B3b-send-why-desktop-dark.png), [light](mockups/B3b-send-why-desktop-light.png); sent: [desktop](mockups/B4-sent-desktop-dark.png), [light](mockups/B4-sent-desktop-light.png), [phone](mockups/B4-sent-phone-dark.png) |
| What | Today's layout: toggles in the sheet, the review card under it with the note and Submit review. After sending, the card turns into **one** card in place: "Review sent · Thu, Dec 10 at 3:44 AM · as J.M.", a tag per track, the note quoted, **Change your review**, and the email ask inside it. The same card shows on later visits ("Your review · Sent Thu, Dec 10…"), from the record, with the sheet showing status until Change your review | The player card gets a row under the transport: "Your review of Low Tide v2" with Approve / Request changes. A bar along the bottom, on every track: "Your review · 1 approve · 1 request changes · 1 to go" and **Submit review** (amber). The sheet shows each track's pick as a tag and is for moving between tracks. The review card goes: the note moves into the send dialog, which also says a missing reason in place. Sent: the bar reads "Review sent · Thu, Dec 10 · as J.M." with **Change**; the player row shows your verdict, when it went, and Withdraw |
| Finding 1 | Not fixed: the job stays under the player | Fixed: the verdict sits where the client listens, Submit review never scrolls away |
| Finding 4 | Red line in the sheet, the note focused, no comment draft | The dialog says it, beside the note: nothing on the page moves |
| Findings 5, 6 | One card, in place, kept | The bar, kept; one email card after sending |
| Costs | Smallest build: the sent card and its read on later visits | Bigger: the player row, the bar, the sheet's tags, the note in the dialog; about 60 px of the phone screen for the bar; the review E2E specs change. "Approve all" stays, as a link in the bar on an album (not drawn) |

**Why B.** The issue says phone first, and on a phone the review is the hardest part of the page to reach today. B puts
the one decision per track next to the music it's about and keeps the send button in reach on every track, so a
client who listens down the album reviews as they go and sends from wherever they stop. It also removes a card instead
of adding one: the note, the name and the "say why" check all live in the one dialog that already summarises the
review. A is the cheaper repair and fixes everything except the main thing.

### 2. Range comments (#139): one treatment

ADR 0013's "Range comments" section left the UI to this review. One treatment, the same for the studio and the client,
drawn on today's page (#139 is built before #624):

- **Drag on the waveform** (mouse and touch; on touch RG chose it too, 2026-12-10): press at the start, drag to the end. The stretch shades in the accent colour with a
  dashed line at each end, the draft pin's label reads `0:42–0:58`, and the comment box's pill says the same, with ×
  to drop it back to no time. A drag shorter than 1 s is a point at its start (ADR 0013). A plain click stays a seek,
  as today. **A drag works either way** (RG, 2026-12-10): the earlier time is always the start, so dragging from 0:58
  back to 0:42 gives `0:42–0:58`. **A drag never scrubs any more** (RG, 2026-12-10; today `dragToSeek` scrubs): seek by
  click or tap, or the arrow keys (±5 s). Frames: [desktop](mockups/R1-drag-desktop-dark.png), [light](mockups/R1-drag-desktop-light.png),
  [phone](mockups/R1-drag-phone-dark.png).
- **Touch and keyboard: "+ End at {playhead}"** beside the pill once the box has a start time. Play on to where the
  stretch ends and tap it; the pill becomes `0:42–0:58`. The hint says "Play to where it ends, then tap. Or post it as a
  point." It sits beside drag, not instead of it: on a phone a drag is easy to start by accident while scrolling (the
  well is the seek slider), so a drag under 1 s stays a point and × undoes a range. "+ End at" follows the drag's rules: it is
  greyed out while the playhead is before the start or under 1 s past it, the end is clamped to the end of the mix, and
  it isn't offered on a version with no stored duration (no drag there either, ADR 0013). Frames: [desktop](mockups/R2-set-end-desktop-dark.png),
  [light](mockups/R2-set-end-desktop-light.png), [phone](mockups/R2-set-end-phone-dark.png).
- **Posted**: the list shows `0:42–0:58` in mono where the time is today; clicking it plays from the start. The rail
  keeps the pin at the start with a thin bar to the end (the bars stay unshaded, so several ranges don't stack over the
  music). Frames: [desktop](mockups/R3-posted-desktop-dark.png), [light](mockups/R3-posted-desktop-light.png),
  [phone](mockups/R3-posted-phone-dark.png).
- Email: `0:42–0:58` where the time is today (#139 already says so).

### Both

- **The sheet moves like Next** (finding 3): a track from the sheet keeps playing and keeps the scroll position
  (client navigation without the scroll reset; the player already carries playback over for Next).
- **A posted comment says so where it was typed** (finding 2): "Posted at 0:02." under the box; on a phone, "It's in
  Comments ↓, under the review." ([A3](mockups/A3-posted-phone-dark.png)).
- **No surprise draft** (finding 4): a missing reason never opens the comment box.
- **One email ask** (finding 5): the line at the foot of the page hides while the email card shows, and the card stays
  where it is when it turns on.
- **A single's dialog has no "01"** (finding 7).

## Build stories this would become

Filed: **#624** (the rework below, with the "Both" list).

- **The client review rework** (choice 1, plus the "Both" list): one story, client page only (`review-sheet.tsx`,
  `version-review.tsx`, the review page). No schema change: the "sent on" line reads the client's own last review,
  which the approval record already shows guests (#235). Its E2E: the review specs that drive the sheet and the card.
- The sheet's stop-and-jump (finding 3) could also ship alone as a bug fix first, if RG wants it before the rework.
