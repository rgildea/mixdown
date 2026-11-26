# #199 Projects: mockups

Control room mockups for #199 (ADR 0017), both themes, desktop and phone. `mock.html` renders every frame.
Reviewed with RG on 2026-11-26 (two rounds); his approval goes in a #199 comment.

Decided in review:
- **Projects replaces Songs** as the engineer's home (`home1-*`): one track sheet, one row per project (meter bars, title,
  artist, track count, updated). Tracks are not listed on this page. Every row opens its project page, singles too.
- **Project page** (`project-*`): track sheet (TRK, title, version, comments), **Add track** as the one primary action,
  Client shown with "Studio only", **Edit details** as a modal dialog over the page (title, artist, client; bottom sheet on a phone; `project-edit-*`), delete with typed-title
  confirm (`project-delete-*`), empty state (`project-empty-*`).
- **New project** replaces New song (`new-project-*`): title, artist (client-visible), client (studio only), optional first
  track (a single in one form; the track takes the project title). **Add a track** from a project page (`add-track-*`).
- Song page goes back to its project and says "Track 02 of 4"; the listen page shows the project's artist (`song-listen-*`).
- `home1-229-*` is **not #199**: it shows how #229 later adds a Stage column and sorts "your turn" projects first.

Later (not #199): #237 drop a file on the Projects page to start a project, #238 drop several tracks at once, #189.
