# 0031. Production errors go to Sentry (free plan); audio is copied nightly to a second R2 bucket, deletes kept 30 days

- Status: Accepted (RG, 2026-12-19)
- Date: 2026-12-19
- Spike: #732, [write-up](../spikes/2026-12-19-beta-operations.md)

**Value:** before the first invite (#145), RG hears about a production error by email instead of from a client, and
audio lost from R2 while its rows remain (a bug, a bad script, a leaked token, a wiped bucket) can be put back. It does
**not** undo a track or project deleted in the app: those rows are gone too (ADR 0016), and Supabase restores only the
whole project, rolling back everyone's later changes. Undoing an app delete would be a trash feature, not this. **Cost:** $0/month today. Sentry's free
plan can't be billed (past 5,000 errors a month, the rest of the month goes unrecorded; the paid step is Team,
$29/month or $26 billed yearly). The backup doubles the audio bytes in R2: free while the total stays under 10 GB,
then about $0.015 per GB of audio per month ($0.0185 from 15 March 2027), e.g. $0.30/month at 20 GB of audio. One
new dependency (`@sentry/nextjs`) and a nightly GitHub Actions job (no minutes charged on a public repo).

## Context
Nothing reports production errors today: a thrown Server Action shows the client an error page and RG never sees it,
and the audio worker writes its errors to job rows nobody reads unless they look (ADR 0026 point 10). Supabase's
daily backups (Pro, 7 days) hold the database only. R2 holds the audio and has no versioning (it answers 501 to
`PutBucketVersioning`); its bucket locks would refuse the hard deletes that ADR 0016 and ADR 0027 make. The beta also
starts with a deliberate wipe of production (#738). Prices and sources are in the write-up, read 2026-12-19.

## Decision
1. **Errors go to Sentry**, one project, on the free Developer plan, through `@sentry/nextjs` (latest stable; 11.28.0
   today, peer `next ^16`).
   - Server: `onRequestError` in `instrumentation.ts` (Server Components, Route Handlers, Server Actions, the proxy),
     plus one `captureException` in each catch of the audio worker that records a failure, and the console
     integration at level `error` on the server, so errors we log and carry on from are seen too.
   - Browser: `instrumentation-client.ts` and `app/global-error.tsx`.
   - Nothing private leaves: IP, request bodies and URL query strings off (`dataCollection`), and the visitor's time
     zone and locale dropped in `beforeSend`. No report keeps a location: Sentry works one out from the IP address a
     report arrives from, even with its "Prevent Storing of IP Addresses" setting on, so the Sentry project carries a
     scrubbing rule, `[Remove] [Anything] from [$user.geo.**]`. One helper, used by
     `beforeSend` and `beforeBreadcrumb`, rewrites every URL, breadcrumb and transaction name: query strings dropped
     (a signed R2 URL carries its signature there) and every `[token]` path segment replaced by `[token]` (today
     `/s/`, `/unsubscribe/` and `/api/unsubscribe/`; a review link token opens a client's project), from a
     list of token route prefixes, with a unit test that finds every `[token]` folder under `src/app` and fails when one
     is missing from the list. A test throws on each token route and checks the event holds no token. No session replay, no tracing.
   - The Terms page's "Who processes it" list gains Sentry (error reports) in the same PR as the SDK.
   - Alerts: Sentry's default email on a new issue, to RG.
   - Env: `NEXT_PUBLIC_SENTRY_DSN` (public by design) and `SENTRY_AUTH_TOKEN` (build only, for source maps), in
     `apps/web/.env.example`. Local and preview builds without a DSN send nothing.
2. **Audio is copied nightly to `mixdown-backup`**, a second R2 bucket in the same account, by a scheduled GitHub
   Actions workflow running `rclone sync` from `mixdown-dev` into `current/`, with `--backup-dir deleted/<date>`.
   A lifecycle rule on the backup bucket deletes `deleted/` objects after 30 days.
   - Two R2 tokens only for this job: read-only on `mixdown-dev`, read and write on `mixdown-backup`. The app's token
     never sees the backup bucket.
   - Restore steps live in the beta runbook (#737): copy back only keys that still have rows (the usual case: rows
     kept, object lost). After a whole-project database restore, each key a row names is copied back from `current/`,
     else from the newest `deleted/<date>/` that holds it (within the 30 days). A reconcile step then keeps every
     object whose key a row still names (the three keys on `versions`, `delivery_files`, any `private.storage_pending`
     row) and deletes the rest, so no stored byte goes uncounted (ADR 0027). This one-off delete outside the audio
     worker is an exception to ADR 0027 point 4, allowed because nothing counts those objects.

## Alternatives considered
- PostHog error tracking (100,000 exceptions a month free): an analytics product first, more wiring for server
  errors and alerts, and no analytics need yet.
- Vercel's logs and Observability: tied to Vercel, which the spike ruled out.
- Bucket locks on production: refuse every delete for the lock period, which breaks hard delete and the ledger.
- Soft delete in the app (a `trash/` prefix): covers the app's own deletes only, not a script, a leaked token or the
  wipe, and changes the delete path two ADRs depend on.
- A copy at another provider: survives losing the Cloudflare account, at the cost of another account and bill; the
  same rclone command takes another remote if that risk grows.
- A Worker on R2 event notifications: closes the same-day window, with a Queue and a Worker to run. Nightly is enough
  for a beta.

## Consequences
- RG gets error emails from the first deploy after #735; a noisy `console.error` is fixed where it is logged.
- 5,000 errors a month is the ceiling on the free plan. If it is reached, errors go unrecorded until the month resets;
  moving to Team ($29/month) is RG's call then, not automatic.
- A file uploaded and deleted on the same day, between two runs, can't be recovered.
- Undoing a track or project deleted in the app is not covered: getting it back means a whole-project database
  restore that loses every workspace's later changes, so in practice it won't be used for one mistake. A trash
  (soft delete for some days) would be its own feature and ADR, if wanted before the beta.
- The backup's storage counts against R2's free 10 GB first, so production audio is billed sooner than before.
- Preview deployments keep their own bucket (#209) and are not backed up; version preview copies are in production
  and are.

## Changelog
| Date | Change | Why |
|---|---|---|
| 2026-12-19 | Created (Proposed). | Spike #732 for the private beta (#145). |
| 2026-12-19 | Accepted by RG (card). Review rounds on PR #805 added: path-token scrubbing, Terms processor list, what the backup recovers, ledger-safe restores. | PR #805 review. |
| 2026-12-23 | No report keeps a location: the Sentry project removes `$user.geo.**`, and the app drops the visitor's time zone and locale. | #915: the first real production error held a city, with no IP address in it. Sentry works the location out before its IP setting applies. |
