# Sprint 13 review and Sprint 14 kickoff (2026-12-09)
- **Asked:** RG "Start them" to the coordinator's offer of the Sprint 13 review and Sprint 14 kickoff; proposal shown
  first as a Claude Doc, then RG picked option A ("Review features, part 1") on a card over B (private beta first).
- **Shipped:** Sprint 13 met 2026-12-09, two days early, stretch #576 included. Flow review #541 as the one design
  pass, ADR 0027 storage cap (#578), ADR 0014 point 12 (#579), #573 storage cap (20 GB per studio), #456 files-ready
  email, #360 delivery log, #384 Download all as one zip; joined mid-sprint: #583 and #584 (from #541's findings),
  #585 ask about a re-render, #597 the zip as one log entry, #593 files-ready email fixes, #601 and #603 (each
  delivered file shown once). 15 issues closed, 15 PRs merged (#581-#604). Story notes worth reading:
  [541](541.md), [573](573.md), [593](593.md), [601](601.md).
- **Cut or moved:** nothing cut. Filed for later: spike #598 (server-built zip vs today's browser zip) and #595
  (archived projects read-only). #577 ("before you share" settings up front) still waits.
- **Slowed us (retro):** #573, #456, #360, #384 still `needs-design` after #541 approved their designs, so #585 was
  picked first (rule: the "ready after the mockup pass" card covers any PR with approved mockups, and step 4 asks
  Ryan when a higher story looks stale, `docs/plan.md`); #384's browser zip, decided in ADR 0025, wasn't restated
  at kickoff and RG found it in review (#598; rule: the kickoff names inherited technical choices, `docs/plan.md`);
  the delivered files were listed twice on both pages (#601, #603; rule: a new list or card checks the page first,
  `docs/how-we-work.md` habit 3); PR #591 marked ready seconds after a push, so no CI ran (rule in AGENTS.md); #601
  answered RG's "why" with mockups (rule: answer the question asked, `docs/how-we-work.md` habit 2). Heavy items: 10 `ryan:design` labels, the most yet, against "three heavy
  items" planned; it held because the designs came one at a time inside two days.
- **Triage:** labels fixed for the throughput row: `unplanned` on #583, #584, #585, #597, #601, #603;
  `radius:migration` on #384, #456, #583, #585, #593; #593 into the Sprint 13 milestone; `needs-design` off the
  closed #541, #576, #601, #603. Priorities: #598 p2 (Sprint 14 stretch), #595 p3 (`later`). #421 stays `watching`,
  into Sprint 14; close it at the next review if it stays quiet.
- **Kickoff:** Sprint 14 "Review features, part 1", due Sun Dec 13, epic #605 (order = its sub-issues): ADR for #428
  (#606) and ADR 0013 amendment for #139 (#607); flow reviews #538 and #539 (moved from #536) as the one design
  pass; #608 closing date (split from #428), #428 password, #139 range comments; spikes #609 (for #432) and #141
  (relabelled a spike); stretch spike #598; #421 `watching`. Pulled in from `later`: #428, #139, #141, #598.
  Road: Sprint 15 #141 and #432 builds, New project flow (#535, #534), #540; then the private beta in two sprints,
  first invites about Dec 21. #145's prerequisite list frozen (RG: yes, the Sprint 14 review may reopen it).
- **Missed (Claude):** #139's notes still say comments post through a Route Handler; they've used Server Actions
  since #394. Named in the epic's inherited choices and in ADR issue #607.
