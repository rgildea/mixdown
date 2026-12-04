# Throughput

One row per sprint, updated at the sprint review (`docs/plan.md`, step 1). It counts what closed in the sprint's
milestone, by the labels in `docs/plan.md`, so trends and outliers show over time. No points, no velocity, no target:
it's for spotting where Ryan's time and the unclear work went. Why: [how-we-work.md](how-we-work.md).

**Columns.** *Closed*: issues closed in the milestone, epic excluded. *Spikes*: `type:spike`. *Unpl.*: `unplanned`.
*ADR*, *Design*, *Checks*: `ryan:adr`, `ryan:design`, `ryan:checks`. *Migr.*, *Wide*: `radius:migration`,
`radius:wide`. *PRs*: PRs merged during the sprint (Ryan's light review work). *Misses*: the misses that lowered
throughput, from the review's retro (step 3), one line each with its issue; the fix goes in the right doc.

| Sprint | Closed | Spikes | Unpl. | ADR | Design | Checks | Migr. | Wide | PRs | Misses |
|---|---|---|---|---|---|---|---|---|---|---|
| 10 | 20 | 4 | 4 | 2 | 3 | 1 | 5 | 4 | 22 | #365 reached the sprint without its mockup pass, and #351 waited on it; flaky E2E #421, #438 hid behind retries; 3 of 12 CI runs on Dec 3 took 14-19 min on a slow Ubuntu mirror (#440); PR #461 marked ready through the API started no CI |

Labels started in Sprint 10 (#467) and were backfilled for it only. Earlier milestones, issues closed (epic
included, no breakdown): Week 1: 7, Week 2: 9, Week 3: 18, Sprint 4: 13, Sprint 5: 14, Sprint 6: 14, Sprint 7: 10,
Sprint 8: 11, Sprint 9: 13.
