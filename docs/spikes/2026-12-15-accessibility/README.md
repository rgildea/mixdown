# Accessibility audit of the whole site (#677)

## Accessibility audit: the whole site, studio and client
**Standard:** WCAG 2.2 AA | **Date:** 2026-12-15 | **Themes:** dark, light | **Widths:** desktop 1280, phone 390 (iPhone 13), reflow 320

Run before the UI and UX review (#627) so its findings feed that review. Every page in #627's Scope that the local
stack can show was covered (list under "How it was checked"); what needs a person is under "Not checked".

### Summary
**Issues:** 14 | **Critical:** 0 | **Major:** 5 | **Minor:** 9

Nothing blocks a keyboard or screen reader user from finishing a task: the player, menus, dialogs, version picker,
verdicts, track reorder and range comments all work from the keyboard and have names and roles. The Major ones make
tasks much harder: reordering needs a drag or the keyboard, the project's actions are cut off at 400% zoom, focus
drops to the top of the page after comment actions, a posted comment is never announced, and one file picker shows no
focus.

## Needs a design call (for #627)

Fixing these changes what a user sees. Each is also listed in a comment on #627.

| # | Issue | Criterion | Severity | Recommendation |
|---|-------|-----------|----------|----------------|
| D1 | Reordering tracks (studio sheet) and versions (Manage versions) needs a drag or the keyboard; a pointer user who can't drag has no way. | 2.5.7 Dragging Movements | Major | Add "Move up" and "Move down" to the track's ⋯ menu and to each Manage versions row. |
| D2 | At 320 px wide (400% zoom) the project header's button row (Share, Release files, Add track, ⋯) doesn't wrap: ⋯ (Edit details, Archive, Delete) sits off-screen and the page scrolls sideways. | 1.4.10 Reflow | Major | Let the row wrap, so ⋯ drops to a second line on the narrowest screens. |
| D3 | Text in the `faint` token is 3.1 to 4.0:1, under the 4.5:1 text needs: table column headers (Projects, track sheets, approval record), meter scale numbers, the Terms line under Sign in and Listen (with its link), help page section labels and units, "Not downloaded yet", "guest", "Mixdown beta", placeholders such as "Comment at the playhead…". | 1.4.3 Contrast (Minimum) | Minor | Text anyone needs to read uses `subtle` (4.5:1 on every surface); `faint` is for decoration only, and the design system says so. |
| D4 | Text field borders (`line-strong`) are 1.5:1 (dark) and 1.7:1 (light) against their surface, so a field's edge is hard to find. | 1.4.11 Non-text Contrast | Minor | Fields use `line-active` (3.0:1 dark, 3.5:1 light) for their border at rest. |
| D5 | The waveform's not-yet-played bars (`waveform-rest`, 2.1:1 dark, 1.9:1 light on the well) and resolved comment pins (`marker-resolved`, 2.5:1 and 2.8:1) are under 3:1. | 1.4.11 Non-text Contrast | Minor | Raise both tokens to 3:1 on the well and on `surface`. |
| D6 | On the client's track sheet after a review, "Withdraw mine" is 16 px tall and 15 px from the track title link above it. | 2.5.8 Target Size (Minimum) | Minor | Give it a 24 px tall target, or more room between the two lines. |
| D7 | A/B flips on the single key B anywhere on the page, with no way to turn it off; speech input users can trigger it by accident. | 2.1.4 Character Key Shortcuts | Minor | B works only while focus is inside the player card (2.1.4's "active only on focus"). |

## Code only (filed as bugs)

No visible change. Each is a `type:bug` issue with the `accessibility` label.

| # | Issue | Criterion | Severity | Fix | Bug |
|---|-------|-----------|----------|-----|-----|
| C1 | Seven pages are titled just "Mixdown": Sign in, home, Projects, Archived, New project, the project page, Add track. Release files and Approval record don't name the project. | 2.4.2 Page Titled | Minor | Give each page a title that says what it is ("Paper Lanterns · Mixdown", "New project · Mixdown"). | #686 |
| C2 | Comment actions drop focus to the top of the page: Escape or Cancel on the delete confirm, after Delete, after Resolve. The confirm's Delete button doesn't carry its question ("Delete this comment for everyone?"). | 2.4.3 Focus Order, 1.3.1 Info and Relationships | Major | Cancel returns focus to Delete; after Delete focus goes to the next comment (or the list); after Resolve to Undo; the confirm button is described by its question. | #687 |
| C3 | Posting a comment isn't announced: the new comment appears in the list and the composer clears, but nothing is spoken. | 4.1.3 Status Messages | Major | A visually hidden status line, "Comment posted at 0:12". | #688 |
| C4 | Release files' Extra files drop zone: "choose files" takes focus but shows no focus ring (Add track's file field does). | 2.4.7 Focus Visible | Major | The drop zone shows the focus ring while its file input has keyboard focus. | #689 |
| C5 | Review link password field: `autoComplete="off"`, and the field is disabled while checking, so after a wrong password focus drops to the top of the page (the error is announced). | 3.3.8 Accessible Authentication (Minimum), 2.4.3 Focus Order | Minor | `autoComplete="current-password"`; keep the field focusable while checking and put focus back in it on an error. | #690 |
| C6 | Sign in: after "Send magic link" the form is replaced by the confirmation and focus drops to the top of the page; the confirmation mounts with its live region, which screen readers may skip. | 2.4.3 Focus Order, 4.1.3 Status Messages | Minor | Move focus to the confirmation (or keep one live region mounted and fill it). | #691 |
| C7 | The app's emails (`email-templates.ts`) and the Supabase magic link and invite templates don't declare a language. | 3.1.1 Language of Page | Minor | `<html lang="en">` in every email (the Supabase templates are pasted into the hosted dashboards too). | #692 |

## Keyboard
| Element | Tab order | Enter/Space | Escape | Arrows |
|---------|-----------|-------------|--------|--------|
| Site header (Mixdown, Theme, Profile, Sign out) | First on every page, no skip link (landmarks pass 2.4.1) | Theme opens its menu | Closes, focus back on Theme | Move through Dark, Light, System |
| Project header (Share, Release files, Add track, ⋯) | After the title, as seen | Share opens its dialog, ⋯ its menu | Closes, focus back on the trigger | ⋯ menu: through its items |
| Share and every ⋯-menu dialog (Edit details, Record client review, Archive, Delete) | Focus lands on the first field or Cancel; Tab stays in the dialog | Acts | Closes, focus back on the trigger | n/a |
| Version picker | In the player header | Opens the list | Closes, focus back on the picker | Move the active option |
| Seek (the waveform well) | After Stats | Play/pause | n/a | 5 s steps, Page Up/Down 30 s, Home/End |
| Transport (Previous, Play, Next, Mute, Volume) | After Seek | Acts | n/a | Volume: steps |
| Comment composer | After Volume | Ctrl/Cmd+Enter posts | Cancels the draft | n/a |
| "+ End at" (range comments) | In the composer when a point draft is open | Makes the draft a range ending at the playhead | n/a | n/a |
| Track reorder handle | Before each row's title | Space lifts and drops | Cancels the move | Move the row, announced ("Low Tide: 02 of 03") |
| Track ⋯ menu | Last in each row | Opens | Closes, focus back on ⋯ | Through Upload, Rename, Delete |
| Comment Edit, Resolve, Delete | In the comment | Acts; Delete asks first and focuses the confirm | Cancel: focus lost (C2) | n/a |
| Client verdicts (Approve, Request changes, Approve all) | In each sheet row, then Note and Submit review | Toggles (aria-pressed) | n/a | n/a |
| Release files: Extra files "choose files" | After the form above it | Opens the file picker | n/a | n/a; no focus ring (C4) |

## Screen reader
From the accessibility tree and the code, not heard with VoiceOver (see Not checked).

| Element | Announced as | Problem |
|---------|--------------|---------|
| Waveform well | Slider "Seek", value "0:10 of 1:00" | None |
| Play button | "Play v1, low_tide_mix1" | None |
| Share button | "Share, link on" when a link is live | None |
| Reorder handle | "Move Low Tide", drag handle, with the instructions as description | None |
| Verdict buttons | Toggle buttons in a group "Your review of Paper Lanterns" | None |
| Live meter | Hidden (aria-hidden); its numbers are in Stats | None |
| Delete comment confirm | "Delete, button" | The question isn't heard (C2) |
| Posted comment | Nothing | Not announced (C3) |
| Sign-in confirmation | role=status, mounted with its text | May not be read (C6) |
| Upload progress | Named progress bars ("Upload progress of Low Tide") | Whether updates are read: not checked |

### Not checked
For `ryan:checks` (a person, a Mac or an iPhone):
- VoiceOver on macOS Safari and on iPhone Safari: every page, names and announcements (the issue asked for it; a cloud
  session can't run VoiceOver). Most useful on the project page, the client review page and the Share dialog.
- A real password manager filling the review link password (C5's fix), and iOS's paste into that field.
- The emails in real mail clients, light and dark (only their markup was read).

Not reached on the local stack this time (worth a look in the VoiceOver pass): a link past its closing date (the revoked
page was checked), Download all's zip, unsubscribe with a real token, upload-in-progress announcements, loading and
error states, the album playing on (gapless), 1.4.12 text spacing, and 200% zoom at desktop width (320 px reflow covers
400%).

### Priority fixes
1. **C2 and C3, comment focus and announcements**: keyboard and screen reader users lose their place, or never hear
   that a comment went, on the page they use most.
2. **D1, a click way to reorder**: pointer users who can't drag can't set the running order at all.
3. **D2, wrap the project header at 320 px**: at high zoom, Edit details, Archive and Delete are off-screen.

## How it was checked
- Local stack (`npm run db:start`, `npm run dev`), seeded by driving the real app: a three-track album with a v2, a
  single, a password-protected single, a client comment, a submitted review, a free release, and a revoked link.
- axe-core (latest, tags wcag2a/aa, wcag21aa, wcag22aa, best-practice) on 21 pages, each in dark and light, at 1280 and
  iPhone 13 width: Sign in, home, review link landing (new, password, already in, revoked), Terms, help, Projects,
  Archived, New project, project page (album and single), Add track, Release files (before and after release),
  Approval record (studio and client), Profile, client review page (before and after release, with its Files card),
  unsubscribe (bad token), not found. Then every open dialog and the version list on their own.
- A 320 px window on each page for reflow.
- Tab through 13 pages at both widths, recording each stop's name, focus ring, size and whether anything covers it
  (2.4.11: nothing did); every menu and dialog opened and closed by keyboard; Seek, version picker, reorder, comment
  post, edit, resolve and delete, sign-in and password errors by keyboard.
- Token contrast computed from `globals.css` for lines, the focus ring, waveform and markers. The focus ring passes
  (10.5:1 dark, 3.6:1 light).
- The scripts and screenshots are in the project files (`677-accessibility/`), not in the repo.

### Automated checks in CI
axe found 2 of the 14 (D3 contrast, D6 target size); the reflow check found D2, and the other 11 needed a keyboard walk or reading the code.
A `later` issue for an axe pass inside a few existing E2E specs would catch contrast regressions cheaply; not filed
until RG says it's worth it.
