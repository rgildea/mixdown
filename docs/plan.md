# Plan

## Version 1 (the only thing that matters until it works)
One complete loop: **I send a client a link → they listen and leave comments at exact
timestamps → I see those comments.** Everything else waits.

## Ground rules
1. **Use ready-made services.** Supabase for auth/DB, Cloudflare R2 for audio, wavesurfer.js
   for waveforms, Vercel for hosting. Our code only does what's unique to this app.
2. **Keep a Later list.** Every idea becomes a GitHub issue labelled `later`, not code.
3. **Small decisions fast.** If a choice takes >30 min, take the common default, write
   one line on why, move on.
4. **Live in week 1, ship every week.** Every push to `main` deploys.
5. **Real deadline, real user.** One actual client project runs through it by Sprint 4.
6. **Fresh start.** The old `mixdown-*` repos get one hour of review for lessons
   (tracked as an issue), then are left alone.
7. **If a sprint slips, cut scope, not the timeline.** If a session runs >1 h over, stop and cut.

## The road
The current sprint and what comes next. Finished sprints, with what each planned and what it met, are in
[notes/sprints.md](../notes/sprints.md): the review moves a sprint's row there (step 5) and the kickoff writes the
new sprint's row here (step 0).

| Iteration | Milestone due | Goal | Done when |
|---|---|---|---|
| Sprint 15 | Thu Dec 17 | A/B, gapless and the UI/UX review | A client can A/B the mix against what they heard last, a project plays through from track to track with no gap, and the whole site has had one visual design (UI) and UX review. Order: flaky test #656, A/B button #651, gapless part 1 #432 (one deck, play-on) and part 2 #658 (joins to the sample), then review #627 (folds in #619, #624, #535, #540, #534, #620). Heavy items: the #627 review, an iPhone check for gapless; no ADRs. Reference tracks #652 waits on research spike #659 (`later`). Set at the Sprint 14 review 2026-12-13 (epic #660) |
| Sprint 16 | Placeholder | Open the door | Prep for the first invites: invite email, beta Terms accepted on first sign-in, #39 error page, #209 preview bucket, error monitoring, beta runbook (usage SQL, R2 recovery), building #627's accepted changes, production test data wiped |
| Private beta | Placeholder | Ready for the private beta | From epic #145: still on the list before the first invites: coming-soon home page (#243) and marketing pages (#152 first slice), request an invite, first-run phase 1 (#153), feedback (#155), with Sprint 16's prep. First invites once they're done (Sprint 16 or 17, depending on how much #627 finds). The first real client (#223) is RG's call, about the same time, not a sprint item |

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
  - **State:** `later` (parked: no milestone), `needs-adr`, `needs-design` (changes the UI: needs a mockup Ryan
    approved), `blocked`, `ready` (passed the Definition of Ready
    at kickoff; only Ryan adds it), `watching` (kept open only to catch evidence, such as a flaky test with a logging
    step merged; not a story to build, so the next-story command skips it).
  - **Shape** (any that apply; kept after the issue closes, so the sprint review can count them). The kickoff sets
    them on each story; whoever files or builds one mid-sprint adds what it learns. `type:spike`, `ryan:adr` and
    `ryan:design` are Ryan's heavy work; every PR's spot-check is light work, counted as PRs merged. Why and how
    they're counted: [how-we-work.md](how-we-work.md).
    - `ryan:adr`: Ryan decided an ADR or ADR amendment for it. Added with `needs-adr`, and stays after it's removed.
    - `ryan:design`: Ryan reviewed a mockup for it, usually choosing between visual options. Added with
      `needs-design`, and stays after it's removed.
    - `ryan:checks`: done only after a check CI can't do (an iPhone, a real email client, a hosted dashboard).
    - `radius:migration`: ships a migration, which applies to production on merge.
    - `radius:wide`: cuts across three or more areas of `docs/architecture.md`, or renames a concept.
    - `unplanned`: joined the sprint after kickoff (a bug, a follow-up, Ryan's ask).
  - **Agent bug fixer (ADR 0019):** `agent:go` (only Ryan adds it, on a triaged `type:bug` with a priority and a
    Sprint milestone) starts the workflow; it sets `agent:working`, then `agent:needs-review` (a draft PR) or
    `agent:blocked` (a comment says why). Re-add `agent:go` to retry. Before adding it to an issue with text from
    anyone else, read that text's raw source (Edit view): hidden markdown is stripped only on a best-effort basis.
- **Later list:** [`label:later`](../../../issues?q=is%3Aopen+label%3Alater), with no milestone.
  Triaged at every sprint review (step 4 below), never at kickoff.
- **Triage filters** (bookmark these):
  - [Needs type](../../../issues?q=is%3Aissue+is%3Aopen+-label%3Atype%3Afeature+-label%3Atype%3Abug+-label%3Atype%3Achore+-label%3Atype%3Adocs+-label%3Aepic):
    `is:issue is:open -label:type:feature -label:type:bug -label:type:chore -label:type:docs -label:epic`
  - [Needs priority](../../../issues?q=is%3Aissue+is%3Aopen+-label%3Aepic+-label%3Ap1+-label%3Ap2+-label%3Ap3):
    `is:issue is:open -label:epic -label:p1 -label:p2 -label:p3`
  - [Bugs without a severity](../../../issues?q=is%3Aissue+is%3Aopen+label%3Atype%3Abug+-label%3Asev%3Ahigh+-label%3Asev%3Amedium+-label%3Asev%3Alow):
    `is:issue is:open label:type:bug -label:sev:high -label:sev:medium -label:sev:low`
  - [Backlog, oldest-touched first](../../../issues?q=is%3Aissue+is%3Aopen+label%3Alater+sort%3Aupdated-asc):
    `is:issue is:open label:later sort:updated-asc`, to re-check `p1`/`p2` that haven't been looked at in a while.
  All three "needs" filters should be empty when triage is done.
- Branch per issue (`s4/169-invite-approver`; Weeks 1–3 used `w1/2-magic-link-auth`), PR body says `Closes #N`, Vercel preview per PR.

## Sprint rhythm
Two meetings, kept separate: the **review** closes a sprint, triages the backlog and decides what goes into the next
milestone; the **kickoff** opens a sprint and sets its goal and how to get there (ADRs, stories, ready). Kickoff doesn't reopen the Later list: an idea
that comes up there becomes a `later` issue and waits for the next review.

## Sprint review (end of the sprint, 15–20 min, written up as the sprint's `notes/s<N>/README.md`)
1. What did I ship? (link) Add the sprint's row to [throughput.md](throughput.md): what closed, by type and shape
   label, and PRs merged. Note any trend or outlier against earlier rows.
2. What did I cut or move to Later?
3. What slowed me down? A short retro on the misses that lowered throughput: one line each in the throughput row,
   and the rule that would have caught it goes in the right doc. If that rule changes how a story, PR, spike or
   sprint is run, update the matching skill in `rgildea/agent-skills` too (the general method only; Mixdown's
   specifics stay here).
4. **Triage.** Work through the three "needs" filters above until all are empty (type first, so an untyped bug gets
   a severity), then the backlog filter:
   - Close what no longer matters (reason "not planned"), and merge duplicates.
   - A flaky-test bug is at least `p2` and goes into the next sprint, never Later: retries hide it and every flake
     costs a rerun (#421, #438).
   - Give every issue a priority, and every bug a severity. Anything the next milestone depends on is `p1`,
     whatever its age.
   - Pull into the next sprint what fits alongside its epic: give it the next milestone and drop
     `later`. No fixed limit. Record what was pulled in and why in the sprint summary.
5. **Notes.** Write `notes/s<N>/README.md` from steps 1 to 4 and the sprint's story notes (link the ones worth
   reading; leave them in place), add the sprint's row to the index in `notes/README.md`, and fold any new kind of
   AI mistake into its "What the AI got wrong" list with the rule it taught. Move the sprint's row from the road in
   this file to [notes/sprints.md](../notes/sprints.md), marked Done with the date and a short result.

The review doesn't set the next sprint's goal; the kickoff does.

## Sprint kickoff (start of the sprint, before any story work, ~30 min)
Input: the milestone (its epic plus what the review pulled in). Output: the sprint's one goal and an ordered list of
`ready` stories in the milestone.
0. **Set the sprint's one goal**, in one sentence, from the milestone. Write it in the epic's description, and update
   "Current sprint" in `PROJECT.md` (every AI session reads it).
   Write the sprint's row in the road above (goal, done when, epic).
1. **ADR review.** For the sprint's epic and pull-ins:
   - Every `needs-adr` issue they depend on gets an ADR drafted (status Proposed) and decided by Ryan, or its
     stories wait for a later sprint.
   - Re-read the accepted ADRs they touch. If the sprint's work changes one, amend it now (body + changelog row).
2. **Break the epic into stories.** One issue per story, from the Feature / task template,
   in the sprint's milestone, added to the epic as a sub-issue. A spike comes first wherever a product or technical
   question is still open (`type:spike`). Too big for one PR Ryan can review in one sitting: split it. Set the
   shape labels.
   - **Design review.** A story that changes what a user sees gets `needs-design`, and a mockup or wireframe
     is linked in its *Design* section (see the Definition of Ready). Ryan approves it in an issue comment and
     removes the label, or the story waits. Making the mockup is prep work: a session can do it before the story
     is `ready`.
   - **Needs-design check.** List every issue in the milestone with `needs-design`, including the ones the review
     pulled in, not only the stories made here. If there are any, the sprint starts with one mockup pass for all of
     them, named in the kickoff's order before the first story that needs it, and the goal doesn't promise that
     nothing users see changes. (#365 was pulled into Sprint 10 with the label, but no mockup pass was planned.)
3. **Review the stories and mark them ready.** Ryan reads each one and adds `ready` when it meets the
   Definition of Ready:
   - *What*, *Out of scope* and *Done when* are filled in, and every *Done when* box can be checked by a test or
     on production.
   - Its ADRs are accepted and its spikes are closed; no `needs-adr` or `blocked` label.
   - If it changes what a user sees, a mockup or wireframe is linked in the issue's *Design* section and Ryan
     approved it in an issue comment; no `needs-design` label. A mockup shows the change on the real screen, in
     context: usually a Claude Design frame built from Control room (two or three variants when there's a choice),
     or a sketch or annotated screenshot for a small change. A design-system component on its own doesn't count
     (#87 shipped one that didn't match what Ryan pictured, #142). Bugs and Ryan's direct asks skip this unless
     they change a layout.
   - It fits one PR Ryan can review in one sitting.
   - **Every lock has its unlock.** Walk each new state a story adds end to end: anything that holds a user back
     (a lock, a gate, a pending state) has the step that releases it in the same sprint, or the sprint's goal says
     it doesn't. (Sprint 12 shipped Require payment with no way to mark a delivery paid; #94 was pulled in.)
   - **Ready with the approval.** The card that asks Ryan to approve a design or an ADR (a mockup pass, a flow
     review, a spike, an ADR) also asks whether to ready the stories it covers, and the thread swaps their labels on
     his answer. (#358 and #359 reached their builds still `needs-design` after PR #545 approved them; #573, #456,
     #360, #384 after flow review #541. The Sprint 13 rule put the card at merge, and it never fired: #608, #428,
     #139, #609 and #141 each cost an extra card in Sprint 14.)
   - **Name inherited choices.** For each story that builds on a technical choice an older ADR already made, the
     kickoff says that choice in one line (in the epic), so Ryan re-checks it before the build, and the build PR
     says it in its first line. (#384 built the zip in the client's browser, as ADR 0025 decided; Ryan expected a
     server-built zip and found out in review, #598.)
4. **Draw the cut line** with the shape labels and judgment, not points: only a few heavy items (`type:spike`,
   `ryan:adr`, `ryan:design`) per sprint ([how-we-work.md](how-we-work.md#counting-the-work-and-where-the-sprints-cut-line-goes)).
   **Order them** (dependencies first). **Story order** has one source: the order of the sprint epic's
   **sub-issues** (decided 2026-12-04, spike #469, #515). The kickoff adds the sprint's stories to the epic as
   sub-issues in order; Ryan reorders them by dragging in the epic. A story pulled in mid-sprint is added as a
   sub-issue where Ryan wants it. The milestone stays for the due date and holds everything in the sprint; it has no
   order of its own, and the epic's description keeps the goal and heavy items but no ordered checklist. Only the
   sprint epic uses sub-issues (an issue has one parent): theme epics (#449, #228, #145) keep their checklists.
   AI sessions take the first open `ready` sub-issue that isn't `watching`:

   ```sh
   gh api 'repos/rgildea/mixdown/issues/<epic>/sub_issues?per_page=100' --jq '[.[] | select(.state=="open"
     and any(.labels[]; .name=="ready") and all(.labels[]; .name!="watching"))][0]
     | if . then "\(.number) \(.title)" else "none ready: ask Ryan" end'
   ```

   If it prints `none ready: ask Ryan`, don't pick a story yourself: tell Ryan the sprint's ready stories are done
   (or the epic number is wrong) and wait for him. If a story above the one it prints looks done with its design or
   ADR but still carries `needs-design` or `needs-adr`, ask Ryan before picking the lower one (#585 was picked over
   #573, 2026-12-08).
