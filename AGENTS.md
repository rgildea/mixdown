# Agent instructions for Mixdown

Canonical rules for any AI coding tool (Claude Code, Cursor, Codex…). Read `PROJECT.md`
(stack, conventions, layout), `docs/architecture.md` (areas, flows, glossary) and `apps/web/AGENTS.md` (Next.js 16
notes) before working. A change that adds an area, a `window` event or a cross-area flow, or renames a concept, updates
`docs/architecture.md` in the same PR.

## How we work (rules for the AI)
- The human is the tech lead and makes architecture calls (data model, security
  policies, upload approach). If a change touches those, stop and propose an ADR
  in `docs/adr/` instead of just doing it. When a change amends an existing ADR, update its body
  AND add a row to its `## Changelog` (date, change, why, PR); see `docs/adr/README.md`.
- Each session starts from a GitHub issue or spec. A story must be labelled `ready` (sprint kickoff,
  `docs/plan.md`); if it isn't, say so and don't start it
  (a bug, or Ryan asking for it directly, is enough). Work only on that. If you notice
  something out of scope, suggest a `later` issue; don't build it.
- Branch per story, named `s<sprint>/<issue>-<slug>` (e.g. `s4/169-invite-approver`; Weeks 1–3 used
  `w<week>/`, e.g. `w2/45-waveform`). Create and push it at the
  start of the story and commit there, so Ryan can check it out and collaborate. Never work on a
  tool-generated branch name (e.g. `claude/...`); if a session can't push the story branch, say so.
- UI stories need an approved mockup: don't start a story that changes what a user sees unless the issue links a
  mockup or wireframe that Ryan approved in a comment and has no `needs-design` label (`docs/plan.md`, Definition
  of Ready). An existing design-system component isn't a mockup. If the build has to depart from the mockup, stop
  and ask. Making mockups for a `needs-design` story is fine before it's `ready`. Bugs and Ryan's direct asks are
  exempt (his ask counts as approval) unless they change a layout; then show a mockup first.
- Small steps: one feature → show the diff → run it → commit. Before writing code
  for a new feature, list the files you'll create or change.
- When a technical choice would take more than ~30 minutes, pick the common
  default, write one line on why in the PR/ADR, and move on.
- Never commit secrets. Env vars are documented in `apps/web/.env.example`.
- The repo is public (private 2026-11-25 to 2026-12-01, #326): no client names, emails, or details of unreleased
  music in code, issues, commits, or `NOTES.md`. Use initials.
- Verify before saying it's done: `npm run check` (lint, Next plugin check, typecheck, unit tests) and `npm run build`
  (from repo root), plus `db:test` / `test:e2e` when the change touches what they cover. Say plainly what
  you did not verify. CI (`.github/workflows/ci.yml`) runs all of these on every ready PR and push to `main`;
  a red CI check means not done.
- Open a PR as a **draft** and mark it ready once the work is done and `npm run check` / `npm run build` pass
  locally (#341). Drafts get no CI and no Claude review; each push to a ready PR reruns CI and the review, so batch
  fixes into one push.
- Watch your PR until Ryan merges it. Fix red CI and every high and medium Claude review finding you've confirmed is
  real and in scope without asking, in one push (one that needs an ADR still stops for Ryan; out of scope: suggest a
  `later` issue). For each low finding, and each high or medium one you judged not real, tell Ryan in your chat
  thread whether it should be fixed and, if not, why. A review that did not complete isn't clean: tell Ryan.
- A migration that adds, changes or drops a trigger or function (in `public` or `private`) also, in the same PR:
  updates its row in `docs/database.md` (and the data flows or "Where does this rule live?" if they change), gives it a
  `comment on function` / `comment on trigger`, and updates the lists in `supabase/tests/database/database_rules.test.sql`.
  That test fails on any trigger or function that is missing from the lists or has no comment, but not on a stale one:
  a `create or replace` that changes behaviour re-runs `comment on` (it keeps the old comment; drop and create loses it).
- Every edge case of a pure function in `src/lib` (the `*-rules.ts` modules, `safe-next.ts`, …) gets a
  unit test in `apps/web/unit/`. E2E keeps one test per rule proving the server enforces it (the tamper
  tests), not every edge case.
- After a session, append what you asked, what you got wrong, and what was decided to `NOTES.md`.

## Commands (run from repo root)
- `npm install`: install all workspaces
- `npm run db:start`: local Supabase + Mailpit + RustFS (starts dockerd in cloud sessions), applies any
  pending migrations, seeds dev users
- `npm run dev`: app on http://localhost:3000 against local Supabase (`apps/web/.env.local`)
- `npm run test:e2e`: Playwright tests (local stack must be running). 3 workers in parallel; each worker signs in as its own
  users (`dev-w<N>@` / `dev2-w<N>@example.test`, `e2e/users.ts`), so never hardcode `dev@`, and never assert global
  counts (all users, all anonymous users): another worker changes them. Scope assertions to the test's own song or browser.
  A rule that can only be proved by a global count, or a timing budget, goes in a `*.serial.spec.ts` file, which runs
  alone after the rest. Runs against `next dev`; CI sets `E2E_SERVER=start` to test its fresh `npm run build` instead.
  `signIn()` reuses each user's first session in a worker (real magic link once); tests of the sign-in flow itself
  use `requestMagicLink()`.
- `npm run test:unit`: pure-function tests in `apps/web/unit/` (Playwright runner, no browser or stack needed)
- `npm run db:test`: pgTAP RLS tests. Every new table/policy gets tests here, and confirm they FAIL
  when the policy is loosened (a test that never failed proves nothing)
- `npm run db:types`: regenerate DB types after each migration (commit the result)
- `npm run db:reset`: rebuild local DB from migrations + re-seed
- Studio (local dashboard): http://127.0.0.1:55323 on the Mac. Off in cloud sessions unless
  `MIXDOWN_STUDIO=1`. It bypasses RLS, so never use it as evidence of what a user can see.
- `npm run check`: lint + Next plugin check + typecheck + unit tests (no stack needed; run it before every commit)
- `npm run lint:next`: runs Next's TypeScript plugin (the warnings the editor shows, which `tsc` and ESLint miss, #299)
- `npm run build` / `npm run lint` / `npm run typecheck`
- `npx supabase migration new <name>`: new SQL migration
- Production is `mixdown-dev` (there is no other hosted project). Migrations apply to it on merge via Supabase's
  GitHub integration ("Deploy to production", ADR 0018), and every PR gets its own preview database. Don't
  `db push` before merging; it's only the fallback below.
- `npx supabase db push --remote --dry-run`, then without `--dry-run`: fallback to apply migrations to the linked
  hosted project by hand. Supabase CLI v3 targets the LOCAL stack by default; hosted needs `--remote`.
  `npx supabase migration list --remote` shows what's applied where. These use the Supabase CLI login
  (`npx supabase login`), not 1Password.
- `npx supabase migration repair --status applied <version> --remote`: recovery only, when a migration's
  SQL was run by hand on hosted and it was exactly that file. Repair runs nothing, so first check
  `npx supabase db diff --remote --schema public,private` shows no differences; if it does, capture them as a
  migration (ADR 0006). `db diff` skips data and may skip `auth`: check `auth.users` triggers and backfills by
  hand too (`docs/development.md`).
- `op run --env-file=.env.invite -- npm run invite -- --remote a@b.com`: invite on hosted. `.env.invite`
  (gitignored) holds 1Password references for `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`.

## Gotchas
- Next.js 16 differs from older training data: read `node_modules/next/dist/docs/`
  before using an API you're unsure of. Middleware is now `src/proxy.ts`.
- `NEXT_PUBLIC_*` env vars are inlined at build time; reference them literally.
- Develop and test against the LOCAL stack (ADR 0009), never the hosted projects. Dev users:
  `dev@example.test`, `dev2@example.test`; read their emails from Mailpit (http://127.0.0.1:55324,
  API at `/api/v1`). Supabase allows 1 email per user per second locally.
- Invite-only is enforced by the DATABASE (`private.invites` + `guard_auth_users` trigger, ADR 0004),
  not by Supabase's signup switch, which is ON (it must be, for anonymous share-link users). Never turn
  that guard off or loosen it without an ADR. Invite = allowlist + create in one step:
  `npm run invite -- a@b.com` (local) or `npm run invite -- --remote a@b.com` (hosted). Never leave an
  email allowlisted without an account.
- The UI is not a security boundary: anyone can call the Supabase Auth API with the public anon key
  (password signup, OTP with create_user, PUT /user…). Test security rules against the raw API too
  (see `apps/web/e2e/invites.spec.ts`).
- After pulling a change to `supabase/config.toml`, recreate the stack (`npx supabase stop && npm run
  db:start`): `db:reset` does not reload auth settings.
- Magic links use `token_hash` templates (`supabase/templates/`); `emailRedirectTo` must stay
  exactly `${origin}/auth/callback`. Template changes must also be pasted into the hosted dashboards.
- In Playwright, `getByRole("alert")` also matches Next's route announcer; use text locators.
- Vercel preview deployments are behind Vercel Deployment Protection (login required); production
  isn't. Test anything "opened on another device" on production or while logged into Vercel.
- The Claude review (`.github/workflows/claude-code-review.yml`) re-reviews on every push and edits one
  "## Claude review" comment. Its instructions are `.github/review-prompt.md`, read from the BASE branch, so
  a PR changing them is reviewed with the old ones; a PR changing the workflow itself isn't reviewed
  ("did not complete"). "Did not complete" never means "no findings". It doesn't replace an independent review.
- Every new table, view or sequence in `public` needs explicit `grant`s in its migration: tables and views to
  `authenticated` (and `service_role`), and `grant usage, select on sequence …` where users insert into an identity or
  serial column. New objects start with no privileges (`20261124180000_explicit_table_grants.sql`), so a missing grant
  fails with "permission denied for …" in `db:test`/E2E, as on the preview branch. Grants on the 8 tables created
  before that migration are only proved on a preview branch (they still hold the old defaults locally).
- RLS select policies must not look up the SAME table by id (e.g. a helper doing `select … from tracks where
  id = …` in the tracks policy): the lookup can't see a row inserted in the same statement, so
  `insert … returning` fails. Check the row's own columns instead. pgTAP covers this for `tracks`.
- Supabase Free plan pauses the project after 7 days idle.
- UI changes follow `docs/design-system.md` (rules, tokens, components). Check new UI in both themes:
  dark is the default and light follows the OS (`colorScheme: "light"` in Playwright). `Button` defaults
  to `secondary`; pass `variant="primary"` for the one main action in a view.
- `"use client"` goes only on files a Server Component imports (the server→client entry). A file imported only by
  client files is already client code: leave the directive off, or Next's plugin flags every callback prop as
  "not a Server Action" (`npm run lint:next`). Never rename a callback to `*Action` to silence it. Such a file starts
  with `import "client-only";` instead, so a Server Component importing it fails the build.
- Pages must authorize themselves (`getCurrentUser()` / `getCurrentWorkspace()`); the `/projects`
  layout's check does not protect child pages. Server Actions too: they're public endpoints.
- R2 credentials are server-only: only `src/lib/r2.ts` (which imports `server-only`) may read them.
  Locally, audio goes to RustFS (`R2_ENDPOINT=http://127.0.0.1:55340`, started by `db:start`);
  hosted uses real R2 (no `R2_ENDPOINT`).
- Presigned PUTs must pass `signableHeaders: new Set(["content-type", "content-length"])`: the AWS SDK
  signs only content-length by default, so storage would accept any content type.
- Upload rules (`src/lib/upload-rules.ts`) are shared by browser and server; WAV/MP3 is decided by
  extension and stored with one canonical MIME type (browsers disagree on WAV MIME types).
