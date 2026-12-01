# Mixdown

**Mix approval for bands.** A mix review portal for audio engineers: share a mix with a client, they leave
comments pinned to exact moments on the waveform, compare versions at matched loudness, and (next sprint) the one
person the band chose approves the final mix. Positioning: [docs/positioning.md](docs/positioning.md).

> Status: **Sprint 4 of 6** (after three weekly iterations, the plan moved to ~2-day sprints). The Sprint 4 goal is
> met on production: comments can be edited, deleted and resolved, the studio is emailed when a client comments, and
> test songs can be deleted. Every PR also gets its own preview database now. Left in Sprint 4: the first real client
> project ([#12](../../issues/12)). Next: projects and approvals in Sprint 5 ([#198](../../issues/198)), then more on
> projects and "make it hireable" in Sprint 6 ([#14](../../issues/14)). See [the plan](docs/plan.md) and
> [open issues](../../issues?q=is%3Aopen).

## What works today
- **Invite-only sign-in** for engineers with magic links (no passwords; links work across devices).
  Invite-only is enforced by a database trigger and an allowlist, so it fails closed on any new environment.
- **Studios (workspaces)** own the data; Postgres row-level security keeps each studio's songs private.
- **Uploads up to 500 MB** (WAV/MP3) go **straight from the browser to Cloudflare R2** with a progress
  bar; the server only signs and verifies (it never handles the audio).
- **Versions**: upload v2, v3… to a song; comments stay with their version. A dropdown picker switches versions at
  the same playhead position, and the engineer marks which version is current (what clients open first).
- **Loudness waveform**: bars are drawn from how loud each moment feels, not from peaks, so a crushed master looks
  crushed. Measured in the browser while the file uploads, along with each version's LUFS and peak (shown to the
  engineer). Playback uses a fresh 1-hour signed URL; the bucket is never public.
- **Loudness-matched playback**: switching versions plays them at the same perceived level, so the louder bounce
  doesn't win the A/B. On by default, with a switch to turn it off.
- **Client share links**: one active link per song, copy or revoke it from the song page. The client
  clicks Listen and gets an anonymous session and an access grant; no account. Opening the link has no
  side effects (link previews create nothing), and revoking it cuts off access.
- **Timestamped comments** from clients and engineers, pinned on the waveform. Focusing the composer
  captures the playhead; clicking a pin seeks there. Posting doesn't interrupt playback. Authors can edit and
  delete their own comments; authors and the studio can resolve and reopen them (resolved pins turn grey, and a
  switch hides them) and the studio can delete any comment. Comments from engineers carry a Studio badge.
- **Email alerts**: when a client comments, each studio member gets one email per song, batched over a 10-minute
  window so a burst of notes is one message. Sent from a Postgres outbox with retries and daily caps.
- **Delete a song**: type the title to confirm; the database rows go first, then every audio file in R2.
- **Control room design system**: warm graphite dark theme and an equal light theme, shared tokens and
  components ([docs/design-system.md](docs/design-system.md)).

## How it's built (and why)
Start with the one-page [architecture map](docs/architecture.md): the five areas, how an upload, a review and an
email move through the system, where rules live, and a glossary.

Every non-obvious decision has an [ADR](docs/adr/): stack, R2 vs Supabase Storage (egress),
workspace ownership, the client share-link model, local-first development, loudness measured at upload, roles,
comment changes through security-definer functions, the email outbox, song delete, the approval design and preview
databases per PR. The rules that live in Postgres (triggers, security-definer functions, the email job) are listed,
with data-flow diagrams and a "where does this rule live?" table, in [docs/database.md](docs/database.md). The AI-assisted process (what the AI got wrong, what I decided) is logged in [NOTES.md](NOTES.md).

Testing: [pgTAP](supabase/tests/database/) tests for the security policies (each checked to fail when its policy
is loosened); unit tests for the pure rules in `src/lib`; Playwright end-to-end tests that drive the real magic-link
flow and **attack the server directly** (tampered arguments, raw API calls) to prove enforcement doesn't rely on the
browser. [CI](.github/workflows/ci.yml) runs lint, typecheck, unit tests, the build, pgTAP and E2E on every PR.

## Stack
Next.js 16 (App Router, TypeScript) · Tailwind CSS v4 · Supabase (Auth, Postgres + RLS) ·
Cloudflare R2 (audio, presigned URLs) · wavesurfer.js · Web Audio (loudness) · pg_cron + SMTP
(email) · Vercel · GitHub Actions. Decisions and trade-offs are recorded in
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

Hosted: one Supabase project and R2 bucket (`mixdown-dev`) serve production. Each PR's Vercel preview gets its own
Supabase preview branch, so its migrations are tested before merge ([#11](../../issues/11)). See [ADR 0018](docs/adr/0018-preview-databases-supabase-branching.md),
[ADR 0009](docs/adr/0009-local-first-development.md) and [ADR 0006](docs/adr/0006-schema-as-migrations.md).

## Repo layout
| Path | What |
|---|---|
| `apps/web/` | Next.js app (deployed to Vercel with Root Directory = `apps/web`) |
| `supabase/` | Supabase config, SQL migrations (tables, RLS, functions), email templates |
| `scripts/` | Local stack start, dev users and storage, invites, pgTAP runner, GitHub bootstrap |
| `infra/` | R2 bucket CORS config |
| `docs/development.md` | Developer guide: setup, workflow, all commands |
| `docs/architecture.md` | One-page map: areas, key files, flows, where rules live, glossary, hotspots |
| `docs/database.md` | Every trigger and database function, data flows, where each rule lives |
| `docs/plan.md` | Plan (three weeks, then ~2-day sprints), ground rules, sprint review and kickoff |
| `docs/positioning.md` | Who it's for and why it wins (mix approval for bands) |
| `docs/design-system.md` | "Control room" design system: rules, tokens, components |
| `docs/specs/` | Per-week / per-feature specs handed to the AI coding tool |
| `docs/adr/` | Architecture decision records |
| `PROJECT.md`, `AGENTS.md`, `CLAUDE.md` | Project doc; AI-agent rules (tool-neutral); Claude Code entry point |
| `NOTES.md` | Log of how I worked with AI tools, plus sprint check-ins |

## License

[FSL-1.1-MIT](LICENSE.md) (Functional Source License). You can read, run and change the code for anything except a
competing commercial product or service. Two years after each version is published, that version is also available
under the MIT license.

Third-party code keeps its own license: npm dependencies (see `package-lock.json`), the FLAC encoder in
`apps/web/public/vendor/libflac/` (MIT, `LICENSE.txt` beside it), and the Hanken Grotesk and JetBrains Mono fonts
(SIL Open Font License, served by `next/font`).
