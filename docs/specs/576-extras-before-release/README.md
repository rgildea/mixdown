# #576 Extra delivery files before release: mockups

Control room mockups for uploading a project's extra delivery files (stems, artwork, PDFs, DDP) from the project, before
any release and between releases, without opening the release form. `mock.html` renders every frame
(`?theme=dark|light`); each PNG is one frame, `<frame>-<theme>.png`. Names follow #541's walk-through (Paper Lanterns,
J.M.). It's the same list the release form shows (#358's `delivery_files`): same caps (2 GB a file, 20 GB a list),
automatic retry (#21) and app-wide upload queue (#365). No migration in either option.
Status: **RG picked A (2026-12-09 02:03 UTC); the six calls stand as drawn unless he says otherwise.** Build shots:
Library `576-extras-before-release/build/`.

## The pick: where the list lives on the project
- **A, Extra files… in the ⋯ menu, a dialog (recommended)** (`576-A-menu`, `576-A-dialog`, `576-A-between`,
  `576-A-phone`): the project's ⋯ menu gets **Extra files…** after Edit details. It opens a dialog holding the release
  form's Extra files section as built (drop zone, choose files, the total against 20 GB, one row per file with Remove,
  Cancel, Try again). Once the list has files waiting, a line under **Client** says "3 extra files ready for release ·
  2.4 GB" and opens the same dialog. Follows the page-layout rule (a simple list is a dialog) and keeps the project
  page as #398 calmed it; the cost is that an empty list is found only in the menu.
- **B, an Extra files card on the project page** (`576-B-card`, `576-B-phone`): always under the track sheet (a
  single: under the player), shrinking to its heading and a slim drop line when empty. Found without looking, but it's
  a third block on every visit for something done once or twice a project.

## Calls made in the drawing (RG to confirm)
1. **Between releases** (`576-A-between`): files the active delivery lists carry a **Released** tag, files added since
   **Next release**. Remove on a released file does what #358 does on the release form: leaves it out of the next
   release and keeps it for the delivery the client has.
2. **The page line counts only what waits**: files not in the active delivery. Before any release that's the whole
   list ("ready for release"); after one, "1 extra file waits for the next release · 1.8 GB"; nothing waiting, no line.
3. **Release files is unchanged**: it still opens the release form, amber once a track is approved, secondary before.
   The release form keeps its Extra files section, so files can still be added on release day.
4. **Closing the dialog doesn't stop uploads**: they carry on in the queue; the dialog's foot says so.
5. **Dropping a non-audio file on the project page** stays as today (not routed to extras); a later story if wanted.
6. **Clients see nothing new**: extras stay hidden until a release lists them (ADR 0025); the build adds a pgTAP check
   that an unreleased extra can't be signed for a client if one doesn't exist.
