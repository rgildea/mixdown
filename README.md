# Mixdown

**Send a mix, get a clear answer, and always know what's next.** A mix review portal for audio engineers: share a
project with a client, they listen on any device, leave comments pinned to exact moments on the waveform, and approve
each track or ask for changes. Who it's for and why: [docs/positioning.md](docs/positioning.md).

## Now: to the private beta
The core loop (send a link, the client listens and comments, the engineer sees it) has worked on production since
Week 2. The goal now is a private beta for a few invited engineers ([#145](../../issues/145)): the app ready to hand
to someone who isn't me, then the first invites. Public beta, with invites removed, comes after
([#146](../../issues/146)). This paragraph changes only when the product phase does. The current sprint is the open
[milestone](../../milestones) and its epic; work is tracked in [issues](../../issues?q=is%3Aopen).

## What works today
- **Invite-only sign-in** for engineers with magic links (no passwords; links work across devices).
  Invite-only is enforced by a database trigger and an allowlist, so it fails closed on any new environment.
- **Studios (workspaces)** own the data; Postgres row-level security keeps each studio's projects private. Each
  studio has a name clients see.
- **Projects** (a single or an album, with an optional artist) hold tracks. Rename, reorder and delete tracks;
  rename, archive and delete projects. A delete removes the database rows first, then every audio file in R2.
- **Upload first:** drop one or more files to start a project, or onto a project to add tracks or new versions.
  Titles and artist are filled in from the files' tags. WAV, AIFF, FLAC, MP3, AAC and M4A up to 500 MB go
  **straight from the browser to Cloudflare R2**, up to three at once, with progress you can follow from any page
  and a cancel; the server only signs and verifies (it never handles the audio).
- **Versions:** upload v2, v3… to a track and name them. A dropdown picker switches versions seamlessly at the same
  playhead position, and an A/B button (or `B`) flips back to the one heard just before; the engineer marks which
  version is current (what clients open first) and can delete one.
- **Lossless playback:** originals play as uploaded; AIFF gets a FLAC copy made in the browser for playback. A label
  says what's playing, and a clear message says why a file can't play. The original of the current version can be
  downloaded.
- **Loudness waveform and matched playback:** bars are drawn from how loud each moment feels, not from peaks,
  measured in the browser at upload with each version's LUFS and peak. Switching versions plays them at the same
  perceived level, so the louder bounce doesn't win the A/B (on by default, with a switch).
- **One review link per project:** the client opens it with no account (an anonymous session and an access grant).
  Opening it has no side effects (link previews create nothing), and revoking it cuts off access. The studio can add
  a message for the client and turn comments off.
- **Timestamped comments** from clients and engineers, pinned on the waveform and listed across versions. Authors
  edit and delete their own; authors and the studio resolve and reopen them; engineers' comments carry a Studio badge.
- **Reviews and approvals:** the client submits one review for the whole project, approving each track or asking for
  changes with a note. The approval record (who approved which version, and when) is visible to the studio and the
  client, and prints.
- **Release files** (studio side): the studio releases one version per track (the approved one, or a re-render it
  marked to deliver in its place) with Free download or Require payment chosen explicitly, can withdraw or release
  again, and the record keeps every file's hash. Delivered files can't be deleted while the delivery is active. What
  the client sees and downloads comes with #359.
- **Email:** the studio gets client comments batched over a 10-minute window, and new versions reach the studio and
  any client who opted in. Sent from a Postgres outbox with retries and daily caps.
- **Control room design system:** warm graphite dark theme and an equal light theme, shared tokens and components
  ([docs/design-system.md](docs/design-system.md)).

## How it's built (and why)
Start with the one-page [architecture map](docs/architecture.md): the areas, how an upload, a review and an email move
through the system, where rules live, and a glossary.

Every non-obvious decision has an [ADR in `docs/adr/`](docs/adr/) (stack, audio storage, ownership and security,
client access, email, approvals, playback, how code is organised). The rules that live in Postgres (triggers,
security-definer functions, the email job) are listed, with data-flow diagrams and a "where does this rule live?"
table, in [docs/database.md](docs/database.md). The AI-assisted process (what the AI got wrong, what I decided) is
logged in [notes/](notes/README.md): a note per story where something broke or surprised, and a summary per sprint.

Testing: [pgTAP](supabase/tests/database/) tests for the security policies (each checked to fail when its policy
is loosened); unit tests for the pure rules in `src/lib`; Playwright end-to-end tests that drive the real magic-link
flow and **attack the server directly** (tampered arguments, raw API calls) to prove enforcement doesn't rely on the
browser. [CI](.github/workflows/ci.yml) runs lint, typecheck, unit tests, the build, pgTAP and E2E on every PR.

## Stack
Next.js 16 (App Router, TypeScript) · Tailwind CSS v4 · Supabase (Auth, Postgres + RLS) ·
Cloudflare R2 (audio, presigned URLs) · wavesurfer.js · Web Audio (loudness) · pg_cron + SMTP
(email) · Vercel · GitHub Actions.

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
Supabase preview branch, so its migrations are tested before merge ([#11](../../issues/11)), and stores audio in a
separate R2 bucket, `mixdown-preview` ([#209](../../issues/209)). See [ADR 0018](docs/adr/0018-preview-databases-supabase-branching.md),
[ADR 0009](docs/adr/0009-local-first-development.md) and [ADR 0006](docs/adr/0006-schema-as-migrations.md).

## Repo layout
| Path | What |
|---|---|
| `apps/web/` | Next.js app (deployed to Vercel with Root Directory = `apps/web`) |
| `supabase/` | Supabase config, SQL migrations (source of truth for schema and RLS), pgTAP tests, email templates |
| `scripts/` | Local stack start, dev users and storage, invites, pgTAP runner, GitHub bootstrap, Vercel build skip |
| `infra/` | R2 bucket CORS config |
| `docs/development.md` | Developer guide: setup, workflow, every command |
| `docs/architecture.md` | One-page map: areas, key files, flows, where rules live, glossary, hotspots |
| `docs/database.md` | Every trigger and database function, data flows, where each rule lives |
| `docs/plan.md` | How work is tracked (labels, triage, story order), sprint review and kickoff |
| `docs/how-we-work.md` | History: the habits behind the rules and the miss behind each (not read during normal work) |
| `docs/throughput.md` | Stories closed per sprint by label, Sprints 10 to 15 (frozen) |
| `docs/positioning.md` | Who it's for and why |
| `docs/design-system.md` | "Control room" design system: rules, tokens, components |
| `docs/adr/` | Architecture decision records; superseded ones in `docs/adr/archive/` |
| `docs/specs/` | Per-feature specs and mockups handed to the AI coding tool |
| `docs/spikes/` | Spike write-ups behind ADRs and stories |
| `docs/research/` | Competitor research and tool evaluations |
| `docs/lessons-from-earlier-attempts.md` | What the earlier prototypes taught |
| `AGENTS.md`, `CLAUDE.md` | Rules for AI coding tools (tool-neutral); Claude Code entry point. `apps/web/`, `apps/web/e2e/` and `supabase/` have their own |
| `notes/` | Log of how I worked with AI tools: a note per story that broke or surprised, a summary per sprint |

## License

[FSL-1.1-MIT](LICENSE.md) (Functional Source License). You can read, run and change the code for anything except a
competing commercial product or service. Two years after each version is published, that version is also available
under the MIT license.

Third-party code keeps its own license: npm dependencies (see `package-lock.json`), the FLAC encoder in
`apps/web/public/vendor/libflac/` (MIT, `LICENSE.txt` beside it), and the Hanken Grotesk and JetBrains Mono fonts
(SIL Open Font License, served by `next/font`).
