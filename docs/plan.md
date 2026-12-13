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

## Three weeks, then ~2-day sprints
| Iteration | Milestone due | Goal | Done when |
|---|---|---|---|
| Week 1 | Done Fri Nov 20 | Foundation | A live site where I can log in, upload a mix, and play it |
| Week 2 | Done Sat Nov 21 | Core loop | Shareable client link (no account), waveform, timestamped comments |
| Week 3 | Mon Nov 23 | Real workflow | Multiple versions per song, switched at the same spot, loudness-matched (comment edit/delete/resolve and email alerts moved to Sprint 4, 2026-11-22) |
| Sprint 4 | Done Tue Nov 24 | Comments, then first real client | Comments work fully on production (edit, delete, resolve, email when a client comments) and test songs can be deleted, so a real client can be invited; prod environment + paid plans (#11). Approval moved to Sprint 5 (kickoff 2026-11-23). Met 2026-11-23; no real client yet, so the run-through moved to Sprint 5 (#223) |
| Sprint 5 | Done Fri Nov 27 | Projects and approvals | A client submits one review (approve or request changes per track) from one no-login review link (ADR 0020, superseding 0015; #93, #20), and every song lives in a project, a single or an album with an optional artist (ADR 0017 #89, then #199); #170 SHA-256, #222 Terms page; #171 studio emails stretch. Re-cut 2026-11-25 after the approvals product review (#169 dropped). Refocused 2026-11-23 (epic #198): AI revision notes (#13) and notification settings (#79) moved to Later. Met 2026-11-27 in code, both stretches shipped; no real client yet |
| Sprint 6 | Done Sun Nov 29 | Engineers can organise their projects | Rename (#137), archive (#136), delete a version (#138), reorder tracks (#261) and versions (#248), version names (#131), #249; ADR 0016 amendment first; playback spike #156 in parallel (epic #263). Set at the Sprint 5 review, which replaced "projects part 2, make it hireable" (#229 and #14 to Later). Met 2026-11-29; spike #156 became ADR 0021 (originals play as uploaded, FLAC copy for AIFF only) |
| Sprint 7 | Done Mon Nov 30 | Lossless, seamless listening | Seamless switching (#159), FLAC/AAC/M4A uploads (#24), AIFF with a FLAC copy made in the browser (#305, split from #24), what's-playing label (#227), can't-play message (#38), WAV parser tests (#125); stretch phone pass (#105). One mockup pass first (#227, #38, #305). Set at the kickoff 2026-11-29 (epic #306), per ADR 0021. Met 2026-11-30, a day early, stretch included; #310 loudness-match rule added |
| Sprint 8 | Done Tue Dec 1 | Upload first | Drop one or more mixes and get a project with its tracks, titles and artist filled in from the files: tag reader (#327), drop files to start a project (#328), show tags and prefill (#253), drop files on a project page (#329). One mockup pass first. #189 split into these. Set at the kickoff 2026-11-30 (epic #330). Optional prep: the ADR for #262 and #286. Met 2026-12-01, two days early; #344 cancel uploads, #338 three uploads at once, #341 Actions minutes and #346 architecture map added; the #262/#286 ADR prep didn't happen |
| Sprint 9 | Done Wed Dec 2 | What clients expect from a review tool | Approval record with the withdrawn-approval line (#235), a message to the client and comments off (#230), comments across versions (#102), new-version emails to the client (#262) and studio (#286) on one ADR 0014 amendment, studio name (#80), download the original of the current version (#92); stretch #83. First: license and pre-public checklist (#326). Alongside: Simplify deep dives #339, #353, #352 ADR draft. Set at the kickoff 2026-12-01 (epic #362). Met 2026-12-02, three days early, stretch #83 included; ADRs 0022, 0023, 0024 accepted |
| Sprint 10 | Done Fri Dec 4 | Simplify before private beta | The code reads the way the app works: one way to save a change (Server Actions + refresh, ADR 0022: gate #393, then #394 to #397), one upload queue (#365, #351), one review writer and no approval cache (#373, #374, ADR 0023), and the rename to tracks and versions last (#352, ADR 0024); nothing else users see changes, apart from upload progress while you are on another project (#365, mockup A approved 2026-12-02). First: bug #380. Stretch #375. Alongside, no app code: delivery spike #357, design audit #398, full-width layout #399. Set at the kickoff 2026-12-02 (epic #354). Met 2026-12-04, two days early, stretch included; 20 issues closed, the most so far; ADR 0025 accepted; unplanned #408, #413, #419, #467 |
| Sprint 11 | Done Fri Dec 4 | Listening | Our own player (#226, with #405), mastering stats (#190, ADR 0010 amendment), theme switch (#242), live meter (#191), and the calmer project page approved in #398 (#460, #462-#466); one mockup pass first. Alongside: Leaner CI (#449: #440 first, flaky #421 and #438, spike #441, #442-#444) and board spike #469. Stretch: #471 two panes, #445-#448. Four heavy items. Set at the kickoff 2026-12-04 (epic #472). Met 2026-12-04, four days early, stretch #471 included; #505 file info pulled in; 32 issues closed, 32 PRs merged |
| Sprint 12 | Done Mon Dec 7 | Delivery: release deliverables on approval | An engineer releases a project's approved files to the client, free or marked as needing payment, and the client downloads them from the review link, with each project choosing what clients hear before release (ADR 0025). First: one mockup pass (#528) and the ADR 0003 amendment for #21 (#529: single PUT with automatic retry, no resumable uploads). Then #498 flaky, #455 preview copy, #427 first-share setup, #103 release, #21 automatic upload retry, #358 extra files, #359 client delivery view. Stretch: #492 stats help page, #526 horizontal meter on desktop. Set at the kickoff 2026-12-05 (epic #527). Met 2026-12-07, three days early, both stretches included; spike #556 moved #455's encodes to a server worker (ADR 0026); #94 mark paid pulled in |
| Sprint 13 | Done Wed Dec 9 | Ready to invite | An engineer can tell a client the files are ready, the client downloads them in one go, the studio sees who downloaded what, and no workspace can run up the storage bill. First: flow review #541 (delivery and download) as the one design pass, ADR for the storage cap (#578), ADR 0014 amendment for the files-ready email (#579). Then #573 storage cap, #456 files-ready email, #360 delivery log, #384 Download all (zip in the browser, ADR 0025). Stretch: #576 extra files before release. Three heavy items. Set at the Sprint 12 review 2026-12-07 (epic #580). Met 2026-12-09, two days early, stretch #576 included; #541 found #583 and #584; #585, #597, #593, #601, #603 joined mid-sprint (7 unplanned); spike #598 filed for a server-built zip |
| Sprint 14 | Done Sun Dec 13 | Review features, part 1 | A studio can lock a review link with a password and a closing date, and a client can comment on a stretch of the mix. First: ADR for #428 (#606) and ADR 0013 amendment for #139 (#607); flow reviews #538 (Share with the client) and #539 (Client review) as the one design pass. Then #608 closing date, #428 password, #139 range comments. Alongside, no app code: spikes #609 (#432 gapless play-through) and #141 (reference tracks). Stretch: spike #598 (server-built zip). Heavy items: 2 ADRs, 1 design pass, 2 spikes. Set at the Sprint 13 review 2026-12-09, option A (epic #605). Met on its due date; #598 moved to `later`; 9 of 18 closed joined mid-sprint (client review and track sheet fixes, one switch for comments and reviews #639, CI back to ~7 min #633) |
| Sprint 15 | Thu Dec 17 | A/B, gapless and the UI/UX review | A client can A/B the mix against what they heard last, a project plays through from track to track with no gap, and the whole site has had one visual design (UI) and UX review. Order: flaky test #656, A/B button #651, gapless part 1 #432 (one deck, play-on) and part 2 #658 (joins to the sample), then review #627 (folds in #619, #624, #535, #540, #534, #620). Heavy items: the #627 review, an iPhone check for gapless; no ADRs. Reference tracks #652 waits on research spike #659 (`later`). Set at the Sprint 14 review 2026-12-13 (epic #660) |
| Sprint 16 | Placeholder | Open the door | Prep for the first invites: invite email, beta Terms accepted on first sign-in, #39 error page, #209 preview bucket, error monitoring, beta runbook (usage SQL, R2 recovery), building #627's accepted changes, production test data wiped |
| Private beta | Placeholder | Ready for the private beta | From epic #145: still on the list before the first invites: coming-soon home page (#243) and marketing pages (#152 first slice), request an invite, first-run phase 1 (#153), feedback (#155), with Sprint 16's prep. First invites once they're done (Sprint 16 or 17, depending on how much #627 finds). The first real client (#223) is RG's call, about the same time, not a sprint item |

The iterations were planned as weeks (~8–10 h each) but took about a day, so from Sprint 4 on they are **sprints**,
planned at ~2 days each (decided 2026-11-22). Weeks 1–3 keep their names; Weeks 1–2 show the day they closed, and Week 3 was
re-dated to Mon Nov 23. If you know in advance a day will be lost (Thanksgiving is Thu Nov 26, in Sprint 5), move the dates now, not later.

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
   and the rule that would have caught it goes in the right doc.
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
   AI mistake into its "What the AI got wrong" list with the rule it taught.

The review doesn't set the next sprint's goal; the kickoff does.

## Sprint kickoff (start of the sprint, before any story work, ~30 min)
Input: the milestone (its epic plus what the review pulled in). Output: the sprint's one goal and an ordered list of
`ready` stories in the milestone.
0. **Set the sprint's one goal**, in one sentence, from the milestone. Write it in the epic's description, and update
   "Current phase" in `PROJECT.md` (every AI session reads it).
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
