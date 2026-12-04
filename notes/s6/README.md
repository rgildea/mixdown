# Sprint 6 check-in (Engineers can organise their projects), 2026-11-29
**Goal:** an engineer can keep a project tidy before a client sees it: rename, archive, reorder and remove mistakes,
with real version names. **Met on the due date, in code and on production** (migrations apply on merge). Epic #263
closed.

**1. What did I ship?** 24 PRs on Nov 28–29, plus RG's probe-result commits.
- **Decisions:** ADR 0016 amendment for projects and tracks (PR #265); one mockup pass, approved (PR #267); spike #156
  playback measurements (PR #287) and ADR 0021 accepted, option A: originals play as uploaded, FLAC copy for AIFF only
  (PR #296); real-device probe on iPhone and Firefox (PRs #303, #304).
- **Organise:** rename a track (#137, PR #271), delete a version (#138, PR #272), archive a project (#136, PR #273),
  reorder tracks (#261, PR #274) and versions (#248, PR #275), version names (#131, PR #278), hide Resolve where
  nothing can be resolved (#249, PR #279).
- **Unplanned:** database docs (#276, PR #277); run-through fixes #280, #282, #284 (PRs #281, #283, #285); reorder
  rework with lift and placeholder (#288, PR #289); review note in the track sheet (#290, PR #291); comments are the only
  feedback channel, ADR 0020 amendment and build (#292, PRs #293, #294); squeezed phone titles (#297, PR #298); Next
  plugin warnings in `npm run check` (#299, PR #300); copied competitor wording scrubbed (#301, PR #302).
- Tests: pgTAP 572 → 707 plans, E2E 123 → 144, unit 162 → 180. Eight migrations.

**2. What did I cut or move to Later?** Nothing from the goal. Track notes were dropped by design (#292). The spike
changed Sprint 7: #227 is now a what's-playing label, and "FLAC for every lossless upload" is off.

**3. What slowed me down?**
- **Ryan:** ~6 hours.
- RG's run-through found five issues the tests missed (#280, #282, #288, #290, #297); #288 rebuilt reorder a second time.
- The iPhone probe needed a fix before it could report (#303); AAC/Opus first looked broken because test files were
  missing.
- AI mistakes caught: a reorder *mode* proposed where RG wanted direct drag; competitor sentences copied into docs
  (#301); `"use client"` on non-boundary files gave editor-only warnings our checks missed (#299).

**4. Triage**
- Needs priority: #286 → p2 (with #262 in Sprint 9), #266 → p3. Needs type and bugs without severity: empty.
- Theme epic #260 refreshed (#156 done, #227 unblocked, #295 and #305 added).
- **Into Sprint 7** (`later` dropped): #159, #125, #24, #227, #38 (p1), #105 (p2, stretch). #24 split: AIFF and its
  FLAC copy are now #305.

**Sprint 7 kickoff** (same day, epic #306): goal **a listener hears every version cleanly: they can see it's the
lossless original, switch versions with no gap, and are told when a mix can't play; engineers can upload FLAC, AIFF,
AAC and M4A.** No new ADR (ADR 0021 covers it; #24/#305 update ADR 0003, and #305 also updates ADR 0010, as ADR 0021 says). One mockup pass first for #227, #38 and #305
(AIFF encode progress: the iPhone encodes ~23× slower than the Mac); #159 needs none. Recommended order: mockups,
#159, #125, #24, #305, #227, #38, stretch #105; RG sets the final order on the milestone page. #38 rewritten into the
story template. Left out: #295 data saver, #226 facelift, #190, #191.
