# Sprint 8 upload first: mockups (#328, #253, #329)

Control room mockups for the Sprint 8 mockup pass (epic #330), both themes, desktop and phone. `mock.html` renders
every frame (`?theme=dark|light`); each PNG is one frame, named `<story>-<option>-<view>-<theme>.png`. Status:
**approved: option A for all three (RG, 2026-11-30, "Option A for all mockups").** The B frames stay for the record.
The drop on a Projects-page row (`328-drop-a-row`) is built in #329, which owns adding files to an existing project.

## #328 Drop files to start a project
- **Drop target A (recommended)** (`328-drop-a-*`, reworked from RG's idea 2026-11-30): the Projects page works like a
  project page (#329). While dragging, the page gets an amber dashed edge and a "new project" slot opens under the
  list; a drop anywhere that isn't a project row starts a new project. Over a project row (`328-drop-a-row-*`), the
  row takes the edge, its date becomes "Add 4 tracks", and a drop opens that project with the files added as new
  tracks at the end, uploading as in `329-progress` (title tag only, as in question 4). A badge by the pointer always
  says what a drop does. At rest, one quiet line under the list says the page takes drops: "Drop mixes here to
  start a project, or on a project to add tracks." One file on a row reads "Add 1 track" and is a new track too. (The first version dimmed
  the whole page behind one "new project" target.)
- **Drop target B** (`328-drop-b-*`): a dashed drop strip above the sheet, always visible, with "Choose files".
- **Form A (recommended)** (`328-form-a-*`): files first. The track list (grip, number, editable title, file name and
  size in mono, ×) sits above Title, Artist and Client; "Add files or drop more here" closes the list. Unsupported files
  are named once, in a note under the list, and left out. The primary reads "Create project and upload 4 tracks".
- **Form B** (`328-form-b-*`): today's order, with the file field grown into the same list below the fields.
- **One file** (`328-single-*`): no list. The file shows in the picker and fills the project title, so a single stays
  one short form.
- **Creating** (`328-uploading-*`): the project and all its tracks are made first, then files upload in order, each
  row with its own progress, "Waiting", "Uploaded", or an error with a secondary **Try again** (same track, never a new
  one). When all are in, it opens the project page.
- **Phone** (`328-phone-*`): "Choose files" with multi-select; reorder with the grip.

## #253 Show a file's tags and prefill from them
- **A (recommended)** (`253-a-*`, `253-add-track-*`, `253-phone-*`): each track row says where its title came from (a
  quiet "Title tag" chip) and has "N tags ▸", which opens the tag list in place: only the fields the file has, values
  exactly as stored, artwork as format and size marked "not used yet" (#187). Project title and artist show a hint
  naming the tag they came from.
- **Disagreeing files** (`253-a-mixed-*`): title and artist stay empty and the hint says why, listing the values found.
- **No tags at all** (`253-a-notags-*`, RG 2026-11-30): one quiet line under the list ("No tags in these files. Titles come
  from the file names."), nothing per row and no disagreement hints.
- **B** (`253-b-*`): a Tags button per row that opens a popover. Tidier, but hides where each title came from.
- Add track (one file) shows the list open under the picker; the title hint says "Type to change it; clear it to go back
  to the tag".

## #329 Drop files on a project page
- **A (recommended)** (`329-a-page-*`, `329-a-row-*`): while dragging, the page gets an amber dashed edge and a
  "new tracks" slot opens at the end of the sheet. Over a track row, that row takes the edge and its Upload button
  becomes "Drop for v3". A badge by the pointer always says what a drop does ("3 new tracks", "v3 of Overpass").
- **Refused** (`329-refused-*`): several files over a row show a red edge and "One file per version" before the drop;
  dropping anyway shows a message and uploads nothing.
- **B** (`329-b-*`): only rows and the end slot are targets; the rest of the page ignores the drop.
- **Progress** (`329-progress-*`): new tracks appear at the end at once and upload in order, with progress in each row.
- **Phone** (`329-phone-*`): Add track's picker takes several files and shows the #328 list, numbered after the last track.

## Open questions for RG
1. **DECIDED (RG, 2026-11-30): track number tags when every file has one, else file names.** **Order with track number tags:** sort by the track number tag when every file has one, else by file name
   (shown in `253-a`). The kickoff said file-name order; #253 says track numbers prefill the order.
2. **DECIDED (RG, 2026-11-30): drop the number.** **File-name titles lose a leading track number:** "01 Headlights.wav"
   becomes "Headlights". Stripped only when the number is zero-padded ("01 ", "007 ") or followed by "-", "_" or "." and then a space or non-digit
   ("1 - ", "12_", "3. "), so titles that start with a number survive ("7 Rings", "99 Luftballons"). The last extension is
   removed as before. Tag titles stay as stored.
3. **DECIDED (RG, 2026-11-30): amber is fine, recorded as an exception in `docs/design-system.md`.** **"Drop for v3" uses the amber primary style** while a drag is over the row: for a moment that's a second amber
   button beside Add track. The alternative is a secondary button with an amber edge.
4. **DECIDED (RG, 2026-11-30): title tag only.** **Tags when adding to an existing project** (Add track, drops on a project page): the frames use only the title tag.
   The artist tag isn't applied (the project already has one) and the track number tag is ignored (new tracks go at
   the end). #253's Done-when is updated to match.
5. **Refusing several files before the drop** (`329-refused`) needs the file count during a drag. To check in Safari
   at build time; where it isn't known, the refusal shows on drop.
