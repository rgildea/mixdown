# #601 Delivery page: show each delivered file once

Mockups for the studio's Delivery page once a delivery is released. Today the page lists the same files twice:
**Downloads**, in the Released panel (#584, #360), shows who took each file, and the **delivery record** card below it
(#103, #358) shows each file's approval note and checksum. Each story added its own list. `mock.html` renders every
frame (`?v=A|B|C&theme=dark|light`, `&ann=0` hides the callout). Frames are named `601-<option>-<device>-<theme>.png`;
full-size frames, phone light included, are in the project Library under `delivery-one-list/`. The names follow #541's
walk-through (Paper Lanterns, J.M.).
Status: **C picked by RG (card, 2026-12-09); built as drawn.**

## Every option: one row per file
Each row shows the number (or the file mark for an extra file), the track title, and a mono line with the file name,
the approval note ("not approved" / "stands for approved vN") and `sha` + short hash. On the right it shows who took the
file, when, and how many times, or **Not downloaded yet**. On a phone the who/when line wraps under the file name and
the hash is hidden, as it is today. **Every download** and the download note sit under the list, unchanged from #360.

## The pick
- **A, the list in the Released panel** (`601-A-*`): the panel is "Released to J.M.", how to tell the client with the
  link, then Downloads (the one list). The record card shrinks to its summary line, Mark paid, the newer-version notes
  and Withdraw / Done / Release again.
- **B, the list in the delivery record** (`601-B-*`): the panel only says how to tell the client, with the link. The
  record card has the summary line, the one list (headed **Files**, with the taken count) and the actions.
- **C, one card (recommended)** (`601-C-*`): the panel and the record become one card: "Released to J.M.", the summary
  line (released when, payment, size), how to tell the client with the link, the newer-version notes, the list, and the
  actions. Why: today's page also says "Released" twice (the panel's heading and the record's tag). With one card the
  page shows one delivery as one thing, as Earlier deliveries already does for each past delivery.

## Unchanged
- Require payment: Mark as paid stays the view's one primary while the delivery is locked, and Copy link turns
  secondary (#94, #584). In C, Mark paid sits under the summary line.
- The release form, Release again, the withdrawn line and Earlier deliveries.
- No migration: the page already reads everything the list shows.
