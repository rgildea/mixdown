# 2026-11-19: Dev workflow decision (Claude Code)
- **Trigger:** testing #4 on the hosted dev project hit Supabase's built-in email limit after a few
  sign-ins ("Too many attempts").
- **Decided (ADR 0009):** local Supabase (Docker) is the default for dev *and* AI cloud sessions;
  hosted dev is only for Vercel previews; real magic links everywhere (no dev password backdoor);
  `token_hash` email templates so links work across devices; custom SMTP on hosted projects.
- **AI checked before recommending:** confirmed Docker runs in cloud sessions (needed Docker Hub,
  since the default registry refused the shared IP), then ran the full login loop end to end via Mailpit.
- **AI got wrong:** the first E2E helpers were flaky: Supabase's 1-email-per-user-per-second limit and
  stale emails in the inbox. Then `getByRole("alert")` also matched Next's route announcer. Fixed;
  the suite passed 3 runs in a row. Also caught: appending `?token_hash` to a redirect URL that already
  had `?next=` breaks on Supabase's fallback redirect, so `next` moved into a cookie.
- **Mac setup snag:** `db:start` looped on "Transport error … 127.0.0.1:54321". Cause: CleanMyMac listens on
  54321 (Supabase's default API port). Moved the project to 553xx, added a fail-fast port check, and
  made retries cloud-only (locally `supabase start` tears its containers down on failure, so retrying looped).
