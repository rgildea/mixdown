---
name: spike-to-decision
description: Answer an open product or technical question with a spike that changes no app code and ends in a decision - questions with recommendations, usually a decision record (ADR) for the lead to accept. Use for spikes, ADR drafts and ADR amendments.
---

# Spike to decision

When a story depends on an open question, a spike answers it first. The method is here; read the project's specifics (ADR folder, template, numbering, changelog format, spike label, who decides) from its agent file and the docs it links. The project's docs win where they differ.

## Rules for the spike
- It changes no app code. Prototypes and probes live outside the app or are thrown away.
- Probe before recommending: run the thing, measure it, try it on the real device. Don't trust memory. Where heavy work should run (browser, server, a service) is measured, never assumed either way.
- Say what you did not check.
- Answer the question the lead asked. A "why" gets the reason, not options or mockups.

## What the write-up looks like
Reading a spike is the lead's heavy work, so make it short:
1. The questions, each with one recommendation and one line on why.
2. Options only where they are materially different. No filler option drawn to lose; one option plus "why not the others" in a line is fine.
3. Evidence below, cut to what changes a decision.

## Decision records (ADRs)
- Open with the value and the cost: what the decision buys today, what it costs guarantees you already have, and every recurring cost in money. If there is no value yet, stop there and say so.
- Then Context, Decision, Consequences, per the project's template. Status starts Proposed; only the lead accepts it.
- Amending an accepted record: update its body to the current truth and add a changelog row (date, change, why, PR). A decision that changes completely gets a new record that supersedes the old one.
- A rule a later story will change lives in one helper from the start, not repeated in comments.

## Ask once, and ready what it unblocks
- Put every open question to the lead in one decision, with your recommendation, not one at a time.
- The same ask also asks whether to mark ready the stories this decision unblocks, and you swap their labels on the answer.
- After acceptance, file the stories the decision implies, in the project's tracker, with the shape labels the project uses.
- The PR that holds the spike says "Refs" for issues it doesn't finish.
