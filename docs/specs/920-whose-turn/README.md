# Whose turn: the Projects list and the project header (#920, for #229)

- Date: 2026-12-23 (Sprint 20, epic #921). Mockups only, no app code. #229 is built from this in Sprint 21.
- Status: **list A and page A picked by RG** (card, 2026-12-23). RG then asked for the two payment changes below.
- Frames are the real pages on the local stack, one project per stage, with each option drawn by changing their markup
  (`scripts/`). 1440 px wide and iPhone 13, dark and light. Half size here; full size in the project Library,
  `920-whose-turn/`. Times and "Opened" are drawn: #727 records the real ones. Copy is a proposal.

## What to build

**List A and page A**, in every state: list [dark](frames/list-A-desktop-dark.png), [light](frames/list-A-desktop-light.png),
[phone dark](frames/list-A-phone-dark.png), [phone light](frames/list-A-phone-light.png); project header
[dark](frames/picked-project-stages-desktop-dark.png), [light](frames/picked-project-stages-desktop-light.png),
[phone dark](frames/picked-project-stages-phone-dark.png), [phone light](frames/picked-project-stages-phone-light.png).

Added after the pick (RG, 2026-12-23), on A only:
- **Approved, on a project that requires payment.** "Release the files" alone reads as handing them over, so the next step
  says they stay locked until the studio marks it paid. It follows the answer given at Share. The button is still Release
  files.
- **The client says they've paid (#728).** The stage stays Waiting for payment and the turn moves to the studio. RG pulled
  #728 into Sprint 20 so this design can rely on it. #728 owns the client's button, the Delivery page and the exact rule.

## The options, side by side

| | Desktop | Phone |
|---|---|---|
| Projects list: today, A, B | [dark](frames/compare-list-desktop-dark.png), [light](frames/compare-list-desktop-light.png) | [dark](frames/compare-list-phone-dark.png), [light](frames/compare-list-phone-light.png) |
| Project header in all seven states: A, B | [dark](frames/compare-project-stages-desktop-dark.png), [light](frames/compare-project-stages-desktop-light.png) | [dark](frames/compare-project-stages-phone-dark.png), [light](frames/compare-project-stages-phone-light.png) |

Every whole page is in `frames/`: `list-<A|B>-<desktop|phone>-<theme>.png` and
`project-<A|B>-<draft|unopened|review|changes|approved|payment|delivered>-<desktop|phone>-<theme>.png`.

## The picks

**Projects list.** Both options group the projects under Your turn, Client's turn and Delivered.
- **A, one line per project (recommended).** Each row has its stage and, under it, the next step or what the client has
  done. You open the project to do the work.
- **B, your work opened up.** Under Your turn, a project with change requests lists those tracks, each a link to its
  comments, and Release files and Share are buttons on the row. This is RG's "open change requests" list (#229) as part
  of the page. It saves a click, but it repeats what the project page shows, and an album with ten requests pushes
  everything else down.

**Project page.**
- **A, a line under the title (recommended).** The stage, whose turn it is and the next step in one sentence. Buttons
  stay where they are, and the amber one is still the next step (#696).
- **B, a strip above the player.** The four steps of a project, with the next step's button inside. It is harder to miss
  and shows the whole journey, but it is on every visit and pushes the player down by about 100 px on a desktop and
  more on a phone.

Either list works with either header. No third option: sorting without group headings is A with less information, and
separate tabs would hide the client's projects.

## The stages (the same in every option)

| Stage | When | Whose turn | What it says |
|---|---|---|---|
| Draft | No live review link yet | Yours | Share it with your client (or add a mix, when there is none) |
| In review | Shared, and nothing asks for changes | Client's | "Not opened yet" or "Opened 3 h ago", and how many tracks are approved |
| Changes requested | Any track's current version has an open request | Yours | Which tracks need a new mix |
| Approved | Every track with a mix is approved | Yours | Release the files. With payment required: they stay locked until you mark it paid |
| Waiting for payment | Files are out, payment required, not marked paid | Client's | A link: Mark as paid or withdraw |
| Waiting for payment, client says they've paid (#728) | The same, and the client pressed "I've paid" | Yours | Check the payment, with the same link |
| Delivered | Files are out, and free or paid | Nobody's | A link: View delivery |

These are RG's five words (2026-12-03) plus Waiting for payment, which exists today. Nothing new is stored except what
#727 and #728 record.

## What the issue asked, settled in the drawings

- **Not opened yet / Opened (#727):** on the row, the line under the stage. In the header, the sentence after "Client's
  turn". It shows only while the project is in review.
- **The open change requests list:** not needed in A, because the project page already lists the requests. It is part of
  the page in B. Not a tab in either.
- **What the row drops:** the Tracks column. The count moves next to the artist, and open comments move under the stage,
  so the title keeps the free width.
- **Which track opens (F4 of #918):** with changes requested, the project opens on the first track that has a request.
- **Finding Mark as paid and the Delivery page (F9, #933):** the link in words is in the header in A and a button in B.
  The tag is only a status again. Building either one covers #933.

## Changes from what #229 says today

Shown to RG with the pick; none was objected to.

1. **A comment alone doesn't make it your turn.** #229's table says new comments do. Comments post live while the client
   is still listening, so the project would jump to Your turn halfway through a review. Here it moves when they send the
   review. Open comments still show on the row.
2. **"Delivered" everywhere.** The list says Released today, and the header says Delivered.
3. **A project that was never shared says Draft.** Today it says In review.
4. **A link that was turned off or has closed puts the project back in Draft**, unless every track is approved or the
   files are out, because the client can't get in.
5. **Updated follows the last thing that happened**, a review or a release included. Today only a new track moves it, so
   a project wouldn't rise when its review arrives.
