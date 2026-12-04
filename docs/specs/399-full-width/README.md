# Spike #399: full-width layout, and where the Comments card sits

- Date: 2026-12-04 (Sprint 10; no app code)
- Question: should the app leave the centred 960 px column for a wider, more app-like layout, and where do the comments
  go relative to the comment box (audit #398, change #4)?
- Status: **decided by RG 2026-12-04: A, with the recommended defaults** (questions 2 to 4 as below). Build story
  #471 (`later`, after #226). The rules are in `docs/design-system.md` ("Shape, space and size").
- RG on B: it wasn't a real full-width design, only A without the cap, moving the empty space from the margins into
  the content. A true full-width layout uses the width for more content (as Soneam and Mixup feel), and RG may ask to
  revisit that once a few more sprints of features have landed. B is kept below as drawn, with that caveat.

## Decisions for RG

| # | Question | Recommendation |
| --- | --- | --- |
| 1 | Which layout? Today's column, **A** two panes capped at 1280 px, or **B** two panes at full width | **A** (picked) |
| 2 | Which pages? | Two panes on the studio's project page and the client's review page. Every page moves to the same 1280 px shell so the header doesn't jump; forms keep their narrow column; the approval record stays a 960 px reading column (it's printed) |
| 3 | Where do the comments go? | Beside the player, in a 384 px pane that stays in view (sticky, scrolls on its own). The comment box stays in the player (it writes at the playhead). Below 1280 px, tablet and phone, today's order: player, sheet, then comments, as the audit recommended |
| 4 | When? | One `later` story, placed at the Sprint 11 kickoff **after #226** (player facelift): both change the player card, so doing them in a row avoids a merge fight. Medium |

**Why A.** The comments move from 900 to 1,000 px down the page to beside the player, at the top. Both pages get about
a third shorter (project page 1,774 → 1,192 px, client page 1,887 → 1,329 px at 1440 px wide), with nothing hidden.
Comment lines drop from about 110 characters to about 45, which reads better. B adds only one thing over A, a longer
waveform on big screens (1,430 px at 1920 against A's 790), and pays for it: the track sheet stretches to 1,460 px at 1920,
with wide gaps between its columns, and the play button, time and volume end up a long way apart. A also
looks the same on every screen from 1280 px up, so there is one layout to test and screenshot.

**What A costs that today doesn't:** the waveform is 790 px instead of 878 (10% shorter) at every desktop width, and
from 1280 px the comments pane is narrow, so a long comment wraps to more lines. Neither looked like a problem in the
mockups.

**Not taken:** a three-pane layout with the track sheet as a left sidebar. The sheet needs about 800 px for its status,
reviewer and open-comment columns, which the audit found are scanned on every visit; a sidebar would drop them.

## Side by side

Each image is one page at one width, the three variants left to right, all with the audit's accepted changes drawn in
(#462 ⋯ menu, #463 Share button, #464 quieter rows, #465 client page tidy). The window's first screen, no scrolling.

| Page | 1280 px | 1440 px | 1920 px |
| --- | --- | --- | --- |
| Project page (studio) | [dark](compare/project-1280-dark.png), [light](compare/project-1280-light.png) | [dark](compare/project-1440-dark.png), [light](compare/project-1440-light.png) | [dark](compare/project-1920-dark.png), [light](compare/project-1920-light.png) |
| Client's review page | [dark](compare/client-1280-dark.png), [light](compare/client-1280-light.png) | [dark](compare/client-1440-dark.png), [light](compare/client-1440-light.png) | [dark](compare/client-1920-dark.png), [light](compare/client-1920-light.png) |
| Projects list | | [dark](compare/projects-1440-dark.png), [light](compare/projects-1440-light.png) | |

What differs: **Today** is one 960 px column, comments under the track sheet. **A** splits the page at 1280 px and
above: player and sheet on the left, comments on the right, and the page stops growing at 1280 px. **B** is the same
split with no cap, so the left pane grows with the window. At 1280 px A and B are identical. Phone, the same in every
variant: [project](mockups/project-phone-dark.jpg) ([light](mockups/project-phone-light.jpg)),
[client](mockups/client-phone-dark.jpg) ([light](mockups/client-phone-light.jpg)). Each variant on its own, full size:
the project's Library, `399-full-width/`.

## Measured (dark, from the mockups)

| | Today | A | B |
| --- | --- | --- | --- |
| Waveform width, 1280 / 1440 / 1920 | 878 / 878 / 878 | 790 / 790 / 790 | 790 / 950 / 1,430 |
| Track sheet width, 1920 | 910 | 822 | 1,462 |
| Comments start (project, client) | 1,184 px, 1,266 px down | beside the player | beside the player |
| Page height at 1440 (project, client) | 1,774, 1,887 | 1,192, 1,329 | 1,192, 1,329 |
| Comment line length | ~110 characters | ~45 | ~45 |

Line length is estimated from the text's width and size, not counted.

## Cost of A (medium, one story)

- **Shell:** a `--container-wide: 1280px` token (`max-w-wide`) replacing `max-w-shell` in the four layouts that use it
  (projects, profile, the review page, the link pages' header). The approval record keeps `max-w-shell`.
- **Two panes:** the player, the client's sheet and the Comments card all render inside one client component
  (`VersionReview`, which shares the playhead between them), so the split is one grid there:
  `xl:grid-cols-[minmax(0,1fr)_24rem]`, the Comments card sticky with its own scroll. Source order stays as today, so
  below 1280 px nothing moves. The studio page's sheet (outside `VersionReview`) goes in the left pane too.
- **E2E:** the desktop project runs at 1280 × 720 (`Desktop Chrome`), so every desktop spec would run in the two-pane
  layout. Specs that click by position (10 desktop specs use `boundingBox`, such as `waveform`, `comments` and `reorder-*`) need a check;
  tests find things by role, so most shouldn't change. Phone specs are unaffected.
- **Docs:** `docs/design-system.md` "Shape, space and size" and the Project and review screens (below).
- Not checked: a real tablet in landscape at 1280 px or wider (it would get two panes), and print of the project page
  (no one prints it today; `print:` styles would drop to one column).

The design-system amendment (applied in this PR): *"Size: `max-w-wide` (1280 px) for the signed-in app and the client's
pages; `max-w-shell` (960 px) for reading pages that print (the approval record). From `xl` (1280 px) the project page
and the review page split into two panes: the player and track sheet on the left, the Comments card on the right
(24rem, sticky, scrolling on its own). Below `xl` they're one column in source order: player, sheet, comments."*

## How the mockups were made

The audit's local data and setup (`docs/specs/398-design-audit/scripts/`), then
[`scripts/mock.mjs`](scripts/mock.mjs): the real pages with the audit's changes drawn in, then the shell widened and
the main column split into two panes in the browser (no app code changes).
[`scripts/compare.mjs`](scripts/compare.mjs) puts the three variants side by side.
