# Spike #398: design audit, is the UI busy and how should it be organised

- Date: 2026-12-03 (Sprint 10, alongside epic #354; no app code)
- Question: after nine sprints of features, is the UI busy or cluttered, and is there a better way to organise it?
- Short answer: **the client's pages are in good shape; the studio's project page is where the clutter is.** It has
  grown to about 80 controls and 2,500 px on a desktop (3,100 px on a phone), and most of the length is settings and
  rare actions that sit open on the page all the time. Five changes, all small to medium and none touching the data,
  would take the project page to about 60 controls and 1,800 px, with nothing removed from the app. They're options
  below, with a recommended pick for each, for RG to choose.
- Status: **decided by RG 2026-12-03: every recommendation accepted** (#1 menu, #2 A, #3 A, #4 B, #5, and the small
  fixes). Stories: #462 (#1), #463 (#2), #464 (#3), #465 (#5), #466 (small fixes, needs a mockup); #4 goes to #399.
  The placement rule is in `docs/design-system.md` ("What's always visible").
- Relates to: #399 (full-width layout, next: it decides what goes beside the player, so it builds on whatever is picked
  here), #226 (player facelift, Sprint 11), #405 (player card squeezed on a phone).

## How I looked

The app ran locally (current `main`, after #352 PR 2) with realistic data made through the UI: a 5-track album
"Paper Lanterns" (3, 2, 1, 1, 1 versions), a single "Slow Burn" with 2 versions, a 3-track project, a share link on
each, a client (J.M.) who left 9 comments and submitted a review (2 approved, 2 changes requested, with a note), and a
studio reply. All names are made up. Every main screen was captured as the studio and as the client, at 1280 px
desktop and iPhone 13 (390 px), in both themes: [`before/`](before/) has the dark set plus light for the two busiest
pages; the full set (both themes) is in the project's Library under `398-design-audit/`. The scripts that made them are
in [`scripts/`](scripts/).

How often each control is used is **my estimate from how the app's flows work**, not measured: Mixdown has no usage
analytics.

## 1. How usable and how elegant is it today?

**What works.** The Control room rules hold up everywhere: one amber action per view, lines not shadows, mono for
times and versions, both themes consistent. The client's pages are calm and read top to bottom in the order a client
works: listen, comment, decide, submit. The landing page, Profile, New project, Add track and the approval record are
simple single-purpose pages. Dialogs (Edit details, Manage versions, delete) and the ⋯ menus are consistent.

**Where it's busy.** Almost all of it is on the studio's project page
([desktop](before/02-project-album-desktop-dark.png), [phone](before/02-project-album-phone-dark.jpg)):

1. **Settings and rare actions are open on the page all the time.** Under the comments come the Share card (514 px:
   link, Copy, Revoke, new-version emails, a message to the client with its own Save, and the comments switch), then an
   Archive card and a Delete card. That's about 800 px, a third of the page, for things done once per project.
2. **The header has six things in two styles.** Two link buttons (Edit details, Approval record), a secondary
   (Record client review…) and the primary (Add track), plus the client line. Edit details and Approval record read as
   text links in the meta line, so they're easy to miss.
3. **Every track row repeats its actions.** Each row has a drag handle, a rename pencil, an "Upload vN" button and a ⋯
   menu. On 5 tracks that's 5 identical "Upload" buttons and 5 pencils, though Upload is also the ⋯ menu's first item
   and files can be dropped on a row. The row's status, reviewer and open count are what you scan for, and the
   buttons compete with them.
4. **The comment box and the comments are far apart.** The composer is in the player; the comment list comes after the
   whole track sheet. On the studio's phone they're about 1,300 px apart; on the client's phone, about 1,400 px (the
   sheet, the review card and the email card sit between).
5. **The player card says the version three times.** `v3` in the picker, the version name and file name on the next
   line, then `v3 · 3:34 · 3.3 MB` with a format tag and the loudness line under it. By default the version name *is*
   the file name, so the line repeats itself. This is #405's problem on a phone too.

**Smaller things.**

- A single repeats its title: the project title, then the same title again as the track heading, when the track has
  a review status ([before/03](before/03-project-single-desktop-dark.png)).
- The approval record repeats a review's note under every track it covered: J.M.'s one note shows four times
  ([before/04](before/04-record-studio-desktop-dark.png)).
- The client page's "Every review, with withdrawn approvals: Approval record" is a line on its own between cards.
- Leftover "song" wording after the rename (Delete this project: "Deletes all 5 songs", and messages elsewhere): filed
  as bug #460.

**Overall:** usable, consistent, and honest about state; the project page is the one place where adding a control
where it was needed, nine times, has made a long page whose rare parts outweigh its daily ones.

## 2. Inventory

Audience: **S** studio member, **C** client. Frequency: **every visit**, **often** (most sessions with that project),
**sometimes** (a few times per project), **rarely** (about once per project or less). Proposal column: **keep** where
it is, **menu** (into a ⋯ menu, opening a dialog where it has fields), **move**, **merge**, **drop**.

### Project page, studio ([desktop](before/02-project-album-desktop-dark.png), [phone](before/02-project-album-phone-dark.jpg), [single](before/03-project-single-desktop-dark.png))

About 80 controls on a 5-track album; 33 on a single.

| Area | Control | Who | How often | Proposal |
| --- | --- | --- | --- | --- |
| Header | ← Projects, title, artist · tracks · N of M approved | S | every visit | keep |
| Header | Client: J.M. (Studio only) | S | often (glance) | keep |
| Header | Edit details | S | rarely | menu (#1) |
| Header | Approval record | S | sometimes | menu (#1) |
| Header | Record client review… | S | rarely (a review that came by email or call) | menu (#1) |
| Header | Add track (primary) | S | sometimes | keep |
| Track heading | `01 Low Tide`, rename pencil, "Track 1 of 5" | S | every visit | keep (the one rename pencil) |
| Player | Version picker (Manage versions inside) | S | often | keep |
| Player | Version name, file name, `v3 · 3:34 · 3.3 MB`, format tag | S | glance | merge into one line (#226, #405) |
| Player | Download | S | rarely (studio has the file) | ⋯ in the player, #226 |
| Player | LUFS · dBFS line | S | sometimes | keep (#190 moves it in Sprint 11) |
| Player | Waveform, comment pins, transport, time | S | every visit | keep |
| Player | Volume, Match loudness and readout | S | sometimes | keep |
| Player | Comment composer | S | often | keep |
| Track sheet | Drag handle (reorder) | S | rarely | keep (it's how reorder works) |
| Track sheet | Number, title (selects the track), length · versions | S | every visit | keep |
| Track sheet | Rename pencil per row | S | rarely | drop (#3): ⋯ Rename…, and the heading pencil |
| Track sheet | Version, status tag, reviewer, open comments, change-request line | S | every visit | keep |
| Track sheet | Upload vN button per row | S | sometimes | selected row only, or ⋯ only (#3) |
| Track sheet | ⋯ (Upload, Manage versions, Delete track) | S | sometimes | keep |
| Track sheet | Note from the latest review | S | often after a review | keep |
| Comments | This version / All versions / Open tabs | S | often | keep |
| Comments | Each comment: time, author, body, Edit · Resolve · Delete | S | often | keep; move the card (#4) |
| Share card | Link, Copy link | S | sometimes (once per client, again when resending) | Share button + dialog, or a one-line strip (#2) |
| Share card | Revoke | S | rarely | in the share dialog (#2) |
| Share card | New-version emails list | S | rarely | in the share dialog (#2) |
| Share card | Message to your client, Save message | S | rarely | in the share dialog (#2) |
| Share card | Comments on/off switch | S | rarely | in the share dialog (#2) |
| Archive card | Archive | S | rarely (once at the end) | menu (#1) |
| Delete card | Delete project… | S | rarely | menu (#1), last, in danger text |

### Review page, client ([desktop](before/10-review-album-desktop-dark.png), [phone](before/10-review-album-phone-dark.jpg), [single](before/11-review-single-desktop-dark.png))

About 52 controls on the same album.

| Area | Control | Who | How often | Proposal |
| --- | --- | --- | --- | --- |
| Header | From {studio}, title, artist · tracks | C | every visit | keep |
| Player | Version picker, name, meta, Download, waveform, transport, Match loudness, composer | C | every visit | keep (#226 for the meta line) |
| Track sheet | Title (selects), length, Approve / Request changes, Approve all, Withdraw mine | C | every visit | keep |
| Below sheet | "Every review, with withdrawn approvals: Approval record" | C | rarely | move into the header's meta line (#5) |
| Your review | Note to the studio, Submit review (primary) | C | once per round | keep |
| Email card | Email for new versions, Email me | C | once | one line, "Email me" opens the field (#5) |
| Comments | Tabs, each comment with Edit · Delete on their own | C | often | keep; maybe move (#4) |

The same page as a studio member (client preview, [before/08](before/08-client-preview-desktop-dark.png)) adds the
"Client preview" bar and is otherwise the client's page: keep.

### Other screens

| Screen | What's on it | Verdict |
| --- | --- | --- |
| Projects ([before/01](before/01-projects-desktop-dark.png)) | New project (primary), the track sheet table (meter, title, artist, tracks, status, updated), drop hint, Archived link | Clean. Keep. |
| Landing `/s/…` ([before/09](before/09-landing-desktop-dark.png)) | Studio name, one line, Listen (primary), terms line | Clean. Keep. |
| Approval record ([studio](before/04-record-studio-desktop-dark.png), [client](before/12-record-client-desktop-dark.png)) | Per track: status, then a table of reviews (when, version, what, who, file hash); Print or save as PDF | Clear, but the note repeats under each track (small fix, below). |
| Profile ([before/05](before/05-profile-desktop-dark.png)) | Display name + Save (primary), Studio name + Save | Clean. Keep. |
| New project, Add track ([06](before/06-new-project-desktop-dark.png), [07](before/07-add-track-desktop-dark.png)) | Single forms, one primary | Clean. Keep. |
| Dialogs and menus ([13](before/13-track-menu-desktop-dark.png), [15](before/15-manage-versions-desktop-dark.png), [16](before/16-edit-details-desktop-dark.png)) | Track ⋯ menu, Manage versions, Edit details | Consistent; the pattern to reuse for #1 and #2. |
| Site header | Wordmark, Profile, email (mono), Sign out | Fine on desktop; on a phone the email and Sign out wrap to a second line on every studio page. #242 (light/dark switch, Sprint 11) will add to it: worth folding into an account menu then. |

## 3. What should be always visible, what goes in a menu, what goes

A rule of thumb that falls out of the inventory, offered for `docs/design-system.md` if RG agrees:

- **Always visible:** what you do or check on every visit: listening, commenting, each track's status, the one
  primary action.
- **Behind a ⋯ menu, opening a dialog:** what you do once or twice per project: details, sharing settings, recording a
  review, archive, delete. One ⋯ per object (the project, a track, a version), destructive items last.
- **One way per action on screen:** an action can also live in a menu, but the page shows it once (one Rename pencil,
  one Upload button).
- **Drop:** nothing. Every control in the inventory has a use; the clutter is placement, not features.

## 4. The five changes, with variants and costs

Costs are rough, for one story each built the way recent stories were (an AI session plus RG's review), including the
E2E changes. None touches the database, RLS or the upload or review flows.

### #1 Project ⋯ menu for rare actions (recommended; no real choice)

The header keeps the title, the meta line and the client line, and gets **Add track** (primary) and a **⋯** button.
The menu holds Edit details…, Approval record, Record client review… (with a hint), then a divider, Archive project…
and Delete project… in danger text. The Archive and Delete cards go. Each item opens the dialog it opens today (Archive
would gain a small confirm dialog, the one new piece).

- Mockup: [A-menu desktop](mockups/A-menu-desktop-dark.png) ([light](mockups/A-menu-desktop-light.png)),
  [phone](mockups/A-menu-phone-dark.jpg) ([light](mockups/A-menu-phone-light.jpg)).
- Saves: about 200 px and 5 controls; the header goes from four action styles to two.
- Cost: **small**, about half a day. The `Menu` component and every dialog exist. E2E: Edit details (2 specs), Record
  client review (4), archive (1) and delete (2) open through the menu instead.

### #2 Sharing behind one control (two variants)

- **A, Share button and dialog (recommended).** A secondary **Share** button in the header, before Add track, with a
  green dot while a link is live. It opens a dialog with today's whole Share card: link, Copy, Revoke, new-version
  emails, the message to the client and the comments switch. With no link yet, it opens on "Create share link".
  [Project](mockups/A-project-desktop-dark.png) ([phone](mockups/A-project-phone-dark.jpg)),
  [dialog](mockups/A-share-desktop-dark.png) ([phone, a bottom sheet](mockups/A-share-phone-dark.jpg)).
- **B, one-line strip.** The card shrinks to one row at the bottom: "Client link", the link, Copy link, and
  "Link settings…", which opens a dialog with the rest (emails, message, comments switch, Revoke).
  [Project](mockups/B-project-desktop-dark.png) ([phone](mockups/B-project-phone-dark.jpg)),
  [settings dialog](mockups/B-settings-desktop-dark.png) ([phone](mockups/B-settings-phone-dark.jpg)).
- Why A: sharing is a project-level action like Add track, so it belongs with it at the top; the link is one tap from
  anywhere on the page; and the page ends with the comments instead of settings. B keeps the link visible, which
  matters only when you're copying it.
- Saves: about 480 px (A) or 420 px (B), and 6 controls.
- Cost: **medium**, about a day. The panel's parts move into a dialog as they are; `createProjectLink` and
  `revokeProjectLink` (the E2E helpers 12 specs use) change in one place each.

### #3 Quieter track rows (two variants)

Both drop the rename pencil from each row (rename stays on the selected track's heading and in its ⋯ menu as
"Rename…").

- **A, Upload on the selected row only (recommended).** The row you're looking at keeps "Upload vN"; the others show
  it in their ⋯ menu and still take a dropped file. [Mockup](mockups/A-project-desktop-dark.png) (the sheet below the
  comments).
- **B, Upload in ⋯ only.** No Upload button on any row; the ⋯ menu's first item and dropping a file on the row.
  [Mockup](mockups/B-project-desktop-dark.png).
- Why A: uploading the next version of the track you just listened to is the commonest studio action after
  listening, so it keeps one visible button; the four repeats go.
- Saves: 4 to 5 buttons and 5 pencils on a 5-track album; the status column becomes the loudest thing in each row.
- Cost: **small**, about half a day. The `uploadNextVersion` E2E helper already falls back to the ⋯ menu (it does
  on a phone); rename specs (3) use the menu.
- On a phone the rows already hide Upload (it's in ⋯), so this is a desktop change.

### #4 Comments next to the comment box (two variants)

- **A, the Comments card moves up, under the player** and above the track sheet, on both the project page and the
  client's page. What you write and what's been written sit together, and a comment's time is next to the waveform it
  seeks. The cost: with many comments the track sheet moves down the page.
  [Studio](mockups/A-project-desktop-dark.png), [client](mockups/client-review-A-desktop-dark.png)
  ([phone](mockups/client-review-A-phone-dark.jpg)).
- **B, keep today's order and solve it with #399** (recommended): on a wide screen the comments go beside the player
  (a two-pane layout is one of #399's options); on a phone the order stays as it is, with the sheet first, because the
  client's verdicts and the next track matter more there than older comments.
  [Studio](mockups/B-project-desktop-dark.png), [client](mockups/client-review-B-desktop-dark.png).
- Why B: moving the card is easy, but on the client's page it pushes the Approve / Request changes buttons below a
  long list, and the full-width spike may move the card anyway. Deciding it there avoids moving it twice.
- Cost: A is **small** (a few hours); B is part of #399's cost.

### #5 The client's page, tidied (one variant)

The "Approval record" link joins the header's meta line ("The Hollow Pines · 5 tracks · Approval record"), and the
new-version email card becomes one line under Your review: "Want to hear when there's a new version? Email me", which
opens today's field and button in place. [Mockup, with comments where they are today](mockups/client-review-B-desktop-dark.png)
([phone](mockups/client-review-B-phone-dark.jpg)).

- Saves: about 150 px and one card; the page ends with the comments.
- Cost: **small**, a few hours. Client-email specs (3) click "Email me" first.

### Together

| Change | Recommended | Cost | Saves on the album page |
| --- | --- | --- | --- |
| #1 Project ⋯ menu | A (the only variant) | small | ~200 px, 5 controls |
| #2 Sharing | A, Share button + dialog | medium | ~480 px, 6 controls |
| #3 Track rows | A, Upload on the selected row | small | 9 controls |
| #4 Comments | B, decide in #399 | in #399 | none here |
| #5 Client page | the only variant | small | ~150 px on the client page |

Together, #1 to #3 take the album page from about 2,520 px and 80 controls to about 1,770 px and 60 on a desktop
([before](before/02-project-album-desktop-dark.png), [after A](mockups/A-project-desktop-dark.png)), and from 3,110 px
to 2,110 px on a phone. The single goes from 1,630 px to 890 px ([before](before/03-project-single-desktop-dark.png),
[after](mockups/A-single-desktop-dark.png)). About 2.5 days of stories in all, without #4. They could go into
Sprint 11 with #226 (the player card's meta line is #226's and #405's, so it's left to them), or the sprint after.

### Small fixes (#466, a small mockup first)

- **Single: don't repeat the title.** Show a single's status on the project's meta line and drop the track heading row
  when the track title equals the project title. Small.
- **Approval record: show a review's note once.** Group a review's verdicts under its note (or show the note on the
  first track it covers and "same review" on the rest). Small, but it changes an approved design (#235), so RG's call.
- **Leftover "song" wording:** bug #460, filed.

## How the mockups were made

They're the real pages with today's data, rearranged in the browser (elements hidden, moved or cloned, plus a ⋯
button, a menu and a dialog drawn with the design system's tokens), so spacing, type and colour are the app's own. The
script is [`scripts/mock.mjs`](scripts/mock.mjs). Both themes are in [`mockups/`](mockups/) (`*-light.*`); dark is the
default and the one linked above.

## Decided (RG, 2026-12-03)

RG accepted every recommendation:

| Change | Pick | Story |
| --- | --- | --- |
| #1 Project ⋯ menu | as drawn | #462 |
| #2 Sharing | A, Share button + dialog | #463 |
| #3 Track rows | A, Upload on the selected row, no row pencils | #464 |
| #4 Comments beside the composer | B, decided in #399 | comment on #399 |
| #5 Client page | as drawn (comments where they are today) | #465 |
| Small fixes | single title once, record note once | #466 (`needs-design`: a small mockup first) |
| Leftover "song" wording | bug | #460 |

The "always visible / menu / one way per action" rule is added to `docs/design-system.md`. The stories are `later`
for the Sprint 11 kickoff to place; #399 (full width) runs next.
