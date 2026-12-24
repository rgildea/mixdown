# Sprint 20 review (2026-12-24)
- **Asked:** RG said yes to the sprint review. The proposal was shown first as a Claude Doc; RG applied all of it.
- **Shipped:** Sprint 20 "Know the client has looked" met its goal on Thu Dec 24, four days before its Mon Dec 28 due
  date: the whole path was walked on production, the studio sees when a client opened the link, and nothing blocks the
  first invites. Counts from `sprint-counts.mts`:
  - Closed: 18 issues, all done. By type: feature 8, bug 7, spike 2, chore 1.
  - By shape: ryan:adr 2, ryan:design 2, ryan:checks 2, radius:migration 3, radius:wide 0, unplanned 7. Heavy work for
    RG: 5 (#920, #918, #728, #727, #229), against three planned.
  - PRs merged: 19 (917 to 954), one of them the Sprint 19 notes. Still open: none.
  - What changed: the walkthrough (#918); each project's stage, whose turn it is and the next step (#229, mockup #920);
    when the client opened the link (#727) and "I've paid" (#728). Delivery: the payment answer carries over (#928), a
    link in words (#933), delete a released project in one dialog (#934). Reviewing: loop a range (#548), commenter
    initials and colours (#741). Bugs: a comment's time after a seek (#951), the "No mix uploaded yet" flash (#950),
    keyboard focus on Save (#759). Running it: Send feedback (#919), no city in Sentry (#915), steadier tests (#910,
    #911, #914).
  - Trend: no green run needed a flaky retry, for the first time since the count began (Sprint 16). Story notes:
    [910](910.md), [950](950.md), [951](951.md).
- **Cut or parked:** nothing; the cut line (#548, then #741) wasn't needed. RG moved #229 and #728 up from Sprint 21.
- **Slowed us (retro):**
  - Safari went untested again: PRs 941, 948 and 954 say so, and 944 and 952 weren't tried on an iPhone before merging.
    #916 (dialog and focus tests in WebKit) sat on Later all sprint; it's now in Sprint 21.
  - A CI change broke the script that reads CI. The repeat job (#914) made `sprint-counts.mts` skip every run that had
    it, so it first reported 4 runs, not 30. It now leaves that job out and stops on a test job it doesn't know.
  - The decoded copy that plays gapless albums said "seeking" before it moved, unlike an `<audio>` (#951). Tests came
    with the fix; no rule.
  - Supabase refused a preview database to 4 of 18 PRs (936, 939, 944, 953) at its branch limit. Two carried migrations,
    tested on CI's local database only. #757 settles the limit.
- **CI:** full runs, median of the green ones.

  | Sprint | Median green run | Green runs over 10 min | Failed runs | Green runs that needed a flaky retry |
  |---|---|---|---|---|
  | 17 | 9.3 min | 12 of 45 | 12 of 57 | 16 of 45 |
  | 18 | 10.8 min | 25 of 42 | 1 of 43 | 8 of 42 |
  | 19 | 7.6 min | 7 of 40 | 1 of 41 | 5 of 40 |
  | 20 | 8.2 min | 0 of 29 | 1 of 30 | 0 of 29 |

  E2E part 2 ran over its 5-minute budget in 16 of 29 green runs (366 s at most). The leaner-E2E spike (#767) stays on
  Later unless the median passes 9 minutes.
- **Flaky tests:** none. The one the script lists, and the one failed run, are a test made flaky on purpose for #914.
- **Triage:** the three "needs" filters are empty; every open issue was read at the kickoff on Dec 23. Into Sprint 21:
  #916 and #924 (Safari), #757 (RG's yes, Dec 24), #927 (the client's half of "whose turn"), and #454, #349, #553 and #336
  from the three-sprint plan. If the kickoff cuts, #336 goes first. Labels: #951 got `sev:medium`, #454 lost
  `needs-adr` (ADR 0033 covers it), #927 got `needs-design`. The private beta epic (#145) has #918 and #919 ticked.
- **Sentry:** no unresolved issues in 14 days.
- **Agent tools:** nothing newer. `modern-web-guidance` 1.0.5 and its plugin v1.0.5, Chrome DevTools MCP 1.17.0.
- **First invites:** RG's last checks on production were good on Dec 24: Loop on an iPhone, Send feedback, "opened" and
  "I've paid". RG sends the invites.
- **Next:** the Sprint 21 kickoff: its goal, story order and cut line.
- **Decided (RG):** 2026-12-24: the review applied as proposed.
