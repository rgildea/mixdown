# Mixdown

A mix review and approval portal for audio engineers. Share a mix with a client,
they leave comments pinned to exact moments on the waveform, compare versions,
and approve the final mix.

> Status: **Week 1 of 6: foundation.** Live: sign in, create a song, upload a mix, play it back.
> Next: client share links, waveform and timestamped comments (Week 2). See [the plan](docs/plan.md)
> and [open issues](../../issues?q=is%3Aopen).

## What works today
- **Invite-only sign-in** with magic links (no passwords; links work across devices). Invite-only is
  enforced by a database trigger and an allowlist, so it fails closed on any new environment.
- **Studios (workspaces)** own the data; Postgres row-level security keeps each studio's songs private.
- **Uploads up to 500 MB** (WAV/MP3) go **straight from the browser to Cloudflare R2** with a progress
  bar; the server only signs and verifies (it never handles the audio).
- **Playback** in the browser via a fresh 1-hour signed URL; the bucket is never public.

## How it's built (and why)
Every non-obvious decision has an [ADR](docs/adr/): stack, R2 vs Supabase Storage (egress),
workspace ownership, the client share-link model, local-first development. The AI-assisted
process (what the AI got wrong, what I decided) is logged in [NOTES.md](NOTES.md).

Testing: [pgTAP](supabase/tests/database/) tests for the security policies; Playwright end-to-end
tests that drive the real magic-link flow and **attack the server actions directly** (tampered
arguments) to prove enforcement doesn't rely on the browser.

## Stack
Next.js 16 (App Router, TypeScript) · Tailwind CSS · Supabase (Auth, Postgres + RLS) ·
Cloudflare R2 (audio, presigned URLs) · Vercel. Decisions and trade-offs are recorded in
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

Hosted environments (Vercel previews and production) use their own Supabase projects and R2 buckets;
see [ADR 0009](docs/adr/0009-local-first-development.md) and issue #1 for setup.

## Repo layout
| Path | What |
|---|---|
| `apps/web/` | Next.js app (deployed to Vercel with Root Directory = `apps/web`) |
| `supabase/` | Supabase config, SQL migrations (tables, RLS, functions), email templates |
| `scripts/` | Local stack start, dev-user seeding, GitHub bootstrap |
| `infra/` | R2 bucket CORS config |
| `docs/development.md` | Developer guide: setup, workflow, all commands |
| `docs/plan.md` | Six-week plan, ground rules, weekly check-in |
| `docs/specs/` | Per-week / per-feature specs handed to the AI coding tool |
| `docs/adr/` | Architecture decision records |
| `PROJECT.md`, `AGENTS.md`, `CLAUDE.md` | Project doc; AI-agent rules (tool-neutral); Claude Code entry point |
| `NOTES.md` | Log of how I worked with AI tools, plus weekly check-ins |
