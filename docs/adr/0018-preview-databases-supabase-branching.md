# 0018. A preview database for every PR with Supabase Branching; `mixdown-dev` is production at mixdown.audio

- Status: Accepted ("Ryan's account on every preview" amendment, #757, accepted 2026-12-24)
- Date: 2026-11-24
- Decided by: Ryan (Supabase Branching, keep `mixdown-dev` as production, 2026-11-23; own preview domain and
  production on `mixdown.audio`, 2026-11-24). Amends ADRs 0003, 0006 and 0009.

## Context
There is one hosted Supabase project, `mixdown-dev`. Production (mixdown-three.vercel.app) and every Vercel preview
use it. A PR that adds a migration therefore can't be tried on its preview: the migration only reaches hosted after
merge and `db push`, and pushing it earlier would change production under code that doesn't use it yet. PR #197
(comment actions) was the first PR blocked by this.

ADR 0006 planned a second long-lived project, `mixdown-prod`, before Sprint 4 (#11). That would make production
safe from experiments, but previews would still share one database with each other, and a PR's migration still
couldn't be tested before merge.

## Decision
**Each PR gets its own temporary database (a Supabase preview branch), and `mixdown-dev` stays the production
project.**

- **Supabase Branching** on `mixdown-dev`, through its GitHub integration (working directory `.`, Automatic
  branching on, "Supabase changes only" **off**, so every PR gets one). A preview branch is built from the PR's `supabase/migrations/` and `supabase/seed.sql`, re-run on every push
  (only migrations not yet applied), and deleted when the PR merges or closes.
- **Supabase's Vercel integration** sets that PR's preview env vars (`NEXT_PUBLIC_SUPABASE_URL`,
  `NEXT_PUBLIC_SUPABASE_ANON_KEY`, …) to the branch and redeploys the preview. Previews built before a branch exists
  (pushes before the PR is opened, which the start-story skill asks for, and each PR's first build) use the project-wide Vercel
  **Preview** env vars, so those **point at no database** (`NEXT_PUBLIC_SUPABASE_URL=https://no-preview-database.invalid`):
  they fail closed instead of reading or writing production. Project-wide Preview also holds none of production's
  **Supabase** secret keys or database URLs, which the integration may add (the setup removes them). It does still
  hold production's R2 read-write token (see Audio below). Anonymous share-link sign-in needs no redirect
  allowlist, so pointing them at production would let unmerged code write to production. Production never trusts
  a preview URL.
- **Deploy to production** is on: merging to `main` applies new migrations to `mixdown-dev`. This replaces the manual
  `db push --remote` after merge. Auth settings and seed files are not deployed to production, so production's
  dashboard settings stay as they are: "New migrations are applied … All other configurations, including API, Auth,
  and seed files, are ignored by default" ([GitHub integration docs](https://supabase.com/docs/guides/deployment/branching/github-integration),
  read 2026-11-23). Because a wrong answer here would break production sign-in, the setup steps include checking
  production's auth settings after the first merge.
- `supabase/config.toml` applies to preview branches, and where it differs from production, the repo wins. So the
  `[auth]` settings that previews need live in the repo: previews are allowed redirect targets.
- **Domains.** Production moves to `https://mixdown.audio` (`www.` redirects to it), the domain Resend already sends
  from; a custom domain costs nothing extra on Vercel. Previews stay on `vercel.app`. Production's Redirect URLs
  (dashboard) allow `https://mixdown.audio/**` and the exact `https://mixdown-three.vercel.app/**`, and **never a
  `*.vercel.app` glob**: production's anon key is public, so anyone could request a magic link for a real account with
  a matching domain of their own as the redirect and receive the `token_hash`.
- **Preview branches accept that risk.** `config.toml` allows `https://mixdown-git-*-ryan-gildeas-projects.vercel.app/**`
  (the per-branch preview alias). `*` matches hyphens, so anyone can name a Vercel project to match it. Exploiting it
  also needs the branch's anon key, which exists only inside our preview (behind Vercel Deployment Protection); a
  branch holds only test data; and its sign-in email goes through Supabase's built-in sender (`config.toml` turns
  custom SMTP off for branches), which only delivers to Supabase org members. Accepted by Ryan, 2026-11-24. **Never
  give branches our SMTP** (e.g. its password as a branch secret) without re-accepting this risk: a real sender would
  deliver a magic link whose redirect an attacker's matching Vercel project could receive.
  This glob lives in `config.toml`, so production stays safe only while nothing applies config.toml's `[auth]` to
  production: Deploy to production doesn't (Supabase docs), and **never run `supabase config push` against the
  linked production project**.
  A Preview Deployment Suffix on our own domain would close it but costs $100/month (Vercel Pro add-on); rejected.
- Plans: Supabase **Pro** ($25/month; production no longer pauses after 7 idle days). A preview branch costs
  $0.01344/hour on Micro compute, about $0.65 for a PR open two days; Pro's compute credits don't cover branches.
  Vercel **Pro** (Hobby is non-commercial and capped at 100 deployments a day, which we hit on 2026-11-23).
- Fewer builds: `apps/web/vercel.json` skips a build when every file changed since the branch's last deployment (on
  its first deployment: since `main`'s tip, fetched from GitHub) is one no deployment reads: docs, notes, skills, CI,
  tests and scripts. Migrations and anything else build, and so does any failure to tell.

## Ryan's account on every preview (accepted 2026-12-24, #757)
A new preview database has no users, so testing a PR meant copying that branch's service-role key and running the
invite script. Previews went unused because of it. So:

1. **The branch invites Ryan by itself.** `config.toml` declares a Vault secret, `[db.vault] preview_invite_email =
   "env(PREVIEW_INVITE_EMAIL)"`. Supabase saves it to a new branch before the migrations, and seeds after them. A
   second seed file, `seed-preview-invite.sql`, reads it, then allowlists the address (`invite_user`) and creates
   the account in the same step, so ADR 0004's rule holds: never an invited address without an account.
2. **The address is committed encrypted.** It lives in `supabase/.env.preview`, encrypted with dotenvx, the way
   Supabase documents. Ryan creates it and stores its decryption key on the Supabase project once. The repo holds no
   plain address, and `.env.keys` is never committed.
3. **The account is one plain insert into `auth.users`.** `seed.sql` avoided this as brittle across Supabase versions.
   Accepted here because only throwaway databases run it, and a test on CI signs that account in, so a
   Supabase change that breaks it shows there. An invite with no account isn't enough: the login form never creates
   accounts.
4. **No secret means no account, and the seed says so in its log.** The seed can't tell a branch from the local stack
   or CI, where the secret is never set, so it can't fail only on branches. A branch with a missing secret refuses the
   sign-in; it never lets anyone else in.
5. **Production gets no invite**, because it never runs `seed.sql`. Supabase's docs don't say whether Deploy to
   production also saves `[db.vault]` secrets. If it does, the most that reaches production is an unused Vault entry
   that nothing there reads. Checked on production after the merge (2026-12-28): no secret in its Vault, no new invite.
6. **The limit on preview databases goes from 3 to 4; the cap on open PRs stays 3.** At 3, Supabase has only ever run
   2 PRs' databases at once, and refused 4 of Sprint 20's 18 PRs, two of them with migrations. At 4, all three open
   PRs should get one.

**What it costs.** Points 1 to 5 add nothing. For point 6, each database is $0.01344 an hour, about $0.32 a day while
its PR is open:

| | Databases at once | Most per day | Most per 730-hour month, if always full |
|---|---|---|---|
| Limit 3 (before) | 2 | $0.65 | $19.62 |
| Limit 4 (chosen) | 3 | $0.97 | $29.43 |

So the increase is at most $9.81 a month, on top of the $25 Pro plan, and only while a third PR is open. Pro's compute
credits and spend cap don't cover branches ([Supabase](https://supabase.com/docs/guides/platform/manage-your-usage/branching),
read 2026-12-24).

**Checked on the local stack (2026-12-24):** with the secret set, the seed created the invite and the account, a
magic link signed it in, and `/signup` with that address was refused (`user_already_exists`). With it unset, no
secret was saved. The Supabase CLI also decrypted a dotenvx `.env.preview` given its key.

**Checked on this PR's own preview (2026-12-27):** a fresh branch decrypted `.env.preview` and created the account, and
Ryan signed in with the magic link and ran no script.

**Alternatives:**
- *A GitHub Actions step that invites through the branch's API:* the fallback if a hosted branch fails the check above.
  It costs $0 (the repo is public), but needs a Supabase access token in GitHub, which reaches far more than one branch.
- *A shared test account with a password in `seed.sql`:* no secret to set up, but the app has no password sign-in, and
  the password would be public.
- *Keep the limit at 3 and cap open PRs at 2:* $0 more, but one fewer story can be in flight.

## Alternatives considered
- **Separate `mixdown-prod` project (ADR 0006's plan):** a clean production with no test songs, but $10/month more
  compute while `mixdown-dev` exists, an hour of re-setup (R2 bucket, CORS, auth settings, SMTP, templates, invites,
  Vercel vars), and it still doesn't test a PR's migration before merge. With preview branches, a second long-lived
  project has no job. Test songs on `mixdown-dev` are removed with song delete (#25) instead.
- **A persistent `staging` branch or project with migrations pushed from the PR branch:** one shared database for
  every open PR, so two PRs with migrations collide, and someone has to push and clean up by hand.
- **Stay on one project, push migrations before merge (ADR 0006's ordering rule):** works only for backward-
  compatible migrations, and changes production before review is done.

## Consequences
- A PR with a migration can be tested on its preview before merge, against a database that matches `main` plus that
  PR. PR #197 is the first to use it.
- A preview branch starts with no users or songs (migrations + `seed.sql` only; `seed.sql` creates no users, and
  `guard_auth_users` keeps it invite-only), except Ryan's account since #757 (above).
- Preview branches copy production's custom SMTP settings without the password, so `/otp` failed with SMTP `535`
  (first branch, test PR #210). `config.toml` now sets `[auth.email.smtp] enabled = false`, so branches use Supabase's
  built-in sender (Ryan): it only delivers to Supabase org members and allows a few emails an hour. Fine for Ryan; not
  for testing with a client. A generated link also works (`docs/development.md`). Like the redirect glob, this
  setting must never reach production (no `supabase config push`).
- The Vercel integration also writes server-side secret keys (`SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_SECRET_KEY`,
  database URLs) into Vercel's env vars. After the setup they exist only in the Production scope and per-branch
  Preview overrides, never in project-wide Preview. The app still never reads them (ADR 0004/0005); a review should
  flag any code that starts to.
- `seed.sql` also runs on preview branches, so a branch gets the public local `email_worker_key` (ADR 0014). Accepted:
  a branch holds only test data, its URL and anon key are only in a preview behind Vercel Deployment Protection, and
  it has no `email_drain_url`, so nothing drains its outbox or sends email. Never put a real secret in `seed.sql`.
- Branches don't get the table grants Supabase used to add by default (production and the local stack still have
  them), so every table needs explicit grants in its migration (`20261124180000_explicit_table_grants.sql`, `supabase/AGENTS.md`).
  That migration also turns the old defaults off on production and locally for future tables (Ryan), so a missing
  grant fails in CI, not only on the preview.
- Migrations run in one transaction on branches, so `create index concurrently` can't be used in a migration.
- Merging deploys migrations; a migration must still be backward-compatible with the code deployed while Vercel
  builds (ADR 0006's ordering rule). A failed production deploy shows on the PR and needs a fix-forward migration.
- Audio: previews use their own R2 bucket, `mixdown-preview`, with a token scoped to it in Vercel's Preview env, so
  unmerged preview code can't read, overwrite or delete production audio in `mixdown-dev` (#209; $0 within R2's free
  tier). Objects from songs created on a deleted branch have no database row left pointing at them; a lifecycle rule
  on `mixdown-preview` deletes every object 30 days after upload, even on a PR still open, whose older audio then
  plays as missing until uploaded again (`docs/development.md`, "Preview audio bucket").
- Production keeps the test songs made during development until they are deleted (#25).
- Moving production changes the share links handed out (they use `NEXT_PUBLIC_SITE_URL`) and the email drain URL.
  Old `mixdown-three.vercel.app` links keep working while that domain stays on the project and in Supabase's
  redirect URLs.

## Changelog
| Date | Change | Why |
|---|---|---|
| 2026-11-24 | Created (Proposed). | Migrations couldn't be tested on Vercel previews (PR #197); Ryan chose Supabase Branching and keeping `mixdown-dev` as production. #11 |
| 2026-11-24 | Preview redirect glob `*.vercel.app` replaced with a Preview Deployment Suffix on `preview.mixdown.audio`; production moves to `mixdown.audio`. | Claude review on #206: the vercel.app glob is claimable by any Vercel user. Ryan chose an own preview domain and asked to set up the production domain too (#16). |
| 2026-11-24 | Preview Deployment Suffix dropped: previews stay on `vercel.app`; branches allow `mixdown-git-*-ryan-gildeas-projects.vercel.app` (risk accepted for branches); production never allows a `*.vercel.app` glob; every PR gets a branch ("Supabase changes only" off) so no preview signs in against production; previews without a branch point at no database. | The suffix is a $100/month add-on, not worth it for a personal project (Ryan). The AI recommended it without its price. PR #208 |
| 2026-11-24 | Consequence added: tables need explicit grants; new tables start with none everywhere. | The first branch (test PR #210) failed every table read with "permission denied": new projects and branches no longer get default table grants. PR #211 |
| 2026-11-24 | Email on branches corrected: they copy production's SMTP settings without the password, so they sent nothing. `config.toml` turns custom SMTP off for branches so they use the built-in sender (Ryan); never give them our SMTP without re-accepting the redirect-glob risk. | The first branch (PR #210) failed `/otp` with SMTP 535; the ADR assumed Supabase's built-in sender. Claude review on PR #211 |
| 2026-11-24 | Accepted. | Setup done by Ryan and verified end to end: test PR #212 got a fresh branch, invite and built-in-sender sign-in worked, songs page loaded; PR #211 was the first Deploy to production, and Ryan checked production's Redirect URLs (no `*.vercel.app` glob) and Resend SMTP were unchanged after it. PR #213 |
| 2026-11-24 | `scripts/vercel-ignore-build.sh` also skips preview builds (never production) whose HEAD is an agent bug fixer commit. | ADR 0019 (PR #215): untrusted agent code must not build with the Preview env's production R2 token (#209). |
| 2026-12-15 | Pointers: the rules now live in `supabase/AGENTS.md` and the start-story skill. | #708: rules moved out of the root AGENTS.md (#707). |
| 2026-12-16 | The build skip also covers a branch's first deployment (compared with `main`) and changes to tests, CI, skills, notes and scripts, not only docs. | Build CPU minutes were nearly all of the Vercel bill; about 30% of builds changed no app code (#742). |
| 2026-12-20 | Audio consequence: previews get their own bucket `mixdown-preview` and a token scoped to it, with a 30-day expiry, instead of production's bucket and read-write token. | #209: unmerged preview code could reach production audio before engineers are invited. PR #823 |
| 2026-12-24 | Proposed: every preview database starts with Ryan's account, from an encrypted address (`supabase/.env.preview`) that `seed.sql` reads; the preview database limit goes from 3 to 4. | #757: the invite step kept previews unused, and the limit refused 4 of Sprint 20's 18 PRs a database. |
| 2026-12-24 | "Ryan's account on every preview" Accepted, with the limit raised to 4 rather than open PRs capped at 2. | Ryan, on the #757 decision card: at most $9.81 more a month keeps three stories in flight. PR #962 |
| 2026-12-27 | On a preview, a sign-in email always links to the branch's address (`VERCEL_BRANCH_URL`), not the address the person signed in from. The allowed redirects are unchanged. | A branch accepts `mixdown-git-*` only, so a sign-in from a single build's address would get a link to the home page, signed out (found trying #757 on its own preview). PR #962 |
| 2026-12-28 | Point 5: the production check is recorded. | Ryan ran it after PR #962 merged: no invite address in production's Vault and no new invite (#757). |
