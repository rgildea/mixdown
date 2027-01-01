# How we work

**History, not instructions.** The habits behind the rules, each with the miss that taught it, so a person can tell
when a rule still applies. Agents don't read this file during normal work: the rules themselves live once, in
`AGENTS.md`, the skills in `.claude/skills/` and `docs/plan.md`, and those win wherever this file differs. The
**Agents** and **Ryan** lines say how each habit was applied when it was written. When a rule is added, its rule goes
in the instructions and its story goes here.

## 1. Ryan's attention is the bottleneck, not build time
AI sessions build fast and in parallel; what limits a sprint is Ryan's time (about 6 hours in Week 2, about 9 in
Sprint 9). Hour estimates of the code tell us little, so we don't make them. Ryan's time falls into two kinds (Ryan,
2026-12-03):
- **Heavy, few:** deciding an ADR, choosing between visual options in a mockup review, and reading a long spike
  skeptically and answering it. These need deep thinking, and comparing visual options takes the longest.
  `needs-adr`, `needs-design`, `type:spike` and `ryan:adr` (alone on a story whose PR holds a small ADR) mark them
  before the work; `ryan:adr` and `ryan:design` keep the record after any gate label comes off.
- **Light, many:** spot-checking the code on each PR, reading the Claude review's findings and the fixes pushed for
  them. Easy, but one or more per story, so the count of PRs and review rounds is the measure, not a label.
- **Agents:** size a story by what it asks of Ryan, heaviest first. Batch questions into one decision with a
  recommendation; don't drip them. Keep review-fix pushes to one per review, with a short note of what changed.
- **Say a rule change back before building it.** When Ryan asks to change how a rule behaves, restate the new rule
  in one sentence and get a yes first. (#631 read "the note is optional" as dropping the request-changes rule and
  built it, database and ADR included; it was reverted in #637.)
- **Ryan:** a story is the right size when its PR can be reviewed in one sitting. Bigger: split it. A sprint holds
  only a few heavy items; plan them, don't let them pile up.

## 2. Unclear work becomes a spike, and spikes end in a decision
When a product or technical question is open, a spike answers it before any story depends on it: docs only, ending
in a short list of questions, each with a recommendation, and usually an ADR for Ryan to accept. Examples: #156
(playback, ADR 0021), #339 (client state, ADR 0022), #353 (where rules live, ADR 0023), #357 (delivery, ADR 0025).
Spikes are real work and get counted (`type:spike`); before Sprint 10 they hid under `type:chore`.
- **Agents:** a spike changes no app code. Probe before recommending (run the thing; don't trust memory). Say what
  you didn't check. Reading it is Ryan's heavy work: lead with the questions and your recommendations, keep the
  evidence below them, and cut what doesn't change a decision.
- **Agents:** where heavy work runs (browser, server, a service) is a measured spike before the story, never assumed
  either way; a browser-only capability is tried on an iPhone before it is built on. (#455 was built in the browser,
  then again on the server after its encode failed on Ryan's iPhone; #451 had ruled out a function without
  measuring, and spike #556 found the job takes 6.5 s of CPU.)
- **Agents:** a rule a later story will change lives in one helper from the start, not in a comment per function
  (#94 re-did five "#94 adds or paid" comments).
- **Agents:** answer the question Ryan asked. A "why" gets the reason, not mockups or options; offer options only
  when he asks for them. (#601: Ryan asked why the Delivery page had two lists, and got mockups.)
- **Ryan:** challenge the recommendations; Ryan's challenges to #357 changed ADR 0025 in several places.

## 3. Decide what it looks like before building it
A new page or a layout shift needs a mockup Ryan approved first; other visible changes, built from existing
components inside an existing page, are built straight away and reviewed on the Vercel preview (#710: a mockup for
every visible change pulled Ryan in for small things). **Why the gate:** #87 shipped a segmented row where Ryan
pictured a dropdown (#142); a design-system component on its own is not a mockup. #365 reached Sprint 10 with
`needs-design` and no mockup pass planned, so the kickoff now lists every `needs-design` issue and starts with one
mockup pass for all of them.
- **Agents:** make mockups for gated stories before they're `ready`; show the change on the real screen, in dark and light.
  Comparing visual options is the slowest review Ryan does: show variants side by side on the same screen, name what
  differs between them, and recommend one. Show only options that are materially different: no filler variant
  drawn to lose (#399's "full width" was the recommended layout without its max width, not a real full-width design;
  RG: no "hairy arms"). One option plus "why not the others" in a line is fine. If the build has to depart from the
  mockup, stop and ask.
- **A new list or card checks the page first.** A story that adds a list or card to a page checks what the page
  already shows, and its mockup shows the whole page, not the new part alone. (#103 and #360 each added a list of
  the delivered files, so the studio and client pages showed them twice: #601, #603.)
- **A layout change is shown at Ryan's real width first.** Before changing a layout, show it as a mockup at the
  width Ryan uses, not judged from a test harness. (#618 widened TITLE in a static harness; the blank columns it left
  at Ryan's width meant a redo, #621.)

## 4. Keep the blast radius small and visible
One story per branch and PR. A risky change goes behind a gate first (#393 proved iPhone playback survives a refresh
before #350 moved every save to Server Actions). A big rename ships in two PRs, database then code (#352). Migrations
apply to production on merge, so the story says so (`radius:migration`), and so does a story that cuts across areas
(`radius:wide`).
- **Agents:** stay inside the story; anything else becomes a `later` issue. A change to the data model, security
  policies or upload approach stops for an ADR.

## 5. Parallelise by area, not by person
Stories run in separate threads at once when they touch different areas (`docs/architecture.md`). Spikes and mockups
run "alongside, no app code", so they never conflict with the build. Dependencies set the order; the sprint epic's
sub-issues hold it (Ryan drags to reorder).

## 6. Rules live in the database, and tests prove the server enforces them
The UI is not a security boundary: anyone can call the API with the public key. Rules that must always hold live in
Postgres (ADR 0023), with pgTAP tests, and E2E keeps one tamper test per rule. **Why:** invite-only had to survive
the raw Auth API (ADR 0004), and a second update policy would have let a member un-revoke a link (#230).
- **Agents:** a test that never failed proves nothing. Loosen the policy and watch the test fail (#5: the first
  isolation test selected through RLS, got zero rows and could never fail).

## 7. A second reader catches what the author missed
Every ready PR gets a Claude review, and some get an independent one. Both Sprint 9 permission bugs (#230, #262) were
caught by review, not by the author. PR #34's independent review found issues the review action called clean.
- **Agents:** after marking a PR ready or pushing to it, check that a CI run started for that commit. Runs can start
  several minutes late (about 5 on #473), so wait 10 minutes before calling one missing, then tell Ryan (#461).
- **Agents:** a test that flakes once is a bug. When an E2E or CI test fails and then passes (on its retry, which
  puts it in CI's "Flaky E2E tests" comment on the PR, or on the next push) in code your change didn't touch, file a `type:bug` at once with
  the run link and the failure as evidence, or add them to its open bug, before going on. Don't wait to see it twice:
  #777 failed on both tries on PR #776, in code it didn't touch, then passed on the next push, so a rerun would have
  hidden it (#778).
- **Agents:** watch your PR; fix confirmed high and medium findings in one push and tell Ryan what you fixed; list
  each low, and each finding judged not real, with a recommendation in a collapsed `<details>` block in the PR body,
  not in chat (#710: chat reports pulled Ryan in for nothing). Chat only for a blocker or an ADR question. A review
  that didn't complete isn't clean.

## 8. Say what you did not verify
CI can't check an iPhone, a real email in Gmail, Safari's print or a hosted dashboard. Those checks fall to Ryan, so
the story says so (`ryan:checks`) and the PR lists them. Sprint 9's slowdown was this list growing unseen.
- **Agents:** screenshots show each state a value moves through (before play, playing, paused, an over), not one
  moment. **Why:** every #191 screenshot was mid-playback, so the readouts' jump from dashes to numbers that moved the
  waveform (#510) was first seen by Ryan on production.

## 9. Small decisions fast, and cut scope, not the date
A technical choice that would take over 30 minutes takes the common default, with one line on why. A slipping sprint
loses scope, not days. **Why:** six earlier attempts stalled on infrastructure and polish before the core loop
(`docs/lessons-from-earlier-attempts.md`).
- **Agents:** before recommending anything paid, state every recurring cost, add-ons included (a ~$100/month Vercel
  add-on was once recommended without its price).

## 10. Write it down where the next session will read it
Sessions start with no memory, so the repo is the memory: one home per fact (#408), `AGENTS.md` short with detail in
`docs/`, a note in `notes/` for a story where something broke or surprised (from Sprint 16, #710; before that every
story wrote one), and a summary per sprint. A rule that changes
updates its doc in the same PR.

## 11. Fix the process at the miss, once
Each process rule above names the miss that caused it, and none was added "just in case". When something slips, the
sprint review asks what would have caught it: a test or lint check first, a line in the right doc only when no check
can (#710), and marks the story notes distilled. No new meetings.

## Counting the work, and where the sprint's cut line goes
No points, no estimate matrix, no velocity (Ryan, 2026-12-03). At kickoff, the shape labels and judgment set the cut
line: a sprint takes only a few heavy items (`type:spike`, `ryan:adr`, `ryan:design`), and anything that would push
past them waits or becomes a stretch. At each sprint review, count what closed in the milestone, by label: stories,
spikes, `unplanned`, `ryan:adr`, `ryan:design`, `ryan:checks`, `radius:migration`, `radius:wide`, plus the number of
PRs merged as the light-work count, in the sprint summary (Sprints 10 to 15 are rows of the frozen
[throughput.md](throughput.md)). Over a few sprints that shows
where Ryan's time went, how much unclear work each sprint absorbed, and the outliers worth a look. The review's retro
names the misses that lowered throughput (habit 11). The labels are in `docs/plan.md`.

## Where the rules came from
The misses behind rules whose story was taken out of the instructions (#706). Rules whose story is told in a habit
above aren't repeated.

| Rule | The miss that taught it |
|---|---|
| Never run the full E2E suite in your own container | Full runs in thread containers hid Ryan's messages for minutes (#484) |
| No closing keyword next to another issue's number, even negated | PR #477's "doesn't close #226" closed #226, #405 and #242 early; the overcorrection left #441 open (#507) |
| Open PRs as drafts; drafts get no CI | Actions minutes ran out while the repo was private (#341) |
| Mark a PR ready only after the last push's CI run started | PR #591 was marked ready seconds after a push, which cancelled the ready run |
| A waiting PR gets `main` merged in only on a conflict or when Ryan is about to merge | Threads merged `main` into every open PR after each merge (#478), so each merge restarted CI on all of them and most runs were thrown away (#747) |
| Move a `NOTES.md` entry into `notes/` on a merge conflict | `NOTES.md` was split into `notes/` (#478) while PRs still touched it |
| Light theme in E2E by cookie, not `colorScheme` | The theme switch made dark the default whatever the device (#242) |
| Over ~30 s of independent tests: `mode: "parallel"` | The biggest spec files ran on one worker each, so workers didn't finish together (#446) |
| Sign `if-none-match` on a retry's re-sign | Automatic upload retry (#21) re-signs a PUT; `If-None-Match: *` makes storage itself refuse to write over an object already there |
| Fail loudly; no silent, plausible fallback | Production share links fell back to `localhost` when an env var was missing |
| One home per fact; README short | README, `PROJECT.md` and the plan drifted apart (#408, then #706) |
| An ADR draft opens with its value and its cost | #529 drafted multipart uploads in full before asking "for what value?"; there was none yet, and it would have weakened the storage-checked SHA-256 |
| A new list or card checks what the page already shows | #103 and #360 each listed the delivered files, so both pages showed them twice (#601, #603) |
| A flaky-test bug is at least `p2` and goes in the next sprint | Retries hid #421 and #438, and every flake cost a rerun |
| Every lock has its unlock | Sprint 12 shipped Require payment with no way to mark a delivery paid; #94 was pulled in |
| Ready with the approval | #358 and #359 reached their builds still `needs-design` after PR #545 approved them; #573, #456, #360, #384 after flow review #541; in Sprint 14 #608, #428, #139, #609 and #141 each cost an extra card |
| Name inherited choices at kickoff and in the build PR | #384 built the zip in the client's browser, as ADR 0025 decided; Ryan expected a server-built zip and found out in review (#598) |
| Story order is the sprint epic's sub-issues | Cloud sessions can't reach a Projects board (spike #469, #515, 2026-12-04) |
| A gated story above yours: ask before taking a lower one | #585 was picked over #573, whose label was stale (2026-12-08) |
| Superseded ADRs move to `docs/adr/archive/` | Superseded decisions sat beside binding ones, and agents had to work out which applied (#706) |
| `needs-adr` marks a story waiting on an ADR, never a spike | It was on spike #732, whose output is the ADR, and on story #266, which waits for one, so it no longer said which (#806) |
