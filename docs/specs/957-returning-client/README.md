# What a returning client sees, and what the studio sees was played (#957, for #927, #454 and #956)

- Date: 2026-12-24 (Sprint 21, epic #958). Mockups only, no app code.
- Status: **RG picked client A and studio A** on 2026-12-24, with the rule for "New mix" below. The B options stay here for the record.
- Frames are the real pages on the local stack, with each option drawn by changing their markup (`scripts/`). 1440 px wide
  and iPhone 13, dark and light. Half size here; full size, and every page on its own, in the project Library,
  `957-returning-client/`. Plays are drawn: nothing records them yet. Copy is a proposal.

## The picks

### 1. The client's review page (#927)

| | Desktop | Phone |
|---|---|---|
| One new mix: today, A, B | [dark](frames/compare-review-one-desktop-dark.webp), [light](frames/compare-review-one-desktop-light.webp) | [dark](frames/compare-review-one-phone-dark.webp), [light](frames/compare-review-one-phone-light.webp) |
| Two new mixes: A, B | [dark](frames/compare-review-two-desktop-dark.webp), [light](frames/compare-review-two-desktop-light.webp) | [dark](frames/compare-review-two-phone-dark.webp), [light](frames/compare-review-two-phone-light.webp) |
| What fits on the first screen: today, A, B | [dark](frames/compare-first-screen-desktop-dark.webp), [light](frames/compare-first-screen-desktop-light.webp) | [dark](frames/compare-first-screen-phone-dark.webp), [light](frames/compare-first-screen-phone-light.webp) |

- **A, in the places it belongs (recommended).** The page opens on the track that waits. Its verdict row says "New mix" and
  "You asked for changes on v1. R.G. replied", and the answered comment from v1 leads the Comments card. Nothing new is
  added to the page and the player stays where it is. On a phone the reply itself is below the track list, so a
  "1 reply ↓" link beside the track's name and the link in the verdict row lead to it.
- **B, a card above the player.** "New since your review" lists each new mix with the client's comment and the reply. The
  reply can't be missed, and an album's new mixes are in one place. It pushes the player down by about 165 px on a desktop
  and 220 px on a phone, more with each extra track, and it repeats the track list and the comments.

The same in both: the landing page, the bar at the bottom, and a "New mix" tag in the track list.

### 2. What the client played, on the project page (#454)

| | Desktop | Phone |
|---|---|---|
| Today, A, B | [dark](frames/compare-plays-desktop-dark.webp), [light](frames/compare-plays-desktop-light.webp) | [dark](frames/compare-plays-phone-dark.webp), [light](frames/compare-plays-phone-light.webp) |

- **A, on each track's line (recommended).** "v2 · 3:36 · 2 versions · Partly played by J.M.", under the title, so no column
  is added and the title keeps its width. Always in view, beside the track it is about. On a phone the line can wrap.
- **B, one count in the header.** "2 of 4 played" opens a table of tracks and people. The rows stay as they are and two
  clients compare easily, but you have to open it to learn which track wasn't played.

A PLAYED column was not drawn as an option: it takes its width from the title, against RG's rule for that table.

## One design each, the same whichever is picked

- **Landing page (#927):** [desktop dark](frames/landing-desktop-dark.webp), [light](frames/landing-desktop-light.webp),
  [phone dark](frames/landing-phone-dark.webp), [light](frames/landing-phone-light.webp).
- **The bar at the bottom (#927)** with another track open, one of two picked, and sent:
  [desktop dark](frames/review-A-steps-desktop-dark.webp), [light](frames/review-A-steps-desktop-light.webp),
  [phone dark](frames/review-A-steps-phone-dark.webp), [light](frames/review-A-steps-phone-light.webp).
- **Older versions, a single, and the caution on the approval record (#454, #956):**
  [desktop dark](frames/plays-details-desktop-dark.webp), [light](frames/plays-details-desktop-light.webp),
  [phone dark](frames/plays-details-phone-dark.webp), [light](frames/plays-details-phone-light.webp).

**The caution (#956)** is one line under the track's details, in the amber used for open comments: "Approved, but no play of
v1 is recorded. Check with J.M." It links to the approval record, which says it under the verdict. A change request reads
"Asked for changes, but no play of v1 is recorded. Check with J.M." The issue's example, "Approved without playing v3",
says more than we know: the client may have listened on another device (ADR 0033, point 10). A tag beside Approved was
left out because it reads as a second status. Only the studio sees the caution: not on the client's copy of the record,
and not on the printed one, which goes to clients.

## What the issue asked, settled in the drawings

- **Name the track or count them?** Name one or two ("Undertow and Salt Road have new mixes"), count from three
  ("3 tracks have new mixes"). The bar names two, then "and N more".
- **Which track opens?** The first that waits, in track order. With another track open and nothing picked, the bar's button
  is "Go to Glasshouse" in place of Submit review.
- **How does a reply on an earlier version show?** In A, the whole thread sits in This version under "v1 · Answered since
  your review", with its own Reply and Resolve. It goes once the client resolves it or reviews the new mix. The counts on
  the switch don't change, because the comment still belongs to v1.
- **What is a "new mix"?** A track where this client commented on or reviewed an earlier version, and hasn't reviewed the
  current one (RG, 2026-12-24). Any comment of theirs counts, resolved or not: a fixed and resolved comment is exactly
  when they should hear about v2. With no new mix, both pages read as they do today, so a client who opened the link and
  only listened sees nothing new.
- **A client who commented but never sent a review?** The same tag, landing page and first track. The line in the verdict
  row says "You commented on v1", and the bar stays the unsent review's ("Your review", with what is left to go). Not
  drawn. An unsent pick on the old version is dropped, as today.
- **Another browser or device?** There the client is a new guest (ADR 0005), so they get the first-visit pages and no "New
  mix". Being remembered across devices is #434.
- **Two clients, one without a name?** The line names who heard the most: "Played by J.M. and a guest", then "Partly played
  by J.M.". It says "Not played" only when nobody has. The version picker also says who hasn't ("not by a guest"). So one
  person with a phone and a laptop, who counts as two (ADR 0005), doesn't put a false "not played" on the row.
- **A single** has no track list, so its line goes in the project's details, after "1 track".
