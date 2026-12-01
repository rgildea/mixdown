# Mixdown: Mix Review Portal

## What it is
A web app where an audio engineer shares mixes with clients. Clients leave
comments pinned to exact timestamps on the waveform and approve versions.

**Version 1 = one complete loop:** I send a client a link → they listen and leave
timestamped comments → I see those comments. Anything beyond that loop waits.

## Current phase
**Sprint 9 (due Sat Dec 5), What clients expect from a review tool (epic #362, set at the Sprint 9 kickoff 2026-12-01).**
Goal: **a client gets what they expect from a review tool: a note from the engineer on the link, an email when a new
version is ready, every version's comments in one list, a record of who approved what, the studio's name, and the mix
to download.** First: #326 (license, pre-public checklist) and one mockup pass for #80, #230, #102, #235 and #92, with an
ADR 0014 amendment for #262/#286 alongside. Stories: #80, #230, #102, #235, #92, then #286 and #262 after a second mockup
pass. Alongside, the Simplify deep dives (epic #354: spike #339, assessment #353, #352 ADR draft) decide Sprint 10. Road:
Sprint 10 Simplify, Sprint 11 Listening, then the private beta (#145); delivery (#228) is needed for the beta, sprint set
at the Sprint 9 review. The first real client (#223) is RG's call, not a sprint item (road in `docs/plan.md`).
Sprint 8 (upload first, epic #330) closed 2026-12-01, two days early: every story shipped, plus #344, #338, #341, #346.
Sprint 7 (lossless, seamless listening, epic #306) closed 2026-11-30, a day early: every story shipped, stretch too.
Sprint 6 (organise projects, epic #263) closed 2026-11-29: every story shipped, plus ADR 0021.
Sprint 5 (projects and approvals, epic #198) closed 2026-11-27: every story shipped, both stretches too.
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
