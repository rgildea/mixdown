# 2026-11-20: ADR changelogs (Ryan's suggestion)
- Every ADR now ends with a `## Changelog` (date, change, why, PR/commit), backfilled from git history.
  The convention is in `docs/adr/README.md` and AGENTS.md. Goal: look back later at how solid each decision was.
- From the backfill: 4 of 7 original ADRs were substantially changed by Ryan's review (stack storage,
  upload design, ownership, client access). Two more were amended after reviews or surprises during
  implementation (0003 after the #34 review; 0006 twice).
