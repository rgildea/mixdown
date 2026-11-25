# Mixdown: Mix Review Portal

## What it is
A web app where an audio engineer shares mixes with clients. Clients leave
comments pinned to exact timestamps on the waveform and approve versions.

**Version 1 = one complete loop:** I send a client a link → they listen and leave
timestamped comments → I see those comments. Anything beyond that loop waits.

## Current phase
**Sprint 5 (due Fri Nov 27), Projects and approvals (epic #198, kickoff 2026-11-24, re-cut 2026-11-25 after the approvals
product review).** Goal: **a client approves (with a track checklist) or requests changes from one no-login review link,
and every song lives in a project (a single or an album, with an optional artist).** ADR 0020 supersedes ADR 0015: no
designated approver, anyone with the link can approve, studio emailed. Order: #170 SHA-256; ADR 0017 (#89), then #199
projects; #20 project review link; #93 approve or request changes (committed; built on #199 and #20, project-first UI); #222 Terms page; stretch #171 studio
emails and #178 record for the client. "Whose turn" dashboard (#229) is Sprint 6. Hold on Sprint 5 stories lifts when the ADR 0020 PR merges. RG runs the first real client through it (#223), after #171 ships (ADR 0020).
Projects part 2 (#189, #187) is Sprint 6.
Sprint 4 (comments work fully on production, preview databases) closed 2026-11-24; Weeks 1–3 are done. Check-ins in
`NOTES.md`. Plan and sprint rhythm: `docs/plan.md`. From Sprint 4 on, iterations are ~2-day **sprints**. Work items:
GitHub Issues, milestone per sprint; AI sessions take the first `ready` story in the epic's checklist order.

## Stack (see docs/adr/)
Next.js 16 App Router + TypeScript, Tailwind v4, Supabase (Auth + Postgres with RLS),
Cloudflare R2 for audio (presigned URLs), Vercel hosting. npm workspaces monorepo.

## Layout
- `apps/web/`: the Next.js app (Vercel Root Directory)
- `supabase/`: config + SQL migrations (source of truth for schema and RLS)
- `infra/`: R2 bucket config (CORS)
- `docs/`: plan, specs, ADRs
- `NOTES.md`: log of working with AI tools, plus sprint check-ins

## Conventions
- Server Components by default; Client Components only for interactivity.
- Data is owned by **workspaces**; users are members (ADR 0004). Clients get access via share
  links → anonymous session → `song_access` grant (ADR 0005). Signups are invite-only.
- All data access goes through Supabase with RLS, using the user's session. No service-role key.
- Audio goes browser → R2 directly via presigned PUT, and plays via presigned GET. The server only
  signs URLs after an RLS-checked ownership read (ADR 0003). Never stream audio through Next.js.
- R2 credentials are read only in `src/lib/r2.ts` (`import "server-only"`).
- No Vercel-only services (KV, Blob, Edge Config) so hosting stays portable.
- Schema changes only via migrations in `supabase/migrations/`, never by clicking in the dashboard.
- Next.js 16: route protection lives in `src/proxy.ts` (formerly `middleware.ts`).
- Keep it simple: no state libraries, no ORMs, no component libraries in Week 1.
- UI follows the "Control room" design system (`docs/design-system.md`): semantic tokens in `globals.css`
  and our own components in `src/components/ui/`, never raw palette shades, hex values or one-off button
  styles. One amber `primary` action per view; timecodes, links and file names in mono; lines, not
  shadows; every colour token defined for both dark (default) and light.
- One feature per branch/PR, closing its GitHub issue. Branch: `s<sprint>/<issue>-<slug>` (see `AGENTS.md`).

## Later list
Lives in GitHub Issues with the `later` label, not in code and not here.
Capture an idea in 10 seconds:
`gh issue create -l later -l type:feature -t "Idea: …" -b "why it might matter"` (use `type:bug`/`type:chore` if it fits better)
