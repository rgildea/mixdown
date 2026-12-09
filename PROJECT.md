# Mixdown: Mix Review Portal

## What it is
A web app where an audio engineer shares mixes with clients. Clients listen, leave comments pinned to exact
timestamps on the waveform, and approve versions. The core loop (send a link → the client listens and comments →
the engineer sees it) has worked on production since Week 2; the goal now is a private beta (#145). What works
today: [README.md](README.md#what-works-today).

## Current sprint
**Sprint 14 (due Sun Dec 13), Review features, part 1 (epic #605).** Goal: a studio can lock a review link with a
password and a closing date, and a client can comment on a stretch of the mix (ADRs #606 and #607 first, then flow
reviews #538 and #539 as the design pass, then #608, #428, #139; spikes #609 for #432 and #141 alongside). Stories
and their order: epic #605's sub-issues. Next: Sprint 15 #141 and #432 builds plus the New project flow (#535, #534),
then the private beta (#145), first invites about Dec 21. Every sprint so far, the road and how a sprint
is run: [docs/plan.md](docs/plan.md); sprint summaries and story notes in [notes/](notes/README.md).

## Stack
Next.js 16 App Router + TypeScript, Tailwind v4, Supabase (Auth + Postgres with RLS), Cloudflare R2 for audio
(presigned URLs), Vercel hosting. npm workspaces monorepo. Why each: [docs/adr/](docs/adr/). Repo layout:
[README.md](README.md#repo-layout).

## Conventions
- Server Components by default; Client Components only for interactivity.
- A change is saved by a Server Action that refreshes the page (ADR 0022).
- Data is owned by **workspaces** (studios); users are members (ADR 0004). Clients get access through a project's
  review link → anonymous session → access grant (ADR 0005, ADR 0020). Signups are invite-only.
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
  default, whatever the device) and light (picked in the header's theme switch, #242), and new UI checked in both.
- Words: the screens say **track** and **version**, and so do the code, the database and the URLs (ADR 0024).

## Later list
Lives in GitHub Issues with the `later` label, not in code and not here.
Capture an idea in 10 seconds:
`gh issue create -l later -l type:feature -t "Idea: …" -b "why it might matter"` (use `type:bug`/`type:chore` if it fits better)
