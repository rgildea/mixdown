# #384 Download all as one zip: mockups

Control room mockups for what #541's approved Files card (option A, "Download all (30 MB)" on a computer, none on a
phone) left open. `mock.html` renders every frame (`?theme=dark|light`); each PNG is one frame, `<frame>-<theme>.png`.
Names follow #541's walk-through (Paper Lanterns, J.M.). How it's built is ADR 0025's: a zip made in the browser from
presigned GETs, stored entries, ZIP64 past 4 GB, streamed to disk (Save dialog in Chrome/Edge, a service-worker stream
in Safari/Firefox).
Status: **RG picked A (card, 2026-12-08 20:18 UTC); the four calls stand as drawn unless he says otherwise.**

## The pick: how a zip reads in the delivery log (#360, RG's note on #384)
- **A, a zip is one entry (recommended)** (`384-log-A`, `384-log-A-open`): each row a Download all writes carries the
  same `zip_id` (one migration: a nullable column, and `download_delivery_item` takes it). The summary counts a zip
  once ("2 zips, 2 single files"); each file's line says how it was taken ("2 zips, 1 single"); Every download shows
  one line per zip ("All 7 files as a zip"), and a zip that got links for only some files reads "Zip of 3 of 7 files · got
  links for …, then stopped or was cancelled".
- **B, a zip is its files** (`384-log-B`): no migration; #360 as built. A zip of 7 is 7 downloads, so two zips and two
  singles read "16 downloads", Every download gets 7 lines per zip, and a stopped zip shows only as fewer rows.

## Calls made in the drawing (RG to confirm)
1. **Progress, done, stopped** (`384-progress`, `384-done`, `384-stopped`): the button becomes "Saving Paper
   Lanterns.zip · 3 of 7 files · 14.2 of 30 MB" with a bar and Cancel; done says "Saved …, 7 files, 30 MB"; a failure
   names the file it stopped at and says nothing was saved. Per-file buttons wait while it runs.
2. **The zip** (`384-zip`): flat, one entry per file under the name it was released with, in the card's order, bytes
   unchanged. A clash gets " (2)" before the extension. Named after the project, cleaned as #92's downloads.
3. **Client only.** The studio already has its files; no Download all on the Delivery page.
4. Each file's link is signed just before its turn (a long zip would outlive one batch of short-lived links), so the
   per-file route stays the only way a link is handed out and logged.
