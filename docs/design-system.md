# Design system: Control room

Mixdown should feel like a good control room: calm, warm and studio-grade, so the music is what you
notice. Warm graphite surfaces, one amber backlight, and nothing else asking for attention. This page
is the rulebook for people, AI tools and design imports (Claude Design, `/design-sync`).

The source of truth for the look is the "Mixdown" design system in Claude Design. This page and
`apps/web/src/app/globals.css` are its implementation in the app. When they disagree, update the code
to the design system (or change the design system first), not the other way round.

**Rule:** pages use the semantic tokens below and the components in `src/components/ui/`, never raw
palette shades (`zinc-500`, `amber-400`…), hex values or one-off button styles. A new style need
usually means a new token or a component prop, added here too.

## Principles

1. **The audio is the content.** The waveform is the largest, highest-contrast thing on a song page.
   Chrome around it stays quiet: no decoration, no illustrations, no gradients.
2. **One amber.** `primary` is the meter backlight. It marks the one primary action in a view, the
   playhead and the comment being written. If amber is everywhere, it means nothing.
3. **Time is the shared language.** Engineers and clients talk in timecodes. Timecodes, versions,
   share links and file names are set in mono.
4. **Lines, not depth.** Surfaces separate with 1px `line` borders. The only shadow is
   `shadow-popover`, for menus that float above the page.
5. **Dark first, light equal.** Dark is the default for everyone, whatever their device (#242); light is the same
   system in daylight, for clients reviewing at an office, one pick away in every header. Both themes pass the same
   contrast checks.

## Voice

Direct, warm, technical when it helps. Sentence case everywhere. Name the thing: "Approve v3", "Comment
at 01:42", "Shared by R.G.". No exclamation marks, no "successfully", no "please". Errors say what
happened, then what to do ("That's a project file. Bounce a WAV or MP3.").

## Tokens (`apps/web/src/app/globals.css`)

Colours are CSS variables on `:root` (dark) and redefined for light under `:root[data-theme="light"]` and, inside
`@media (prefers-color-scheme: light)`, `:root[data-theme="system"]` (two copies of one block; a unit test keeps them the
same). The root layout sets `data-theme` from the `mixdown-theme` cookie (Dark without one), so the server renders the
picked theme with no flash. **Theme switch** (`theme-switch.tsx`, #242 A): a 32 px button with a half-filled circle at the
end of every header's first line (the studio's, the client's, Terms), opening a menu: "Theme", then Dark, Light, System
("Follows your device"), the current one checked on `accent-surface`. A pick applies at once and writes the cookie: it
follows the browser, not the person, and nothing is stored in the database. What CSS can't follow (the waveform's canvas)
repaints through `onThemeChange` (`theme-events.ts`). E2E tests pick a theme with the cookie; `colorScheme` only matters
under System. `@theme inline` exposes them to Tailwind v4, so each is a utility (`bg-surface`,
`text-subtle`, `border-line`, `ring-line-strong`…). A theme only ever redefines values; components never
check the theme.

### Colour

| Token | Dark | Light | Use |
| --- | --- | --- | --- |
| `background` | `#141311` | `#f6f3ee` | Page background |
| `surface` | `#1b1a17` | `#ffffff` | Cards, the player, inputs, secondary buttons |
| `surface-raised` | `#24221e` | `#ffffff` | Hover rows and buttons, menus, the file picker button |
| `surface-sunken` | `#0f0e0c` | `#ede9e2` | The waveform well, read-only fields (share link) |
| `foreground` | `#ece7de` | `#1a1815` | Body text, headings |
| `muted` | `#b5aea3` | `#4f4a43` | Paragraphs under a heading, progress text, link buttons |
| `subtle` | `#9a9388` | `#655f56` | Meta lines, hints, secondary list text |
| `faint` | `#77716a` | `#8a8378` | Decoration only: icon buttons at rest, drag handles, disabled controls. Never text someone reads (#698) |
| `line` | `#2b2925` | `#e3ded5` | Dividers, card borders, progress track |
| `line-strong` | `#3d3a34` | `#cbc4b8` | Empty states, drop zone, secondary button ring |
| `line-active` | `#736d63` | `#8f887d` | Text field borders at rest (input, textarea, select: 3:1, #698), button hover, drop zone with a file picked |
| `primary` | `#e8a54b` | `#e39a3b` | The one primary action per view, progress fill |
| `primary-hover` | `#f2b867` | `#d38a2a` | Primary button hover |
| `on-primary` | `#1a1206` | `#1a1206` | Text on `primary`: near-black, never white |
| `accent-text` | `#e8a54b` | `#985910` | Amber as text (timecodes, the active version) |
| `accent-surface` | `#2a2114` | `#fbefdc` | Amber tint: a selected comment, the In review badge |
| `accent-line` | `#5c4321` | `#ecc78f` | Border of an `accent-surface` block |
| `focus-ring` | `#f2b867` | `#b86e16` | Keyboard focus (applied globally) |
| `waveform-played` | `#ece7de` | `#1a1815` | Waveform bars left of the playhead |
| `waveform-rest` | `#736d63` | `#857e73` | Waveform bars not yet played (3:1 on the well and `surface`) |
| `playhead` | `#e8a54b` | `#b86e16` | The playhead line |
| `marker` | `#e8a54b` | `#b86e16` | The draft comment's pin on the waveform rail (hollow), and a deleted comment's, kept for its replies |
| `marker-resolved` | `#7d776e` | `#7c756a` | A resolved comment's pin (#115; 3:1 on the well and `surface`) |
| `avatar-1` | `#7fb2e5` | `#23659c` | Blue: a commenter's avatar and pins (#741), as the five below. Never a state |
| `avatar-2` | `#e58fb8` | `#a83a72` | Pink |
| `avatar-3` | `#63c2b0` | `#1c6e62` | Teal |
| `avatar-4` | `#b79df0` | `#6d4cb3` | Violet |
| `avatar-5` | `#b3bf62` | `#5f6a16` | Olive |
| `avatar-6` | `#d8906c` | `#96492a` | Clay |
| `on-avatar` | `#000000` | `#ffffff` | The letters on an avatar, a pin and `marker-resolved` |
| `danger` | `#f08473` | `#b3261e` | Inline errors, destructive links |
| `danger-strong` | `#f7a99c` | `#8c1d17` | Text on `danger-surface` |
| `danger-surface` | `#2c1714` | `#fbeae7` | Error alerts, drop zone with a bad file |
| `danger-line` | `#6b2e26` | `#eba79d` | Drop zone with a bad file |
| `success` | `#9fd4b3` | `#245a3c` | Text on `success-surface` |
| `success-surface` | `#15241b` | `#e6f2ea` | Success alerts (link sent, link copied) |
| `success-line` | `#2f5c42` | `#a9d3b8` | Border of success tags and the Approve verdict (#93) |
| `scrim` | black 60% | `#1a1815` 35% | Behind a modal dialog (#25) |
| `photo` | `#0b0b09` | `#0b0b09` | The home page hero's background, which its photo fades into (#846) |

The design system also defines tokens for features that don't exist yet (
`waveform-hover`, `waveform-range`, `approved`, `approved-surface`, `approved-line`). Add each to
`globals.css` with the story that first uses it, with the values from the design system.

**Colour rules**

- At most **one `primary`** (amber) button per view. Everything else is `secondary`, `ghost` or a link.
  Exception: while files are dragged over a row that takes the drop (a project page's track row, "Drop for vN", or a
  Projects page row, "Add N tracks"), that row's label may use the `primary` style for the length of the drag
  (#329, #328, RG 2026-11-30, PR #333).
- Amber as text is `accent-text`, never `primary`: light needs a darker amber to reach 4.5:1.
- Text on `primary` is `on-primary` (near-black) in both themes.
- `faint` is decoration only (3:1+): icons at rest, drag handles, disabled controls. Any text someone reads, placeholders,
  table headers, units and "guest" included, is `subtle` or stronger (#698).
- State never rests on colour alone: errors have words, Approved (later) carries a check.
- Contrast: body and meta text ≥ 4.5:1 on `background`, `surface` and `surface-sunken` in both themes;
  `playhead`, `line-active`, `waveform-rest`, `marker-resolved` and `focus-ring` ≥ 3:1 on `surface`, `surface-raised` (dialogs) and `surface-sunken`.
  The letters on every `avatar-*` and on `marker-resolved` are ≥ 4.5:1, and each of those is ≥ 3:1 on `surface`,
  `surface-sunken` and `accent-surface` (`unit/avatar-rules.spec.ts` checks). Check both themes when adding a token.

### Type

**Hanken Grotesk** (400, 500, 600) for everything (`font-sans`, the default) and **JetBrains Mono**
(400, 500) for timecodes, share links, file names and version numbers (`font-mono`). Both load with
`next/font/google` in `layout.tsx`.

| Utility | Size / line | Weight | Use |
| --- | --- | --- | --- |
| `text-display` | 40 / 44, −0.02em | `font-semibold` | Home page section headings only |
| `text-title` | 28 / 34, −0.015em | `font-semibold` | Page title (`PageHeader`, share and login pages) |
| `text-heading` | 18 / 26, −0.01em | `font-semibold` | Card and section headings, the wordmark |
| `text-base` | 15 / 22 | normal or `font-medium` | Body (the default), list item titles, labels |
| `text-sm` | 13 / 18 | normal | Controls, meta lines, errors |
| `text-xs` | 12 / 16 | normal or `font-medium` | Hints, badges |
| `font-mono text-sm` | 13 / 18 | normal | Share links, file names |

`text-base`, `text-sm` and `text-xs` replace Tailwind's defaults in `@theme`, so existing utilities
follow the scale. Tracking is built into the heading sizes; don't add `tracking-tight`. Don't use
Tailwind's other sizes (`text-lg`, `text-2xl`…): add a step here first if one is really missing.

### Shape, space and size

- **Radius:** `rounded-control` (6px) for buttons, inputs, alerts and badges; `rounded-card` (10px)
  for cards, the player, drop zones and empty states; `rounded-marker` (2px) for waveform bars and
  progress tracks; `rounded-full` only for round play buttons and avatars.
- **Spacing:** Tailwind's 4px scale. `gap-1` label → control; `gap-3` inside a card; `p-4` card
  padding; `gap-6` between page blocks; app shell `px-6 py-8` (`px-4` on a phone, #105: the 16 px gutter the phone mockups use).
- **Size:** `max-w-wide` (1280px) for the signed-in app and the client's pages (#399, RG 2026-12-04; built in #471), so the header
  doesn't change width between pages; `max-w-shell` (960px) for every one-column page (Profile, Release files, Delivery, the approval record): inside the
  1280 shell it starts at the wordmark's left edge, never centred, so the title stays put between pages (#702, mockup A). The
  public pages with their own mark row (/terms, /help/stats) are a centred 960 column, mark included, with text at a 680px reading measure. From `xl`
  (1280px) the project page and the review page split into two panes: the player and track sheet on the left, the
  Comments card on the right (24rem, sticky, scrolling on its own). Below `xl` they're one column in source order:
  player, sheet, comments. Narrower columns (`max-w-sm`, `max-w-md`) for single forms and centered messages. `h-control` (36px)
  for buttons and inputs, `h-control-lg` (44px) for large buttons. The waveform well is 96px tall.
- **Elevation:** none. Use `border-line`. `shadow-popover` is only for menus, popovers and a row lifted to reorder.

### Motion

Fast and mechanical, like a fader: 120ms colour transitions on hover and press, 200ms for progress.
No easing flourishes and no animated waveforms. Nothing moves while someone is listening except the
playhead and progress of work you started.

**Heavy and quick work** (#770, #812). Work is **heavy** when it makes more than one request, changes the page after the
request, or waits for a server job. Heavy work shows feedback that moves, in the place it was started, until the next
page has painted: the busy block (`BusyActions`, below). Static text alone reads as a stall. One save that stays on the
page is **quick**: its button's text says it ("Saving…").

The one other exception is drag to reorder (tracks #261, versions #248; approved lift-and-placeholder prototype,
`src/components/sortable.tsx`, dnd-kit). Pressing the ⠿ handle lifts the row: a `surface-raised` card with a
`line-active` ring and `shadow-popover`, at 102%. Its place stays as an empty slot (`surface-sunken` with a
`line` hatch, same height), and the other rows slide around it. A dropped row glows `accent-surface` for 1.2s.
Rows never change height for a move. With reduced motion there's no glow.

**Page line** (`PageLine`, `src/components/page-line.tsx`, #813, frame A3 of `docs/specs/770-progress-feedback`). In the
root layout, so on every page: while the next page of an in-app link, a push or back/forward is pending, a 3 px `primary`
segment (30% wide) sweeps the window's top edge in 1.2 s, linear. It shows only after 200 ms, so a fast page never
flashes it, and goes when the next page paints. A `router.replace` shows none: it's either the app moving itself, like an
album playing on, or the end of a dialog's action (delete, release), whose busy block (#812) covers the wait. With reduced
motion it's a full-width line that fades in and out.

### Focus

Every interactive element gets the same 2px `focus-ring` outline with a 2px offset (global rule in
`globals.css`); inputs draw it flush and turn their border amber. Never remove an outline without
replacing it.

When a step replaces the control that had focus, move focus on (#901): in a dialog, to the new step's heading
(`focusHeading`, `src/components/step-focus.ts`), or back to the control that opened the step when it's left.

## Components (`apps/web/src/components/ui/`, import from `@/components/ui`)

| Component | Props | Notes |
| --- | --- | --- |
| `BusyBar` | `label` (its accessible name), `count` (`{ n, of }`) | A 4 px `role="progressbar"`: `primary` on a `line` track. With a `count` it's a real bar with a value; without one a 30% segment sweeps across in 1.2 s, linear. With reduced motion the sweep is a full-width bar that fades in and out. Usually inside the busy block (#812). |
| `Button` | `variant`: `secondary` (default), `primary`, `danger`, `ghost`, `link`, `subtle-link`, `danger-link`. `size`: `sm` (default, 13px), `md` (15px), `lg` (44px tall, semibold), `xl` (52px, 17px semibold: the home page only). | `type="button"` unless set. Disabled = 50% opacity. `busy` (the action it started is running) looks the same but keeps keyboard focus, ignores clicks and Enter in its form, and sets `aria-disabled`: use it, never `disabled`, on the button that was pressed (#759). |
| `ButtonLink` | Same as `Button`, plus Next `Link` props | Navigation that looks like a button |
| `buttonClasses()` | `{ variant, size, className }` | For an element that's neither of the above |
| `Input` | `<input>` props | `surface` with a `line-active` border (`subtle` on hover); `readOnly` sinks it (`surface-sunken`, `muted` text); `busy` (its value is being saved or checked; works with `value` and `defaultValue`) keeps its look and focus, ignores typing and sets `aria-busy`: use it, never `disabled` or `readOnly`, for that (#690); on a device with a touch screen (`any-pointer: coarse`) every editable field (input, textarea, select) is 16 px, or iOS zooms into it on focus (#324, `globals.css`) |
| `Field` | `label`, `htmlFor`, `optional`, `hint`, `hintId`, `error` | Label + control + hint + inline error |
| `ErrorText` | children | Inline error, `role="alert"` |
| `Alert` | `tone`: `danger` or `success`; `ref`, `tabIndex={-1}` | Boxed page-level message (`alert` or `status` role). When it replaces the control that had focus, set `tabIndex={-1}` and focus it on mount through `ref` (#691) |
| `Tag` | `tone`: `neutral` (default), `success`, `danger`, `accent` | Small status label: In review, Approved, Changes requested (#93). `tagClasses(tone)` gives the look to another element (the what's-playing tag is a `Tooltip` button: Lossless and 24-bit preview in `foreground`, a codec in `subtle` on a `line` ring, #227). |
| `Tooltip` | `title`, `text`, `className` (the trigger's, e.g. `tagClasses()`), children (the trigger's content) | A short explanation behind a small button (#227: the what's-playing tag). Menu look (`surface-raised`, `line-strong` ring, `shadow-popover`), under the trigger and right-aligned to it, over what's below (never moves it). Opens after a 300 ms hover, on keyboard focus, or on a tap; Esc, a tap elsewhere or blur closes it; the pointer can move onto it. The trigger is `aria-describedby` the tooltip. Never the browser's `title`. |
| `Popover` | `label` (the panel's name), `trigger`, children, `triggerClassName`, `panelClassName`, `aria-label`, `align` | A panel of details behind a small button (#310: the loudness match readout). Menu look, `position: fixed` under the trigger and right-aligned to it (`align="start"`: left-aligned, #190's Stats) (above when there's no room), inside the page gutter, so it floats over the player and never changes its height. The trigger has `aria-expanded`; opening moves focus to the panel (`tabIndex={-1}`, so the keyboard can scroll it when capped, even in Safari); Esc (focus back to the trigger), a click outside or a second press closes it. A non-modal `dialog`; a scroll area inside it takes focus too (`tabIndex={0}`). Use `Tooltip` for one line of text, `Popover` for a table or more. |
| `Menu` | `label`, `items` (`label`, `onSelect` or `href`, `hint`, `danger`, `divider`, `disabled`), `variant` (`ghost`, the default, or `secondary`) | A ⋯ actions menu (#246): icon button, list right-aligned below it, WAI-ARIA menu button keys. Destructive items last, in danger text, after a divider (above the first `danger` item, or the item marked `divider`, #462). An `href` item is a link to another page; a `hint` is a muted second line, not part of the item's name. `secondary` draws the trigger as a 36 px secondary button, for a page header (the project's ⋯, #462). |
| `Card` | `<section>` props | `surface` with a `line` border. Give it an `aria-label`. |
| `Choice` | `name`, `checked`, `onPick`, `title`, `detail` | One of a few answers: a radio in a bordered row, amber when picked. In a `<fieldset>` with a legend. |
| `Dialog` | `ref` (a `DialogHandle`: `showModal()`, `close()`, `open`), `busy`, `onCancel`, `onClose`, `className` (its width), `<dialog>` props | The app's one modal dialog (#900): a native `<dialog>` in the confirm dialog's look below, a bottom sheet under 640px. Always use it, never a bare modal `<dialog>`. Set `busy` while its action runs: Esc is refused (the key itself, as Safari would also take it as "stop loading" and cancel the save, #924), and a close the browser forces anyway opens it again, so an error is always seen. Close it with the ref's `close()`, which works while `busy`. A file picker's own `cancel` never closes it (#906). |
| `EmptyState` | `title`, `description`, `<section>` props | Dashed placeholder |
| `PageHeader` | `title`, `back`, `meta`, `actions` | Page title block; actions align to the title's baseline row |
| `Wordmark` | `href` | Four meter bars (the third amber) + "Mixdown" |
| `cx()` | class names | Joins truthy class names |

**Favicon** (#231): the wordmark's four meter bars on a `surface` tile with a 1px `line-strong` edge, the third bar
`primary`; the same in both themes. `scripts/favicon.mjs` draws `src/app/favicon.ico` (16, 32, 48 px, each on its
own pixel grid so the bars stay sharp) and `src/app/apple-icon.png` (180 px, full bleed). Change the icon there and
re-run `node scripts/favicon.mjs`; never hand-edit the image files.

**Buttons:** pick the variant by role, not looks. `primary` is the one action the view exists for
(Create project, Add N tracks, Create share link, Listen, New project; Try again when recovering is the view's
main action). `secondary` is every other button (Copy link). `danger` (`danger-surface`, `danger-line` ring,
`danger-strong` text; never a solid red block) confirms a destructive action after the user asked for it (Delete in a
comment's confirm strip, #122; Delete song… and the delete dialog's Delete song, #25). `ghost` is for toolbars. `link` and `danger-link` are inline actions (Sign out, Back to
songs, Revoke); `subtle-link` is the quieter link for a row of actions under each item (a comment's Edit · Resolve). Labels are verb first, sentence case, 1–3 words.

**Waveform player** (`src/components/waveform-player.tsx`): bars sit in a `surface-sunken` well;
played bars are `waveform-played`, unplayed `waveform-rest`, the playhead is a 2px `playhead` line.
Flat bars, no gradients or glows, and don't colour bars per section or comment. wavesurfer.js draws
on a canvas, so the player reads token values with `getComputedStyle` when it mounts.

**Transport** (`src/components/transport.tsx`, #105 mockup B; the transport row of #226): our own controls replace the
browser's audio bar, under the waveform. Play / Pause is a 44 px round button filled `foreground` (icon `background`):
not amber, which stays the view's one primary action. On an album, Previous / Next track sit either side (44 px; 32 px on
a phone), disabled at the first and last track, absent on a single. **Loop** (#548) follows, a 36 px round toggle (32 px on
a phone): `faint` until a range is marked, `foreground` once there is one, and on it's filled `accent-surface` with an
`accent-line` ring and `accent-text` icon. It's off by `aria-disabled`, so it keeps focus when Escape clears the range. A
posted range comment has the same toggle, 24 px square, after its time. The range is shaded as a draft's is. Then the time in mono (`0:42 / 4:12`, the current
time in `foreground`), a Mute button and volume slider (`accent-foreground`), and Match loudness with its readout, both
36 px tall. On a phone the time moves to the well's bottom-right corner (a `surface-sunken` chip with a `line` ring) and
the volume slider goes (the phone's buttons set it); the row wraps Match to its own line only below ~375 px. The well is
the keyboard's seek slider (`role="slider"`: ← → 5 s, Page Up/Down 30 s, Home/End, Space plays). The lock screen gets
the track, artist and project, with play/pause, seek and Previous / Next (Media Session). On a phone the version picker
spans the player's top row, and a single's Upload is its ⋯ menu's first item.

**Player card head and details** (`version-review.tsx`, #226 B and #405). The version's name shows once: in the picker,
or with one version as the head's label (`v1` in mono `accent-text`, then the name), so there's never a blank row.
Download ends the head row (an icon-only 36 px button on a phone, still named "Download"), or Make current on an older
version (studio), or "Download the current version (v3)" (client); a single's Upload and ⋯ follow. Under it one `text-sm`
`subtle` details line: the file name in mono `text-xs` (studio only, and only when the version's name isn't the file name
without its extension), the length, the size, the what's-playing tag, and **Stats** for everyone (#190: a 24 px
`Popover` trigger, `align="start"`, a 340 px panel: "This version" and the version number in amber, then Loudness, Peaks
and Dynamics, each a mono `subtle` caps heading over rows of label + measure in mono `subtle` (LUFS-I, PLR…) and the value
in mono with its unit; a `danger` "Over 0" tag before a true peak above 0.0 dBTP; "Too short", "Silent" and "Not
measured" in `subtle`; a foot line on how the figures were made). On a phone the file name has
its own line and a long one is cut in the middle: its start ellipsed, its last 15 characters (the extension, and what
tells two mixes apart) always shown. The live meter (#191) goes under the waveform well, the same on desktop and a phone (#526): two thin L/R bars, the scale beneath, then Peak, Short-term and Momentary in a row.
Touch targets on a phone are 32 px at least (the review sheet's Approve / Request changes, the comment field).

**Comment marks on the waveform** (#46). Three marks, told apart by shape; colour only says who wrote a comment (#741):
- **Playhead:** a solid 2px `playhead` line across the bars. We draw it ourselves (wavesurfer's cursor is off) so
  it layers above the draft line. The well is its own stacking context (`isolate`), so these layers never cover a
  menu or popover elsewhere on the page (#168).
- **Saved comment:** a solid 16×14 pin on a rail above the well (never on the bars), in its author's avatar colour with
  their letters (10px, 8px for two; #741). The selected comment's pin turns `foreground` (letters `background`) and lifts
  2px; a resolved one is `marker-resolved`. A range's bar is its author's colour at 60%.
- **Draft comment:** a hollow 10×14 `marker` pin on the rail with its timecode beside it (mono, `accent-text`), plus a
  1px dashed `foreground` line through the whole well. On the same time as the playhead, the playhead covers the
  bars and the dashes still show in the well's padding; the hollow pin is on the rail either way. Hovering the
  composer's time pill turns the draft pin `foreground` and lifts it.

**Commenter avatars** (`src/components/comment-avatar.tsx`, `src/lib/avatar-rules.ts`, #741). An 18px circle before the
author's name on every comment and reply: their letters in `on-avatar` on one of six `avatar-*` fills, the same as on their
pins. A name's first letter; the second person with that initial gets two letters ("J.M." is JM, "Jan" is Ja) and never the
same colour. Handed out in the order people first commented on the project, so the studio and every client see the same
ones on every track. The letters carry the meaning, never the colour alone. No avatar on "Comment deleted".

**Comment composer and list** (`src/components/version-review.tsx`). The composer is one bordered box (focus ring on the
box, not the textarea). Focusing it starts a draft at the playhead and shows a segmented time pill (`1:23 | ×`,
mono `accent-text` on `accent-surface`, `accent-line` ring); × makes it a whole-mix comment. Only seeks move the
draft's time, never playback; clicking the waveform or a comment seeks and never starts playback. "Post comment"
is `primary` on the listen page (the view's main action) and `secondary` on the song page. ⌘/Ctrl+Enter posts, Esc
cancels. In the list, a comment's time is a seek button in the same pill style; whole-mix comments show a
`surface-raised` "Whole mix" tag and come first. The selected comment gets `accent-surface`. Comments from the song's studio show a **Studio** tag after the author's
name (`rounded-control`, `surface-raised`, `text-xs font-medium` `subtle`, 1px `line` ring: the neutral StatusBadge
look). It comes from `comments.author_is_studio`, set by the database (ADR 0011), never from the name. An engineer's
"Posting as" line links to their profile instead of offering "Change name".

**Studio header** (`SiteHeader`, `src/components/site-header.tsx`): Profile, Send feedback (#919: an email to
feedback@mixdown.audio with only a subject filled in), the signed-in email, Sign out. On a phone they sit under the mark and wrap
onto a second line for a long email. Clients never see it.

**Busy block** (`BusyActions`, `src/components/busy-block.tsx`, #812, frames A1, A2 and A4 of
`docs/specs/770-progress-feedback`). Wraps an action row; while its `step` is set, a `BusyBar` and a `text-sm` `muted` line
naming the step take the buttons' place, at the row's height, so nothing jumps. The line's end holds the count ("2 of 3")
or a quiet detail in `text-xs` `subtle`. The line is a polite live region, read once per step; a count that moves isn't.
It scrolls into view when it starts (a phone's sheet). Keep `step` set until the next page has painted; an error brings the
buttons back with its message. Used by New project ("Creating {title}…", "Making the tracks" 2 of 3, "Opening {title}…"),
Add tracks ("Making the tracks"; then the dialog closes on the first new track), Delete project, Delete track, Release
files and a review link's Listen. The dialog's fields dim to 50% while it shows. Files dropped on a project page have no
dialog: a `BusyBar` moves in the page's "Adding 3 tracks…" note, then in the uploads line, until every track is made.

**Confirm dialog** (`src/app/projects/[id]/delete-track.tsx`, #25, mockup A). A `Dialog` (#900) opened with
`showModal()` (focus trap and Esc for free): `surface-raised`, `line-strong` border, `rounded-card`, `shadow-popover`,
over a `scrim` backdrop (new token: black 60% dark, warm 35% light). Title "Delete {title}?", one `muted` line, a
bordered list of what goes (counts left, `subtle` notes right), then a "Type {title} to confirm" field (case-sensitive,
spaces around ignored). Buttons right-aligned: `secondary` Cancel and a `danger` action, enabled only on a match;
the busy block replaces them while it runs (#812). Under 640px it's a bottom sheet: full width, square bottom
corners, buttons stacked full-width with the action on top. A song's "Delete this song" row is the page's last `Card`.

**Comment actions** (`src/components/comment-item.tsx`, ADR 0013, #121/#122/#115, mockup A). Under each comment's body,
`subtle-link` buttons Edit · Resolve (Reopen when resolved) and a `danger-link` Delete, only where the viewer may:
the studio gets Resolve and Delete on every comment and Edit on its own; a client gets all three on their own comments
and none on others'. Edit isn't offered on a resolved comment (reopen first). **Edit** swaps the body for a bordered
box in place (focus ring on the box), a `secondary` Save (disabled while empty or unchanged) and Cancel, "⌘/Ctrl+Enter
to save · Esc cancels"; the timecode can't change. After saving, "· edited" (`text-xs subtle`) follows the author, its
title showing when. **Delete** confirms inline in the row, no dialog: a `danger-surface` strip with a `danger-line`
ring, "Delete this comment for everyone? This can't be undone.", a `danger` Delete and Cancel; Esc cancels.
**Resolved**: the timecode pill turns neutral (`surface-raised`, `subtle`), author and body `muted`, a "✓ Resolved by
{name}" flag (`text-xs font-medium subtle`), and its pin `marker-resolved`. A "Show resolved" `Switch` in the Comments
card header (shown once any comment is resolved, default on) hides resolved comments and their pins, with
"N resolved comment(s) hidden · Show" under the list.

**Version switcher** (`src/components/version-switcher.tsx`, #87, a dropdown since #142). Shown at the top of the mix
`Card` once a song has 2+ versions. The trigger is a secondary-style control (`h-control`, `surface` with a `line-strong`
ring, `line-active` on hover and while open) showing the selected version: `v{n}` in mono `accent-text`, then `· date` in
`subtle` and a chevron. It opens a custom listbox on `surface-raised` with a `line-strong` ring and `shadow-popover`,
headed "N versions · newest first"; each option shows `v{n}` in mono, the file name (mono `text-xs`, `subtle`, truncated)
and the upload date. The selected option has a check and its number in `accent-text`; the keyboard highlight is
`accent-surface` with an `accent-line` ring. Keys: ↓/↑ (or Enter/Space) open it, ↑↓/Home/End move, Enter/Space pick,
Esc closes and returns focus to the trigger; a press outside closes it. Long lists scroll inside the menu (no "Older"
menu). The song's current version (#90) carries the amber Current tag in the trigger and in its option. Switching
keeps the playhead and play/pause and shows that version's waveform and comments.

**Current version** (#90). The song's current version carries a **Current** tag in the switcher, after its `v{n}`
(`rounded-control`, `accent-surface`, 1px `accent-line` ring, `text-xs font-medium` `accent-text`: the accent
StatusBadge look), for engineers and clients alike. On the song page, a version that isn't current shows a `secondary`
`sm` **Make v{n} current** button at the right of the mix's file row, after its meta; the current version shows none.
Clients get the tag only. The song list's file line reads `v{n} current of {m} · file · size` (`v{n} current` in mono
`subtle`) once a song has 2+ versions. Approved mockup: variant A in #90.

**Switch** (`switch.tsx`, #91). An on/off control: a `role="switch"` button with a 30×18 track and a 12 px knob, then
its label in `text-sm`. Off: `surface-sunken` track, `line-strong` ring, `subtle` knob. On: `accent-surface` track,
`accent-line` ring, `accent-text` knob (amber as a state, like the Current tag, never a primary action). The global
focus ring applies. **Match loudness** (#91) is its first use: right-aligned on the version switcher's row (wrapping
under it on a phone), only on songs where loudness matching applies (2+ versions, all measured). After the label, the
version's offset in mono `text-xs font-medium` `accent-text` ("−4.2 dB"), or "real level" in `subtle` when off, or while the browser hasn't yet let the audio through the gain (no press in
the player yet). Where
an unmeasured (or silent) version keeps matching off, the studio sees a `text-sm` `subtle` note with a 2 px
`line-strong` left rule naming it; clients see nothing. Approved mockup: variant A in #91 (`docs/specs/91-loudness-match/`).

Don't restyle a component by passing a conflicting utility in `className` (e.g. a second text colour):
`cx()` joins classes without merging them, so Tailwind's CSS order decides which wins. Add a variant or
prop instead; `className` is for layout (`w-fit`, margins).

Components are plain Tailwind and React, with no component library (`AGENTS.md`, Hard boundaries).

## What's always visible (#398)

Where a control goes is decided by how often it's used, not by when it was added (design audit #398, RG 2026-12-03):

- **Always on the page:** what someone does or checks on every visit: listening, commenting, each track's status, the
  view's one primary action.
- **Behind a ⋯ menu, opening a dialog when it has fields:** what's done once or twice per project: details, sharing
  settings, recording a review, archive, delete. One ⋯ per object (the project, a track, a version); destructive items
  last, after a divider, in danger text.
- **One way per action on screen:** an action may also sit in a menu or take a drop, but the page shows its button
  once (one Rename, one Upload).

## Screens

- **Home** (`/`, #846): full width, no shell. A hero that is dark in both themes (the `on-photo` class gives it the dark
  tokens on `photo`): headline, one line, an `xl` primary `ButtonLink`, then a photo of a console's VU meters edge to
  edge. Below it, in the page's theme: an example project in large type, three points, "Built in the open", the footer.
  Two exceptions, approved by RG on 2026-12-21, for this page only:
  - **A photo**, its top edge fading into the background, where principle 1 says no illustrations or gradients.
  - **Type larger than `text-display`**: the headline (up to 190px) and the example's track titles (64px), with their
    own tighter tracking. The page also sets its leads (17 to 22px) and small headings (24px) outside the type scale.
- **Login**: `text-title`, `Field` + `Input`, a primary `Button`; `Alert` for the sent link, which takes focus as it replaces the form.
- **Projects** (`/projects`, the engineer's home since #199): `PageHeader` with a primary
  "New project", then one **track sheet** table with a row per project, grouped by whose turn it is (#229): a
  `surface-sunken` heading row per group, "Your turn" (`foreground`), "Client's turn" and "Delivered" (`subtle`), each
  with its count in mono; an empty group is left out. A row: a `TrackMeter` (one bar per track, up to 10), the title
  (link to the project page, singles too) with artist and track count under it, then STAGE, the stage as a `Tag`
  (`StageTag`: Draft and In review neutral, Changes requested `danger`, Approved and Delivered `success`, Waiting for
  payment `accent`) with one `text-xs` line under it: the next step ("Next: …"), or in review "Not opened yet" /
  "Opened 2 h ago" and "2 of 4 approved", then open comments (`accent-text`). UPDATED is when anything last happened,
  relative ("2 h ago") for a week, then the date; rows sort by it. Each row ends in its ⋯ `Menu` ("Actions for
  {title}", #615), always shown, with the project page's own dialogs: Edit details…, Share… (once there's a track or a
  link is out), Approval record (once there's a review), then after the divider Archive project… and Delete project….
  Share… and Delete project… load what they show when picked, under the page line if that takes a moment. On a phone
  only the title cell and the ⋯ show: the title, artist and track count, then the tag and its line, which wraps under
  the tag when the line is full. Archived projects use the same table with no groups, only the tag, and Unarchive in
  place of the ⋯. Headers are mono caps `text-xs` `subtle` on a `line` rule; numbers
  in mono. Empty: "No projects yet".
- **Project** (`/projects/[id]`): back "← Projects", the title, then the **stage line** (#229, `stage-line.tsx`): the stage's `Tag`,
  whose turn it is in `foreground` ("Your turn:", "Client's turn.", "Done.") and the next step in `muted`, with a
  `foreground` underlined link where the step is elsewhere: the tracks that need a new mix (three names, then "and 2
  more"), "Mark as paid or withdraw" or "View delivery" (the Delivery page, #933). Then one quiet `text-sm` meta line,
  `artist · N tracks · N of M approved · Client: …`: the count only while some tracks are approved and some aren't, the
  client with the `StudioOnly` mark (lock + "Studio only", `text-xs subtle`). Nothing is said twice: a single's own status shows
  only when it adds to the stage (delivered for another version, an earlier version approved, or who approved when no
  review card names them); on the right, in one row that the text beside it wraps around (two rows at 320 px, ⋯ always beside Add track, #933), **Share** (a `success` dot while a link
  is live, named "Share, link on", #463; only once the project has a track or a link is out, #534), "Release files" (until a
  delivery is out), "Add track" (once the project has a track) and the project's ⋯
  `Menu` (`secondary` trigger, "Project actions", #462). One of them is amber, the stage line's next step (#696,
  `headerAction`): no tracks, the empty state's Choose files; tracks but no mix yet, none (each player slot has its
  Upload mix); mixes but no live link and not every track approved, Share (released too: clients collect files through the
  link); every track approved and nothing released,
  Release files; otherwise none. The ⋯ menu: Edit details…, View delivery (while files are released, #933), Approval record (once the
  project has a review), Record client review… (hint "A review the client sent by email or call"; once a track has a
  mix), a divider, Archive project… (until archived: Unarchive is on the archived banner) and Delete project… in danger
  text. Each opens a modal `<dialog>` (bottom sheet under 640px): **Edit details** (Title, Artist (shown to clients),
  Client (studio only), primary Save, Esc cancels), the recorded review (Approve all with Undo above its tracks when there
  are several, #518), **Archive** (the confirm dialog's layout,
  "Archive {title}?", one muted line, secondary Cancel and Archive) and **Delete** (the confirm dialog, with track,
  version, comment and link counts, the title typed). Then the selected track's heading (no "Track N of M": the
  sheet's highlighted row says it, #696), its player, the track sheet (an album) or, with no tracks, the empty state as
  the drop zone (#534, S10): "No tracks yet", one sentence ("Drop mixes here, or choose files. Each file becomes a track
  and starts uploading.") and one primary "Choose files", which opens Add tracks with the files; the dashed edge turns
  amber while files are dragged over the page. A track with no mix has a dashed player slot, "No mix uploaded yet" with
  its one "Upload mix" (S9: its sheet row shows only ⋯); while its first upload runs the slot shows that upload, its file,
  progress and Cancel (S1). Track rows stay quiet (#464): only the selected row shows its secondary "Upload
  v{n}" (none before its first mix); once the project is shared the line under each title ends with who played the
  current version (#454: "Partly played by J.M.", "Not played"; a single has it after "1 track"), and the version picker
  says it per version, with who hasn't; a verdict from a client with no play recorded adds a line under that one, an
  `accent-text` link to the approval record: "Approved, but no play of v1 is recorded. Check with J.M." (#956; the record has
  it under the verdict, on the studio's screen only, never in print); no row has a pencil (the heading's pencil renames the selected track); each row's ⋯ has Upload v{n}… and
  Rename…, which selects that track and opens the heading's rename field. Any row still takes a dropped file, and so does
  the player (#769): while a file is over it, a dashed `primary` edge (`danger` when it refuses several files) and the badge
  "v3 of Overpass". Nothing on the player hints at it at rest. The comment box inside the card is part of the
  player; the Comments card beside it is the page: a drop there makes new tracks.
  **Share** opens a modal `<dialog>` (bottom sheet under 640px) with the whole share card: "Share with your client" and
  its line, then the link (read-only mono `Input`), secondary Copy link, `danger-link` Revoke, new-version emails, the
  message to the client and the Comments switch, each part under a `line` rule, and a secondary Done. With no link yet
  it shows a primary "Create share link". Esc or Done closes it.
- **New project** and **Add tracks** (#534: dialogs, not pages; a simple form is a dialog on the page it belongs to):
  a modal `<dialog>` like Share and Edit details, 640 px wide for the file list, a bottom sheet under 640px that scrolls
  inside when it's taller than the screen. Both start with the one add-files part (`AddFilesField`): with no file, a
  dashed drop zone with a secondary "Choose files" and the formats line, and one line saying what the files become;
  with files, the track list (grip, number, title, file name and size, title tag chip, tags, ×) and its "Add files" row.
  Opened with no file, focus starts on "Choose files" (#889); once files are in, it moves to the first button of what
  replaced it (#901).
  The dialog takes dropped files while it's open; the page behind it doesn't. New project (from the Projects page's
  primary "New project", or a drop on that page with the files): the files, then Title, Artist and Client (studio
  only); one file is a single (its own box, no list; the track takes the project's title); secondary Cancel and primary
  "Create project" or "Create project and upload N tracks". Add tracks (the project header's "Add track", or an empty
  project's Choose files): heading "Add tracks", the project's title and artist under it, the list numbered after the
  last track; secondary Cancel and primary "Add N tracks", which shows the busy block, then opens the first new track and closes (#812).
- **Player card** (the studio's project page and the client's review page): the mix `Card`: the version switcher with
  2+ versions, A/B (`B` flips it while focus is in the card, #701), Match loudness where it applies, the waveform
  player, the details line (file name cut in the middle, length, size, Stats), then the composer. There is no track
  page of its own (old `/songs` URLs are gone, ADR 0024).
- **Upload vN** and **Upload mix** (#769) open the same dialog as Add tracks, "Upload v3 of Overpass", with one file (`AddFilesField`'s
  `one`): the drop zone with "Choose file", then the file's name, size and tags with "Choose another" and ×; secondary
  Cancel and primary "Upload v3". The file picker never opens bare. On an approved track, once the file is in, the
  question from #585 shows under it (deliver this file instead, or a new mix for review).
- **A round of mixes** (#336): files dropped on a project page, any of which matches a track, open the same 640 px
  dialog. First "New versions or new tracks?" (secondary Cancel and New tracks, primary New versions), then "Where each
  file goes": a row per file with its name in mono and a select, "v3 of Headlights" or "New track". What stops an
  upload (two files for one track, a track still uploading) is an error under its row and disables "Upload N files". An
  approved track's row shows the #585 question.
- **Share redeem** (`/s/[token]`): the link pages' header (below), then centered `text-title` ("{Studio} shared mixes
  with you") with the project's title (`font-medium`) and ` · artist` (`muted`) under it when the link has no password
  (#701), one `muted` line, a `lg` primary "Listen". The not-available pages use the same layout.
- **Review** (`/review/[projectId]`): the link pages' header, "From {studio}", the title, then one meta line: the
  project's artist (never the client), the track count, "Open until" a closing date and, once a track has a mix, an
  "Approval record" link (#465). Then the Files card once files are released (#583), the studio's message, the track
  heading on an album, and the player card with the client's verdict under the transport (Approve / Request changes,
  #624) and a secondary "Post comment": the page's one primary is Submit review in the review bar along the bottom
  (counts, Approve all on an album; "Review sent" and Change once sent). The track sheet follows, with the one muted
  "Email me" line for new-version emails under it (#465); a guest who has just sent a review gets a card offering an
  account in its place, until they sign in or press Not now (#1008). Then the Comments `Card` (the right pane from xl, #471).
- **Approval record** (`/projects/[id]/record`, `/review/[projectId]/record`, #235, #466 B): a **Reviews** card first
  (each review once, newest first: the time in mono, who with `guest` or "recorded by", what it decided across the
  tracks ("4 tracks: 2 approved, 2 changes requested"), and its note as a quote with a 2 px `line-strong` left rule),
  then one card per track with its verdicts, without the note. Print has the same order.
- **A single's title once** (#466): when a single's track has the project's title there's no track heading row; its
  status tag joins the project's meta line, and Rename is in the player's ⋯ menu ("Rename track…", a small dialog).
- **Link pages' header** (`ReviewHeader`, #83): a signed-in engineer gets `SiteHeader`; a client (or no session) gets
  the `Wordmark` alone, not a link, with the same rule under it: no email, no Sign out. A studio member of the project
  also gets `ClientPreviewLine` ("Client preview", sunken bar, accent "Back to project") on the review and record pages.
  Sign in has the client's version too (wordmark and theme switch, #700).
- **Profile** (`/profile`): `PageHeader` ("How you and your studio appear to clients."), one `Card` with the display
  name `Field`, the studio name `Field` for the studio's owner, and one primary Save for both (#700); then Storage.
  The engineer header (`SiteHeader`: wordmark, Profile link, mono email, Sign out) is shared by `/projects` and
  `/profile`, and shown to engineers on the link pages.

## Changing the system

1. Change it in the Claude Design system first (or agree the change in the PR), then here and in
   `globals.css` / the component, in the same PR.
2. Add or change a token for **both** themes and check contrast in both.
3. Take before/after screenshots in dark and light for the PR.
