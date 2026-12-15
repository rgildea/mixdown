# Throughput

**Frozen at Sprint 15 (2026-12-15, #706): history, not updated.** From Sprint 16 the count goes in each sprint's
summary (`docs/plan.md`, review step 1). Each row counts what closed in the sprint's
milestone, by the labels in `docs/plan.md`, so trends and outliers show over time. No points, no velocity, no target:
it's for spotting where Ryan's time and the unclear work went. Why: [how-we-work.md](how-we-work.md).

**Columns.** *Closed*: issues closed in the milestone, epic excluded. *Spikes*: `type:spike`. *Unpl.*: `unplanned`.
*ADR*, *Design*, *Checks*: `ryan:adr`, `ryan:design`, `ryan:checks`. *Migr.*, *Wide*: `radius:migration`,
`radius:wide`. *PRs*: PRs merged during the sprint (Ryan's light review work). *Misses*: the misses that lowered
throughput, from the review's retro (step 3), one line each with its issue; the fix goes in the right doc.

| Sprint | Closed | Spikes | Unpl. | ADR | Design | Checks | Migr. | Wide | PRs | Misses |
|---|---|---|---|---|---|---|---|---|---|---|
| 10 | 20 | 4 | 4 | 2 | 3 | 1 | 5 | 4 | 22 | #365 reached the sprint without its mockup pass, and #351 waited on it; flaky E2E #421, #438 hid behind retries; 3 of 12 CI runs on Dec 3 took 14-19 min on a slow Ubuntu mirror (#440); PR #461 marked ready through the API started no CI |
| 11 | 32 | 2 | 9 | 2 | 8 | 1 | 3 | 1 | 32 | PR #477's negated "doesn't close" closed #226, #405, #242 early, and the overcorrection left #441 open (#507); full E2E run in thread containers hid Ryan's messages (#484); one thread piled up 3 PRs (#485, #487, #490); #510 reached production because every #191 screenshot was mid-playback; new flaky E2E #498, #523 |
| 12 | 14 | 1 | 3 | 3 | 8 | 3 | 6 | 2 | 15 | #455 built twice (browser, then server after its encode failed on Ryan's iPhone; spike #556 unplanned); #529 drafted multipart before its value was weighed; Require payment shipped with no unlock (#94 pulled in); #358, #359 reached their builds still `needs-design` after PR #545 approved them; five "#94 adds" comments instead of one helper |
| 13 | 15 | 1 | 7 | 4 | 10 | 0 | 6 | 0 | 15 | #573, #456, #360, #384 still `needs-design` after flow review #541 approved them, so #585 was picked first; #384's browser zip (ADR 0025) not restated at kickoff, found in review (#598); the delivered files listed twice on both pages (#601, #603); PR #591 marked ready seconds after a push, so no CI ran |
| 14 | 18 | 4 | 9 | 8 | 8 | 1 | 5 | 0 | 21 | #608, #428, #139, #609, #141 each reached their turn still `needs-design` or not `ready` after approval (an extra card each); #618 judged a layout in a harness, redone in #621, then the design freeze; #631 built a misread rule change (database and ADR) and reverted it (#637); #626 fixed one page of two (#629); CI grew from 7 to 13 min unnoticed (#633) |
| 15 | 14 | 2 | 10 | 0 | 1 | 2 | 0 | 0 | 15 | #658 checked in a bundled harness, not the real page: the details lag after a join (#684) was found by RG on production; #432 and #658 (`ryan:checks`) closed on merge with the iPhone checks not asked for; the workflow-skills plumbing took three stories (#673, #675, #681) because #675 assumed `.claude/settings.json` installs plugins in cloud threads; #627 put the reference-app comparison in the public repo, then removed it; new flaky E2E #678, #703 |

Labels started in Sprint 10 (#467) and were backfilled for it only. Sprint 11: 8 `ryan:design` (most in one mockup
pass) and 9 `unplanned` (process docs and two bugs found on production) are the outliers; closed and PRs both up by
half for a second sprint, so merges are Ryan's fastest-growing light work. Sprint 12: closed fell from 32 to 14, but 6 shipped a migration and 8 took a design sitting, the most of any sprint: Delivery was a few large stories. The row includes #542 (RG's ask, PR #575), closed inside the sprint. Sprint 13: 10 `ryan:design`, the most yet, and 7 of 15
`unplanned`, all delivery follow-ups (two from flow review #541, two from the duplicate lists); the 4 `ryan:adr` were
two ADR sittings (#578, #579) labelled on their stories too. PRs include the Sprint 13 check-in (#581). Sprint 14: 9 of 18 `unplanned`, the most yet, seven of them fixes to the client review page and track sheet found on production after the design pass; the 8 `ryan:adr` were five ADR sittings (#606, #607, #609, #141, #637). The row includes #617 and #621 (closed in the sprint, milestone added at the review) and the Sprint 14 check-in (#610). Sprint 15: the first sprint since labels began with no migration and no ADR sitting; 7 of 14 closed were process and tooling chores RG asked for mid-sprint (10 `unplanned` labels, but #656 was in the kickoff order), and the sprint still finished two days early. The row includes #662 (milestone added at the review) and the Sprint 15 kickoff PR (#661). Earlier milestones, issues closed (epic
included, no breakdown): Week 1: 7, Week 2: 9, Week 3: 18, Sprint 4: 13, Sprint 5: 14, Sprint 6: 14, Sprint 7: 10,
Sprint 8: 11, Sprint 9: 13.
