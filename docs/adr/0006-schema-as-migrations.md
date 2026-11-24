# 0006. Schema and infra changes as code; preview databases per PR (ADR 0018)

- Status: Accepted
- Date: 2026-11-19
- Decided by: Ryan (reviewed)

## Context
Clicking in the Supabase or Cloudflare dashboards leaves no history, can't be reviewed in a PR,
and can't recreate an environment. From Sprint 4 real client data exists, so experiments must
not run against it.

## Decision
- **Postgres:** every table, policy, function and trigger goes through
  `npx supabase migration new <name>` → SQL in `supabase/migrations/` → reviewed in the PR.
  Merging to `main` applies them to production through Supabase's GitHub integration ("Deploy to production",
  ADR 0018). The fallback is `npx supabase db push --remote` (preview first with `--dry-run`).
  CLI v3 defaults to local.
- **Ordering rule:** keep migrations backward-compatible with the currently deployed code (add, then use, then
  remove). Merging applies a migration while Vercel is still building the code that uses it (and with the
  `db push` fallback, push it *before* merging code that depends on it).
- **R2:** bucket CORS rules live in `infra/r2-cors.json`, applied with `wrangler r2 bucket cors set`.
  Bucket creation and API tokens are documented steps in the README (one-time).
- **Types:** `npm run db:types` (generated from the local stack) after each migration, committed.
- **Environments:**
  - Weeks 1–3: one hosted Supabase project (`mixdown-dev`) for local dev, previews and production.
  - ~~Before Sprint 4: create `mixdown-prod` (Supabase) and a prod R2 bucket~~ **Replaced by ADR 0018:**
    `mixdown-dev` (Pro) is production; each PR gets its own Supabase preview branch, which
    its Vercel preview uses.
  - ~~Week 6: add the local Docker stack~~ **Brought forward by ADR 0009:** local Supabase is the
    default dev environment now. ~~Sprint 6 still moves migration deploys into GitHub Actions.~~ Migration
    deploys run through Supabase's GitHub integration instead (ADR 0018).

## Alternatives considered
- Dev + prod from Session 1: same end state, double the setup in the momentum-critical first week.
- Local Docker-only dev: best isolation, but requires Docker; deferred to Week 6 when tests need it.

## Consequences
- The hosted DB must never be edited by hand. If it happens, capture it with `supabase db diff`.
  Recovery only: if what ran by hand was exactly a migration file, `supabase migration repair --status applied`
  may record it, after `supabase db diff --remote` shows no differences and a hand check of what `db diff`
  doesn't cover (`auth` triggers, data backfills) matches (`docs/development.md`).
- Because migrations fully describe the schema, every preview branch is built from them alone (ADR 0018), which
  tests that on each PR.

## Changelog
| Date | Change | Why |
|---|---|---|
| 2026-11-19 | Drafted by AI: migrations only; local Docker stack deferred to Week 6. | Initial plan. |
| 2026-11-19 | Reviewed: dev/prod split before Week 4; R2 CORS as code in `infra/` (`52e185f`). | Real client data arrives in Week 4. |
| 2026-11-19 | Local Supabase stack **brought forward** to the default dev environment (ADR 0009, PR #30). | Hosted email rate limits made testing against the hosted dev project impractical. |
| 2026-11-19 | Commands corrected: Supabase CLI v3 needs `--remote` for `db push` / `migration list`; types are generated from the local stack (PR #32). | `db push` silently targeted the local stack. |
| 2026-11-21 | `migration repair` documented as a recovery-only step, gated on `db diff --remote` showing no differences plus a hand check of `auth` triggers and data, which `db diff` doesn't cover (PR #84). | A migration was run by hand in the SQL Editor; repair marks it applied without running anything, so it must not hide a hand-edited or partial run. |
| 2026-11-22 | Week 4–6 milestones renamed Sprint 4–6 (~2 days each, Sprint 4 due Nov 25); dates in the body now say Sprint. Decision unchanged. | Iterations took about a day, not a week (Ryan). #176, PR #177 |
| 2026-11-24 | Environments amended by **ADR 0018** (#11): no `mixdown-prod`; `mixdown-dev` is production, each PR that changes `supabase/` gets a Supabase preview branch, and merging applies migrations ("Deploy to production"), replacing the manual `db push` after merge. | Migrations couldn't be tested on Vercel previews before merge (PR #197); Ryan chose Supabase Branching and keeping one project. PR #206 |
| 2026-11-24 | Every PR gets a preview branch, not only those changing `supabase/` (ADR 0018). | Previews must not sign in against production without a preview-URL glob there. PR #208 |
| 2026-11-24 | Deploy to production is live: merging applies migrations; `db push` is only the fallback. | Branching setup done and verified on test PRs #210 and #212; first deploy was PR #211. PR #213 |
