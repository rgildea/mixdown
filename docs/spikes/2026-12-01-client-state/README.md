# Spike #339: a simpler way to keep the page up to date, and uploads that survive navigation

- Date: 2026-12-01 (Sprint 9, epic #354)
- Question: would a different client-state model make Mixdown's code simpler to follow, troubleshoot and explain?
- Recommendation: **keep server-rendered pages (no SPA), and change how a change reaches the page**: a Server Action that
  saves and then calls `refresh()`, so the page re-renders from the database and every part shows the new data. Move
  the upload queue up to the `/projects` layout. Keep Cache Components off. Proposed as [ADR 0022](../../adr/0022-server-actions-refresh-and-app-wide-uploads.md).
- Prototype: branch [`s9/339-prototype`](https://github.com/rgildea/mixdown/tree/s9/339-prototype) (not for merge), with two
  spike tests that pass locally in Chromium.

## The short version

Today, when something changes on the project or review page, the code avoids re-rendering the page, because in Week 2
a re-render stopped the player (#72). To keep the other parts of the page in step, it sends `window` events between
components, and six components keep a "the server said X, but an event since then said Y" copy of the data. That's the
hardest wiring in the app to trace (`docs/architecture.md`, "Hidden wiring").

**The reason for all of it no longer holds.** Since #72 and #159, the player creates its `<audio>` element once and
never lets React touch it again. I changed posting a comment into a Server Action that re-renders the whole page, and
ran the #72 test against it: the same `<audio>` element keeps playing, the time keeps advancing, and the review sheet's
"1 comment from you" updates from the server's data with no event (prototype B below). The page already relies on
this: 14 places call `router.refresh()` today (after Manage versions, rename, delete track, every upload), with the
player on the page.

So the simplest model is the one Next.js is built around: **the database is the truth, the server renders it, and
after a change the page renders again.** Client state is only for what the server doesn't know yet: drafts, a drag in
progress, an upload's progress.

## What I compared, on one real example

The example from #339: **a client posts a comment, and the review sheet's "comments from you" count updates.**

### A. Today: fetch to a Route Handler, then `window` events

```
MixReview  --fetch POST /api/comments-->  route.ts  --insert-->  Postgres
MixReview: add the returned row to its own comment state
MixReview: recount per version (useMemo), then dispatch COMMENT_COUNTS_EVENT on window
ReviewSheet / RecordReview / ChangeRequests: each listens, and keeps its own copy of the counts
```

- **Moving parts:** the route (63 lines, with its own CSRF check because Route Handlers don't get Next's), the fetch and
  JSON typing in the component, a counts memo and a dispatch effect in `MixReview`, and a listener plus a copied state in
  each of 3 receivers. Across the 4 events, about **130 lines in 9 files** are event plumbing, and the same "server
  value unless an event since then" overlay is written 6 times (`useLiveCurrentVersion`, `useOpenComments`,
  `useCurrentVersion` in the studio sheet, `made` in Manage versions, `madeCurrent` in the player, `useTrackOrder`).
- **Learning needed:** little per piece, but the flow isn't visible in the code: you search for the constant to find
  who listens.
- **When it breaks:** "one part didn't update" means checking that the sender fired and each listener filtered right
  (architecture.md tells you to reload the page to see the truth). Bugs like PR #289's stale track numbers came from
  a part nobody had wired to the event.
- **Cost to keep:** nothing to change now; each new part that shows comment counts, the current version or the order
  needs its own listener.

### B. Server Action + `refresh()` (recommended)

```
MixReview  --postComment() Server Action-->  insert, refresh()  (one request)
the same response carries the re-rendered page: every part gets fresh props
```

Prototype B (on `s9/339-prototype`): `app/comment-actions.ts` (the route's insert and name-saving, minus the CSRF check
Next does for actions, plus `refresh()`), `MixReview` calls it and takes the server's comments whenever new props
arrive, and `ReviewSheet` reads its count straight from props: its listener and copied state are gone (12 lines become
2).

- **Moving parts:** one action function and the components' props. No events, no copies of server data.
- **Learning needed:** Server Actions (`"use server"`), `refresh()` from `next/cache`, and one React rule: never copy
  a prop into `useState` unless it's a draft. `useOptimistic` only where waiting for the server would feel slow
  (dragging a track is the one place today).
- **When it breaks:** one request in the network tab (it has a `Next-Action` header), the action's error in the Vercel
  function log, and the page you see is what the database says. No hidden wiring.
- **Measured** (local, `next dev`, a one-track project): click to comment on screen **~215 ms**, against **~245 ms**
  for today's fetch; the response is ~38 KB (the page's RSC payload, mostly the waveform's peaks) against 313 bytes.
  The server runs the page's queries again (6–8 reads) on every change. That's fine at our scale; a page with many
  versions sends more peaks each time, which is the first thing to watch.
- **Cost to switch:** about 12 fetch-plus-route pairs (`comments`, `current-version`, `review`, `review/record`,
  `review/withdraw`, `order`, `archive`, track rename and delete, version delete, project edit and delete), one flow per
  PR. 7 of them already end in a second request, `router.refresh()`, so they become shorter. Reads that must run side by side stay Route
  Handlers (the player's `/api/mixes/:id/playback`, the email drain). **About 130 lines of events and overlays go away,
  and the routes' CSRF checks and JSON plumbing with them.**
- **Watch out for:**
  - **Server Actions run one at a time per browser tab** (Next's docs, "Sequential dispatch"). The upload's
    `createUploadUrl` / `finishUpload` already are actions, so with 3 uploads at once (#338) they take turns, and a comment
    posted while an album uploads waits for them. They're short (tens of ms each), so it's fine, but it's a reason to
    keep long work out of actions.
  - **Two tests assert "no re-render"** (#72's playback test, #288's reorder test): they check `rsc` requests are empty.
    Under B they'd assert what users care about instead: the same `<audio>` keeps playing. That changes what a test
    asserts, so it's Ryan's call in #350.
  - **Not verified on Safari or an iPhone.** #288's notes say a refresh *may* have stopped playback on Safari, which
    nobody reproduced, and that was before #159 made the player's element permanent. The prototype test should run in
    WebKit and on a phone before #350 is built (Ryan's Mac, `--project` with WebKit added, or a run-through).

### C. A shared client store (context or `useSyncExternalStore`)

Keep fetch and Route Handlers, and replace the events with a small provider around the page (the project page already
has one client parent, `ProjectDrop`, around everything). `MixReview` writes comments into it; the sheets read counts
from it.

- **Moving parts:** a provider (~40–60 lines) that copies the server's comments, current versions and order on first
  render, plus the writes from each mutation. The events go, but the copies don't: the store is a second source of
  truth beside the server, and it has to be reset when the server sends newer data (the same overlay problem in one
  place).
- **Learning needed:** context and when it re-renders, or `useSyncExternalStore`.
- **When it breaks:** better than events (the provider is one file to read), but "the store and the database disagree"
  is still a class of bug.
- **Cost:** about the same as B for #350, but it keeps the 12 routes and their plumbing. Worth it only if B fails on
  Safari.

### D. A full SPA

Client components fetch their own data (supabase-js in the browser, which RLS already makes safe, plus a cache library
such as TanStack Query or SWR), and Next.js only routes, signs in and signs URLs.

- **Moving parts:** a data library (a new dependency, so an ADR), query keys and their invalidation for every change,
  loading and error states in every component, and two data paths (browser for data, server for signed URLs and
  email).
- **Learning needed:** the most of the four: cache keys, stale times, invalidation, and how supabase-js and RLS behave
  from the browser.
- **When it breaks:** "the list is stale" becomes a question about which key wasn't invalidated.
- **Cost:** a rewrite of both main pages and their data loading (most of `app/projects/[id]/page.tsx`,
  `app/review/[projectId]/page.tsx` and the components they feed), weeks rather than days. The E2E tests would mostly
  survive, since they test behaviour.
- **What it would buy:** instant navigation and uploads that survive everything. The second needs only a layout (below).
  Not recommended: it's the least simple option, for problems we can solve with less.

### Newer Next.js features I looked at and don't recommend now

- **Cache Components** (ADR 0008 turned them off). With them on, Next keeps up to 3 visited pages mounted but hidden
  (React `<Activity>`) and restores them on Back. That doesn't keep uploads alive: a hidden page's effects are cleaned
  up, which is where our uploads abort, and the 4th page evicts the oldest. It also brings ADR 0008's costs (a
  `<Suspense>` boundary around every request read) and new rules (reset dialogs and messages when hidden, a hidden
  page's `<audio>` keeps its state). ADR 0008 still holds.
- **`revalidatePath` / `updateTag`**: they only matter with cached data, which we don't have. `refresh()` is the one we
  need.
- **Parallel and intercepting routes**: they'd suit Manage versions as a URL-addressable dialog, but they add a routing
  concept to solve a 15-line problem. Not now.

## Uploads that keep going while you navigate

**Prototype U** (on `s9/339-prototype`): `TrackUploads`, the queue that already holds the project page's uploads, moves
from `app/projects/[id]/layout.tsx` to `app/projects/layout.tsx`. Each upload remembers its project, so the "N
uploading" line and Cancel all only count the project on screen. That's the whole change: **+17, −15 lines**, because
the uploader (`createMixUploader`) was already independent of React and keyed by track.

The spike test (`e2e/spike-339-uploads.spec.ts`) drops a file on project 1, holds its upload to storage, opens the
Projects page and project 2 (no confirm, no "uploading" line there), comes back to project 1, sees "1 uploading" in the
same upload (one storage request, never restarted), lets it finish, and the new track has its mix.

What it doesn't do yet, and what each needs:

| Gap | What I'd do | Mockup? |
|---|---|---|
| Nothing shows progress while you're on another project or the Projects page | A small tray in the header ("2 uploading · Night drive"), or a badge on the project's row on the Projects page | **Yes**: new UI |
| Leaving `/projects` (Profile, sign out, a review page) still ends uploads | Keep asking (`useUnloadWarning` with `keepWithin: "/projects"`, as the prototype does). Moving the queue to the root layout would cover Profile too, but the client review pages don't need it | No |
| Closing or reloading the tab ends uploads | Unchanged: the browser's own prompt. Uploads can't survive a closed tab without resumable uploads, which R2's presigned PUTs don't give us | No |
| New project's own upload list (#328) still stops when you leave | It uses its own `useMixUpload`; under #351 it hands its files to the shared queue and opens the project, as a drop on a Projects row already does | Probably not: rows already show progress on the project page |
| A drop on a Projects row hands files over through a module variable (`handOverFiles`) and navigates | With the queue in the layout, the Projects page can call `addTracks` itself | No |
| A finished upload calls `router.refresh()` on whatever page you're on | Harmless (that page re-renders); refresh only when you're on the upload's project | No |

**Workers.** The SHA-256 already reads 2 MB at a time with an `await` between slices, and the waveform scan uses the
browser's `decodeAudioData`, which only exists on the page (not in a Worker). Both keep running during in-app
navigation, because a client-side navigation doesn't stop JavaScript. Moving the hash to a Worker would only smooth the
page while a big file hashes; nobody has reported jank, so leave it.

**#338 and #329.** The cap of 3 is per queue, so with one queue it becomes 3 across all projects, which is what the
browser's connection limit wants anyway. A drop on a Projects row can go straight into the queue.

## The four `window` events under B

| Event | Under B |
|---|---|
| `COMMENT_COUNTS_EVENT` | Gone: counts are props, fresh after each comment change's `refresh()` (prototype B does the review sheet) |
| `CURRENT_VERSION_EVENT` | Gone: Make current becomes an action with `refresh()`; the player, sheet, Manage versions and change requests read `currentVersionId` from props |
| `TRACK_ORDER_EVENT` | Gone: the reorder saves in an action with `refresh()`. The sheet keeps the dragged order with `useOptimistic` until the server's arrives (~200 ms), and the heading and Record review read the server's |
| `MANAGE_VERSIONS_EVENT` | Not data, a command ("open this dialog"). Replace with one small context on the project page that holds `openManageVersions(songId)` |

## One way to add audio (#351)

With the queue in the `/projects` layout, all five entry points can end the same way: **check the files, create the
tracks, call `addTracks` (or `send` for a new version), and show progress in the project's rows.** New project and Add
track then only differ in their forms, and the shared part is the queue's own `addTracks`, which already exists. Move
`upload-actions.ts` to `app/projects/` at the same time.

## Follow-up stories

Filed as `later` (numbers in the PR):

1. **#350, rewritten**: replace the 4 events by moving page mutations to Server Actions + `refresh()`, one flow per PR,
   starting with comments (prototype B). First step: run the spike test in WebKit and on an iPhone.
2. **#351, updated**: one add-audio path through the shared queue, New project included.
3. **New: uploads keep going across projects** (the prototype, with the tray or row badge from a mockup pass).
4. **New, chore: refresh only the upload's own project** when an upload finishes elsewhere. Folded into 3 if small.

## How I checked

- Read Next 16.4's own docs in `node_modules/next/dist/docs/` (Server Actions, `refresh`, preserving UI state, the
  interactive-apps and single-page-apps guides).
- Prototype B: the #72 playback test, adapted to the action (`e2e/spike-339.spec.ts`), and the review test that checks
  "1 comment from you" after posting (`review.spec.ts`, "two guests review…"): both pass.
- Prototype U: `e2e/spike-339-uploads.spec.ts` passes.
- Both prototypes together against 8 existing spec files (drop on project, comments, comment actions, review, record
  review, upload, new project files, project page): **48 passed, 2 failed, both expected**: #355's test asserts a confirm
  when leaving for Projects (the prototype no longer asks), and #72's test waits for `POST /api/comments` (the prototype
  posts by action).
- Timings are from a local dev server in the cloud session, a few runs each: compare them with each other, not with
  production.
- Not checked: Safari, iPhone, Firefox; a project with many versions (payload size); production build timings.
