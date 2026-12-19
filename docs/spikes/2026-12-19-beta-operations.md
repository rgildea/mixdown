# Spike #732: beta operations, error monitoring and audio recovery

- Date: 2026-12-19 (Sprint 18, epic #799)
- Questions: (1) which tool tells RG about production errors, by email, at what cost? (2) how does a deleted or lost
  audio file in the production R2 bucket come back, at what cost?
- Result: [ADR 0031](../adr/0031-error-monitoring-and-audio-backup.md), **Accepted** by RG 2026-12-19 (both recommendations).

## Recommendations

1. **Errors: Sentry, free Developer plan, `@sentry/nextjs`.** It is the common default for Next.js, hooks the
   framework's own error hook (`onRequestError`) so Server Components, Route Handlers, Server Actions and the browser
   are covered without wrapping each one, emails on a new issue, and the free plan has no way to be billed.
   **$0/month.** Past 5,000 errors a month new errors are not recorded until the month resets; the paid step is Team,
   $29/month ($26 billed yearly).
2. **Audio: a nightly copy to a second R2 bucket, kept 30 days after a delete.** R2 has no versioning, so the copy
   is the only way back for audio lost while its rows remain (a bug, a bad script, a leaked token, a wiped bucket).
   It does not undo a delete made in the app: the rows go too, and a Supabase restore is whole-project. A scheduled GitHub Actions job
   runs `rclone sync` with a "deleted" folder per night; a lifecycle rule on the backup bucket empties that folder
   after 30 days. **$0/month today** (under R2's free 10 GB); it doubles the bytes stored, so each GB of audio costs
   about $0.015/month more ($0.0185 from 15 March 2027). Actions minutes are free: the repo is public.

## 1. Error monitoring

What the issue asks: one tool, the common default, set up in 30 minutes, not tied to Vercel, server and browser
errors, an email alert, every cost stated.

**Sentry** (read 2026-12-19, [pricing](https://sentry.io/pricing/), [PAYG note](https://intercom.help/sentryio/en/articles/13964878-how-does-pay-as-you-go-work)):

| | Developer (free) | Team |
|---|---|---|
| Price | $0 | $29/month, $26/month billed yearly |
| Errors | 5,000 a month | 50,000 a month, then pay as you go from $0.000363 an error |
| Users | 1 | unlimited |
| Email alerts | yes | yes, plus Slack and other tools |
| Lookback | 30 days | 90 days |
| Past the quota | pay as you go "is not available on the free Developer plan", so it can't be billed; errors over the quota are dropped until the month resets (Sentry's rule for data past the budget) | dropped past the budget you set |

Setup for Next.js 16 ([Sentry manual setup](https://docs.sentry.io/platforms/javascript/guides/nextjs/manual-setup/),
[Next.js instrumentation](https://nextjs.org/docs/app/api-reference/file-conventions/instrumentation)):
`@sentry/nextjs` 11.28.0 (latest, 2026-12-17) lists `next ^16` as a peer. Five small files: `instrumentation.ts`
(exports `onRequestError`, which Next.js calls for errors in Server Components, Route Handlers, Server Actions and
the proxy), `instrumentation-client.ts`, the server config, `app/global-error.tsx`, and `withSentryConfig` in
`next.config.ts` with `SENTRY_AUTH_TOKEN` at build time for readable stack traces. Nothing in it needs Vercel.

What it doesn't catch by itself, from reading our code:

- **The audio worker** catches its own errors and writes them to the job row (ADR 0026 point 10), so nothing reaches
  `onRequestError`. Its catch blocks need one `captureException` each (4 places in `src/lib/audio-worker.ts`).
- **Errors we log and carry on from**: 30 files call `console.error`. The SDK's console integration, at level
  `error` on the server, sends those too. If that turns out noisy, the fix is in the code that logs, not a filter.

Privacy, which the build story's Done when already checks: the SDK sends the user's IP, request bodies and URL query
strings by default. Turn those off (`dataCollection`), and strip query strings from URLs in breadcrumbs, because a
signed R2 URL carries its signature there, and replace every `[token]` path segment (`/s/<token>` opens a client's
project; `/unsubscribe/<token>`, `/api/unsubscribe/<token>`) in event URLs, breadcrumbs and transaction names, with one helper and a test.
No session replay and no tracing: both cost quota and record more than we need. Sentry joins the Terms page's
processor list in the same PR.

**Why not the others**
- **PostHog error tracking** (100,000 exceptions a month free, [pricing](https://posthog.com/docs/error-tracking/pricing)):
  more free volume, but it is an analytics product first; server-side capture and alerting are more hand wiring, and
  we have no analytics need yet. Worth a look if product analytics is ever wanted.
- **Vercel's own logs and Observability**: the issue rules out a Vercel-only tool.

## 2. Audio recovery

**What R2 offers today** (read 2026-12-19):

- **No object versioning.** R2 answers `PutBucketVersioning` and `ListObjectVersions` with 501 Not Implemented
  ([Teleport PR, 2026-10-22](https://github.com/gravitational/teleport/pull/69913)). Nothing to switch on.
- **Bucket locks** ([docs](https://developers.cloudflare.com/r2/buckets/bucket-locks/)) refuse deletes for a set time
  (409 `ObjectLockedByBucketPolicy`). On our bucket that breaks hard delete (ADR 0016) and the storage ledger's
  clean-up (ADR 0027): every delete would fail for the lock period. Not usable on the production bucket.
- **Lifecycle rules** ([docs](https://developers.cloudflare.com/r2/buckets/object-lifecycles)) delete or move objects
  by prefix and age. Useful on a backup bucket, not a backup by themselves.
- **Supabase's daily backups** (Pro: last 7 days) hold the database only, not files, and a restore takes the whole
  project down while it runs ([docs](https://supabase.com/docs/guides/platform/backups)).

**Prices** ([R2 pricing](https://developers.cloudflare.com/r2/pricing/), read 2026-12-19): Standard storage
$0.0185/GB-month, but accounts that started paying before 1 January 2027 keep $0.015 until 15 March 2027. The first
10 GB-month, 1 million Class A and 10 million Class B operations a month are free, per account. Egress is free.
Infrequent Access is $0.01/GB-month but has a 30-day minimum, a $0.01/GB retrieval fee and no free tier, so it saves
nothing at our size.

**The recommendation: nightly copy to `mixdown-backup`**

```
rclone sync r2:mixdown-dev r2:mixdown-backup/current --backup-dir r2:mixdown-backup/deleted/<date>
```

- A file deleted from production moves, at the next run, from `current/` to `deleted/<date>/`; a lifecycle rule
  deletes `deleted/` objects 30 days later. The app never overwrites a key (uploads send `If-None-Match`, #21), so
  "deleted" is the case that matters.
- Runs as a scheduled GitHub Actions workflow (public repo: no minutes charged) with its own two R2 tokens:
  read-only on `mixdown-dev`, read and write on `mixdown-backup`. The app's token never touches the backup.
- **Restore one file** whose rows still exist (object lost by a bug or script):
  `rclone copyto r2:mixdown-backup/deleted/<date>/<key> r2:mixdown-dev/<key>`; seconds.
  **Restore everything** (a wiped bucket): `rclone copy r2:mixdown-backup/current r2:mixdown-dev`; time depends on
  the bytes, R2 to R2 with no egress charge.
- **What it doesn't do**: undo a delete made in the app. Hard delete removes the rows first (ADR 0016), and Supabase
  restores only the whole project, rolling back every workspace's later comments, uploads and reviews. So a track
  deleted by mistake in the app is, in practice, gone; a trash (soft delete) would be its own feature.
- **Restores stay inside the storage ledger** (ADR 0027): copy back only keys that have rows, from `current/` or else the newest
  `deleted/<date>/` that holds them (a restored database can name files deleted since); after a whole-bucket
  copy, delete only objects whose key no row names (`versions`' three keys, `delivery_files`, `private.storage_pending`).
- **Window**: a file uploaded and deleted on the same day, between runs, is never copied.

**Cost at sizes that matter** (Standard, $0.015/GB-month; $0.0185 from 15 March 2027). The backup holds about the
same bytes as production, plus up to 30 days of deletes:

| Production audio | Production alone | With backup | Backup adds |
|---|---|---|---|
| 5 GB | $0 | $0 (10 GB, all free) | $0 |
| 20 GB (one studio at the ADR 0027 cap) | $0.15 | $0.45 | $0.30 ($0.37 from March) |
| 100 GB (five full studios) | $1.35 | $2.85 | $1.50 ($1.85 from March) |

Operations: a nightly run lists both buckets (a Class A call per 1,000 keys) and copies only new files, well inside
the free million a month. **Today's production storage is not known from here** (no Cloudflare access from this
session); RG reads it in the R2 dashboard and #736 writes it down, as its Done when asks.

**Why not the others**
- **Soft delete in the app** (move to a `trash/` prefix, expire after 30 days): covers deletes the app makes, not a
  bad script, a leaked token or the wipe (#738), and it changes the delete path that ADR 0016 and 0027 depend on.
- **A copy at another provider** (Backblaze B2 and the like): also survives losing the Cloudflare account, but adds
  an account and a bill for a risk that is small during a private beta. Easy to add later: rclone takes the same
  command with another remote.
- **A Worker on R2 event notifications** copying each upload as it lands: closes the same-day window but adds a Queue,
  a Worker and their limits to run; nightly is enough for a beta.

## Probe

Run in this container (2026-12-19), rclone 1.72.1 against two buckets on the S3 server we use locally (RustFS
1.0.6, as in `scripts/db-start.sh`): upload two files, sync, delete one and overwrite the other, sync again with
`--backup-dir`, restore the deleted one.

```
current/ws1/t1/b.flac                      (the new b)
deleted/2026-12-20/ws1/t1/a.wav            (the deleted file)
deleted/2026-12-20/ws1/t1/b.flac           (the old b)
restored a.wav md5 0ead8781… = original 0ead8781…
```

## Not checked

- **The sync on real R2.** The probe ran on RustFS, not R2; the restore test in #736 is the first R2 run. rclone
  lists R2 as a supported S3 provider.
- **Whether a restored file keeps its stored SHA-256** (ADR 0003): a plain copy may not carry the checksum. The app
  reads it once, when the upload is added, so a restored file should still play and download; #736 checks it.
- **Sentry's free-plan behaviour at the quota** beyond the docs quoted above, and **the browser bundle size** the SDK
  adds: the build story (#735) measures it with `npm run build`.
- **A Sentry account**: none was made; signing up is RG's step in #735.
