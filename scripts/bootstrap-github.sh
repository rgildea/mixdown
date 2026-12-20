#!/usr/bin/env bash
# Creates labels and milestones (Weeks 1–3, then Sprints 4–6) in GitHub Issues.
# Safe to re-run: labels are upserted, existing milestones (by title) are skipped.
# It no longer creates issues: the backlog lives in GitHub Issues. The initial backlog it seeded on 2026-11-19
# is in this file's git history; matching issues by title opened a duplicate of a shipped story (#216) once
# titles drifted on GitHub.
# Usage: REPO=owner/name scripts/bootstrap-github.sh
set -euo pipefail
REPO="${REPO:?set REPO=owner/name}"

# REST only (gh api), so it also works where GitHub GraphQL is unavailable.
label() { # name color description (upsert)
  gh api "repos/$REPO/labels" -f name="$1" -f color="$2" -f description="$3" >/dev/null 2>&1 ||
    gh api -X PATCH "repos/$REPO/labels/$(jq -rn --arg n "$1" '$n|@uri')" -f color="$2" -f description="$3" >/dev/null
}
label "type:feature" 1f6feb "New capability"
label "type:bug"     d73a4a "Something broken"
label "type:chore"   8b949e "Setup, infra, upgrades"
label "type:docs"    0e8a16 "Docs, ADRs, notes"
label "type:spike"   c5def5 "A question answered in a doc or ADR, not shipped code"
label "later"        fbca04 "Parked idea. Not this sprint."
label "needs-adr"    5319e7 "A story that can't be built until an ADR is accepted. Never on a spike."
label "needs-design" d4c5f9 "A new page or a layout shift: needs a mockup Ryan approved before it can be ready"
label "blocked"      b60205 "Waiting on something external"
label "watching"     c5def5 "Kept open only to catch evidence (e.g. a flaky test); the next-story command skips it"
label "epic"         0052cc "Sprint-level goal; split into issues at sprint kickoff"
label "ready"        0e8a16 "Passed the Definition of Ready at kickoff (added only on Ryan's yes)"
label "p1"           b60205 "Priority: next up; the next milestone or first real client depends on it"
label "p2"           d93f0b "Priority: soon, within ~2-3 weeks"
label "p3"           fbca04 "Priority: someday; fine to stay parked"
label "sev:high"     5319e7 "Bug severity: security, data loss, or the v1 loop broken on production (always p1)"
label "sev:medium"   8a63d2 "Bug severity: broken or wrong, with a workaround"
label "sev:low"      d4c5f9 "Bug severity: cosmetic or rare"
label "ryan:adr"         5319e7 "Ryan decided an ADR for it (heavy); stays after any needs-adr is removed"
label "ryan:design"      5319e7 "Ryan reviewed a mockup for it, often choosing visual options (heavy); stays after needs-design"
label "ryan:checks"      d4c5f9 "Done only after a check CI can't do (iPhone, real email client, dashboard)"
label "radius:migration" fbca04 "Ships a migration; applies to production on merge"
label "radius:wide"      fef2c0 "Cuts across 3+ areas of docs/architecture.md, or renames a concept"
label "unplanned"        bfdadc "Joined the sprint after kickoff (bug, follow-up, Ryan's ask)"
label "agent:go"           1d76db "Ryan: let the agent bug fixer try this bug (ADR 0019)"
label "agent:working"      c5def5 "Agent bug fixer is on it (set by the workflow)"
label "agent:needs-review" 0e8a16 "Agent bug fixer opened a draft PR for Ryan to read"
label "agent:blocked"      b60205 "Agent bug fixer stopped; the issue comment says why"

# Milestones are only created when missing (an existing one is never changed). Sprint 4–6 descriptions match
# notes/sprints.md; the Week 1–3 lines are the original seeds (those weeks are closed, see notes/sprints.md for what shipped).
existing_ms=$(gh api "repos/$REPO/milestones?state=all&per_page=100" --jq '.[].title')
milestone() { # title due description
  grep -qxF "$1" <<<"$existing_ms" && return
  gh api "repos/$REPO/milestones" -f title="$1" -f due_on="$2T23:59:59Z" -f description="$3" >/dev/null
}
milestone "Week 1" 2026-11-29 "Foundation: a live site where I can log in, upload a mix, and play it"
milestone "Week 2" 2026-12-06 "Core loop: share link (no account), waveform, timestamped comments"
milestone "Week 3" 2026-11-23 "Real workflow: versions, resolve comments, email alerts"
milestone "Sprint 4" 2026-11-25 "Comments work fully on production, so a real client can be invited"
milestone "Sprint 5" 2026-11-27 "Projects and approvals: approve from a no-login link; every song in a project"
milestone "Sprint 6" 2026-11-29 "Projects part 2, make it hireable"

echo "Done: https://github.com/$REPO/issues"
