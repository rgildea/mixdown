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
   for the approver receipts), `payload jsonb` (ids only: song, version, comment), `created_at`, `sent_at`,
   `attempts`, `last_error`.
2. **Trigger.** An `after insert` trigger on `comments` (definer, `search_path = ''`) adds one row per member of the
   song's workspace when `author_is_studio` is false. It's in the comment's own transaction, so a comment never
   exists without its notification, and the commenter never sees who was notified.
3. **Worker functions, gated by a key.** `email_claim_batch(p_key text, p_limit int)` and
   `email_mark_sent(p_key, id)` / `email_mark_failed(p_key, id, error)` are definer functions callable by
   `authenticated` and `anon`, but they do nothing unless `p_key` matches the `email_worker_key` secret in Supabase
   Vault. Claim resolves addresses (`auth.users.email`) and display fields (song title, version, timecode, comment
   text, author name) at send time, and locks the rows it returns (`for update skip locked`, `attempts + 1`).
   The key is a server-only env var `EMAIL_WORKER_KEY`, read only in `src/lib/email.ts` (`import "server-only"`), like
   the R2 credentials. Each environment stores its own key in Vault once, by hand (documented next to the
   email-template paste step).
4. **Sender.** `src/lib/email.ts` sends over **SMTP** with nodemailer: Resend SMTP on hosted (the same account as
   auth mail, a separate API key), Mailpit's SMTP port locally (exposed in `supabase/config.toml`). Templates are
   plain TypeScript functions returning text and simple HTML.
5. **When it runs.** The comments Route Handler calls the sender in `after()` (Next.js runs it once the response has
   been sent), so posting returns as fast as today and a failed send is only logged. A **GitHub Actions schedule**
   (every 15 min) calls `POST /api/email/drain` with the key, to retry failures and anything `after()` missed. Rows
   give up after 5 attempts. #79's daily digest uses the same route on a daily schedule.
6. **Content.** Song title, version, timecode, the comment's first 500 characters, the author's display name, and a
   link to the song page, which needs the engineer's sign-in. No audio or share links, no recipient list.
7. **Unsubscribe (#79, shape only):** an HMAC-signed token per user and kind in each email, checked by a Route
   Handler that changes only that user's setting. No sign-in needed; a token can't touch anyone else.

### Tests
- pgTAP: `authenticated`, `anon` and an active grantee can't read or write `email_outbox`; the worker functions
  return nothing with a wrong or missing key; a client comment adds one row per studio member and a studio comment
  adds none. Each fails when loosened.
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
- One new server-only secret per environment (`EMAIL_WORKER_KEY` in Vercel and in Vault), documented in
  `apps/web/.env.example`. Leaking it lets someone read pending notifications (addresses and comment text), so it is
  rotated like the R2 keys.
- Notifications are at least once: a crash between send and mark can send twice. Acceptable for alerts.
- Resend free tier: 100 emails/day, 3,000/month. A client leaving 20 comments sends 20 emails per member until #79's
  digest exists; if that hurts in the run-through, the drain can group a recipient's pending rows for one song into
  one email.
- Every new email kind is a trigger (or a definer function) adding outbox rows plus a template; nothing else changes.

## Changelog
| Date | Change | Why |
|---|---|---|
| 2026-11-23 | Created (Proposed). | Sprint 4 kickoff (#12): blocks #116; #171 and #79 follow in Sprint 5. |
