# Sprint 8 check-in (Upload first), 2026-12-01
**Goal:** an engineer starts from the files: drop one or more mixes and get a project with its tracks, titles and artist
filled in from the files. **Met on Dec 1, two days before the due date**, in code and on production. No migrations, no
ADR. Epic #330 closed.

**1. What did I ship?** 10 PRs on Nov 30 to Dec 1 (#333 to #356).
- **Mockups:** #328, #253, #329, option A for all (PR #333).
- **Stories:** tag reader (#327, PR #334), drop files to start a project (#328, PR #337), show tags and prefill (#253,
  PR #340), drop on a project page, a track row or a Projects-page row (#329, PR #343).
- **Unplanned:** cancel uploads of dropped tracks (#344, PR #345), up to 3 uploads at once (#338, PR #348), cut Actions
  minutes (#341, PR #342), architecture map `docs/architecture.md` (#346, PR #347), ask before a link leaves running
  uploads (#355, PR #356).
- Tests: pgTAP 753 plans (unchanged), E2E 168 → 188, unit 328 → 421.

**2. What did I cut or move to Later?** Nothing from the goal. Filed for later: stored tags (#335), match a new round to
tracks by title (#336), SPA spike (#339), withdrawn-approval email (#349), epic #354 (#350 to #353). The withdrawn-approval
line on a track went into #235.

**3. What slowed me down?**
- **Ryan:** about 6 hours.
- Using it found the next stories: 12 files dropped by mistake gave #344, slow one-at-a-time uploads gave #338.
- The code grows faster than I can follow (#346). The map helps; epic #354 is the real answer.
- Actions minutes hit 90% of the free pool after the repo went private (#341).
- Not verified anywhere: a real Finder drag in Safari and Firefox (E2E uses synthetic Chromium drags), a real iPhone
  multi-select picker.

**4. Triage** (RG agreed to the proposal, 2026-12-01)
- Needs priority: #339, #353, #352 → p1 (Sprint 9 deep dives; #352 is the ADR draft only); #350, #351, #336 → p2;
  #335 → p3. #326 → p1, Sprint 9. Needs type and bugs without severity: empty.
- #258 closed as a duplicate of #349 (which fixes the withdraw vs final-approval race).
- **Into Sprint 9** (`later` dropped, p1): #235, #230 (a message to the client and comments off), #102, #262, #286, #80,
  #92 (trimmed to the original file of the current version); #83 p2 stretch.
- **Road** (RG agreed): Sprint 10 Simplify (build what the deep dives decide, while production data is test data),
  Sprint 11 Listening (#226 rest, #190, #191, which RG wants before the beta), then the private beta (#145), likely two
  sprints. The first real client (#223) is out of every sprint: RG runs one when it feels ready, about when it's ready
  for the beta.
- **Delivery** (RG raised it at the review): approved projects release their deliverables to the client; later a log and
  payment as a gate. Needed for the private beta. Epic #228 groomed (`later` dropped): spike #357 first (since ADR 0021
  every listener streams the lossless original, so any release gate is honour-system until that changes), #103
  rewritten, new #358 extra files, #359 client delivery view; later #360 log, #94, #361 payment provider. RG chose "groom
  only": its sprint is set at the Sprint 9 review.
- **Going public:** license FSL-1.1-MIT (the kickoff's recommendation, which RG agreed to), first item of Sprint 9 (#326).

**Sprint 9 kickoff** (same day, epic #362): goal **a client gets what they expect from a review tool: a note from the
engineer on the link, an email when a new version is ready, every version's comments in one list, a record of who
approved what, the studio's name, and the mix to download.** Due Sat Dec 5. New ADRs: an ADR 0014 amendment for #262 and
#286 (how a client's email is asked for, stored and removed), and the #352 rename draft. Recommended order: #326, mockup
pass 1 (#80, #230, #102, #235, #92) with the ADR and deep dives alongside, #80, #230, #102, #235, #92, mockup pass 2
(emails), #286, #262; stretch #83. RG sets the final order on the milestone page.
