# Plan

How work is tracked and how a sprint is run. The current sprint is the open milestone and its epic (goal, heavy
items and story order live there), so nothing in this file changes at a review or kickoff. Where the product is
headed: the north star in [README.md](../README.md#now-to-the-private-beta).

## How work is tracked
- **Milestones** = sprints (Weeks 1–3 before that). **Issues** = one story: one PR Ryan can review in one sitting, with a
  "Done when" checklist. Issue template: *What / Out of scope / Done when*.
- **Labels**, by group (one from each group that applies):
  - **Type:** `type:feature`, `type:bug`, `type:chore`, `type:docs`, `type:spike` (a question answered in a doc or
    ADR, not shipped code), `epic`. Every issue has one.
  - **Priority:** every open issue except epics, set at triage.
    - `p1`: next up. The next milestone or the first real client depends on it.
    - `p2`: soon, within ~2–3 weeks.
    - `p3`: someday. Fine to stay parked; close freely.
  - **Severity:** bugs only, set at triage.
    - `sev:high`: security hole, data loss, or the v1 loop broken on production. Always `p1`, fixed this sprint
      whatever the plan.
    - `sev:medium`: a feature broken or wrong, with a workaround.
    - `sev:low`: cosmetic or rare.
  - **State:** `later` (parked: no milestone), `needs-adr` (below), `needs-design` (a new page or a layout shift:
    needs a mockup Ryan approved; see the Definition of Ready), `blocked`, `ready` (passed the Definition of Ready
    at kickoff; added only on Ryan's yes), `watching` (kept open only to catch evidence, such as a flaky test with a logging
    step merged; not a story to build, so the next-story command skips it).
    - `needs-adr`: the story can't be built until an ADR (or amendment) is accepted. A spike or an ADR story never
      carries it: its output is the ADR. Where the ADR gets written:
      - **Small decision** the story's own PR can hold: the story is readied with `ryan:adr` and no `needs-adr`. The
        ADR (Proposed) is the PR's first commit, and Ryan accepts it before any build commit.
      - **Big decision, or real options:** a separate spike (`type:spike`, `ryan:adr`) writes it. The story keeps
        `needs-adr` until that spike merges with the ADR accepted.
  - **Shape** (any that apply; kept after the issue closes, so the sprint review can count them). The kickoff sets
    them on each story; whoever files or builds one mid-sprint adds what it learns. `type:spike`, `ryan:adr` and
    `ryan:design` are Ryan's heavy work; every PR's spot-check is light work, counted as PRs merged. Why and how
    they're counted: the sprint-review skill (the history behind them: [how-we-work.md](how-we-work.md)).
    - `ryan:adr`: Ryan decided an ADR or ADR amendment for it (a spike, a story whose PR holds a small ADR, or a
      story waiting on a spike's ADR beside `needs-adr`). It stays after `needs-adr` comes off.
    - `ryan:design`: Ryan reviewed a mockup for it, usually choosing between visual options. Added with
      `needs-design`, and stays after it's removed.
    - `ryan:checks`: done only after a check CI can't do (an iPhone, a real email client, a hosted dashboard).
    - `radius:migration`: ships a migration, which applies to production on merge.
    - `radius:wide`: cuts across three or more areas of `docs/architecture.md`, or renames a concept.
    - `unplanned`: joined the sprint after kickoff (a bug, a follow-up, Ryan's ask).
  - **Agent bug fixer (ADR 0019):** `agent:go` (only Ryan adds it, on a triaged `type:bug` with a priority and a
    Sprint milestone) starts the workflow; it sets `agent:working`, then `agent:needs-review` (a draft PR) or
    `agent:blocked` (a comment says why). Re-add `agent:go` to retry after `agent:blocked`; after `agent:needs-review`, close the draft PR and remove that label first. Before adding it to an issue with text from
    anyone else, read that text's raw source (Edit view): hidden markdown is stripped only on a best-effort basis.
- **Later list:** [`label:later`](../../../issues?q=is%3Aopen+label%3Alater), with no milestone. Every idea becomes
  an issue there, not code; capture one in 10 seconds with
  `gh issue create -l later -l type:feature -t "Idea: …" -b "why it might matter"` (`type:bug` or `type:chore` if
  it fits better). Triaged at every sprint review (step 4 below), never at kickoff.
- **Triage filters** (bookmark these):
  - [Needs type](../../../issues?q=is%3Aissue+is%3Aopen+-label%3Atype%3Afeature+-label%3Atype%3Abug+-label%3Atype%3Achore+-label%3Atype%3Adocs+-label%3Atype%3Aspike+-label%3Aepic):
    `is:issue is:open -label:type:feature -label:type:bug -label:type:chore -label:type:docs -label:type:spike -label:epic`
  - [Needs priority](../../../issues?q=is%3Aissue+is%3Aopen+-label%3Aepic+-label%3Ap1+-label%3Ap2+-label%3Ap3):
    `is:issue is:open -label:epic -label:p1 -label:p2 -label:p3`
  - [Bugs without a severity](../../../issues?q=is%3Aissue+is%3Aopen+label%3Atype%3Abug+-label%3Asev%3Ahigh+-label%3Asev%3Amedium+-label%3Asev%3Alow):
    `is:issue is:open label:type:bug -label:sev:high -label:sev:medium -label:sev:low`
  - [Backlog, oldest-touched first](../../../issues?q=is%3Aissue+is%3Aopen+label%3Alater+sort%3Aupdated-asc):
    `is:issue is:open label:later sort:updated-asc`, to re-check `p1`/`p2` that haven't been looked at in a while.
  All three "needs" filters should be empty when triage is done.

## Sprint rhythm
Two meetings, kept separate: the **review** closes a sprint, triages the backlog and decides what goes into the next
milestone; the **kickoff** opens a sprint and sets its goal and how to get there (ADRs, stories, ready). Kickoff doesn't reopen the Later list: an idea
that comes up there becomes a `later` issue and waits for the next review.

## Sprint review (end of the sprint, 15–20 min, written up as the sprint's `notes/s<N>/README.md`)
1. What did I ship? Paste the output of `node .claude/skills/sprint-review/sprint-counts.mts "Sprint <N>"` into the
   sprint summary (what closed by type and shape label, PRs merged, what is still open, the "needs" filters, CI times
   and flaky tests). Note any trend or outlier against earlier sprints (Sprints 10 to 15 are in the frozen [throughput.md](throughput.md)).
2. What did I cut or move to Later?
3. What slowed me down? A short retro on the misses that lowered throughput: one line each in the sprint summary.
   A mistake that repeated becomes a test or lint check (`npm run check` or the Rules check); a prose rule only when
   no check can, in the one doc where it applies. If that rule changes how a story, PR, spike or sprint is run,
   update the matching skill in `.claude/skills/` too.
   When the counts script says CI is slow (a median over 10 minutes), pick a fix for the next sprint (#841).
4. **Triage.** Work through the three "needs" filters above until all are empty (type first, so an untyped bug gets
   a severity; the counts script lists each), then the backlog filter:
   - Close what no longer matters (reason "not planned"), and merge duplicates.
   - A flaky-test bug is at least `p2` and goes into the next sprint, never Later: retries hide it and every flake
     costs a rerun. Each flaky test the counts script lists needs an issue: file the missing ones (#841).
   - Give every issue a priority, and every bug a severity. Anything the next milestone depends on is `p1`,
     whatever its age.
   - Pull into the next sprint what fits alongside its epic: give it the next milestone and drop
     `later`. No fixed limit. Record what was pulled in and why in the sprint summary.
5. **Notes.** Write `notes/s<N>/README.md` from steps 1 to 4 and the sprint's story notes (link the ones worth
   reading; leave them in place), add the sprint's row to the index in `notes/README.md`, and fold any new kind of
   AI mistake into its "What the AI got wrong" list with the check or rule it taught. Add a `**Distilled (Sprint <N>
   review):**` line to each of the sprint's story notes saying what it became (a test, a check, a rule, or nothing).
6. **Re-pin the agent tools.** Check each pinned agent tool for a newer release and bump them all in one PR; where
   each pin lives is in the sprint-review skill ("In Mixdown").

The review doesn't set the next sprint's goal; the kickoff does.

## Sprint kickoff (start of the sprint, before any story work, ~30 min)
Input: the milestone (its epic plus what the review pulled in). Output: the sprint's one goal and an ordered list of
`ready` stories in the milestone.
0. **Set the sprint's one goal**, in one sentence, from the milestone. Write it in the epic's description: the
   epic is where every session reads the current goal.
1. **ADR review.** For the sprint's epic and pull-ins:
   - Every `needs-adr` story they depend on gets its spike in the sprint, ahead of it, or waits for a later sprint.
     A small decision the story's own PR can hold goes there instead (see `needs-adr` above).
   - Re-read the accepted ADRs they touch. If the sprint's work changes one, amend it now (body + changelog row).
2. **Break the epic into stories.** One issue per story, from the Feature / task template,
   in the sprint's milestone, added to the epic as a sub-issue. A spike comes first wherever a product or technical
   question is still open (`type:spike`). Too big for one PR Ryan can review in one sitting: split it. Set the
   shape labels.
   - **Design review.** A story that adds a new page or shifts a layout gets `needs-design`, and a mockup or
     wireframe is linked in its *Design* section (see the Definition of Ready). Ryan approves it in an issue comment and
     removes the label, or the story waits. Making the mockup is prep work: a session can do it before the story
     is `ready`.
   - **Needs-design check.** List every issue in the milestone with `needs-design`, including the ones the review
     pulled in, not only the stories made here. If there are any, the sprint starts with one mockup pass for all of
     them, named in the kickoff's order before the first story that needs it, and the goal doesn't promise that
     nothing users see changes.
3. **Review the stories and mark them ready.** The kickoff write-up lists each story as **Ready** (meets every
   point below, read from its body as well as its labels) or **Not ready** (the point it fails and what would fix
   it). Ryan's yes readies only the Ready list; a Not ready story is fixed and checked again, or it waits. A story
   never carries `ready` beside `needs-adr`, `needs-design` or `blocked`. The Definition of Ready:
   - *What*, *Out of scope* and *Done when* are filled in, and every *Done when* box can be checked by a test or
     on production.
   - Its ADRs are accepted and its spikes are closed; no `needs-adr` or `blocked` label. The one exception is a small
     ADR its own PR holds (see `needs-adr`): that one is written and accepted at the start of the build.
   - **Design gate.** If it adds a new page, or shifts a layout (a page's columns, panes or main-block order
     change), a mockup or wireframe is linked in the issue's *Design* section and Ryan approved it in an issue
     comment; no `needs-design` label. Anything else visible (a new dialog, card, control or copy) built from
     existing design-system components inside an existing page needs no mockup: it's built straight away and Ryan
     reviews it on the Vercel preview. A new list or card still checks what the page already shows. A mockup shows the change on the real screen, in
     context: usually a Claude Design frame built from Control room (two or three variants when there's a choice),
     or a sketch or annotated screenshot for a small change. A design-system component on its own doesn't count.
   - It fits one PR Ryan can review in one sitting.
   - **Every lock has its unlock.** Walk each new state a story adds end to end: anything that holds a user back
     (a lock, a gate, a pending state) has the step that releases it in the same sprint, or the sprint's goal says
     it doesn't.
   - **Ready with the approval.** The card that asks Ryan to approve a design or an ADR (a mockup pass, a flow
     review, a spike, an ADR) also asks whether to ready the stories it covers, and the thread swaps their labels on
     his answer.
   - **Name inherited choices.** For each story that builds on a technical choice an older ADR already made, the
     kickoff says that choice in one line (in the epic), so Ryan re-checks it before the build, and the build PR
     says it in its first line.
4. **Draw the cut line** with the shape labels and judgment, not points: only a few heavy items (`type:spike`,
   `ryan:adr`, `ryan:design`) per sprint; anything past them waits or becomes a stretch.
   **Order them** (dependencies first). **Story order** has one source: the order of the sprint epic's
   **sub-issues**. The kickoff adds the sprint's stories to the epic as
   sub-issues in order; Ryan reorders them by dragging in the epic. A story pulled in mid-sprint is added as a
   sub-issue where Ryan wants it. The milestone stays for the due date and holds everything in the sprint; it has no
   order of its own, and the epic's description keeps the goal and heavy items but no ordered checklist. Only the
   sprint epic uses sub-issues (an issue has one parent): theme epics (#449, #228, #145) keep their checklists.
   AI sessions take the first open `ready` sub-issue that isn't `watching` and carries no gate label:

   ```sh
   gh api 'repos/rgildea/mixdown/issues/<epic>/sub_issues?per_page=100' --jq '[.[] | select(.state=="open"
     and any(.labels[]; .name=="ready") and all(.labels[]; .name | IN("watching", "needs-adr", "needs-design",
     "blocked") | not))][0]
     | if . then "\(.number) \(.title)" else "none ready: ask Ryan" end'
   ```

   If it prints `none ready: ask Ryan`, don't pick a story yourself: tell Ryan the sprint's ready stories are done
   (or the epic number is wrong) and wait for him. If a story above the one it prints looks done with its design or
   ADR but still carries `needs-design` or `needs-adr`, ask Ryan before picking the lower one.

   At the kickoff, `node .claude/skills/sprint-kickoff/sprint-queue.mts "Sprint <N>"` prints the whole queue with
   each story's missing labels, gates, empty template sections and empty *Done when* boxes (bugs and spikes skip
   the body checks), the next story, and any milestone issue left out
   of the order. The kickoff isn't done while it flags a `ready` story.
