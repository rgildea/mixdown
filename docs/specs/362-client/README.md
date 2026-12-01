# Sprint 9 what clients expect: mockups pass 1 (#80, #230, #102, #235, #92)

Control room mockups for the first Sprint 9 mockup pass (epic #362), both themes, desktop and phone. `mock.html` renders
every frame (`?theme=dark|light`); each PNG is one frame, named `<story>-<option>-<view>-<theme>.png`. Status:
**approved: option A for all five, and the recommendations for questions 1, 2, 3 and 5 (RG, 2026-12-01). Question 4 went the other way: downloads give the original file name.** The B frames stay for the record. The new-version emails (#286, #262) get their own pass after the ADR 0014
amendment; #83 (stretch) isn't mocked here.

## #80 Studio name shown to clients
- **Setting it** (`80-settings`, both options): a Studio card on Profile with its own Save. Today every studio is named
  from the owner's email ("ryan's studio"), so **nothing is shown to clients until the owner types a name**. Clients read
  only the name, through a definer function keyed by project (pgTAP for another project's guest, a revoked guest, `anon`).
- **A (recommended)** (`80-a-client`, `80-phone`): one quiet line, "From Northside Studio", above the project title.
  The Mixdown mark stays. No name set: no line.
- **B** (`80-b-client`): the studio name takes the masthead, set like a wordmark; the Mixdown mark shrinks to the right.
  More the studio's own page and the place for a logo later (#16), but two looks (with and without a name).

## #230 A message to the client, and comments off
- **A (recommended)** (`230-a-share`): both settings in the share card under a line: "Message to your client
  (optional)", 500 characters, plain text, its own Save; a Comments switch that saves on change. They belong to the
  project's link and carry over to a new link.
- **B** (`230-b-share`): a "Link options…" button opening a dialog with both, plus a summary line on the card. Better
  once there are five options; with two it hides the message.
- **Client view** (`230-client`, `230-phone`): the message under the project title, on every track, with who it's from
  (display name, plus the studio once #80 is set) and a grey bar. No message, no card.
- **Comments off** (`230-client-off`): the comment box becomes one line pointing at the review note; Request changes
  then needs the note (#292's rule, hint under the track). Earlier comments stay visible, read only. Studio members still
  comment. The server refuses a client comment (E2E tamper test).

## #102 Comments across versions
- **A (recommended)** (`102-a-all`, `102-a-open`, `102-phone`): a three-way switch on the Comments header, This
  version / All versions / Open, with counts. All versions is grouped by version, newest first, under a sunken label.
  Open is a flat to-do list with a version tag per comment. Pins stay on the version in the player. An older comment's
  time seeks the version in the player.
- **B** (`102-b-all`): All versions as one list in song-time order with a version tag on each row: same-moment notes
  sit together, but neighbours can be about different music.
- **Empty states** (`102-empty`): nothing open; one version only; This version empty with a link to earlier comments.

## #235 Approval record and the withdrawn-approval line
- **A (recommended)** (`235-a-page`, `235-phone`): one block per track: a summary in its header (the project page's
  status), then every action oldest first: when, version, what (with the note), who ("guest" marks a typed, unverified
  name), shortened file SHA-256. A withdrawn approval stays in place, greyed, "withdrawn Dec 1 09:02". Recorded reviews
  say who recorded them for whom.
- **B** (`235-b-page`): one log, newest first, with a track column and a summary line above.
- **Print** (`235-print`): a print stylesheet, black on white, full hashes, printed time and time zone; "Print or save
  as PDF" opens the browser's dialog.
- **Withdrawn line** (`235-line-studio`, `235-line-client`): one quiet line under the track title for the latest
  withdrawn approval of the current version, "Approved by D.K. Nov 30 · withdrawn Dec 1", linking to the record. New
  "Approval record" links: under the project title (studio) and under the track sheet (client).

## #92 Download the original of the current version
- **A (recommended)** (`92-a`, `92-a-older`, `92-phone`): a small secondary Download after the file's details, only
  while the current version is in the player; on an older version, a line offers the current one. The original as
  uploaded, byte for byte, with its original file name (AIFF's original, not its FLAC copy), presigned GET with an attachment name after an RLS-checked read.
  On a phone it sits at the end of the transport row.
- **B** (`92-b`): a download icon on every row of the track sheet. A single has no sheet, so it needs A's button anyway.

## Open questions for RG
1. **DECIDED (RG, 2026-12-01): yes, as recommended.** **#80 landing page** (`80-landing`): name the studio on `/s/…` before the link is redeemed ("Northside Studio shared
   mixes with you")? It needs a by-token lookup that reveals only the name of an active link's studio. Recommendation:
   yes, studio name only, never the project title.
2. **DECIDED (RG, 2026-12-01): yes, as recommended.** **#80 comment tag:** keep the "Studio" tag on the studio's comments as is (recommendation), rather than the studio name.
3. **DECIDED (RG, 2026-12-01): yes, as recommended.** **#230 comments off:** earlier comments stay visible and read only (recommendation), rather than hidden.
4. **DECIDED (RG, 2026-12-01): the original.** **#92 file name:** a download (and delivery later) is exactly the uploaded
   file, byte for byte, under its original file name. (The recommendation was "{Artist} - {Track} (v3).wav".)
5. **DECIDED (RG, 2026-12-01): yes, as recommended.** **#92 who can download:** everyone with the link, no switch yet (recommendation). Since ADR 0021 every listener
   streams the original anyway, so a switch would only hide a button until Delivery (#357) changes that.
