# Sprint 19 review (2026-12-23)
- **Asked:** RG said yes to the sprint review. The proposal was shown first as a Claude Doc; RG applied all of it.
- **Shipped:** Sprint 19 "First project, moving feedback, steadier CI" met its goal on Wed Dec 23, a day before its
  Thu Dec 24 due date. Counts from `sprint-counts.mts`:
  - Closed: 25 issues, all done. By type: feature 7, bug 13, chore 4, spike 1.
  - By shape: ryan:adr 0, ryan:design 0, ryan:checks 2, radius:migration 0, radius:wide 0, unplanned 10. Heavy work for
    RG: 1 (#766).
  - PRs merged: 23 (876 to 913). Still open: none.
  - What changed: New project opens after the first sign-in (#833); a busy bar in heavy dialogs (#812) and a line while a
    page loads (#813); a next version by dialog or by a drop on the player (#769); Approve all when recording a client's
    review (#518); a share image (#908). Player: the gap at an album join (#798) and the reload after a version switch
    (#878). Dialogs: #888, #889, #901, #906, then one shared Dialog (#900). Running it: backup keys limited to `main`
    (#866), emails refused before a commit (#875), E2E in two CI jobs (#766), CI times in the review script (#841),
    editor hints off (#882).
  - Trend: the lowest CI median of the last four sprints, and half its closed issues
    were bugs. Story notes worth reading: [798](798.md), [878](878.md), [872](872.md).
- **Cut or parked:** nothing; the cut line (#518, then #769) wasn't needed. #616 was closed at the kickoff: #697 had
  already shipped it.
- **Slowed us (retro):**
  - New tests arrived flaky: three of the five flaky tests were written this sprint (the page line, the file picker by
    keyboard, the version switch in the bug fixer's draft). The page-line test failed 20 of 60 repeat runs on GitHub. CI
    will run each new or changed E2E test ten times (#914).
  - Safari went untested: six PRs that touch the player, dialogs or page loading say so (885, 893, 905, 907, 912, 913), and
    none of their stories carried `ryan:checks`. #916 runs the dialog and focus tests in WebKit; RG has a short list to
    try by hand before the first invites.
  - #878 was fixed twice, by the bug fixer (PR 880, closed) and by a thread (PR 884). Once, so no rule.
  - Dialog bugs surfaced one at a time, each found while building the next. The shared Dialog is the fix; no rule.
- **CI:** full runs, median of the green ones. All seven slow runs of Sprint 19 came before the E2E split merged on Dec 22.

  | Sprint | Median green run | Green runs over 10 min | Failed runs | Green runs that needed a flaky retry |
  |---|---|---|---|---|
  | 16 | 8.7 min | 1 of 10 | 3 of 13 | 7 of 10 |
  | 17 | 9.3 min | 12 of 45 | 12 of 57 | 16 of 45 |
  | 18 | 10.8 min | 25 of 42 | 1 of 43 | 8 of 42 |
  | 19 | 7.6 min | 7 of 40 | 1 of 41 | 5 of 40 |
- **Flaky tests:** five. Three were fixed in merged PRs (#899, #894, and the picker test in #889's own PR), one was in PR
  880, which was closed, and one is open: #910.
- **Triage:** the three "needs" filters are empty. Into Sprint 20, all p2: #910; #911 (raised from p3: CI's retry can't
  rescue those tests, and #914 needs it first); #914; #915 (Sentry still records a visitor's city, against ADR 0031). To
  Later: #916, and #767, which had neither a milestone nor `later`. The first-run epic (#153) has three items ticked. The
  full backlog scrub is left for the Sprint 20 kickoff (RG).
- **First real error in Sentry:** a crash on the home page, once, probably a bot. Archived; it returns if it escalates.
- **Agent tools:** nothing newer. `modern-web-guidance` 1.0.5 and its plugin v1.0.5, Chrome DevTools MCP 1.17.0.
- **Next:** the Sprint 20 kickoff: a full backlog scrub and a goal for the next three sprints (RG, 2026-12-23).
- **Decided (RG):** 2026-12-23: the review applied as proposed.
