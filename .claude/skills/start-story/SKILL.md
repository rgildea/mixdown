---
name: start-story
description: Start and build one story from the project's tracker on its own branch and draft PR, after checking it is really ready. Use when asked to pick up the next story, start an issue, or build a ready item.
---

# Start a story

One session, one story, one branch, one PR. The method is here; the project's names live in its repo.

## 0. Read the project's specifics first
Read the repo's agent file (AGENTS.md, CLAUDE.md or similar) and the docs it links. Find, and use exactly as written:
- who the lead is (makes architecture calls, approves designs, merges);
- how the next story is chosen (for example the order of a sprint epic's sub-issues, with a query to run);
- the labels for ready, needs-design, needs-adr, later, watching, and any shape labels;
- the branch pattern, the verify commands, where story notes go and their format.
If something you need isn't written down, ask the lead once, then propose a one-line addition to the doc the agent file points to. The project's docs win over this skill wherever they differ.

## 1. Pick the story
- Take the story the project's order gives you; never pick one yourself. A bug, or the lead asking directly, is enough without the order.
- If nothing is ready, say so and wait for the lead.
- If a story above yours looks finished with its design or decision but still carries a gate label, ask the lead before taking the lower one: the label may be stale.
- One story in flight per thread: don't start another until this one's PR merges.

## 2. Check it is really ready
Stop and tell the lead, instead of starting, when any of these fail:
- It carries the ready label (added only on the lead's yes).
- It has a What, Out of scope and a Done when list, and each box can be checked by a test or on production.
- No open needs-adr or blocked label; its decision records are accepted and its spikes closed, except a small record its own PR holds (written as the first commit, see step 4).
- If it adds a new page or shifts a layout (the project's docs say which counts): a mockup is linked and the lead approved it in writing, and no needs-design label. A design-system component on its own is not a mockup. Other visible changes are built straight away and reviewed on the preview.
- Inherited choices: if it builds on a technical choice an older decision record made, say that choice in one line at the top of the PR, so the lead can re-check it before review.

## 3. Branch and draft PR
- Create the story branch with the project's pattern, push it at once, and do all work there. Never work on a tool-generated branch. If the push is refused, stop and say why.
- Before opening the PR, check the project's limit on open PRs, if it has one. At the limit, keep committing on the pushed branch, tell the lead which PRs hold the slots, and open it when one closes.
- Open the PR as a draft early. Its body closes only this story's issue with a closing keyword; any other issue number gets "Refs" or "Part of", never next to a closing word (even "doesn't close #N" closes it).

## 4. Build in small steps
- List the files you will create or change before you start.
- Then one change at a time: make it, show the diff, run it, run the project's pre-commit checks, commit.
- A choice that would take over ~30 minutes: take the common default and say why in one line.
- Stay inside the story. Anything else becomes a parked ("later") issue, not code.
- A change to the data model, security rules, or another area the project reserves for the lead stops for a decision record proposal.
- A story whose own PR holds a small decision record (the project's docs say when): the record is the first commit, and the lead accepts it before any build commit.
- If the build has to depart from the approved mockup, stop and ask.
- When the lead asks to change how a rule behaves, say the new rule back in one sentence and get a yes before building it.
- Keep the docs true in the same PR when the change alters what they describe.

## 5. Verify, then say what you did not verify
- Run the project's full local checks and build. If the end-to-end suite is long, leave the whole of it to CI.
- Before the PR goes ready, run the existing end-to-end specs that cover the UI or flow you changed, not only the ones you edited. Search the specs for the labels, routes and components you touched. A spec that fails because the behaviour changed on purpose is updated in the same PR.
- Try the obvious user path yourself before calling it done.
- Screenshots show each state a value moves through (before, during, after), not one moment.
- List every check CI can't do (a real phone, a real email client, a hosted dashboard) as the lead's to do, plainly.

## 6. Write a story note only if something surprised
If something broke or surprised (an unplanned bug, a flaky test, a missed rule), add the project's story note in the same PR. A clean story writes none: the merged PR is its record. No private names or details: initials only.

Then hand over to the pr-watch skill.

## In Mixdown
- **Lead:** Ryan. `ready` is added only on his yes; a bug, or Ryan asking for the story directly, is enough without it.
- **Next story:** the first open `ready` sub-issue of the sprint epic that isn't `watching` and carries no gate label (command: `docs/plan.md`,
  kickoff step 4).
- **Branch:** `s<sprint>/<issue>-<slug>` (e.g. `s4/169-invite-approver`), pushed before the first commit.
- **Labels:** out of scope becomes a `later` issue; search open issues first so it isn't a duplicate. Shape labels
  (`ryan:*`, `radius:*`, `unplanned`, `type:spike`) to add when you file or build a story: `docs/plan.md` (How work is
  tracked).
- **Design gate:** only a new page, or a layout shift (a page's columns, panes or main-block order change), needs
  `needs-design` and a mockup Ryan approved in an issue comment (`docs/plan.md`, Definition of Ready). Mockups for a
  `needs-design` story are fine before it's `ready`. Anything else visible (a new dialog, card, control or copy) built
  from existing design-system components inside an existing page is built straight away; Ryan reviews it on the
  Vercel preview. A new list or card still checks what the page already shows.
- **Docs to keep true:** a new area, `window` event or cross-area flow, or a renamed concept updates
  `docs/architecture.md`. Database docs: `supabase/AGENTS.md`.
- **Verify:** the commands in the root `AGENTS.md`. The specs a change touches: `grep -l "<label or route>" apps/web/e2e/*.spec.ts`, then
  `npm run test:e2e -- e2e/<file>.spec.ts ...`; if they'd take more than a few minutes together, run the closest ones
  and say which you left to CI. Vercel previews are behind Deployment Protection (login
  required); production isn't. Test anything "opened on another device" on production or while logged into Vercel.
