# #365 Uploads keep going while you move between projects: mockups

Control room mockups, both themes. `mock.html` renders every frame (`?theme=dark|light`, styles and helpers copied
from `344-cancel-uploads/mock.html`); each PNG is one frame, `<shot>-<theme>.png`. Status: **A approved by RG (2026-12-02)**; see the Design section on #365.

The question from #365: where does upload progress show while you're somewhere else in `/projects`?

- **A (recommended): the row on Projects, plus a header indicator on other projects.**
  - `365-a-projects-*`: on the Projects page, the uploading project's row swaps its status for a thin bar and
    "Uploading 2 of 5 tracks · 38%". The header shows nothing there.
  - `365-a-elsewhere-*`: on another project's page, a small secondary indicator sits in the header before Profile,
    only while files for a project other than the one on screen are uploading. The project on screen keeps its own
    #344 line and row statuses, so nothing is counted twice.
  - `365-a-panel-*`: the indicator opens a panel: one line per project with Open, and a footer that says leaving
    Projects or closing the tab stops uploads. No Cancel here; cancelling stays on the project's page (#344).
  - `365-a-failed-*`: a failure elsewhere turns the indicator red until you open that project. When everything
    finishes it shows "Uploaded" for a few seconds, then goes.
  - `365-a-phone-*`: on a phone it sits on the mark's line; the account links wrap below as they do today.
- **B: the row only** (`365-b-row-only-*`): the header stays as it is. On another project nothing shows that uploads
  are still going, and a failure stays hidden until you open Projects or that project.

Unchanged in both: leaving `/projects` (Profile, Sign out) or closing the tab still asks first and ends uploads (#355).
