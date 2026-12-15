# Rules for the database (`supabase/`)

Loaded when you work in `supabase/` (through `CLAUDE.md` beside this file). Commands: `docs/development.md`.

## Migrations
- Schema changes only via migrations in `migrations/`, never by clicking in the dashboard. A prototype made in
  Studio is captured with `db diff` into a migration.
- After each migration, `npm run db:types` and commit the result.
- Every new table, view or sequence in `public` needs explicit `grant`s in its migration: tables and views to
  `authenticated` (and `service_role`), and `grant usage, select on sequence …` where users insert into an identity
  or serial column. New objects start with no privileges (`20261124180000_explicit_table_grants.sql`), so a missing
  grant fails with "permission denied for …" in `db:test`/E2E, as on the preview branch. Grants on the 8 tables
  created before that migration are only proved on a preview branch (they keep the old defaults locally).
- A migration that adds, changes or drops a trigger or function (`public` or `private`) updates its row in
  `docs/database.md` (and its flows or "Where does this rule live?"), gives it a `comment on`, and updates the lists
  in `tests/database/database_rules.test.sql`, which fails on a missing or uncommented one but not a stale comment:
  a `create or replace` that changes behaviour re-runs `comment on`.
- Every function: `set search_path = ''` and fully qualified names; `security definer` only when needed, and then it
  checks the caller itself.

## Policies and tests
- Every new table or policy gets pgTAP tests (`npm run db:test`); confirm they FAIL when the policy is loosened (a
  test that never failed proves nothing).
- RLS select policies must not look up the SAME table by id (e.g. a helper doing `select … from tracks where id = …`
  in the tracks policy): the lookup can't see a row inserted in the same statement, so `insert … returning` fails.
  Check the row's own columns instead. pgTAP covers this for `tracks`.
- Invite-only is enforced by the database (`private.invites` + the `guard_auth_users` trigger, ADR 0004), not by
  Supabase's signup switch, which is ON (it must be, for anonymous review-link users). Never turn the guard off or
  loosen it without an ADR. Invite = allowlist + create in one step (`npm run invite`); never leave an email
  allowlisted without an account.

## Local stack
- Studio (the local dashboard) bypasses RLS: never evidence of what a user can see.
- Read dev users' email in Mailpit (API at `/api/v1`); local Supabase allows 1 email per user per second.
- After pulling a change to `config.toml`, recreate the stack (`npx supabase stop && npm run db:start`): `db:reset`
  does not reload auth settings.
- Magic links use `token_hash` templates (`templates/`); `emailRedirectTo` must stay exactly
  `${origin}/auth/callback`. Template changes must also be pasted into the hosted dashboards.
