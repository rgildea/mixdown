# Architecture Decision Records

One short file per decision that would be expensive to reverse or that a reviewer
would ask "why?" about. Format: Context → Decision → Consequences. Status is
`Proposed`, `Accepted`, or `Superseded by NNNN`. Copy `template.md` to add one. A superseded ADR moves to
[`archive/`](archive/): kept for the history, no longer binding.

**Every ADR ends with a `## Changelog`.** When a decision is amended, update the ADR body to the
current truth **and** add a changelog row: date, what changed, why (the trigger: a review finding,
a production surprise, new information), and the PR/commit. Never rewrite history in the body
without a row. The point is to look back later and see how solid each decision was: what held,
what changed, and what we learned. A decision that changes completely gets a new ADR that
supersedes the old one, which keeps its changelog.

| # | Decision | Status |
|---|---|---|
| [0001](0001-monorepo-with-docs-and-agent-memory.md) | Monorepo with code, docs and agent memory | Accepted (reviewed) |
| [0002](0002-stack-nextjs-supabase-r2-vercel.md) | Next.js 16 + Supabase + Cloudflare R2 + Vercel | Accepted (reviewed) |
| [0003](0003-audio-in-r2-presigned-urls.md) | Audio in R2 via presigned URLs; ownership checked in Supabase | Accepted (amended 2026-12-05: single PUT kept) |
| [0004](0004-workspace-ownership-and-rls.md) | Workspaces own data; RLS enforces membership; invite-only signups | Accepted (amended 2026-12-29: client accounts, ADR 0034) |
| [0005](0005-client-access-share-link-redeem-rls.md) | Clients: share link → anonymous session → grant → RLS | Accepted (amended 2026-12-29: client accounts, ADR 0034) |
| [0006](0006-schema-as-migrations.md) | Schema and infra as code; preview databases per PR (ADR 0018) | Accepted (amended 2026-11-24) |
| [0007](0007-github-issues-for-planning.md) | GitHub Issues + milestones for planning; Later list as a label | Accepted (amended 2026-12-03) |
| [0008](0008-cache-components-off.md) | Cache Components off (nearly every page is per-request) | Accepted (reviewed) |
| [0009](0009-local-first-development.md) | Local-first dev (Supabase CLI + Mailpit), token_hash magic links, custom SMTP | Accepted (amended 2026-11-24; 2026-12-30: our app sends sign-in email, #976) |
| [0010](0010-waveform-peaks-computed-at-upload.md) | Waveform peaks, loudness + duration computed in the browser at upload; loudness-matched playback | Accepted (amended 2026-12-04: mastering stats, #190) |
| [0011](0011-engineer-profiles-and-studio-badge.md) | Engineer profiles table; Studio badge stored on comments, set by a trigger | Accepted |
| [0012](0012-roles-and-permissions.md) | Studio roles (owner/admin/member) for members; per-song grants for listeners (approve via ADR 0020) | Accepted (amended 2026-12-29: client accounts, ADR 0034) |
| [0013](0013-comment-edit-delete-resolve.md) | Comment edit, delete and resolve through security-definer functions; no direct update/delete grants | Accepted (amended 2026-12-09: range comments, #607; replies 2026-12-20, #266) |
| [0014](0014-notification-email.md) | Notification email: Postgres outbox filled by triggers, sent over SMTP by the Next.js server | Accepted (amended 2026-12-07: files-ready email; 2026-12-23: the client says they've paid, #728; 2026-12-27: withdrawn approvals, #349; 2026-12-29: confirmed addresses, ADR 0034; 2026-12-29: one email for a review and its comments, #931) |
| [0015](archive/0015-song-approver-and-approvals.md) | One approver per song via a personal approver link (no login); approvals log + approved pointer | Superseded by 0020 |
| [0016](0016-archive-and-delete-songs.md) | Projects and tracks: hard delete (database first, then R2), project archive, rename, version names, reorder by definer function | Accepted (amended 2026-11-28) |
| [0017](0017-projects.md) | Every song in one project (single = one track); links and listener grants per project, checked live | Accepted |
| [0018](0018-preview-databases-supabase-branching.md) | A preview database for every PR with Supabase Branching; `mixdown-dev` is production at mixdown.audio | Accepted (amended 2026-12-24: Ryan's account on every preview, #757) |
| [0019](0019-agent-bug-fixer.md) | Agent bug fixer: `agent:go` label → read-only model job → guarded draft PR or `agent:blocked` | Accepted |
| [0020](0020-review-link-approvals.md) | Anyone with the review link submits a review (approve or request changes per track); per-song-version log; studio can record for the client | Accepted |
| [0021](0021-playback-copies-flac.md) | Playback: lossless originals by default, a browser-made FLAC copy only for AIFF; one progressive file per version, no HLS, lossy data-saver copy later | Accepted |
| [0022](0022-server-actions-refresh-and-app-wide-uploads.md) | Changes are Server Actions that `refresh()` the page (no `window` events); the upload queue lives in the `/projects` layout | Accepted |
| [0023](0023-rules-that-must-hold-stay-in-postgres.md) | Rules that must hold against the API stay in Postgres; no move to the app before the beta; simplify the SQL in place | Accepted |
| [0024](0024-one-vocabulary-tracks-and-versions.md) | One vocabulary: `songs` → `tracks`, `mix_versions` → `versions` in database, code and URLs; built last in Sprint 10, no redirects | Accepted |
| [0025](0025-delivery-and-release.md) | Delivery: a pinned release (approved version by default, extra files, free or paid chosen); per project, clients hear Open, Listen only or a preview until release | Accepted (amended 2026-12-23: the client says they've paid, #728) |
| [0026](0026-audio-worker-in-the-app.md) | Upload encodes run on a server: a worker route in the Next.js app runs ffmpeg, queued in Postgres; preview copy first, analysis stays in the browser | Accepted |
| [0027](0027-storage-cap-per-workspace.md) | One storage limit per workspace (20 GB, the free tier), summed by the database from its rows plus a ledger of unfinished uploads and undone deletes; refused before signing; the audio worker clears the ledger | Accepted |
| [0028](0028-review-link-password-and-closing-date.md) | A review link can have a closing date (closes for everyone, reopened by moving it) and a password (bcrypt hash checked when redeeming, adding or changing it asks everyone again, wrong guesses capped per link) | Accepted |
| [0029](0029-album-play-through.md) | Album play-through: one deck per project page; the first track streams, then decoded copies joined to the sample in Web Audio; element play-on as the fallback | Accepted |
| [0030](0030-reference-tracks.md) | Reference tracks: their own table per project (up to 5), played beside the versions with their own playhead and loudness-matched, never reviewed, delivered, emailed or downloaded | Accepted |
| [0031](0031-error-monitoring-and-audio-backup.md) | Production errors go to Sentry (free plan, email alerts); audio copied nightly to a second R2 bucket, deletes kept 30 days | Accepted (amended 2026-12-23: no location, #915) |
| [0032](0032-beta-terms-acceptance.md) | Engineers accept the beta Terms at first sign-in: a row per version accepted, written only by `accept_terms()`; the app gates studio pages | Accepted |
| [0033](0033-what-we-record-about-a-clients-visit.md) | What we record about a client's visit: first and last open per link, and a running total heard per client and version; written through functions, read only by the studio, kept with the link or version | Accepted |
| [0034](0034-client-accounts.md) | Client accounts: a guest can confirm an email with a typed code and is then the same client on every device; no studio, no password, never required | Accepted |
| [0035](0035-captcha.md) | Captcha: Cloudflare Turnstile on Listen and sign-in, out of sight unless in doubt, no way in without it; our own limits on sign-in email, with engineers' share kept apart | Accepted |
