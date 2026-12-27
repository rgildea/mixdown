# Agent instructions for Mixdown

The contract for any AI coding tool (Claude Code, Cursor, Codex…): the commands, a map, the hard boundaries and when
to stop. Folder rules load when you work there: `apps/web/AGENTS.md` (the app), `apps/web/e2e/AGENTS.md` (E2E
tests), `supabase/AGENTS.md` (the database). Process lives in `.claude/skills/`: start-story to begin a story,
pr-watch once its PR is open, spike-to-decision, sprint-review, sprint-kickoff. This file wins where they differ.

## Commands
- Before every commit: `npm run check` (lint, Next plugin check, typecheck, unit tests).
- Before saying it's done: `npm run build`, plus `npm run db:test`, `npm run test:parity` (a limit in a migration or
  a `*-rules.ts` file) and the E2E specs you changed when the change touches what they cover. Say plainly what you did not verify.
- CI runs all of it on every ready PR and push to `main`; red CI means not done.
- Every other command (local stack, migrations, invites, E2E options): `docs/development.md`.

## Map
| Path | What |
|---|---|
| `README.md` | What Mixdown is, the stack, where it's headed |
| `docs/architecture.md` | Areas, flows, glossary |
| `docs/adr/` | Binding decisions. Ignore `docs/adr/archive/`: superseded |
| `docs/database.md` | Every trigger and function, and where each rule lives |
| `docs/design-system.md` | The "Control room" UI rules |
| `docs/development.md` | Commands, local stack, hosted setup, runbooks |
| `apps/web/` | The Next.js app: `src/app`, `src/lib`, `src/components/ui`, `unit/`, `e2e/`, `scripts/` |
| `supabase/` | Migrations, pgTAP tests, email templates, local config |
| `.claude/skills/` | Process: starting a story, watching a PR, spikes, sprint review and kickoff |
| `.github/` | CI, the Claude review and its prompt, the agent bug fixer |
| `notes/` | A note per story that broke or surprised, one summary per sprint |

## Stop and ask Ryan
Ryan is the tech lead: he makes architecture calls, approves designs and merges. Stop, say why, and wait when:
1. A change touches the data model, a security rule (RLS, grants, auth, the invite-only guard) or the upload
   approach, or any other architecture call, and no accepted ADR covers it: propose an ADR in `docs/adr/` instead.
2. The build has to depart from an approved mockup.
3. You would run the full E2E suite, or anything over a few minutes, in your own container: it blocks you from
   Ryan's messages and PR reviews. Push and let CI on GitHub run it.
4. A commit, issue or note would hold a secret (env vars: `apps/web/.env.example`), or a client's name or email, or
   details of unreleased music. The repo is public: use initials. What may be published, and how to write about an
   unfixed weakness: `docs/development.md`, "What goes in the public docs".

Also stop, and say why, if the story branch can't be pushed: never work on a tool-generated branch (`claude/...`).

## Hard boundaries
- Production is `mixdown-dev`, the only hosted project. Migrations apply to it on merge (ADR 0018) and every PR
  gets a preview database: never `db push` before merging. Develop and test against the local stack (ADR 0009).
- At most 3 open PRs at once, drafts included: each holds a Supabase preview branch, and the limit of 4 fits 3 PRs.
  Before opening one, count them (`gh api 'repos/rgildea/mixdown/pulls?state=open' --jq length`). At 3, keep working
  on the pushed branch, tell Ryan which PRs hold the slots, and open yours when one closes. The agent bug fixer's
  drafts count too; they start only when Ryan adds `agent:go`.
- All data access goes through Supabase with RLS, using the user's session. No service-role key.
- Rules that must always hold live in Postgres (ADR 0023). The UI is not a security boundary: anyone can call the
  Supabase Auth API and PostgREST with the public anon key, so test security rules against the raw API too.
- A new dependency is rare; add its latest stable version.
- Never `pip install`: a one-off Python script under `docs/` runs with `uv run`.
- `npm run check` and the Rules check on every PR enforce the mechanical rules (closing keywords, emojis, TypeScript
  only, denied packages, ADR changelog and index, secrets and personal emails): `docs/development.md`, "Checked by".
- No defensive code that no rule needs: don't guard against what the types or the database already rule out. Fail
  loudly; no silent, plausible fallback.
