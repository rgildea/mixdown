# Sprint 11 review and Sprint 12 kickoff (2026-12-05)
- **Asked:** RG "yes" to preparing the Sprint 11 review and Sprint 12 kickoff; proposal shown first as a Claude Doc,
  then RG approved it and added a stretch: the phone's horizontal live meter on desktop too, deciding where the
  meter's readouts go (#526).
- **Shipped:** Sprint 11 met 2026-12-04, four days early: the player facelift (#226 with #405), mastering stats
  (#190, ADR 0010 amendment), live meter (#191), theme switch (#242), the calmer project page (#460, #462-#466),
  stretch #471 two panes, and #505 file info pulled in at RG's ask. Leaner CI (#449) closed #440-#447 (#444 as covered
  by #445); spikes #441 (CI timings) and #469 (story order: the sprint epic's sub-issues, #515). 32 issues closed, 32
  PRs merged (#475-#525). Story notes worth reading: [226](226.md), [190](190.md), [191](191.md), [441](441.md),
  [469](469.md), [closing-keywords](closing-keywords.md).
- **Cut:** nothing from the kickoff. #448 (email tests in parallel) parked as `later` after #441, left open when
  epic #449 closed.
- **Slowed us (retro):** PR #477's "doesn't close" closed three stories early, and the overcorrection left #441 open
  (rule: #507); full E2E runs in thread containers hid RG's messages (#484); one thread piled up three PRs (one story
  per thread); #510 shipped because every #191 screenshot was mid-playback (new line in `docs/how-we-work.md` habit
  8); new flaky E2E #498, #523. Twelve heavy items against four planned; it held because the mockups shared one
  sitting.
- **Triage:** #510, #523 added to the milestone as `unplanned`; #523 closed (fixed by PR #520; app side #521 later).
  Labels fixed: `type:spike` #441, `radius:migration` #466, `ryan:checks` #191. Priorities: #517 p2, #492 p2, #516,
  #494, #493 p3. Pulled into Sprint 12: the six delivery stories, #498 (flaky, p2), #421 (`watching`), stretch #492
  and #526. The oldest-touched backlog wasn't swept again (second review running).
- **Kickoff:** Sprint 12 Delivery, due Thu Dec 10, epic #527 (goal, heavy items; order = its sub-issues): mockup pass
  #528, ADR 0003 amendment #529 for #21, #498, #455, #427, #103, #21, #358, #359, stretch #492, #526. Decided (RG):
  the preview copy is made in the browser ($0); server worker #451 stays later until #143 prices it. #358 and #359's
  Done when rewritten from ADR 0025; #359 unblocked. Road: Sprint 13 review features (#428, #139, #141, #432), then
  the private beta.
- **Missed (Claude):** filed #526 with `unplanned` though it joined at kickoff; removed at once.
