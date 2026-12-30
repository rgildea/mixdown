-- Local seed data, applied by `supabase start` / `npm run db:reset` after migrations.
-- Dev *users* are not created here: scripts/dev-seed-users.mjs uses the Auth admin API instead
-- (inserting into auth.users by hand is brittle across Supabase versions). Each user gets a
-- personal workspace via the auth.users trigger once that migration exists (issue #5). The one exception, on preview
-- branches only, is seed-preview-invite.sql (ADR 0018).

-- The notification worker's key (ADR 0014, #116). Local only: the app's EMAIL_WORKER_KEY in apps/web/.env.example
-- matches it. No `email_drain_url`, so the local pg_cron job never calls out; E2E calls the drain route itself.
select vault.create_secret('local-dev-email-worker-key', 'email_worker_key', 'Notification worker key (local dev)');

-- The audio worker's key (ADR 0026, #455). Local only: AUDIO_WORKER_KEY in apps/web/.env.example matches it. No
-- `audio_work_url`, so the local pg_cron job never calls out; the upload starts the worker route itself (after()).
select vault.create_secret('local-dev-audio-worker-key', 'audio_worker_key', 'Audio worker key (local dev)');

-- The sign-in email key (ADR 0035, #976). Local only: SIGN_IN_EMAIL_KEY in apps/web/.env.example matches it.
select vault.create_secret('local-dev-sign-in-email-key', 'sign_in_email_key', 'Sign-in email key (local dev)');
