---
name: accessibility-review
description: Run a WCAG 2.2 AA accessibility audit on a Mixdown page or flow. Trigger with "audit accessibility", "check a11y", "is this accessible?", or when reviewing a page for color contrast, keyboard navigation, touch target size, or screen reader behavior.
argument-hint: "<page, route or flow to audit>"
---

<!-- Adapted from anthropics/knowledge-work-plugins design/skills/accessibility-review (Apache-2.0, see
../knowledge-work-plugins.LICENSE). Changed: WCAG 2.2 AA criteria, Mixdown context, no connectors, no emojis. -->

# /accessibility-review

Audit a page or flow of the running app for WCAG 2.2 AA: $ARGUMENTS

Open the page in the browser on the local stack (`docs/development.md`); production only to look, never to change
data. Check it in dark and light (the header's theme switch). `docs/design-system.md` already sets token contrast,
the global focus ring and each component's ARIA pattern: audit what the page does with them, and report a component
that breaks its own spec.

## WCAG 2.2 AA quick reference

### Perceivable
- **1.1.1** Non-text content has a text alternative (icon buttons, the waveform)
- **1.3.1** Structure conveyed semantically (headings, lists, tables, landmarks)
- **1.4.3** Text contrast >= 4.5:1 (>= 3:1 for large text)
- **1.4.10** Reflow: usable at 320 CSS px wide and at 400% zoom without scrolling both ways
- **1.4.11** Non-text contrast >= 3:1 (controls, focus ring, playhead)

### Operable
- **2.1.1** Everything works from the keyboard, including play, pause and seeking the waveform
- **2.1.2** No keyboard trap (popovers, menus, dialogs)
- **2.4.3** Logical focus order
- **2.4.7** Visible focus indicator
- **2.4.11** Focus not hidden behind sticky headers or the player
- **2.5.7** Anything done by dragging also works with single taps or clicks: reordering tracks (#261), picking a
  stretch of the waveform for a range comment (#139)
- **2.5.8** Touch target >= 24x24 CSS px (44x44 is AAA, 2.5.5; the `lg` button is 44 px tall)

### Understandable
- **3.2.1** Nothing changes unexpectedly on focus
- **3.3.1** Errors identified and described in text
- **3.3.2** Inputs have labels or instructions
- **3.3.8** Signing in needs no memory test or puzzle: magic links pass; a password field (the review link's, ADR
  0028) must allow paste and password-manager autofill (`autocomplete`, no blocked paste)

### Robust
- **4.1.2** Name, role and value for every control (custom player controls especially)
- **4.1.3** Status messages announced without moving focus (upload progress, saved states)

## Testing approach

1. Keyboard only: Tab through the whole flow, then use each control.
2. VoiceOver on macOS and iPhone (Safari) for names, roles and announcements.
3. Contrast of any color not taken from a token.
4. Zoom to 200% and 400%, and a 320 px wide window.

Say what you could not check (a real screen reader, an iPhone). Those go to Ryan as `ryan:checks`.

## Output

```markdown
## Accessibility audit: [page or flow]
**Standard:** WCAG 2.2 AA | **Date:** [date] | **Themes:** dark, light

### Summary
**Issues:** [n] | **Critical:** [n] | **Major:** [n] | **Minor:** [n]

### Findings
| # | Issue | Criterion | Severity | Fix |
|---|-------|-----------|----------|-----|
| 1 | [issue] | [2.1.1 Keyboard] | Critical / Major / Minor | [fix] |

### Keyboard
| Element | Tab order | Enter/Space | Escape | Arrows |
|---------|-----------|-------------|--------|--------|

### Screen reader
| Element | Announced as | Problem |
|---------|--------------|---------|

### Not checked
- [what and why]

### Priority fixes
1. **[fix]**: who it blocks and from what
```

Critical blocks a task for keyboard or screen reader users; Major makes it much harder; Minor is friction.
