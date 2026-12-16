# Sprint 16 review and Sprint 17 kickoff (2026-12-16)
- **Asked:** RG "Start it". Proposal shown first as a Claude Doc; RG picked option B on the card and accepted the rest.
- **Shipped:** Sprint 16 "Clean house" met its goal on Wed Dec 16, three days before its Sat Dec 19 due date. Counts
  from `sprint-counts.mts`:
  - Closed: 11 issues, all done. By type: bug 3, chore 4, docs 3, spike 1, feature 0.
  - By shape: radius:wide 2 (#706, #707), unplanned 3 (#703, #722, #678); no ryan:adr, ryan:design, ryan:checks or
    migration. Heavy work for RG: 1 (#705).
  - PRs merged: 13 (#712 to #730). Still open: only the epic. The three "needs" filters were empty.
  - What changed: skills back in `.claude/skills/` (#704); 205 rules sorted (#705); one home per fact (#706); root
    `AGENTS.md` 157 to 53 lines with nested files (#707); the Rules check and `check:repo` (#708), lint and database
    checks (#719); counts and queue scripts (#709); lighter loops (#710); three flaky tests fixed (#703, #722, #678).
  - Trend: 11 closed against 14 in Sprint 15, with no features by design. Notes worth reading: [705](705.md),
    [708](708.md), [722](722.md).
- **Cut or parked:** nothing cut. #713 (spec-driven development spike) stays parked.
- **Slowed us (retro):** #678 and #722 were filed as two bugs for one race (one note-only PR, #730); #705's first pass
  left out five reference docs (RG caught it); #703's test modelled an expired URL as "refused once". None repeated,
  so no new rule or check. The gap #709 noted (skill scripts not type-checked) was closed by #719's `check:skills`.
- **Triage:** closed as not planned: #53 (written before the rename, no slow query seen), #453 and #659 (studies of
  other apps stay out of GitHub; #652 notes the private study). `watching` off #703. Pulled into Sprint 18 as p1:
  #39, #209, #378, #537 and #266 (replies before the first invites, RG). #727, #454, #728, #548 set to p2 for a
  "Review features, part 2" sprint after the first invites; #434 stays with the public beta.
- **Kickoff:** Sprint 17 "Build the review fixes", due Sun Dec 20, epic #731 (order = its sub-issues): accessibility
  bugs #686 to #692, #699, #694, #619, then #696, #697, #534 and #624; #698, #702, #700, #701 are stretch. Only #702
  needs a mockup (a layout shift); the rest are reviewed on the preview. Sprint 18 "Open the door", due
  Wed Dec 23, filed so the road is visible: beta operations spike #732, invite email #733, Terms at first sign-in
  #734, monitoring #735, audio recovery #736, runbook and usage report #737, #39, #209, #537, #378, #266, and
  wiping production test data #738 last. Then the first invites, then Sprint 19 "Review features, part 2".
- **Got wrong (Claude):** the kickoff carried `needs-design` from stories filed on Dec 15, a day before #710 narrowed
  the bar, and added `ryan:design` to five more, planning two mockup passes; RG asked why. Under the bar only #702
  needs one, and #624's mockup was already approved (Dec 10). Labels and Design sections fixed the same day.
- **Decided (RG):** 2026-12-16: option B, the review fixes before Open the door; #266 before the first invites; a big
  Sprint 18 is fine since sprints have run one to two days.
