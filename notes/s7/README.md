# Sprint 7 check-in (Lossless, seamless listening), 2026-11-30
**Goal:** a listener hears every version cleanly: they can see it's the lossless original, switch versions with no gap,
and are told when a mix can't play; engineers can upload FLAC, AIFF, AAC and M4A. **Met on Nov 30, a day before the
due date**, in code and on production (migrations apply on merge), stretch included. Epic #306 closed.

**1. What did I ship?** 13 PRs on Nov 29–30 (#308 to #325).
- **Mockups:** #227, #38 and #305 approved (PR #308); loudness-match panel for #310 (PR #312).
- **Stories:** seamless switching (#159, PR #309), WAV parser tests (#125, PR #315), FLAC/AAC/M4A uploads (#24, PR #316),
  AIFF with a FLAC copy made in the browser (#305, PR #317), what's-playing tag and Tooltip (#227, PR #320), can't-play
  message (#38, PR #321), stretch: phone player card with our own transport (#105, PR #323).
- **Unplanned:** loudness-match rule and panel, loudest version stays at 0 dB (#310, PR #322); player height jump (#311,
  PR #313); FLAC with an ID3 tag in front won't play in Firefox (#318, PR #319); iPhone zooms into form fields (#324,
  PR #325).
- Tests: pgTAP 707 → 753 plans, E2E 144 → 168, unit 180 → 328. Three migrations.

**2. What did I cut or move to Later?** Nothing from the goal. #105 pulled #226's transport row forward; the rest of the
#226 facelift stays Later.

**3. What slowed me down?**
- **Ryan:** about 12 hours (given at the Sprint 8 review).
- Three bugs found by using the player, not by tests (#311, #318, #324).
- #310 was a late rule change that needed its own mockup round.
- The project Library adds an ID3 tag to generated audio, which is how #318 was found; test audio now goes out as a .zip.

**4. Triage** (RG agreed to every suggestion, 2026-11-30)
- Needs priority: #314 → p3, #326 (license, new) → p2. Needs type and bugs without severity: empty.
- Filed #331 (RF64 or non-PCM WAV a browser can't decode is called damaged), `later`, p3, sev:low, under #260.
- No issue for the ID3-tagged test FLACs on prod: prod is test data and gets wiped before the beta.
- #39 and #83 rechecked: both still apply, now to `/projects` and the client review page; retitled.
- Theme epics #259, #260, #268, #269 refreshed.
- **Into Sprint 8:** #189 and #253 (`later` dropped, p1). #189 split into #327, #328 and #329 and closed into epic #330.
- **Sprint 9 changes:** #243 home page moves to Sprint 10 (private beta); #286 joins Sprint 9 with #262 (one ADR); #230
  trimmed to a message to the client and comments off (now p2); #83 if there's room.
- **Sprint 10 placeholder** (RG asked): ready for the private beta (#145): #243 and basic marketing pages that all say
  "we're in private beta", request an invite, invite email, terms on first sign-in, first-run phase 1, feedback, and
  running it safely (storage cap, monitoring, #39, usage report, runbook, R2 recovery). Likely two sprints.

**Sprint 8 kickoff** (same day, epic #330): goal **an engineer starts from the files: drop one or more mixes and get a
project with its tracks, titles and artist filled in from the files.** No ADR and no migration: tags are read in the
browser and not stored. One mockup pass first for #328, #253 and #329; #327 (tag reader, no UI) can run alongside it.
Recommended order: mockups, #327, #328, #253, #329; RG sets the final order on the milestone page. Answers to #189's
open questions are in #330. Left out: #187 (needs an ADR), #21, #134, #247.
