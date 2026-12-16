# 0001. Monorepo with code, docs and agent memory

- Status: Accepted
- Date: 2026-11-19
- Decided by: Ryan (reviewed)

## Context
Most code is written by AI coding tools from specs I write. The specs, decisions, and
conventions have to stay next to the code so every session (human or AI) starts from the
same context, and so reviewers can see *how* the project was built.

## Decision
One GitHub repo, npm workspaces:
- `apps/web`: the Next.js app. Future deployables (e.g. an AI notes worker) go in `apps/*`,
  shared code in `packages/*` only once something is actually shared.
- `supabase/`: at the root, because the schema belongs to the product, not to one app.
- `docs/`: plan, specs, ADRs. `README.md` is the overview (stack, layout, where it's headed).
- **Agent memory is tool-neutral:** `AGENTS.md` at the root is the contract (commands, map, stop triggers, hard
  boundaries; read by Cursor, Codex and others). Folder rules live in `apps/web/`, `apps/web/e2e/` and `supabase/`
  `AGENTS.md` files, each loaded for Claude Code by a `CLAUDE.md` beside it that imports it, so they load only when
  an agent works there; the root `CLAUDE.md` imports only the root `AGENTS.md`. Process steps and their project
  specifics live in the skills in `.claude/skills/`.
- `notes/`: log of working with AI, a file per story where something broke or surprised, and a summary per sprint
  (`notes/README.md`).

## Alternatives considered
- Single-package repo with the app at root: slightly simpler now, but an AI worker
  in Week 5 would muddle the root. Workspaces cost nothing to set up today.
- Turborepo/Nx: overkill for one app.
- Docs in Notion/Google Docs: invisible to the AI tool and to reviewers.
- `CLAUDE.md` as the only rules file: Cursor and other tools wouldn't see the rules.
- Possible YAGNI: a second deployable may never appear (Week 5 AI work may be just server
  actions). Kept anyway; flattening later or now is ~10 minutes either way.

## Consequences
- Vercel project must set **Root Directory = `apps/web`**.
- Run npm scripts from the root (they forward to the workspace).

## Changelog
| Date | Change | Why |
|---|---|---|
| 2026-11-19 | Drafted by AI from the pre-project plan (`fb84f29`). | Initial setup. |
| 2026-11-19 | Reviewed and accepted. Agent rules moved to a tool-neutral `AGENTS.md`; `CLAUDE.md` now only imports it (`52e185f`). | Ryan may use Cursor or Zed agents as well as Claude Code; `CLAUDE.md` is Claude-only. |
| 2026-12-04 | `NOTES.md` split into `notes/`: a note per story, a summary per sprint (#478, PR #479). | Every story appended to one file, so parallel PRs conflicted there, and it had grown to ~2,700 lines. |
| 2026-12-15 | Agent rules split: root `AGENTS.md` as a contract, folder `AGENTS.md` files loaded by a `CLAUDE.md` beside each, process specifics in the skills; `PROJECT.md` (deleted in #706) replaced by `README.md` (#707, PR #718). | Rules for one folder or one phase loaded in every session and diluted the rest (rule audit #705). |
| 2026-12-16 | Story notes only when something broke or surprised; the sprint review distills them into tests or checks (#710). | A note for every clean story was a log nobody read; repeated mistakes belong in checks, not prose. |
