# Spike: moving feedback for heavy work (#770)

- Date: 2026-12-20 (Sprint 18, epic #799). Spike: write-up, timings and mockups, no app code.
- Status: **approved**. A, both stories filed (RG, card 2026-12-20 02:12 UTC): #812 busy block in heavy dialogs, #813 a line at the top while a page loads.
- Question: when Mixdown does heavy work (several calls, an upload, a server job, a page change), how does it show the
  work is moving, so the page never looks stalled? RG's rule (2026-12-17): heavy multi-step work shows feedback with
  motion; static text alone reads as a stall.
- Walked on the local stack with a production build (`next build && next start`) of `main` after PR #809, as a new
  engineer, with three 60 s 24-bit WAVs (16.5 MB each). Timed twice: as is, and with 150 ms of added network latency
  (Chromium's network emulation) to come closer to production. Frames: desktop (1280) and phone (iPhone 13), dark and
  light; GIFs show the motion. Copy is a proposal, in our own words.
- Scripts: `scripts/walk.mts` (the timed walk; `timings-0.json`, `timings-150.json` are its output),
  `scripts/setup.mts` (the two projects behind the mockups), `scripts/mock.mts` (mockups: the real pages with
  injected markup in the design tokens). Paths in them are from the cloud session that made them (`/tmp/s770/`).

## Decision for RG

| # | Question | Recommendation | Why |
| --- | --- | --- | --- |
| 1 | Where does moving feedback go? | **A: where the work started.** A busy block (bar and a line naming the step) in the dialog or card you acted in, kept until the next page has painted, and a thin line at the top of the window while a page change is pending | The waits we have are short (0.5 to 2 s) and end with a page change: the eye is on the dialog, then on the new page. A corner toast for them makes it jump twice |
| 2 | What counts as heavy? | **More than one request, or a page change after the request, or a server job.** One save that stays on the page is quick and keeps its button text ("Saving…") | Draws the line by what the code does, so a story can tell which it is without timing production |
| 3 | The toast stack (B)? | **Not now.** Revisit when background work outside `/projects` is real | Uploads, the only long background work, already have row bars and the header indicator (#365); B would duplicate both and cover the bottom of the page on a phone |
| 4 | What to file | Two stories (below); place them yourself. #627 is closed, so nothing gates the build | |

## Findings

| Flow | What it shows today | Measured (as is / +150 ms) | Verdict |
| --- | --- | --- | --- |
| **New project**, three files (the trigger) | "Creating…" on the button, then the button row goes and a static "Creating the tracks…" line, then **nothing at all**: `saving` turns false before `router.push`, so the dialog shows the filled form with no buttons and no line until the project page paints. The fields are locked but look the same as before the click | Click to page: 0.8 s / 1.6 s. Of that, "Creating the tracks…" 0.1 / 0.4 s, then the empty gap 0.1 / 0.5 s | **Stalled.** The last part of the wait shows less than the first ([GIF](before/new-project-wait.gif), [frames](before/new-project-150ms-01.jpg), [gap](before/new-project-150ms-03.jpg)) |
| Making the tracks | One `createTrack` call per track, in order (`makeTracks`, `track-uploads.tsx`) | Grows with the album: about one round trip per track | A 10-track album on production is several seconds of one static line |
| Open a project from Projects | Nothing: no `loading.tsx` anywhere in the app, so the old page stays until the new one is rendered | 0.2 s / 0.45 s locally; production adds the server's own Supabase calls | Fine locally; on a slow connection the click looks ignored |
| Add tracks (dialog) | "Adding 2 tracks…" in the project's note, then the rows' upload bars | under 0.1 s to close | Fine: the rows' bars move |
| Delete project | "Deleting…" on the button, then the Projects page | 0.6 s / 0.6 s | Short; one static word, then a page change (heavy by the rule) |
| Uploads, playback copy, extra files, Download all | Real bars with percent | | Fine: they move |
| Client preview encode (ADR 0026) | Static notice, no progress | Not timed (server job) | Stalled when it runs long; the job rows know which track is done |
| Release files, Open a review link (redirect), Send magic link | Button text only | Not timed | Release and Open are heavy by the rule (page change after); Send magic link is one request: quick |

Not checked: production timings (this session can't reach `mixdown.audio`; RG saw 2 s or more for New project), a
real phone, and a screen reader.

## A · Where the work started (recommended)

| Frame | What |
| --- | --- |
| [A1 making the tracks](mockups/A1-tracks-desktop-dark.png) · [light](mockups/A1-tracks-desktop-light.png) · [phone](mockups/A1-tracks-phone-dark.png) | New project after Create: the fields dim and lock, and the Cancel / Create row becomes the **busy block**: a 4 px bar and "Making the tracks · 2 of 3". The count is known, so the bar is real |
| [A2 opening](mockups/A2-opening-desktop-dark.png) · [light](mockups/A2-opening-desktop-light.png) · [phone](mockups/A2-opening-phone-dark.png) · [**motion**](mockups/A2-opening-motion.gif) | Then "Opening Night drive…": no count, so an amber segment sweeps the bar. It stays until the project page has painted (the empty gap goes) |
| [A3 page change](mockups/A3-navigate-desktop-dark.png) · [phone](mockups/A3-navigate-phone-dark.png) · [**motion**](mockups/A3-navigate-motion.gif) | Any in-app link: a 3 px amber line sweeps the top edge of the window while the next page is pending, shown only if it hasn't painted after 200 ms (so fast pages don't flash it) |
| [A4 a one-step dialog](mockups/A4-delete-desktop-dark.png) | Delete project: the same block, "Deleting Night drive and its 3 tracks…" |

Rules:
- The busy block replaces the dialog's action row (or sits under a card's button), so nothing jumps: it's the row's
  height. On a phone the sheet scrolls to it.
- A real bar when the work can count (tracks made, bytes, files); a sweep when it can't. The line names the step, and
  changes as the step changes.
- It stays until the work is done **and** the next page has painted; an error replaces it with the error and Try
  again, as today.
- Accessibility: the line is a `role="status"` live region (polite), so each step is read once; the bar is
  `role="progressbar"` with a value when it has one. With reduced motion the sweep becomes a full-width bar that
  fades in and out (no movement across the screen); the line still changes.
- Motion rule: `docs/design-system.md` says nothing moves while someone listens except the playhead. Real upload bars
  already move, so the rule becomes "except the playhead and progress of work you started".
- Cost: one `BusyBar` part in `components/ui`, the busy block in the dialogs that do heavy work, a navigation line in
  the root layout. No new page, no layout shift, no data change.

## B · A stack of task cards in the corner (not recommended now)

| Frame | What |
| --- | --- |
| [B1 stack](mockups/B1-stack-desktop-dark.png) · [light](mockups/B1-stack-desktop-light.png) · [phone](mockups/B1-stack-phone-dark.png) · [phone light](mockups/B1-stack-phone-light.png) · [**motion**](mockups/B1-stack-motion.gif) | The dialog closes at once on Create; a card per task stacks in the bottom-right: "Night drive · Making the tracks 2 of 3", "Harbour lights · Uploading 1 track 38% · Open". Not modal; × hides a card, never cancels. On a phone one card shows, full width, with "+1 more" |
| [B2 elsewhere](mockups/B2-elsewhere-desktop-dark.png) · [phone](mockups/B2-elsewhere-phone-dark.png) | The stack on Profile (outside `/projects`): a client preview being made, and a finished upload's "Uploaded" before it goes |

Costs, and why not now:
- It replaces the header indicator and panel (#365) or doubles them; the Projects rows and track rows keep their bars,
  so an upload shows in three places.
- To persist outside `/projects` the upload queue moves from the `/projects` layout to the root layout, which also
  holds the clients' review pages.
- On a phone the card sits over the bottom of the page, where the player's controls and the bottom sheets are.
- For New project the card shows for about a second and then the page changes under it: two places to look for one
  short wait.
- It earns its place when there's long work you leave behind: a 10-minute client preview encode, a big delivery zip
  made on the server. Today only uploads are like that, and they're covered.

## Stories (filed: #812, #813)

1. **Moving feedback in heavy dialogs** (`type:feature`, no `needs-design`: these frames are its design). `BusyBar`
   in `components/ui`; the busy block in New project (making the tracks with a count, then opening, held through the
   page change), Add tracks, Delete project, Delete track, Release files, and the review link's Open; the rule and
   the motion exception in `docs/design-system.md`. Done when: no heavy flow shows static text alone, and the New
   project gap is gone (an E2E check that the busy block is visible until the project page's heading is).
2. **A line at the top while a page is loading** (`type:feature`). The 3 px sweep for in-app page changes, after
   200 ms, in the root layout, with reduced motion as above.

Left for later, not filed: the client preview encode's progress (part of #565 or its own story when encodes get
long), and B, if background work outside `/projects` appears.
