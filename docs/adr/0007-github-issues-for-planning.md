# 0007. GitHub Issues + milestones for planning; Later list as a label

- Status: Accepted
- Date: 2026-11-19
- Decided by: Ryan (reviewed)

## Context
The previous attempt stalled in details. Planning has to be cheap, visible, and next to the code.

## Decision
- One **milestone per sprint** with a due date (see `docs/plan.md`). Weeks 1–3 were week-long milestones;
  from Sprint 4 a sprint is planned at ~2 days.
- One **issue per story**, sized as one PR Ryan can review in one sitting, with *What / Out of scope / Done when*.
  The issue body *is* the spec handed to the AI tool.
- **Later list = issues labelled `later`, no milestone.** Capture with one command; triage at every sprint review.
- PRs close issues (`Closes #N`). `scripts/bootstrap-github.sh` creates labels and milestones
  (it seeded the initial backlog once; it no longer creates issues).

## Consequences
- No separate task tool. The issue tracker doubles as evidence of process for reviewers.
- Must keep issues small. A story too big for one PR Ryan can review in one sitting gets split. No hour estimates or
  points; shape labels record what each story asks of Ryan (`docs/how-we-work.md`).

## Changelog
| Date | Change | Why |
|---|---|---|
| 2026-11-19 | Drafted by AI; reviewed and accepted unchanged, plus a no-client-names rule for the public repo (`52e185f`). | — |
| 2026-11-22 | Milestones are sprints (~2 days) from Sprint 4, not weeks; Week 4–6 milestones renamed Sprint 4–6 and re-dated. | Iterations were taking about a day, not a week (Ryan). #176 |
| 2026-11-24 | `bootstrap-github.sh` no longer creates issues, only labels and milestones. | A re-run to add the `agent:*` labels matched issues by title, and one shipped Week 1 story whose title had changed on GitHub was opened again (#216, deleted). Sprint 4 review. |
| 2026-12-03 | Stories sized as one PR Ryan can review in one sitting, not ≈1–3 h; shape labels added (`type:spike`, `ryan:*`, `radius:*`, `unplanned`). | Ryan's attention, not build time, limits a sprint (`docs/how-we-work.md`, habit 1). #467 |
