# Notes: working log

How I worked with AI tools on this project: what I asked, what it got wrong, what I decided. Raw material for the
write-up and interviews.

## How it's organised
- **A note per story, only when something broke or surprised** (an unplanned bug, a flaky test, a missed rule):
  `notes/s<sprint>/<issue>.md` (e.g. `notes/s11/462.md`), written by the session that did the story, in the story's
  own PR. A clean story writes none: the merged PR is its record. Work that isn't one issue (a review, a
  cross-cutting question) uses a short slug instead of the number. Each story writes its own file, so parallel PRs
  never conflict here. Up to Sprint 15 every story wrote one.
- **One summary per sprint:** `notes/s<sprint>/README.md`, written at the sprint review (`docs/plan.md`): what
  shipped, what was cut, what slowed us down and what the AI got wrong, triage, and the next kickoff, linking to the
  story notes where they help. The review turns each repeated mistake into a test or lint check (a prose rule only
  when no check can) and adds a **Distilled** line to each story note saying what it became. New lessons go into
  the list below, with a one-line row in the index.
- **Every sprint's plan and result, Week 1 to Sprint 15:** [sprints.md](sprints.md), frozen. From Sprint 16 the
  sprint's milestone and epic hold its plan, and its summary holds the result.
- Weeks 1 to 3 are `w1` to `w3`. Everything up to Sprint 10 was one `NOTES.md`, split into these files on 2026-12-04
  (#478) without changing a word.

A story note is a few lines. No client names or details of unreleased music: initials only.

```markdown
# #462 Short title (Sprint 11, 2026-12-05)
- **Asked:** what Ryan asked for, and where.
- **Done:** what shipped, with the PR.
- **Got wrong (Claude):** each miss and how it was caught.
- **Decided (RG):** decisions, with dates.
- **Distilled (Sprint 11 review):** what it became: a test, a check, a rule, or nothing.
```

## Sprints
| Sprint | Done | In one line |
|---|---|---|
| [Week 1](w1/README.md) Foundation | Nov 20 | ADR review overturned 4 of 7 AI-made choices; invite-only sign-in, workspaces, uploads straight to R2; ~10 h |
| [Week 2](w2/README.md) Core loop | Nov 21 | Share link → client comments on a waveform, working on production; raw-API security holes found by review; ~6 h |
| [Week 3](w3/README.md) Versions | Nov 23 | Versions and loudness-matched switching; the mockup rule (#147) after #87; weeks became sprints; ~10 h |
| [Sprint 4](s4/README.md) Comments | Nov 24 | Comment edit/delete/resolve and email; preview databases per PR; rule: every recurring cost up front; ~8 h |
| [Sprint 5](s5/README.md) Projects and approvals | Nov 27 | One review link per project, one "Submit review" (ADR 0020); projects replace songs |
| [Sprint 6](s6/README.md) Organise projects | Nov 29 | Rename, archive, reorder, version names; ADR 0021 playback proved on real devices; ~6 h |
| [Sprint 7](s7/README.md) Lossless listening | Nov 30 | Seamless switching, FLAC/AIFF/AAC/M4A; three bugs found by use, not tests; ~12 h |
| [Sprint 8](s8/README.md) Upload first | Dec 1 | Drop files, get a project from their tags; code outgrowing me led to Simplify; ~6 h |
| [Sprint 9](s9/README.md) What clients expect | Dec 2 | Note, emails, approval record, download; repo public; ADRs 0022-0024; ~9 h |
| [Sprint 10](s10/README.md) Simplify | Dec 4 | One way to save, one upload queue, tracks and versions everywhere; 20 issues closed |
| [Sprint 11](s11/README.md) Listening | Dec 4 | Our own player, mastering stats, live meter, theme switch, calmer project page; 32 issues closed |
| [Sprint 12](s12/README.md) Delivery | Dec 7 | Release files free or paid, client downloads, previews from a server worker (ADR 0026); 14 issues closed |
| [Sprint 13](s13/README.md) Ready to invite | Dec 9 | Files-ready email, delivery log, Download all zip, 20 GB storage cap; 10 design sittings, 7 unplanned |
| [Sprint 14](s14/README.md) Review features, part 1 | Dec 13 | Link password and closing date, range comments, ADRs 0028-0030; design freeze; 9 of 18 unplanned |
| [Sprint 15](s15/README.md) A/B, gapless and the UI/UX review | Dec 15 | A/B button, gapless play-through, accessibility audit and UI/UX review; two days early; 7 of 14 were process chores |
| [Sprint 16](s16/README.md) Clean house | Dec 16 | Rule audit, AGENTS.md as a contract, checks instead of rules, sprint scripts, three flaky tests fixed; 11 issues closed, no features |
| [Sprint 17](s17/README.md) Build the review fixes | Dec 18 | UI/UX review and accessibility fixes built, review-flow bugs fixed, flake-once rule; 30 issues closed, 14 unplanned |
| [Sprint 18](s18/README.md) Open the door | Dec 21 | Invite email, beta Terms, home page, comment replies, Sentry, audio backup, runbook and a clean production; 36 issues closed, the most yet |
| [Sprint 19](s19/README.md) First project, moving feedback, steadier CI | Dec 23 | New project after the first sign-in, a busy bar and a loading line, two player bugs found through flaky tests, one shared Dialog; CI back to 7.6 min; 25 issues closed |
| [Sprint 20](s20/README.md) Know the client has looked | Dec 24 | The whole path walked on production, each project's stage and whose turn it is, link opened and "I've paid", loop a range; no flaky runs; 18 issues closed |
| [Sprint 21](s21/README.md) Both sides see what's next | Dec 28 | A returning client sees which track has a new mix, the studio sees what was played and when an approval is withdrawn, a dropped round finds its tracks; nothing unplanned; 9 issues closed |
| [Sprint 22](s22/README.md) Less work around the mix | Dec 29 | One email for a review and its comments, marker export to a DAW, file details before upload and release, a ⋯ menu on each project; client accounts and the captcha decided; 14 issues closed |

## What the AI got wrong, and the rule each taught
Grouped by kind, from Week 1 on. From Sprint 16 a repeated mistake becomes a test or check first. Each rule now lives in `AGENTS.md`, the skills in `.claude/skills/` or `docs/plan.md`;
`docs/how-we-work.md` keeps their history.
- **Tests that could never fail.** A pgTAP "attack" that selected through RLS and got zero rows (#5), an insert that
  inserted nothing (#43), counts across the whole database (#44), auth tests with random ids. Rule: loosen the policy
  and watch the test fail (habit 6).
- **Trusting the UI or the browser.** An allowlisted email claimable by a raw password signup (#42), a second update
  policy that let a member un-revoke a link (#230), the browser's own SHA-256 saved as truth (#170), one person on two
  devices getting two emails (#262). Rule: test against the raw API; rules live in Postgres (ADR 0023).
- **Silent, plausible fallbacks.** Production share links fell back to `localhost` when an env var was missing (I
  found it on production); a file-size cap that didn't bound decoded memory. Rule: fail loudly, bound the real cost.
- **Saying done before checking.** "Lint clean" with a warning present, CI timing from one run, #11 closed without
  trying sign-in email on a branch, `Closes #7` before the live checks. Rule: verify before saying it's done, and say
  what wasn't verified (habit 8).
- **Only tested in Chromium.** Blur-to-close on iPhone (#280), FLAC with ID3 in Firefox (#318), iPhone zoom on
  inputs (#324), a menu clipped on the last row (#282). Rule: `ryan:checks` lists real-device checks; tests cover every
  row, not the first. Again in Sprint 19: six PRs said they weren't tried in Safari and no story carried the label. Check: dialog
  and focus tests in WebKit (#916). Again in Sprint 20, with #916 still on Later. Since
  Sprint 21 those tests run in WebKit; playback and phones still need a real device.
- **Design after the build.** #87 shipped a segmented row where I pictured a dropdown (#142); #365 reached a sprint
  without its mockup; #399 offered a filler option drawn to lose. Rule: approved mockup first, only materially
  different options (habit 3).
- **Stale memory read as fact.** ADR numbers already taken (0011, 0015, 0017 twice), "#168 still open" after it
  shipped, "the repo is public" while private, a Supabase Free-plan gotcha on a Pro project, a script called safe to
  re-run that reopened a shipped story. Rule: check live state before writing it down.
- **Product calls made by the AI.** "Any client can approve", "latest approval counts", rounds and a first real
  client made into gates again and again, a reorder mode where I wanted direct drag, a server encoder agreed without
  weighing it. Rule: spikes end in questions with a recommendation; I decide (habit 2).
- **Costs and process.** A ~$100/month Vercel add-on recommended before its price was known; work on a tool-named
  branch; a PR opened ready instead of draft (#392); late CI runs read as missing (#461, #473); review fixes pushed
  without telling me (#420). Rules: state every recurring cost; branch and draft rules; wait 10 minutes for CI.
- **Screenshots of one moment.** Every #191 screenshot was mid-playback, so the readouts' width jump (#510) shipped;
  the first #226 pass wrapped a phone line only some names showed. Rule: screenshot each state a value moves through
  (habit 8).
- **Estimates from one assumption.** #442 promised 45-60 s and saved 20-30 s (check and build slow down beside the
  stack on 4 vCPUs); #446 showed no gain. Rule: measure first (spike #441), quote 3+ runs (#449's rules).
- **Deciding where work runs without measuring.** #455's preview encode was planned in the browser ($0) and built
  there, then rebuilt on the server when it failed on an iPhone; #451 had ruled out a Vercel function the same way.
  Spike #556 measured 6.5 s of CPU. Rule: a measured spike first, and a browser-only feature tried on an iPhone
  (habit 2).
- **The how before the why.** #529 drafted multipart uploads in full before anyone asked what they bought; Ryan's
  "for what value?" ended it. Rule: an ADR draft opens with the value and its cost (`docs/adr/README.md`).
- **A lock without its unlock.** Require payment shipped with nothing to mark a delivery paid (#94). Rule: the kickoff
  walks each new state end to end (`docs/plan.md`).
- **Answering a question with options.** RG asked why the Delivery page had two lists; Claude went straight to
  mockups (#601). Rule: answer the question asked; offer options only when asked (spike-to-decision skill).
- **Building a rule change from a misreading.** #631 read "the note is optional" as dropping the request-changes rule
  and built it, database and ADR included; it was reverted in #637. Rule: say a rule change back in one sentence and
  get a yes first (habit 1).
- **Judging a layout away from the real screen.** #618 sized the track sheet in a static harness; at Ryan's width it
  left blank columns, and #621 redid it, the churn behind the Dec 10 design freeze. Rule: show a layout change at
  Ryan's real width first (habit 3).
- **A fix that stops at the page the issue named.** #626 fixed the client sheet; the studio sheet had the same bug
  (#629). Rule: try the obvious path on every page a fix touches.
- **Inherited choices left unsaid.** #384 built its zip in the browser as ADR 0025 decided, and RG expected a server
  zip (#598). Rule: the kickoff names each inherited technical choice in one line (`docs/plan.md`).
- **Caught by a second reader, not the author.** The review bot was blind at first and its "No issues found" meant
  nothing until canary-tested (#55: 3 of 3 planted bugs). Since then most permission bugs were found by the Claude
  review or an independent one (habit 7).
- **Assuming instead of looking it up.** #627 proposed a new story for comment replies while #266 already existed;
  #675 assumed `.claude/settings.json` installs plugins in cloud threads, which the Claude Code docs say it doesn't
  (#681). Rule, to be placed by the Sprint 16 rule audit (#705): search open issues before proposing a story, and read
  a tool's current docs before building on how it behaves.
- **Existing tests left behind.** #688 and #619 changed behaviour that older E2E specs asserted, and the PRs went
  red on CI. `AGENTS.md` asks only for the specs a story edits; spike #766 decides on a check.
- **A rule that waits for someone to notice.** The flake-once rule (#778) was in the skill, but three tests flaked in seven
  green runs of Sprint 18 and nobody filed them: a warning on a green run isn't read. Check: the review script lists
  every flaky test by name (#841). It worked in Sprint 21: one flake nobody had filed (#971).
  Again in Sprint 22 (#1003), so CI will comment on the PR itself (#1004).
- **Tests that arrive flaky.** Three of Sprint 19's five flaky tests were written that sprint: one compared two clocks as if
  they were one (#899), one listened for the file picker too late (#889). CI's retry kept both
  runs green, and #899 reached `main`. Check: CI runs each new or changed E2E test ten times (#914).
- **A change that breaks what reads it.** The repeat job (#914) made the sprint counts drop every CI run that included it,
  and the smaller number looked plausible. Check: the counts script stops on a test job it doesn't know.
