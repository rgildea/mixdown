# Agent instructions for Mixdown

Rules for any AI coding tool (Claude Code, Cursor, Codex…). Read first: `README.md` (what Mixdown is, the stack,
where it's headed), `docs/architecture.md` (areas, flows, glossary), `apps/web/AGENTS.md` (Next.js 16 is not the Next.js you
know: read `node_modules/next/dist/docs/` before an API you're unsure of). Commands: `docs/development.md`.
Process skills live in `.claude/skills/` (start-story, pr-watch, spike-to-decision, sprint-review, sprint-kickoff);
the rules in this file win where they differ.

## How we work
- Ryan is the tech lead and makes architecture calls (data model, security policies, upload approach). If a change
  touches those, stop and propose an ADR in `docs/adr/` instead of just doing it. A change that amends an ADR updates
  its body AND adds a row to its `## Changelog` (date, change, why, PR); see `docs/adr/README.md`. Ignore
  `docs/adr/archive/`: those decisions were superseded, and only `docs/adr/` is binding.
- Each session starts from one GitHub issue or spec and works only on that. A story must be labelled `ready`; if it
  isn't, say so and don't start it (a bug, or Ryan asking for it directly, is enough). Which story is next:
  the first open `ready` sub-issue of the sprint epic that isn't `watching` (command: `docs/plan.md`, kickoff step 4).
  Out of scope: suggest a `later` issue; don't build it.
- One story per branch and PR, closing its issue. Branch `s<sprint>/<issue>-<slug>` (e.g. `s4/169-invite-approver`).
  Create and push it at the start and commit there, so Ryan can check it out. Never work
  on a tool-generated branch (e.g. `claude/...`); if the story branch can't be pushed, say so.
- UI stories need an approved mockup: don't start a story that changes what a user sees unless the issue links a
  mockup or wireframe Ryan approved in a comment and has no `needs-design` label (`docs/plan.md`, Definition of
  Ready). An existing design-system component isn't a mockup. If the build has to depart from the mockup, stop and
  ask. Mockups for a `needs-design` story are fine before it's `ready`. Bugs and Ryan's direct asks are exempt (his
  ask counts as approval) unless they change a layout; then show a mockup first.
- Small steps: list the files you'll create or change, then one feature → show the diff → run it → commit. A
  technical choice that would take over ~30 minutes: take the common default, say why in one line in the PR or ADR.
- Never commit secrets (env vars: `apps/web/.env.example`). The repo is public: no client names, emails, or details of
  unreleased music in code, issues, commits, or `notes/`. Use initials.
- Verify before saying it's done: `npm run check` (lint, Next plugin check, typecheck, unit tests; before every
  commit) and `npm run build`, plus `db:test` and the E2E specs you changed when the change touches what they cover
  (the full suite runs in CI, see below). Say plainly what you did not verify. CI runs all of these on every ready PR and push to `main`; red CI means not done.
- **Never run the full E2E suite (or any run over a few minutes) in your own container**: it blocks you from
  Ryan's messages and PR reviews. Push and let CI on GitHub run it; locally run only the few specs you changed, if
  quick. Between steps, check for messages and review comments and answer Ryan before going on.
- The PR that finishes an issue (story, spike, bug or chore) says `Closes #N` for it, so merging closes it. Closing
  keywords (`close`, `fix`, `resolve` and their forms) before `#N` close that issue on merge, even negated, so never
  put any other issue's number next to one: write `Refs #N` or `Part of #N` (mockups, ADRs, partial work, issues
  kept open on purpose). This covers PR bodies, titles and commit messages.
- Open a PR as a **draft**; mark it ready once the work is done and `check` / `build` pass locally, and only
  after the last push's CI run has started (marking it ready seconds after a push cancels the ready run). Drafts get
  no CI or Claude review; each push to a ready PR reruns both (runs can start minutes late: check they did), so batch
  fixes into one push.
- Watch your PR until Ryan merges it. Fix red CI and every high and medium Claude review finding you've confirmed is
  real and in scope without asking, in one push (one that needs an ADR still stops for Ryan; out of scope: suggest a
  `later` issue). For each low finding, and each high or medium one you judged not real, tell Ryan in your chat
  thread whether it should be fixed and, if not, why. A review that did not complete isn't clean: tell Ryan.
- Keep your open PR current with `main` without being asked (`main` requires up-to-date branches): each time you
  wake on it, before marking it ready, and before telling Ryan it's ready, merge `origin/main` in if it's behind
  (merge, never rebase or force-push), resolve conflicts, run `check`, push once. Ask Ryan only about a conflict whose
  resolution changes behaviour.
- Keep the docs true in the same PR: a new area, `window` event or cross-area flow, or a renamed concept, updates
  `docs/architecture.md`. A migration that adds, changes or drops a trigger or function (`public` or `private`)
  updates its row in `docs/database.md` (and its flows or "Where does this rule live?"), gives it a `comment on`, and
  updates the lists in `supabase/tests/database/database_rules.test.sql`, which fails on a missing or uncommented one
  but not a stale comment: a `create or replace` that changes behaviour re-runs `comment on`.
- The shape labels (`ryan:*`, `radius:*`, `unplanned`, `type:spike`) to add when you file or build a story:
  `docs/plan.md` (How work is tracked).
- After a session, write its note in `notes/s<sprint>/<issue>.md` (asked, got wrong, decided; format in
  `notes/README.md`), in the story's PR.
  `NOTES.md` is gone: if merging `main` gives a modify/delete conflict on it, move your entry into
  `notes/s<sprint>/<issue>.md` and delete `NOTES.md`. (Temporary: remove once no open branch touches `NOTES.md`.)

## Conventions
- Server Components by default; Client Components only for interactivity.
- A change is saved by a Server Action that refreshes the page (ADR 0022).
- All data access goes through Supabase with RLS, using the user's session. No service-role key.
- Rules that must always hold live in Postgres (ADR 0023).
- Audio goes browser → R2 directly via presigned PUT, and plays via presigned GET. The server only
  signs URLs after an RLS-checked ownership read (ADR 0003). Never stream audio through Next.js.
- No Vercel-only services (KV, Blob, Edge Config) so hosting stays portable.
- Schema changes only via migrations in `supabase/migrations/`, never by clicking in the dashboard.
- Keep it simple: no state libraries, no ORMs, no component libraries.
- UI follows the "Control room" design system ([docs/design-system.md](docs/design-system.md)): semantic tokens in
  `globals.css` and our own components in `src/components/ui/`, never raw palette shades, hex values or one-off
  button styles. One amber `primary` action per view (`Button` defaults to `secondary`; pass `variant="primary"`);
  timecodes, links and file names in mono; lines, not shadows; every colour token defined for both dark (the
  default, whatever the device) and light (picked in the header's theme switch), and new UI checked in both.

## Code style
- TypeScript for new code, scripts included. A new script (and its helpers) goes in `apps/web/scripts/` as `.mts`,
  so `typecheck` covers it and Node runs it as is (`node scripts/x.mts`, Node 22.18+). Node only strips types, so the
  tsconfig refuses syntax it can't strip (`erasableSyntaxOnly`); import types with `import type` and local files with
  their real extension (`./helper.mts`). A script can't import `src/` code (it uses `@/` and no extensions); if one
  needs that logic, ask Ryan rather than copy it.
  JavaScript only where a tool or the browser loads it as is (`eslint.config.mjs`, `public/zip-sw.js`); `.mjs`
  scripts stay until a story changes them anyway.
- Names in the app's own words (ADR 0024). A short doc comment on each exported function: what and why, not how.
  Other comments only for a non-obvious why (a browser quirk, the issue that taught it).
- No defensive code that no rule needs: don't guard against what the types or the database already rule out. Fail
  loudly; no silent, plausible fallback.
- Use the current API of the version we're on, never a deprecated one. A new dependency is rare (see Conventions);
  add its latest stable version.
- Python only for one-off scripts under `docs/`, run with `uv run`; never `pip install`. No emojis in code, UI
  copy, commits, issues or docs.

## Tests
- Every edge case of a pure function in `src/lib` (the `*-rules.ts` modules, `safe-next.ts`, …) gets a unit test in
  `apps/web/unit/`. E2E keeps one test per rule proving the server enforces it (the tamper tests), not every edge case.
- Every new table or policy gets pgTAP tests (`npm run db:test`); confirm they FAIL when the policy is loosened (a
  test that never failed proves nothing). After each migration, `npm run db:types` and commit the result.
- E2E runs 3 workers in parallel, each signed in as its own users (`dev-w<N>@` / `dev2-w<N>@example.test`,
  `e2e/users.ts`): never hardcode `dev@`, never assert global counts (all users, all anonymous users), scope
  assertions to the test's own track or browser. A rule only a global count or a timing budget can prove goes in a
  `*.serial.spec.ts` file (runs alone, after the rest). A file whose tests each set up their own data and add up to
  over ~30 s opts into `test.describe.configure({ mode: "parallel" })`, so they spread over the workers.
  `signIn()` reuses each user's first session in a worker; tests of the sign-in flow itself use `requestMagicLink()`.
  Light theme: the `mixdown-theme=light` cookie (`colorScheme` only matters under System). `getByRole("alert")`
  also matches Next's route announcer; use text locators.
- Develop and test against the LOCAL stack (ADR 0009), never the hosted project. Studio (the local dashboard)
  bypasses RLS: never evidence of what a user can see. Read dev users' email in Mailpit (API at `/api/v1`); local
  Supabase allows 1 email per user per second.
- The UI is not a security boundary: anyone can call the Supabase Auth API with the public anon key (password signup,
  OTP with create_user, PUT /user…). Test security rules against the raw API too (see `apps/web/e2e/invites.spec.ts`).

## Gotchas
- Production is `mixdown-dev`, the only hosted project. Migrations apply to it on merge (ADR 0018) and every PR
  gets a preview database. Don't `db push` before merging; the by-hand
  fallback and `migration repair` are in `docs/development.md`.
- Invite-only is enforced by the DATABASE (`private.invites` + `guard_auth_users` trigger, ADR 0004), not by
  Supabase's signup switch, which is ON (it must be, for anonymous review-link users). Never turn that guard off or
  loosen it without an ADR. Invite = allowlist + create in one step (`npm run invite`); never leave an email
  allowlisted without an account.
- Pages must authorize themselves (`getCurrentUser()` / `getCurrentWorkspace()`); the `/projects` layout's check does
  not protect child pages. Server Actions too: they're public endpoints.
- `"use client"` goes only on files a Server Component imports (the server→client entry). A file imported only by
  client files is already client code: leave the directive off, or Next's plugin flags every callback prop as "not a
  Server Action" (`npm run lint:next`). Never rename a callback to `*Action` to silence it. Such a file starts with
  `import "client-only";` instead, so a Server Component importing it fails the build.
- Route protection lives in `src/proxy.ts` (Next.js 16's name for middleware). `NEXT_PUBLIC_*` env vars are inlined
  at build time; reference them literally.
- R2 credentials are server-only: only `src/lib/r2.ts` (which imports `server-only`) may read them. Locally, audio
  goes to RustFS (`R2_ENDPOINT=http://127.0.0.1:55340`, started by `db:start`); hosted uses real R2 (no
  `R2_ENDPOINT`).
- Presigned PUTs must pass `signableHeaders` with every header storage must enforce (content-type, the SHA-256, and
  `if-none-match` on a retry's re-sign): the SDK signs only content-length by default, so storage would accept
  any content type. A new header the browser sends also goes in the bucket CORS (`infra/r2-cors.json`,
  `scripts/dev-storage.mjs`), or browsers block the PUT.
- Upload rules (`src/lib/upload-rules.ts`) are shared by browser and server. The format (WAV, AIFF, FLAC, MP3, AAC,
  M4A) is decided by extension and stored with one canonical MIME type each (browsers disagree on MIME types).
- Every new table, view or sequence in `public` needs explicit `grant`s in its migration: tables and views to
  `authenticated` (and `service_role`), and `grant usage, select on sequence …` where users insert into an identity
  or serial column. New objects start with no privileges (`20261124180000_explicit_table_grants.sql`), so a missing
  grant fails with "permission denied for …" in `db:test`/E2E, as on the preview branch. Grants on the 8 tables
  created before that migration are only proved on a preview branch (they keep the old defaults locally).
- RLS select policies must not look up the SAME table by id (e.g. a helper doing `select … from tracks where id = …`
  in the tracks policy): the lookup can't see a row inserted in the same statement, so `insert … returning` fails.
  Check the row's own columns instead. pgTAP covers this for `tracks`.
- After pulling a change to `supabase/config.toml`, recreate the stack (`npx supabase stop && npm run db:start`):
  `db:reset` does not reload auth settings.
- Magic links use `token_hash` templates (`supabase/templates/`); `emailRedirectTo` must stay exactly
  `${origin}/auth/callback`. Template changes must also be pasted into the hosted dashboards.
- Vercel previews are behind Deployment Protection (login required); production isn't. Test anything "opened on
  another device" on production or while logged into Vercel.
- The Claude review (`.github/workflows/claude-code-review.yml`) re-reviews on every push and edits one "## Claude
  review" comment. Its instructions (`.github/review-prompt.md`) are read from the BASE branch, so a PR changing them
  is reviewed with the old ones; a PR changing the workflow itself isn't reviewed ("did not complete", which never
  means "no findings"). It doesn't replace an independent review.
