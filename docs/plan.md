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
5. **Real deadline, real user.** One actual client project runs through it by week 4.
6. **Fresh start.** The old `mixdown-*` repos get one hour of review for lessons
   (tracked as an issue), then are left alone.
7. **If a week slips, cut scope, not the timeline.** If a session runs >1 h over, stop and cut.

## Six weeks (~8–10 h/week)
| Week | Milestone due | Goal | Done when |
|---|---|---|---|
| 1 | Sun Nov 29 | Foundation | A live site where I can log in, upload a mix, and play it |
| 2 | Sun Dec 6 | Core loop | Shareable client link (no account), waveform, timestamped comments |
| 3 | Sun Dec 13 | Real workflow | Multiple versions per song, resolve comments, email alerts |
| 4 | Sun Dec 20 | First real client | Prod environment + paid plans first; one real project runs through it. Fix only what hurts |
| 5 | Sun Jan 3 | AI feature | Client voice memos/notes → timestamped task list |
| 6 | Sun Jan 10 | Make it hireable | README w/ architecture, tests + CI, write-up, resume/LinkedIn links |

Week 1 gets a few extra days because it starts mid-week (Thu Nov 19). Thanksgiving falls in
Week 1 and the holidays fall around Weeks 4–5, so week 5 is pushed back a week.
If you know in advance a week will be lost, move the date now, not later.

## How work is tracked
- **Milestones** = weeks. **Issues** = one session-sized task (≈1–3 h) with a
  "Done when" checklist. Issue template: *What / Out of scope / Done when*.
- **Labels:** `type:feature`, `type:bug`, `type:chore`, `type:docs`, `later`, `needs-adr`, `blocked`, `epic`,
  `ready` (passed the Definition of Ready at kickoff; only Ryan adds it).
- **Later list:** [`label:later`](../../../issues?q=is%3Aopen+label%3Alater), with no milestone.
  Triaged at every weekly review (step 4 below), never at kickoff.
- Branch per issue (`w1/2-magic-link-auth`), PR body says `Closes #N`, Vercel preview per PR.

## Weekly rhythm
Two meetings, kept separate: the **review** closes a week and decides *what* comes next (including Later triage);
the **kickoff** opens a week and decides *how* (ADRs, stories, ready). Kickoff doesn't reopen the Later list: an idea
that comes up there becomes a `later` issue and waits for the next review.

## Weekly review (Sunday, 15–20 min, appended to NOTES.md as the week's check-in)
1. What did I ship? (link)
2. What did I cut or move to Later?
3. What slowed me down?
4. **Later triage.** Review every open `later` issue before choosing next week's goal:
   - Close what no longer matters, and merge duplicates.
   - Rank the rest: a short ordered list of the top ~5 in the check-in, with one line on why each matters now.
   - Consider the top of the list for next week's plan. Pull in at most one (give it the next milestone and drop
     the `later` label); the rest stay ranked for next Sunday.
   - Anything the next milestone's goal depends on moves up, whatever its age.
5. What's next week's one goal? (Usually the next milestone's epic, plus any item pulled in at step 4.)

## Weekly kickoff (start of the week, before any story work, ~30 min)
Input: the goal and pull-ins chosen at the review. Output: an ordered list of `ready` stories in the milestone.
1. **ADR review.** For the week's epic and pull-ins:
   - Every `needs-adr` issue they depend on gets an ADR drafted (status Proposed) and decided by Ryan, or its
     stories wait for a later week.
   - Re-read the accepted ADRs they touch. If the week's work changes one, amend it now (body + changelog row).
2. **Break the epic into stories.** One issue per session-sized story (≈1–3 h), from the Feature / task template,
   in the week's milestone, linked from the epic's checklist. A spike comes first wherever a product or technical
   question is still open. Bigger than ~3 h: split it.
3. **Review the stories and mark them ready.** Ryan reads each one and adds `ready` when it meets the
   Definition of Ready:
   - *What*, *Out of scope* and *Done when* are filled in, and every *Done when* box can be checked by a test or
     on production.
   - Its ADRs are accepted and its spikes are closed; no `needs-adr` or `blocked` label.
   - UX that matters is decided (or the story says "propose first").
   - It fits one session (≈1–3 h).
4. **Order them** (dependencies first) in the epic's checklist. AI sessions take the first `ready` story in order.
