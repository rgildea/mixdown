# 0022. Changes re-render the page from the server; uploads live in the /projects layout

- Status: Accepted
- Decided by: Ryan (2026-12-01)
- Date: 2026-12-01
- Spike: #339, [write-up](../spikes/2026-12-01-client-state/README.md)

## Context
Since #72 (Week 2), the project and review pages avoid re-rendering after a change, because a re-render signed a new
audio URL and restarted the player. Changes go by `fetch` to Route Handlers, and four custom `window` events keep the
other parts of the page in step (`docs/architecture.md`, "Hidden wiring"). Six components keep a "server value unless
an event since then" copy of the data. It's the hardest part of the app to trace (#350).

The player has since stopped depending on re-renders: #72 keeps the first audio URL and #159 renders the `<audio>`
element once, outside React's control. Spike #339 posted a comment through a Server Action that re-renders the whole
page: the same element kept playing (Chromium), and the review sheet's counts updated from the server's props with no
event.

Uploads belong to the page that started them: the project layout holds them (#246), and leaving the project ends them
after a confirm (#355).

## Decision
1. **A change on a page is a Server Action that saves and calls `refresh()`** (`next/cache`). The response carries the
   re-rendered page, so every part shows the database's data. Client state holds only what the server doesn't know yet:
   drafts, a drag in progress, upload progress. Use `useOptimistic` where waiting ~200 ms would feel slow (dragging a
   track). Never copy a server prop into `useState` unless it's a draft.
   **Each action is a public endpoint**, as the route it replaces was: it checks the session, validates its input with
   the same `*-rules.ts` function the route used, relies on RLS for the row and maps its refusals to the same messages.
   Only the CSRF check (`isSameOriginJson`, which Next does for actions) and the JSON plumbing go. Each ported flow keeps
   its tamper E2E test.
2. **Route Handlers stay for reads that must run in parallel or outside a page**: the player's signed URLs
   (`/api/mixes/:id/playback`), the email drain, and anything called by something other than our pages. (Server Actions
   run one at a time per tab.)
3. **The four `window` events go.** Three become props after `refresh()`; "open Manage versions" becomes a small context
   on the project page.
4. **The upload queue (`TrackUploads`) lives in the `/projects` layout**, so uploads keep going while the engineer moves
   between projects and the Projects page. Leaving `/projects` or closing the tab still asks first and ends them.
5. **No SPA, no state library, Cache Components stay off** (ADR 0008 holds).

This reverses #72's rule ("anything on a page with a playing mix goes through fetch to a Route Handler").

## Alternatives considered
- **Keep fetch + events (today):** works, but every new part that shows counts, the current version or the order needs
  another listener, and "one part didn't update" bugs keep coming (PR #289).
- **A shared client store (context or `useSyncExternalStore`) with fetch:** removes the events but keeps a second copy of
  server data that must be reset when the server sends newer data. The fallback if (1) fails on Safari.
- **A full SPA** (client data library, Next.js only for routing and signing): the most to learn (cache keys,
  invalidation, a new dependency) and a rewrite of both main pages, for problems a layout and `refresh()` solve.
- **Cache Components with `<Activity>`:** keeps up to 3 pages mounted but hidden; their effects still clean up (which
  aborts uploads), and it brings ADR 0008's Suspense costs back.

## Consequences
- Each change is one request that you can see in the network tab and the function log, and the page shows the
  database's truth. About 130 lines of event plumbing and the routes' CSRF and JSON code go.
- Each change re-runs the page's queries and resends its RSC payload (~38 KB for a one-track page, mostly peaks). Watch
  pages with many versions.
- A change waits for any Server Action already running in the tab (e.g. an upload's `finishUpload`). They're short.
- The #72 and #288 tests assert "no RSC request"; they'd assert "the same `<audio>` keeps playing" instead.
- **Before building:** run the spike's playback test in WebKit and check on an iPhone. If playback stops there, fall back
  to the shared store for the player page.
- Progress for uploads on another project needs a place to show (a tray or a row badge): a mockup first.

## Changelog
| Date | Change | Why |
|---|---|---|
| 2026-12-01 | Created (Proposed) from spike #339. | Ryan asked whether a different model would make the code simpler (#339, epic #354). |
| 2026-12-01 | Decision 1: actions keep the routes' session, validation, RLS and tamper tests. | Claude review of PR #367 (low): "the plumbing goes" could be read as dropping auth checks. |
| 2026-12-01 | Accepted. | Ryan approved after reading the spike (PR #367), accepted in PR #371. Built by #350, #351 and #365. |
