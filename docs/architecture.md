# Architecture map

One page to hold the whole app in your head. It says what lives where and points to the deeper docs. It doesn't
replace them: [database.md](database.md) has the triggers, functions and sequence diagrams, and the [ADRs](adr/) have
the reasons. Written 2026-12-01 (#346), when the app was about 18k lines of TypeScript in `apps/web/src`.

## The shape

```mermaid
flowchart LR
    subgraph Browser
        UP[Upload<br/>scan, hash, tags, FLAC copy]
        PL[Player<br/>deck, loudness match, waveform]
        RV[Review and comments<br/>sheets, comment list]
    end
    subgraph Next["Next.js (Vercel)"]
        PG[Pages<br/>read through RLS]
        SA[Server Actions<br/>create project, track, upload URLs]
        RH[Route Handlers<br/>/api/*]
    end
    DB[(Postgres<br/>RLS, triggers, functions)]
    R2[(R2<br/>audio files)]
    M[SMTP]

    UP -- presigned PUT --> R2
    PL -- presigned GET --> R2
    UP --> SA
    RV --> RH
    PL --> RH
    PG --> DB
    SA --> DB
    RH --> DB
    SA -- sign URLs --> R2
    DB -- pg_cron every minute --> RH
    RH -- drain outbox --> M
```

Three rules hold it together:

- **The database is the security boundary.** Every read and write uses the user's own session, and RLS plus a few
  `security definer` functions decide what's allowed. The app's checks only give better messages (ADR 0004, 0005).
- **Audio never passes through Next.js.** The browser uploads to R2 and plays from R2 with URLs that the server signs
  after an RLS-checked read (ADR 0003).
- **Audio work happens in the engineer's browser at upload.** Peaks, loudness, the SHA-256, tags and an AIFF's FLAC copy
  are all computed before the file leaves the machine, so the server stores results and never decodes audio (ADR 0010,
  0021).

## The five areas

| Area | What it does | Key files (`apps/web/src/`) |
|---|---|---|
| **1. Audio pipeline** | Pure code that reads files: checks the content matches the extension, parses PCM (WAV/AIFF), reads tags, measures peaks and loudness, hashes, writes the AIFF's FLAC copy in a Worker. No React, all unit-tested. | `lib/audio-content.ts`, `lib/pcm-format.ts`, `lib/audio-tags.ts`, `lib/scan-audio.ts`, `lib/loudness-rules.ts`, `lib/sha256.ts`, `lib/md5.ts`, `lib/flac-encoder.ts` (wraps libflac.js WASM in `public/vendor/`), `lib/playback-copy*.ts` |
| **2. Upload** | The five ways to add audio (new project form, Add track form, drop on a project page, drop on a Projects row, new version of a track) all end in one uploader. Uploads keep running while you move around a project. | `components/mix-upload.tsx` (one file, end to end), `app/projects/[id]/track-uploads.tsx` (queue in the project layout), `app/songs/upload-actions.ts` (`createUploadUrl`, `finishUpload`), `app/projects/actions.ts`, `components/file-drop.tsx`, `lib/upload-rules.ts`, `lib/drop-rules.ts` |
| **3. Playback** | One player card per project page. The deck keeps one `<audio>` per version heard so switching is seamless, and loudness matching sets each version's gain. | `components/mix-card.tsx` → `mix-review.tsx` (player + comments) → `waveform-player.tsx`, `transport.tsx`, `version-switcher.tsx`; `components/playback-deck.ts` (no React) + `use-playback-deck.ts`; `use-loudness-match.ts`; `app/api/mixes/[versionId]/playback/route.ts` (fresh signed GET) |
| **4. Review and comments** | Timestamped comments on a version; the client submits a review over the whole project (Approve / Request changes per track); the studio sees status, open comments and can record a review for the client. | `components/mix-review.tsx` (comment list), `comment-item.tsx`; `app/review/[projectId]/review-sheet.tsx` (client); `app/projects/[id]/studio-sheet.tsx`, `record-review.tsx`, `manage-versions.tsx` (studio); `app/api/comments/*`, `app/api/projects/[projectId]/review/*`; `lib/comment-rules.ts`, `lib/review-rules.ts` |
| **5. Access, database rules and email** | Invite-only accounts, workspaces, share links that give an anonymous client a live grant, and all the triggers. Email is queued by the database and sent by the app. | `supabase/migrations/`, [database.md](database.md); `lib/auth.ts`, `lib/workspace.ts`, `lib/supabase/*`, `proxy.ts`; `app/s/[token]/` (redeem a link); `app/api/email/drain/route.ts`, `lib/email.ts`, `lib/email-templates.ts`; `lib/r2.ts` (the only file that reads R2 keys) |

The two screens that matter are built from the same parts:

- **Studio:** `app/projects/[id]/page.tsx` (the hub; imports ~30 modules) = `MixCard` + `StudioSheet` + `ProjectDrop`
  + `RecordReview`, inside `layout.tsx`, which holds `TrackUploads`.
- **Client:** `app/review/[projectId]/page.tsx` = `MixCard` + `ReviewSheet`.

Old URLs (`/songs/*`, `/listen/*`) only redirect to these.

## How things move

- **Upload a version:** pick or drop → `audio-content` checks → `scan-audio` (peaks, loudness, hash) and, for an AIFF,
  the FLAC copy in a Worker → `createUploadUrl` signs PUTs → browser PUTs to R2 → `finishUpload` checks size, type and
  checksum in R2 → insert `mix_versions` → triggers number it, name it and make it current.
  [Diagram](database.md#uploading-a-version).
- **Play:** the page signs GETs at render; `playback-deck` opens the version picked; after an hour the player asks
  `/api/mixes/:id/playback` for a fresh URL. Loudness matching uses the numbers stored at upload (ADR 0010, #310).
- **Comment:** `POST /api/comments` (a Route Handler, not a Server Action, so the player doesn't reload, #72) → insert
  → `comments_stamp_author` and `comments_enqueue_email` triggers.
- **Review:** `POST /api/projects/:id/review` → `submit_review()` validates, saves and recomputes approvals in one
  transaction. [Diagram](database.md#submitting-a-review).
- **Email:** triggers write `private.email_outbox`; pg_cron calls `/api/email/drain` every minute;
  `email_claim_batch()` decides who gets what; the app renders and sends. [Diagram](database.md#review-and-comment-emails).
- **Client access:** the studio makes a link → the client opens `/s/{token}` → an anonymous session redeems it into a
  `project_access` grant, checked live on every read (ADR 0005, 0020).

## Where rules live

| Kind of rule | Lives in | Example |
|---|---|---|
| Who may see or change what | Postgres: RLS policies, `security definer` functions | `can_access_song`, `submit_review` |
| Invariants that must hold against the raw API | Postgres: triggers, CHECKs, foreign keys | version numbers, "a track keeps one version" |
| Shape, wording and early messages | TypeScript `lib/*-rules.ts` (pure, unit-tested, shared by browser and server) | `parseReview`, `upload-rules`, `drop-rules` |
| Facts about audio files | TypeScript audio pipeline (area 1), browser only | content sniffing, tags, loudness |

When a rule lives in both, the database is the real one and the TypeScript copy is for messages. The full table, rule
by rule: [database.md, "Where does this rule live?"](database.md#where-does-this-rule-live).

**Hidden wiring between components.** Posting a comment or switching a version doesn't re-render the page (#72), so
four parts of the page tell each other through `window` events. Search for the constant to find every sender and
listener:

| Event | Sent when | Heard by |
|---|---|---|
| `CURRENT_VERSION_EVENT` (`mixdown:current-version`) | a version is made current, in the player or the version manager | player, studio sheet, version manager, change requests |
| `COMMENT_COUNTS_EVENT` (`mixdown:comment-counts`) | comments change in the player | review sheet, record review, change requests |
| `MANAGE_VERSIONS_EVENT` (`mixdown:manage-versions`) | the player's track menu picks Manage versions | `manage-versions.tsx` |
| `TRACK_ORDER_EVENT` (`mixdown:track-order`) | tracks are reordered | the track lists in `track-order.tsx` |

## Glossary

The names changed as the product did, so code, database and screens don't always agree.

| On screen | In the database | In code and URLs | Meaning |
|---|---|---|---|
| Studio | `workspaces` | `workspace` | The engineer's account space; owns all data. Members are `workspace_members`. |
| Project | `projects` | `project` | A release or batch of songs for one client; has one review link. |
| Track | `songs` | `song`, `songId`, `/api/songs` (older), `track` (newer UI code) | One song in a project. |
| Version (v1, v2…) | `mix_versions` | `version`, `mix`, `/api/mixes` | One uploaded file of a track. A track has a *current* version and maybe an *approved* one. |
| Playback copy | `mix_versions.playback_*` | `playbackObjectKey` | The FLAC made from an AIFF; the browser plays it instead of the AIFF. |
| Review link | `share_links` | `share`, `/s/{token}` | What the studio sends the client. Redeeming it creates a `project_access` grant. |
| Review | `review_submissions` + `review_actions` | `review` | One client submission with a verdict per track; actions also record withdrawals. |
| Comment | `comments` | `comment` | Pinned to a version and a time; can be resolved. |

## Known hotspots

Where the code is hardest to follow, as of 2026-12-01. Candidates for a later simplification pass, not bugs.

- `components/mix-review.tsx` (~790 lines, ~28 hooks): player wiring and the whole comment list in one component, and
  where three of the `window` events above are defined.
- `components/playback-deck.ts` (~680), `app/review/[projectId]/review-sheet.tsx` (~640),
  `app/projects/[id]/manage-versions.tsx` and `app/projects/new/new-project-form.tsx` (~510 each).
- The two forms (`new-project-form.tsx`, `tracks/new/add-track-form.tsx`) overlap a lot.
- `upload-actions.ts` still sits under `app/songs/`, which is otherwise only redirects.
- The track/song and version/mix name split (glossary). Renaming tables is cheapest before the private beta, while
  production data is test data.
