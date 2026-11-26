# #20 Project review link: mockups

Control room mockups for #20 (ADR 0017), both themes, desktop and phone. `mock.html` renders every frame, including
option B (a compact track switcher), which wasn't chosen. Reviewed with RG on 2026-11-26; approved in the project thread
("the latest mock is approved").

Decided in review:
- **Client's project view, A2** (`a-album-*`, `a-phone-*`): the open track's player on top, the project's **track sheet
  beneath it** (TRK, title, length, comments; the playing track highlighted, a track with no mix yet listed but not a
  link), then that track's comments. RG liked A (sheet on top) but wanted the player first; with the sheet right under
  the player there are no previous/next links. #93 adds a verdict column to this sheet.
- **Single** (`single-*`): no sheet; it looks like the old listen page.
- **Engineer** (`eng-project-*`): the share panel moves from each song page to the project page ("one link for every
  track, including tracks you add later"); the song page points to it (`eng-song-*`).
- **Share landing** (`landing-*`): "Mixes have been shared with you"; an engineer's own link goes "Back to project".

Later: Previous / Next track buttons beside Play/Pause belong to the player facelift (#226, RG 2026-11-26).
