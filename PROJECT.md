# Mixdown: Mix Review Portal

## What it is
A web app where an audio engineer shares mixes with clients. Clients leave
comments pinned to exact timestamps on the waveform and approve versions.

**Version 1 = one complete loop:** I send a client a link → they listen and leave
timestamped comments → I see those comments. Anything beyond that loop waits.

## Current phase
**Sprint 10 (due Sun Dec 6), Simplify (epic #354, set at the Sprint 10 kickoff 2026-12-02).**
Goal: **the code reads the way the app works: one way to save a change (a Server Action that refreshes the page), one
upload queue, one review writer in the database, and the screens' words (track, version) everywhere, with nothing users
see changing** (except upload progress while you're on another project: #365, mockup A approved 2026-12-02). First: bug #380 (revoked links), then the gate #393 (playback through a refresh on WebKit and iPhone),
then #394 to #397 (ADR 0022), #365, #351, #373, #374 (ADR 0023), and the #352 rename last (ADR 0024); stretch #375.
Alongside, no app code: delivery spike #357, design audit #398, full-width layout #399. Road: Sprint 11 Listening plus
the light/dark switch (#242), Delivery (sprint set after #357), then the private beta (#145). The first real client
(#223) is RG's call, not a sprint item (road in `docs/plan.md`).
Sprint 9 (what clients expect, epic #362) closed 2026-12-02, three days early: every story shipped, stretch #83 too.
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
