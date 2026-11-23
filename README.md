# Mixdown

A mix review and approval portal for audio engineers. Share a mix with a client,
they leave comments pinned to exact moments on the waveform, compare versions,
and approve the final mix.

> Status: **Week 2 of 6: the core loop.** Built: share a link, the client listens on a waveform and
> leaves timestamped comments, the engineer sees them. Left this week: a production run-through.
> Next: multiple versions, resolving comments, email alerts (Week 3). See [the plan](docs/plan.md)
> and [open issues](../../issues?q=is%3Aopen).

## What works today
- **Invite-only sign-in** for engineers with magic links (no passwords; links work across devices).
  Invite-only is enforced by a database trigger and an allowlist, so it fails closed on any new environment.
- **Studios (workspaces)** own the data; Postgres row-level security keeps each studio's songs private.
- **Uploads up to 500 MB** (WAV/MP3) go **straight from the browser to Cloudflare R2** with a progress
  bar; the server only signs and verifies (it never handles the audio).
- **Waveform** measured in the browser while the file uploads, stored with the mix, drawn with
  wavesurfer.js over a fresh 1-hour signed URL (the bucket is never public).
- **Client share links**: one active link per song, copy or revoke it from the song page. The client
  clicks Listen and gets an anonymous session and an access grant; no account. Opening the link has no
  side effects (link previews create nothing), and revoking it cuts off access.
- **Timestamped comments** from clients and engineers, pinned on the waveform. Focusing the composer
  captures the playhead; clicking a pin seeks there. Posting doesn't interrupt playback. The engineer
  sees new comments on refresh (no realtime yet).
- **Control room design system**: warm graphite dark theme and an equal light theme, shared tokens and
  components ([docs/design-system.md](docs/design-system.md)).

## How it's built (and why)
Every non-obvious decision has an [ADR](docs/adr/): stack, R2 vs Supabase Storage (egress),
workspace ownership, the client share-link model, local-first development, waveform peaks computed at
upload. The AI-assisted process (what the AI got wrong, what I decided) is logged in [NOTES.md](NOTES.md).

Testing: [pgTAP](supabase/tests/database/) tests for the security policies; Playwright end-to-end
tests that drive the real magic-link flow and **attack the server actions directly** (tampered
arguments) to prove enforcement doesn't rely on the browser.

## Stack
Next.js 16 (App Router, TypeScript) · Tailwind CSS v4 · Supabase (Auth, Postgres + RLS) ·
Cloudflare R2 (audio, presigned URLs) · wavesurfer.js · Vercel. Decisions and trade-offs are recorded in
[`docs/adr/`](docs/adr/).

## Run locally
Full details (setup, the everyday workflow, hosted migrations, every command) are in the
[development guide](docs/development.md). The quick start:

Prerequisites: Node 22+ and a Docker runtime ([OrbStack](https://orbstack.dev) or Docker Desktop).
Everything runs against a local Supabase stack. Email goes to Mailpit, not real inboxes.

```bash
npm install
npm run db:start          # local Supabase + Mailpit + RustFS (R2 stand-in), migrations, dev users
cp apps/web/.env.example apps/web/.env.local   # local values are pre-filled
npm run dev               # http://localhost:3000
```

Sign in as `dev@example.test`, then click the link in Mailpit at http://127.0.0.1:55324.

Hosted: for now one Supabase project and R2 bucket (`mixdown-dev`) serve Vercel previews and
production; a separate prod project comes before Sprint 4. See [ADR 0009](docs/adr/0009-local-first-development.md)
and [ADR 0006](docs/adr/0006-schema-as-migrations.md).

## Repo layout
| Path | What |
|---|---|
| `apps/web/` | Next.js app (deployed to Vercel with Root Directory = `apps/web`) |
| `supabase/` | Supabase config, SQL migrations (tables, RLS, functions), email templates |
| `scripts/` | Local stack start, dev users and storage, invites, pgTAP runner, GitHub bootstrap |
| `infra/` | R2 bucket CORS config |
| `docs/development.md` | Developer guide: setup, workflow, all commands |
| `docs/plan.md` | Plan (three weeks, then ~2-day sprints), ground rules, sprint review and kickoff |
| `docs/specs/` | Per-week / per-feature specs handed to the AI coding tool |
| `docs/adr/` | Architecture decision records |
| `PROJECT.md`, `AGENTS.md`, `CLAUDE.md` | Project doc; AI-agent rules (tool-neutral); Claude Code entry point |
| `NOTES.md` | Log of how I worked with AI tools, plus sprint check-ins |
