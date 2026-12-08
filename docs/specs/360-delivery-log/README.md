# #360 Delivery log: mockups

Control room mockups for the studio's delivery log (who downloaded which file when, and earlier deliveries). `mock.html`
renders every frame (`?theme=dark|light`); each PNG is one frame, `<frame>-<theme>.png`. Names follow #541's walk-through
(Paper Lanterns, J.M.). The panel above Downloads is #584's Released panel with #456's email line, unchanged.
Status: **A picked by RG (card, 2026-12-08); the three calls stand as drawn unless he says otherwise.**

## The pick: how Downloads lists them
- **A, by file (recommended)** (`360-A`, `360-A-open`, `360-phone`): one line per delivered file, in the delivery's
  order: who took it and the latest time, a count when taken more than once, **Not downloaded yet** when nobody has.
  The summary says "5 of 7 files taken · 9 downloads". **Every download** opens the downloads one per line, newest
  first (newest 20, then Show more).
- **B, timeline** (`360-B`): only the one-per-line list, newest 5 first, then Show more. Simpler; nothing says which files
  nobody has taken.

## Both
- **Earlier deliveries** (`360-history`): under the current delivery (or the release form), every earlier delivery of
  the project, newest first: when, released by (you / another member), payment, size, then what ended it (Marked paid,
  Withdrawn, Replaced by Release again), with its downloads behind the count. Hidden when there are none.
- **Withdrawn line** (`360-withdrawn`): #541's approved line gets its count: "3 downloads happened before that."
- **Names**: guests as they typed them, marked `guest` (as the approval record); a download with no name reads
  "Someone on the link". Members as "you" / "another member" (profiles are own-row only). The studio's own downloads
  aren't counted or listed, as the count today.
- **Words**: "A download means Mixdown handed out a link to the file; it can't tell whether the download finished."
  (ADR 0025: a row is a signed link, not a finished download.)
- **No migration**: everything is already in `deliveries`, `delivery_items` and `delivery_downloads`, readable by members.

## Calls made in the drawing (RG to confirm)
1. The log lives on the **Delivery page**, not on the approval record (#235): the record is also shown to guests, and
   downloads are the studio's (RLS: members only). Joining them is a later idea.
2. The studio's own downloads stay out.
3. Earlier deliveries are on the same page, not their own page.
