# Sprint 14 review and Sprint 15 kickoff (2026-12-13)
- **Asked:** RG "Yes" to the coordinator's offer of the Sprint 14 review and Sprint 15 kickoff; proposal shown first as
  a Claude Doc. RG approved the recommendations with changes: reference tracks #652 waits for a later research spike
  (#659, he isn't confident in its design), and the visual design review #627 comes into Sprint 15 as real work,
  covering UI and UX.
- **Shipped:** Sprint 14 met its goal on its due date, Sun Dec 13. ADR 0028 (#606) and the ADR 0013 range-comments
  amendment (#607); flow reviews #538 and #539 as the design pass; review link closing date #608 and password #428;
  range comments #139; spikes #609 (gapless, ADR 0029) and #141 (reference tracks, ADR 0030). Joined mid-sprint:
  track sheet #617 and #621, client review fixes #626, #629, #631, #634, #637, one switch for comments and reviews
  #639, CI back to about 7 min #633. 18 issues closed, 21 PRs merged (#610-#657). Story notes worth reading:
  [609](609.md), [141](141.md), [637](637.md), [621](621.md).
- **Cut or moved:** stretch spike #598 (server-built zip) to `later` (Dec 10). Layout reworks #619 and #624 wait for
  #627 under the design freeze (RG, Dec 10).
- **Slowed us (retro):** #608, #428, #139, #609 and #141 each reached their turn still `needs-design` or not `ready`
  after approval, costing a card each (rule replaced: the approval card also asks to ready the stories it covers,
  `docs/plan.md`); #618 judged the track sheet in a harness and #621 redid it, which led to the design freeze (rule:
  a layout change is shown at Ryan's real width, `docs/how-we-work.md` habit 3); #631 built a misread rule change,
  database and ADR included, and reverted it in #637 (rule: say a rule change back first, habit 1); #626 fixed one
  page of two (#629); CI grew from 7 to 13 min unnoticed (#633, fixed with a budget warning in PR #655). 9 of 18
  closed were `unplanned`, the most yet.
- **Triage:** labels fixed for the throughput row: #617 and #621 into the Sprint 14 milestone; `ryan:adr` on #609,
  #141, #637; `ryan:design` on #538, #539, #621 (`needs-design` off #538, #539); `ryan:checks` on #609;
  `radius:migration` on #637. Priorities: #650 p2; #640, #646, #647, #654 p3; #620 `sev:low`. #421 closed (quiet since
  Dec 9). New flaky test #656 p2, into Sprint 15. #652 to `later`, p2, behind spike #659. #535, #540, #534 and #620
  folded into #627. Epic #605 closed. #145's prerequisite list: Simplify, Listening, Delivery, link controls, range
  comments, #80 and #573 ticked; #627 added; #652 moved after the beta.
- **Kickoff:** Sprint 15 "A/B, gapless and the UI/UX review", due Thu Dec 17, epic #660 (order = its sub-issues):
  #656, #651 A/B button, #432 gapless part 1 (one deck, play-on) and #658 part 2 (joins to the sample; #432 split
  here), then #627 visual design (UI) and UX review. No ADRs; inherited choices (ADR 0029 option C) named in the
  epic. Road: Sprint 16 "Open the door" plus #627's accepted changes, then the first invites.
- **Missed (Claude):** the proposal kept #652 in the sprint on the strength of its spike; RG wasn't confident in the
  design. A spike's mockups aren't approval of the build's design.
