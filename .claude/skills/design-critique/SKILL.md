---
name: design-critique
description: Structured design feedback on a Mixdown page, flow or mockup: usability, hierarchy, consistency with the Control room design system. Trigger with "review this design", "critique this mockup", "what do you think of this screen?", or when asked for a design review of the app.
argument-hint: "<page, route, flow or mockup>"
---

<!-- Adapted from anthropics/knowledge-work-plugins design/skills/design-critique (Apache-2.0, see
../knowledge-work-plugins.LICENSE). Changed: Mixdown context, browser instead of Figma, no connectors, no emojis. -->

# /design-critique

Critique: $ARGUMENTS

Open the page in the browser on the local stack (`docs/development.md`), or read the mockup. Look at
the whole page, not one part, in dark and light, and on a phone width. Judge it against `docs/design-system.md` and
`apps/web/AGENTS.md` (UI). If the stage or the user (studio or client) isn't clear, ask.

## Framework

1. **First impression (2 seconds):** what draws the eye first, and should it? Is the purpose clear?
2. **Usability:** can the studio or client finish the task? Unneeded steps? Are controls obvious?
3. **Visual hierarchy:** reading order; the audio is the largest, highest-contrast thing on a track page; one amber
   `primary` action per view.
4. **Consistency:** semantic tokens only (no raw shades or hex), our own components from `src/components/ui/`,
   lines not shadows, timecodes, links and file names in mono, the words track and version (ADR 0024). Does the page
   repeat what it already shows elsewhere?
5. **Layout:** the page sizes and two-pane split (*Shape, space and size*), and where each control goes by how often
   it's used (*What's always visible*), both in `docs/design-system.md`.
6. **Accessibility:** contrast, touch targets, readability. For a full audit, use `/accessibility-review`.

## Feedback

- Specific: "The Share button competes with Upload" rather than "the layout is busy".
- Say why: tie it to the design system, the user's task or a past miss.
- Give each finding a one-line recommendation. Mockups are a later step, only for the findings Ryan picks; then
  show only variants that differ materially, side by side on the same screen, naming what differs and
  recommending one.
- Say what works.

## Output

```markdown
## Design critique: [page or flow]

### Overall
[1-2 sentences: what works, the biggest opportunity]

### Usability
| Finding | Severity | Fix |
|---------|----------|-----|
| [issue] | High / Medium / Low | [fix] |

### Hierarchy
- **Eye goes first to:** [element], [right or not]
- **Reading flow:** [how the eye moves]

### Consistency with the design system
| Element | Issue | Fix |
|---------|-------|-----|

### What works
- [observation]

### Priorities
1. **[change]**: why and how
```

A new page or a layout shift still needs an approved mockup before it's built (`docs/plan.md`, Definition of Ready);
other changes are built and reviewed on the Vercel preview.
