---
name: ux-copy
description: Write or review Mixdown UI copy: buttons, error messages, empty states, confirmations, emails. Trigger with "write copy for", "what should this button say?", "review this error message", or when naming an action, wording a confirmation dialog or filling an empty state.
argument-hint: "<screen, flow or copy to review>"
---

<!-- Adapted from anthropics/knowledge-work-plugins design/skills/ux-copy (Apache-2.0, see
../knowledge-work-plugins.LICENSE). Changed: Mixdown context, one recommendation by default, no connectors. -->

# /ux-copy

Write or review copy for: $ARGUMENTS

Read the screen first (code or the running app) so the copy fits its layout. Know who reads it: the studio (an
audio engineer) or the client (an artist, often on a phone, with no account). Follow *Voice* in
`docs/design-system.md`: direct, warm, technical when it helps; sentence case; name the thing ("Approve v3"); no
exclamation marks, no "successfully", no "please".

## Principles

1. **Clear:** say exactly what happens. No jargon the client wouldn't use.
2. **Concise:** the fewest words that carry the meaning.
3. **Consistent:** the screens say **track** and **version** (ADR 0024); reuse the words other screens use.
4. **Useful:** every word helps the reader act.
5. **Human:** a helpful person, not a system.

## Patterns

- **Buttons:** start with a verb and name the outcome ("Send review", not "Submit").
- **Errors:** what happened, why, how to fix it ("This link has closed. Ask the studio to reopen it.").
- **Empty states:** what this is, why it's empty, how to start.
- **Confirmations:** name the action and its consequence ("Delete version 3? This can't be undone."), and label
  buttons with the action ("Delete version" / "Keep it"), not "OK" / "Cancel".
- **Loading and progress:** say what's happening and roughly how long.
- **Tooltips:** short, never stating the obvious.

## Output

```markdown
## UI copy: [screen or element]

### Recommended
**[element]:** [copy]

### Why
[reader, task, consistency with other screens]
```

Give one recommendation. Add alternatives only when asked, or when two differ materially in tone or meaning, with a
line on when each fits. No client names or details of unreleased music in examples (the repo is public).
