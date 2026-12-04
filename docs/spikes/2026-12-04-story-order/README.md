# Spike #469: one GitHub Projects board for story order

- Date: 2026-12-04 (Sprint 11, epic #472). Spike only: no change to `docs/plan.md`, `AGENTS.md` or the kickoff steps.
- Question: can one Projects board be the single place for story order, readable by an AI session through the API, so
  we can drop the milestone manual-order rule and the step that copies that order into the epic checklist?
- Answer: **no, drop the board.** A cloud Claude Code session can't reach a Projects board at all. The issue's own
  rule applies: "If sessions can't read the order, drop the board."
- Recommendation: **make the sprint epic's sub-issues the story order instead.** They are part of the repository, a
  session read and reordered them in this spike, and Ryan reorders them by dragging in the epic. They replace both the
  milestone's manual order and the checklist copy. Ryan agreed 2026-12-04; #515 made it the rule in `docs/plan.md`
  (kickoff step 4) and `AGENTS.md`, with a `watching` label the next-story command skips.

## What a session can reach

The cloud session's GitHub access is bound to this repository: only `repos/rgildea/mixdown/...` REST paths, no
GraphQL. A Projects board belongs to a user or organisation, not to a repository, so every way of reading one is
outside that boundary. Run from this spike's session:

```text
$ gh api users/rgildea/projectsV2
This GitHub API path is not available: sessions are bound to their configured repositories.
Use repository-scoped endpoints (repos/{owner}/{repo}/...). (HTTP 403)

$ gh api graphql -f query='{viewer{login}}'
GitHub GraphQL is not available from Claude Code sessions; use the REST API (gh api repos/{owner}/{repo}/...). (HTTP 403)

$ gh api repos/rgildea/mixdown/projects
Not Found (HTTP 404)          # classic repository projects are gone
```

So the token-scope question in the issue doesn't arise: no scope lets a session past this. The board therefore wasn't
built (setting one up that sessions can't read would only add a third place to keep in step). A session on Ryan's Mac
(Remote Control) uses his own `gh` and could read a board, but story pickup happens in cloud sessions.

Ways round it, and why not:
- **A GitHub Action that copies the board's order into a repo file.** Needs a personal token with `project` scope as a
  repository secret, a scheduled or manual workflow (Actions minutes, #341), and the copy can be stale. That is the
  copying step again, automated, plus a secret.
- **Read the board from Ryan's Mac only.** Works, but every story would start with a Remote Control approval.

## Sub-issues: what was tested

GitHub's sub-issues hang ordered child issues under a parent issue, with repository-scoped REST endpoints
([docs](https://docs.github.com/en/rest/issues/sub-issues)). Tested on epic #472 with #505 and #513, then removed
(the epic's timeline shows the add and remove events):

```text
$ gh api -X POST repos/rgildea/mixdown/issues/472/sub_issues -F sub_issue_id=<id of #505>   # then #513
$ gh api repos/rgildea/mixdown/issues/472/sub_issues --jq '.[].number'
505
513
$ gh api -X PATCH repos/rgildea/mixdown/issues/472/sub_issues/priority -F sub_issue_id=<#513> -F before_id=<#505>
$ gh api repos/rgildea/mixdown/issues/472/sub_issues --jq '.[].number'
513
505
$ gh api -X DELETE repos/rgildea/mixdown/issues/472/sub_issue -F sub_issue_id=<id>          # both removed; length 0
```

The list comes back in the order set, and reordering through the API takes effect at once. On github.com Ryan drags
sub-issues into order in the epic's "Sub-issues" panel; closed ones stay listed, ticked, which gives the epic a
progress bar for free.

How a session would pick the next story:

```sh
gh api 'repos/rgildea/mixdown/issues/<epic>/sub_issues?per_page=100' \
  --jq '[.[] | select(.state=="open" and any(.labels[]; .name=="ready"))][0] | "\(.number) \(.title)"'
```

### Against the issue's list

| Asked for | Board | Sub-issues |
|---|---|---|
| One ordered view, readable by a session | Not readable | Yes, tested above |
| One `Sprint` field | Iteration field | The milestone stays the sprint (due date, and it holds everything in the sprint) |
| Labels as filters | Board filters | Issue search filters, as today (`milestone:"Sprint 11" label:ready`) |
| Throughput charts | Built-in charts | `docs/throughput.md` row per sprint review, as today (#467) |
| Automations: add new issues, closed → Done | Built-in | Closed sub-issues tick themselves; new issues are added by the kickoff, or by whoever pulls one in |
| Order through to launch | One long view | One sprint at a time; later sprints stay as `docs/plan.md` rows, as today |

The board would win on charts and a single view to launch. Neither is worth a store sessions can't read.

### Limits to know
- **One parent per issue.** A story can be a sub-issue of its sprint epic or of a theme epic (#449 Leaner CI, #228
  Delivery), not both. Rule: only the sprint epic uses sub-issues; theme epics keep their checklists. None has
  sub-issues today, so nothing conflicts.
- A sub-issue must be in the same owner's repositories: fine, we have one.
- The epic's checklist text would go; the goal and "heavy items" stay in its description.

## If Ryan agrees: the follow-up story

Docs only (`type:docs`, `radius:docs`): replace the "Order them" paragraph in `docs/plan.md` (kickoff step 4) and the
story-order line in `AGENTS.md`:
- Story order has one source: the order of the sprint epic's sub-issues. The kickoff adds the sprint's stories as
  sub-issues in order; Ryan reorders by dragging. A story pulled in mid-sprint is added as a sub-issue where Ryan wants it.
- Sessions take the first open `ready` sub-issue (command above). The milestone stays for the due date and membership;
  its manual order and the checklist copy are dropped.
- Move Sprint 11's remaining stories onto #472 as sub-issues in the checklist's order (or start with Sprint 12).

Cost: $0. No token or setting changes.
