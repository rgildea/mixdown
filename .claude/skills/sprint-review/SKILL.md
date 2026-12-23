---
name: sprint-review
description: Close a sprint - what shipped and how it was counted, what was cut, a short retro that adds one rule per miss, backlog triage until the filters are empty, and the sprint summary note. Use at the end of a sprint, before the next kickoff.
---

# Sprint review

The review closes a sprint and decides what goes into the next milestone. It does not set the next sprint's goal: the kickoff does. Read the project's specifics (milestones, labels, triage filters, how work is counted, notes location) from its agent file and the docs it links. The project's docs win where they differ.

Propose the whole review to the lead as one write-up with recommendations, and change nothing in the tracker until they agree.

1. **What shipped.** Run `node .claude/skills/sprint-review/sprint-counts.mts "<milestone>"` and paste its output into the sprint summary: what closed by type and by shape, the heavy work for the lead (spikes, decision records, design reviews), the PRs merged as the light-work count, what is still open, the CI table and the flaky tests. Link the stories worth reading and note any trend or outlier against earlier sprints. No points, no hour estimates.
2. **What was cut or parked.** List it, with where it went.
3. **What slowed it down.** One line per miss that lowered throughput. For a mistake that repeated, add the test or lint check that would have caught it; a prose rule only when no check can, in the one doc where it applies. No rule "just in case"; every rule names the miss that taught it. When the counts script says CI is slow (the sprint's median green run is over 10 minutes), the review must pick a fix: an issue that goes into the next sprint.
4. **Triage.** Work the project's "needs" filters until each is empty (type first, so an untyped bug gets a severity; the counts script lists what is in each, so run it again until all three say empty), then the oldest-touched backlog:
   - close what no longer matters, and merge duplicates;
   - a flaky test is never parked: it goes into the next sprint. Check that each flaky test the counts script lists has an issue, open or fixed since, and file the ones that don't;
   - every issue gets a priority and every bug a severity; anything the next milestone depends on is top priority whatever its age;
   - pull into the next milestone what fits alongside its epic, and record what was pulled in and why.
5. **Notes.** Write the sprint summary from steps 1 to 4 and the story notes (link the ones worth reading), add it to the notes index, and add any new kind of AI mistake to the project's list with the check or rule it taught. Mark each of the sprint's story notes distilled with what it became (a test, a check, a rule, or nothing).
6. **Re-pin the agent tools.** For each agent tool the project pins, look for a newer release and skim its changelog for anything that changes what the tool runs or can reach. Bump all of them in one PR, in every place each pin lives. Nothing newer: say so and move on. A skipped sprint costs nothing but staleness.

If a sprint slipped, the lesson is to cut scope, not move the date.

## In Mixdown
- **Pinned agent tools (step 6).** Dependabot doesn't track these. For the two marketplaces, `ref` is the full commit
  the release tag points to:
  `git ls-remote --tags --sort=-v:refname https://github.com/<owner>/<repo> | head`.
  - `modern-web-guidance` (npm; latest: `npm view modern-web-guidance version`): `.claude/settings.json` (allow rule),
    `apps/web/AGENTS.md` (the lookup command), `.github/workflows/claude-bugfix.yml` (`--allowedTools`) and
    `docs/adr/0019-agent-bug-fixer.md` (allowed tools, plus a Changelog row).
  - The Modern Web Guidance plugin marketplace (`GoogleChrome/modern-web-guidance`): `ref` in `.claude/settings.json`,
    from its latest release tag (`v*`).
  - The Chrome DevTools MCP plugin marketplace (`ChromeDevTools/chrome-devtools-mcp`): `ref` in
    `.claude/settings.json`, from its latest `chrome-devtools-mcp-v*` tag. Its `plugin.json` at that commit pins the MCP
    server's npm version, so the `ref` covers both.
