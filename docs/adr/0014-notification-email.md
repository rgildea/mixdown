# 0014. Notification email: an outbox in Postgres, sent over SMTP by the Next.js server

- Status: Proposed
- Date: 2026-11-23
- Decided by: (Ryan, pending; drafted by AI for #120)

## Context
Sprint 4 needs one notification: **email the studio when a client comments** (#116). Sprint 5 adds approval
emails, including receipts to the approver link's typed address (#171, ADR 0015), and settings with a daily digest
and unsubscribe links (#79). Constraints:

- **No service-role key in the app** (PROJECT.md; Ryan kept it out again in ADR 0015). The commenter is often an
  anonymous client whose session can't read the studio's emails, and must never be able to.
- **Nothing Vercel-only** (ADR 0002). Hosted email already goes through custom SMTP on Resend's free tier for auth
  mail (ADR 0009); locally Mailpit catches everything and E2E reads it through its API.
- A send must never slow or fail the comment (#116).
- Emails carry no audio link and nothing that opens the song without signing in (#116).
- The repo is public: no addresses in code or fixtures.

## Decision
**The database decides who gets what; the Next.js server only sends.**

1. **Outbox.** `private.email_outbox` (no grants to `anon` or `authenticated`): `id`, `kind` (`client_commented`
   now; `approval_*` in #171), `recipient_user_id` *or* `recipient_email` (one of the two, by check; the email form is
   for the approver receipts), `song_id` (FK, `on delete cascade`: a deleted song takes its pending mail with it),
   `since` (the first unsent event's time), `created_at`, `sent_at`, `attempts`, `last_error`. No comment ids or text.
2. **Trigger, one pending row per recipient and song.** An `after insert` trigger on `comments` (definer,
   `search_path = ''`) runs when `author_is_studio` is false. For each member of the song's workspace it adds a
   `client_commented` row **unless that member already has an unsent one for this song**, so a burst of comments
   becomes one email. It's in the comment's own transaction, so a comment never exists without its notification,
   and the commenter never sees who was notified.
3. **Worker functions, gated by a key.** `email_claim_batch(p_key text, p_limit int)` and
   `email_mark_sent(p_key, id)` / `email_mark_failed(p_key, id, error)` are definer functions callable by
   `authenticated` and `anon`, but they do nothing unless `p_key` matches the `email_worker_key` secret in Supabase
   Vault. Claim resolves addresses (`auth.users.email`) and the content at send time: the song, and every client
   comment on it created at or after `since` **that still exists**, with its current text (an edited comment shows
   its new text; a deleted one is left out). A row with nothing left to report is marked sent without sending.
   Claim locks the rows it returns (`for update skip locked`, `attempts + 1`) and **skips a recipient and song mailed
   in the last 10 minutes**, so a client can trigger at most 6 emails an hour per song per member, whatever they post
   through the API.
   The key is a server-only env var `EMAIL_WORKER_KEY`, read only in `src/lib/email.ts` (`import "server-only"`), like
   the R2 credentials. Each environment stores its own key in Vault once, by hand (documented next to the
   email-template paste step).
4. **Sender.** `src/lib/email.ts` sends over **SMTP** with nodemailer: Resend SMTP on hosted (the same account as
   auth mail, a separate API key), Mailpit's SMTP port locally (exposed in `supabase/config.toml`). Templates are
   plain TypeScript functions returning text and simple HTML.
5. **When it runs.** The comments Route Handler calls the sender in `after()` (Next.js runs it once the response has
   been sent), so posting returns as fast as today and a failed send is only logged. A **GitHub Actions schedule**
   (every 15 min) calls `POST /api/email/drain` on **production** with the key, to retry failures, rows held back by
   the 10-minute rule, and anything `after()` missed. Previews sit behind Vercel Deployment Protection, so on hosted
   dev only `after()` sends. Rows give up after 5 attempts. #79's daily digest uses the same route on a daily
   schedule. GitHub pauses scheduled workflows after 60 days without repo activity and may run them late; acceptable
   for a retry path, and pg_cron + pg_net can replace it without changing anything else.
6. **Content.** Song title, then for each new comment its version, timecode, first 500 characters and author's display name, and a
   link to the song page, which needs the engineer's sign-in. No audio or share links, no recipient list.
7. **Unsubscribe (#79, shape only):** an HMAC-signed token per user and kind in each email, checked by a Route
   Handler that changes only that user's setting. No sign-in needed; a token can't touch anyone else.

### Tests
- pgTAP: `authenticated`, `anon` and an active grantee can't read or write `email_outbox`; the worker functions
  return nothing with a wrong or missing key; a client comment adds one row per studio member, a second one before
  the send adds none, and a studio comment adds none; claim skips a recipient and song mailed under 10 minutes ago;
  a deleted comment is left out, and a row with no comments left is marked sent. Each fails when loosened.
- E2E against Mailpit: a client comments, the engineer's inbox has the email with the right song and timecode; the
  email contains no `/s/` or R2 URL.
- Unit: template rendering and the 500-character cut in `apps/web/unit/`.

## Alternatives considered
- **Send directly in the Route Handler's `after()`** without an outbox: simplest, but the anonymous client's session
  can't read members' emails, so it would need the service-role key; and a lost send is lost for good.
- **Supabase Edge Function triggered by a Database Webhook (pg_net):** keeps the service role inside Supabase and
  needs no key in the app, but adds a Deno runtime, a second deploy (`supabase functions deploy`) and its own local
  setup and CI steps. Worth revisiting if sends outgrow the Next.js server.
- **A transactional email API (Resend's HTTP API) instead of SMTP:** nicer errors, but locally it needs a fake API
  or a mode switch, while SMTP works with Mailpit unchanged. The sender module hides the choice, so it can change later.
- **Supabase cron (pg_cron + pg_net) to call the drain route:** fine too; GitHub Actions is already in use (CI) and
  keeps the schedule in the repo.

## Consequences
- Secrets, all server-only and documented in `apps/web/.env.example`:
  - `EMAIL_WORKER_KEY`: Vercel env (production, plus Preview for hosted dev), Supabase Vault (each project), and a
    GitHub Actions secret for the schedule. Leaking it lets someone read pending notifications (addresses and
    comment text), so it is rotated like the R2 keys.
  - `SMTP_HOST` / `SMTP_USER` / `SMTP_PASS` / `EMAIL_FROM`: Vercel env only.
  - `UNSUBSCRIBE_SIGNING_KEY` (HMAC for #79's links): Vercel env only, added with #79.
- Notifications are at least once: a crash between send and mark can send twice. Acceptable for alerts.
- Resend free tier: 100 emails/day, 3,000/month, shared by everything on the account. Notifications use a
  **separate Resend account** (its own SMTP key and quota) so that a flood of notifications can never block
  magic-link sign-in mail. The one-email-per-burst rule and the 10-minute gap keep a scripted client to a few
  emails an hour per song.
- Every new email kind is a trigger (or a definer function) adding outbox rows plus a template; nothing else changes.

## Changelog
| Date | Change | Why |
|---|---|---|
| 2026-11-23 | Created (Proposed). | Sprint 4 kickoff (#12): blocks #116; #171 and #79 follow in Sprint 5. |
| 2026-11-23 | One pending row per recipient and song plus a 10-minute gap; content read at send time, deleted comments left out; separate Resend account for notifications; full secrets list; drain targets production only. | Claude review on PR #182: an API-scripted client could exhaust the shared Resend quota and block sign-in mail. |
