# #344 Cancel uploads of dropped tracks: mockups

Control room mockups, both themes. `mock.html` renders every frame (`?theme=dark|light`, styles and helpers copied
from `330-upload/mock.html`); each PNG is one frame, `<shot>-<theme>.png`. Status: **waiting for RG's pick.**

- **A (recommended)** (`344-a-uploading-*`): while files dropped on a project page are still going up, a line above the
  track sheet ("Adding 12 tracks · 1 uploading, 11 waiting") has a secondary **Cancel all**. It stops what's uploading,
  drops what's waiting, and deletes those new tracks at once (no mix, no comments: no confirm). Finished tracks stay.
  Each new row's status ends in **Cancel**, which does the same for that track; the queue moves on. Worded to hold with
  up to 3 uploads at once (#338).
- **Existing track, failed track** (`344-a-version-*`): a new version uploading on an existing track gets
  **Cancel upload** (the track stays). A failed new track keeps Try again and gains **Remove track**. Delete track… is
  no longer greyed out during an upload: it stops the upload first.
- **After Cancel all** (`344-a-done-*`): a quiet note, "Cancelled 12 uploads and removed their tracks."
- **B** (`344-b-confirm-*`): Cancel all asks first ("Cancel 12 uploads?" Keep uploading / Cancel uploads).
- **Phone** (`344-phone-*`): the same pieces, the line wraps.
