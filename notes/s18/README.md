# Sprint 18 review (2026-12-22)
- **Asked:** RG "do the sprint review". Proposal shown first as a Claude Doc; RG applied all of it and picked five
  small features for Sprint 19.
- **Shipped:** Sprint 18 "Open the door" met its goal on Mon Dec 21, two days before its Wed Dec 23 due date: an
  engineer can be invited to a clean production. Counts from `sprint-counts.mts`:
  - Closed: 36 issues, all done. By type: feature 7, bug 8, chore 15, docs 3, spike 3.
  - By shape: ryan:adr 3, ryan:design 5, ryan:checks 7, radius:migration 4, radius:wide 0, unplanned 22. Heavy work for
    RG: 7 (#846, #770, #734, #732, #537, #378, #266).
  - PRs merged: 40 (#800 to #871). Still open: #798 (flaky), moved to Sprint 19.
  - What changed: invite email (#733), beta Terms at first sign-in (#734), home page (#378, then #846), layout error
    page (#39), comment replies (#266), full quality for clients by default (#849, #847). Running the beta: Sentry (#735),
    nightly audio backup with a delete limit (#736, #845), runbook and usage report (#737), a bucket for previews
    (#209), ops helpers (#842), public docs sweep (#843), production wiped (#738). Database: 500 MB cap (#781), one
    "trimmed" rule (#785). Process: needs-adr (#806), blocked `db push` (#814), bug fixer fixes (#816), a kickoff check on
    `ready` (#818), 3 open PRs at most (#821), finding names (#801, #835), web guidance (#860), tool re-pins (#862).
  - Trend: the most closed and the most PRs of any sprint (Sprint 11: 32 and 32). 16 of the 36 were filed after the
    kickoff, 10 of them process and tooling. Story note worth reading: [777](777.md).
- **Cut or parked:** nothing cut; the cut line (#785, then #781) wasn't needed.
- **Slowed us (retro):**
  - Flaky tests weren't filed: three tests flaked in seven green CI runs and none got an issue, although the rule says
    to file at the first flake (#778). The only sign was a warning on a green run. Filed now (#872, #873, #874); #841
    will list every flaky test by name at each review.
  - Made-up email addresses failed the Rules check eight times on PRs 828, 831 and 836. It reads every commit, so
    the branch had to be rewritten. `npm run check` will apply the same rule before the commit (#875).
  - CI is slower again (table below): #766 is in Sprint 19.
  - The backup workflow could only run for real after its merge, and took two fix PRs (834, 837) and a re-entry of the
    keys before its first green run. One-off; #842 now handles the keys.
  - The home page was built twice in a day (#378, then #846): the mockup step was followed, and RG changed the
    direction after seeing the page at full width. No rule.
  - Eight review rounds on the Sentry PR (831), mostly on one email-scrubbing pattern. One-off.
- **CI:** full runs, median of the green ones. An estimate on Dec 21 put about 1 minute of the growth on our own tests
  and most of the rest on slower GitHub runners.

  | Sprint | Median green run | Green runs over 10 min | Failed runs | Green runs that needed a flaky retry |
  |---|---|---|---|---|
  | 15 | 8.2 min | 0 of 13 | 3 of 16 | 9 of 13 |
  | 16 | 8.7 min | 1 of 10 | 3 of 13 | 7 of 10 |
  | 17 | 9.3 min | 13 of 46 | 12 of 58 | 16 of 46 |
  | 18 | 10.8 min | 25 of 42 | 1 of 43 | 8 of 42 |
- **Triage:** the three "needs" filters are empty. Into Sprint 19, all p2: flaky #798 (new evidence: the player restarts
  the track just after the join, so the gap may be real), #808, #872, #873, #874; #766, #841, #875; #866 (backup keys
  limited to `main`, now that production audio is real). RG added #833 and the small features #813, #812, #769, #518, #616; #518
  and #616 skip the mockup (RG). Closed: #858 (already on `main`), #244 (same goal as #757), #536 (all six flow
  reviews done). #243 rewritten as "Request an invite"; #143, #154 and #437 retyped as spikes.
- **Agent tools:** nothing newer. `modern-web-guidance` 1.0.5 and its plugin v1.0.5, Chrome DevTools MCP 1.17.0.
- **Next:** the Sprint 19 kickoff sets the goal, order and due date. Larger candidates: "Review features, part 2" (#727
  with #454, #728, #548, #741) and "Whose turn" (#229).
- **Decided (RG):** 2026-12-22: the review applied as proposed; #833 and all five small features into Sprint 19.
