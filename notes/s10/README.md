# Sprint 10 review and Sprint 11 kickoff (2026-12-04)
- **Asked:** RG "yes" to running the Sprint 10 review and Sprint 11 kickoff with the new throughput row and shape
  labels (#467); proposal shown first as a Claude Doc, then RG "Looks great, go".
- **Shipped:** Sprint 10 met 2026-12-04, two days early: every kickoff item (#380, gate #393, #394-#397, #365, #351,
  #373, #374, #352 in two PRs), stretch #375, gate spike #393, spikes #357, #398, #399 alongside; unplanned #408, #413, #419, #467.
  20 issues closed, 22 PRs merged (#401-#470). First full row in `docs/throughput.md`; #399 got `ryan:design`.
- **Cut:** nothing from the kickoff.
- **Slowed us (retro):** #365's late mockup (fixed by #406); flaky E2E #421 and #438 hidden by retries (rule in
  `docs/plan.md` triage: flaky bugs are `p2`+ and go into the next sprint); slow CI runs (#440); PR #461 marked ready
  through the API started no CI (rule in `docs/how-we-work.md` habit 7). Six heavy items in Sprint 10, more than "a
  few"; it held because the spikes ran alongside.
- **Triage:** #421 p2 sev:low and #438 p2 into Sprint 11; #427, #428, #432 p2; #139, #141 p3 -> p2 (before the
  private beta, RG 2026-12-03); #429-#431, #433, #434, #437, #454 p3. Pulled into Sprint 11: #226, #190, #191, #405,
  #460, #462-#466, #471 (stretch). The oldest-touched backlog wasn't swept this time.
- **Kickoff:** Sprint 11 Listening, due Tue Dec 8, epic #472 (goal and order). Four heavy items: one mockup pass
  (#226 + #405, #242, #466), ADR 0010 amendment for #190, spikes #441 and #469. Road: Sprint 12 Delivery, Sprint 13
  review features (#428, #139, #141, #432), then the private beta.
- **Missed (Claude):** on this PR I read Actions runs that started about 5 minutes late as "session events don't
  start CI" and asked RG twice to toggle draft/ready; he never did, and the delayed runs came anyway. Habit 7 and
  AGENTS.md now say to wait about 10 minutes before calling a run missing.
