---
name: sprint-kickoff
description: Open a sprint - one goal, decision records reviewed, the epic broken into right-sized stories, every design gate planned, the Definition of Ready checked, and a cut line drawn by the lead's heavy work. Use at the start of a sprint, after the review.
---

# Sprint kickoff

Input: the milestone (its epic plus what the review pulled in). Output: one goal and an ordered list of ready stories. Read the project's specifics (tracker, how story order is held, labels, Definition of Ready, where the current goal is written) from its agent file and the docs it links. The project's docs win where they differ. The kickoff doesn't reopen the parked list: a new idea becomes a parked issue for the next review.

Propose the whole kickoff to the lead as one write-up with recommendations, and apply it only after they agree.

0. **One goal**, in one sentence. Write it in the epic and wherever every agent session reads the current goal.
1. **Decision records.** Every needs-adr story the sprint depends on gets its spike in the sprint, ahead of it, or waits; a small decision the story's own PR can hold goes there instead (the project's docs say when). Re-read the accepted records the sprint touches; if the work changes one, amend it now (body plus changelog row).
2. **Stories.** One issue per story, one PR the lead can review in one sitting; split anything bigger. A spike comes first wherever a question is open. Set the shape labels.
   - **Design gate.** Only a new page or a layout shift needs a mockup (the project's docs define both); other visible changes are built straight away and reviewed on the preview. List every gated issue in the milestone, including pulled-in ones. If there are any, the sprint starts with one mockup pass for all of them, and the goal doesn't promise that nothing visible changes. A mockup shows the change on the real screen, in context: the whole page, not the new part alone, in dark and light, at the lead's real width. Variants go side by side on the same screen, name what differs, and recommend one; only materially different options.
3. **Definition of Ready.** The write-up lists each story as **Ready** (passes every point below, read from its body as well as its labels) or **Not ready** (the point it fails and what would fix it). The lead's yes readies only the Ready list; a Not ready story is fixed and checked again, or it waits. A story never carries the ready label beside a gate label. A story is ready only when:
   - What, Out of scope and Done when are filled in, and every box can be checked by a test or on production;
   - its decision records are accepted (except a small one its own PR holds), its spikes closed, no gate labels left;
   - if it adds a new page or shifts a layout, an approved mockup is linked;
   - **every lock has its unlock**: anything that holds a user back (a lock, a gate, a pending state) has the step that releases it in the same sprint, or the goal says it doesn't;
   - **ready with the approval**: the ask that approves a design or a record also asks to ready the stories it covers;
   - **inherited choices are named**: a story built on an older record's technical choice says that choice in one line, so the lead re-checks it now, not in review.
4. **Cut line and order.** Only a few heavy items for the lead (spikes, decision records, design reviews) per sprint; anything past them waits or becomes a stretch. Order by dependency and hold the order in one place the agents read (for example the epic's sub-issues). Name the heavy items in the epic.
5. **The queue.** Run `node .claude/skills/sprint-kickoff/sprint-queue.mts "<milestone>"` and put its output in the write-up: the epic's sub-issues in order, each open story flagged where it falls short of step 3 (no type, priority or shape label, a gate label, ready beside a gate label, a missing or empty What, Out of scope or Done when, an empty Done when box, not ready; bugs and spikes skip the body checks), the next story an agent would take, the heavy items still open, and any milestone issue missing from the order. Run it again after the lead readies the stories: the kickoff is done when the first story is the next one, no ready story is flagged, and nothing is left out of the order by mistake.
