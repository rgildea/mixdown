# Architecture map

A map to hold the whole app in your head, written for a full-stack web developer who isn't an audio or Postgres specialist. It says what lives where and points to the deeper docs. It doesn't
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
        SA[Server Actions<br/>create project, track, upload URLs,<br/>comments, reviews, project and track edits]
        RH[Route Handlers<br/>/api/*]
    end
    DB[(Postgres<br/>RLS, triggers, functions)]
    R2[(R2<br/>audio files)]
    M[SMTP]

    UP -- presigned PUT --> R2
    PL -- presigned GET --> R2
    UP --> SA
    RV --> SA
    PL --> RH
    PG --> DB
    SA --> DB
    RH --> DB
    SA -- sign URLs --> R2
    DB -- pg_cron every minute --> RH
    RH -- drain outbox --> M
    RH -- ffmpeg reads, writes the client preview --> R2
```

Three rules hold it together:

- **The database is the security boundary.** Every read and write uses the user's own session, and RLS plus a few
  `security definer` functions decide what's allowed. The app's checks only give better messages (ADR 0004, 0005).
- **Audio never passes through Next.js.** The browser uploads to R2 and plays from R2 with URLs that the server signs
  after an RLS-checked read (ADR 0003).
- **Analysis happens in the engineer's browser at upload; encodes happen on the server.** Peaks, loudness, the SHA-256,
  tags and an AIFF's FLAC copy are all computed before the file leaves the machine (ADR 0010, 0021). The client preview
  (AAC, 192 kbit/s) is made after the upload by the audio worker, a route in the app that runs ffmpeg on the original
  in R2 (ADR 0026, #455): the one place the server decodes audio, and it never streams it to a browser.

## The five areas

| Area | What it does | Key files (`apps/web/src/`) |
|---|---|---|
| **1. Audio pipeline** | Pure code that reads files: checks the content matches the extension, parses PCM (WAV/AIFF), reads tags, measures peaks and loudness, hashes, writes the AIFF's FLAC copy in a Worker. No React, all unit-tested. | `lib/audio-content.ts`, `lib/pcm-format.ts`, `lib/file-info.ts` (sample rate, channels, depth from the header, #505), `lib/audio-tags.ts`, `lib/scan-audio.ts`, `lib/loudness-rules.ts`, `lib/sha256.ts`, `lib/md5.ts`, `lib/flac-encoder.ts` (wraps libflac.js WASM in `public/vendor/`), `lib/playback-copy*.ts` |
| **2. Upload** | The five ways to add audio (the New project dialog, the Add tracks dialog, drop on a project page, drop on a Projects row, new version of a track) all end the same way (#351, ADR 0022): check the files, make the tracks, then the one upload queue (`addTracks`, or `send` for a new version). The queue lives in the `/projects` layout, so uploads keep running while you move between projects and the Projects page (#365): each upload remembers its project, with progress in the project's rows, on the Projects row and, on another project, in a header indicator with a panel. New project and Add tracks are dialogs (#534) over the Projects page and the project page, and open the first new track as their uploads start; its player slot shows the upload. A track's Upload vN is a dialog too, with one file (#769, `app/projects/[id]/version-dialog.tsx`, held by `ProjectDrop`); a file dropped on the track's row or its player uploads without it, after the #585 question when the current version is approved. Files dropped on the page itself are checked first: when any matches one of the project's tracks (`lib/match-rules.ts`: the file's title tag or name against the track's title or latest version's file name, exact but for case, spacing and mix endings), `RoundDialog` (#336, `app/projects/[id]/round-dialog.tsx`, held by `ProjectDrop`) asks "new versions or new tracks?" and shows where each file goes before anything uploads. They share one add-files part and dialog shell (`components/add-files.tsx`) and the file list and checks (`useFileRows`, `checkFiles` in `components/track-file-list.tsx`), which read each file's tags and details (`headerInfoLine` in `lib/file-info-rules.ts`, #566). A drop on the Projects page (not on a row) opens New project with its files; while a dialog is open, only its own drop takes files (`useFileDrop`'s `modal`). A link that leaves `/projects` (Profile, sign out) mid-upload, or the New project dialog while it creates the project, asks first with the browser's confirm (`useUnloadWarning`, #355). Several files go up to 3 at once (`startUploads`), and tracks made from a drop or from Add tracks can be cancelled and removed until their mix is in (Cancel all removes them with `deleteTracks`, up to 100 per call). New project's tracks are kept: their Cancel only stops the upload. | `components/mix-upload.tsx` (one upload, end to end), `app/projects/track-uploads.tsx` (the queue, in the `/projects` layout), `app/projects/upload-progress.tsx` (row bar, header indicator), `lib/upload-progress-rules.ts`, `app/projects/upload-actions.ts` (`createUploadUrl`, `resignUpload`, `finishUpload`), `lib/upload-retry-rules.ts`, `app/projects/actions.ts`, `app/project-actions.ts` (`deleteTracks`), `components/track-file-list.tsx`, `components/add-files.tsx`, `components/file-drop.tsx`, `lib/upload-rules.ts`, `lib/drop-rules.ts`, `lib/match-rules.ts`, `lib/track-file-rules.ts` |
| **3. Playback** | One player card per project page, and one deck per page (#432, ADR 0029) above it, so a track change keeps playing and an album plays on. The deck keeps one `<audio>` per version heard so switching is seamless, and loudness matching sets each version's gain. | `components/project-player.tsx` (the page's deck, loudness matching, play-on; `lib/deck-rules.ts` `atTrackEnd`) → `components/version-card.tsx` → `version-review.tsx` (player + comments) → `waveform-player.tsx`, `transport.tsx`, `version-switcher.tsx`, `ab-button.tsx` + `lib/ab-rules.ts` (A/B to the version heard before, #651); `components/playback-deck.ts` (no React); `decoded-media.ts` + `gapless.ts` + `lib/gapless-rules.ts` (gapless joins, #658); `use-loudness-match.ts` (the Web Audio graph, and the meter's tap); `live-meter.tsx` + `lib/meter-rules.ts` (the live meter, #191); `use-loop.ts` + `lib/loop-rules.ts` (looping the marked range, #548: page state, nothing stored); `app/api/versions/[versionId]/playback/route.ts` (fresh signed GET); `app/api/versions/[versionId]/download/route.ts` (the current version's original as a file, `lib/download-rules.ts`); the stats help page (#492): `app/help/stats/` (public, like `/terms`), its words in `lib/stats-help.ts` |
| **4. Review and comments** | Timestamped comments on a version; the client submits a review over the whole project (Approve / Request changes per track); the studio sees status, open comments and can record a review for the client. | `components/mix-review.tsx` (composer), `comment-list.tsx` (This version / All versions / Open, #102), `comment-item.tsx`, `comment-avatar.tsx` (#741), `export-comments.tsx` + `lib/marker-rules.ts` (the studio's Export…: MIDI markers, text or REAPER's CSV, made in the browser, #430); `app/review/[projectId]/` `review-context.tsx` (the client's review state), `review-verdict.tsx` (the open track's verdict in the player), `review-bar.tsx` (the bar and send dialog), `review-sheet.tsx` (the track sheet) (client, #624); `app/projects/[id]/studio-sheet.tsx`, `record-review.tsx` (opened from `project-menu.tsx`), `manage-versions.tsx` (studio); the approval record (#235): `components/approval-record.tsx` at `app/projects/[id]/record/` (studio) and `app/review/[projectId]/record/` (client); `app/comment-actions.ts`, `app/version-actions.ts`, `app/review-actions.ts`; `lib/comment-rules.ts`, `lib/avatar-rules.ts`, `lib/review-rules.ts` |
| **5. Access, database rules and email** | Invite-only accounts, workspaces, share links that give an anonymous client a live grant, and all the triggers. Email is queued by the database and sent by the app. | `supabase/migrations/`, [database.md](database.md); `lib/auth.ts`, `lib/workspace.ts`, `lib/supabase/*`, `proxy.ts`; `app/s/[token]/` (redeem a link, sign in to a client account); `components/client-menu.tsx`; `app/welcome/` (accept the beta Terms, ADR 0032); `app/api/email/drain/route.ts`, `lib/email.ts`, `lib/email-templates.ts`; the audio worker (ADR 0026, #455): `app/api/audio/work/route.ts`, `lib/audio-worker.ts`, `lib/audio-worker-poke.ts`, `lib/ffmpeg.ts`, `lib/audio-job-rules.ts`, `app/projects/[id]/preview-notice.tsx`; `app/unsubscribe/[token]/`, `app/api/unsubscribe/[token]/` (a client's emails about new versions and files, #262, #456); `lib/r2.ts` (the only file that reads R2 keys) |

The two screens that matter are built from the same parts:

- **Studio:** `app/projects/[id]/page.tsx` (the hub; imports ~30 modules) = `VersionCard` + `StudioSheet` + `ProjectDrop`
  + `ProjectMenu` (the ⋯ menu and its dialogs: edit details, record review, archive, delete, #462), inside the
  `/projects` layout (`app/projects/layout.tsx`), which holds `TrackUploads` and the header.
- **Client:** `app/review/[projectId]/page.tsx` = `ReviewProvider` around `VersionCard` (its `verdict` slot holds `ReviewVerdict`) + `ReviewSheet`, and `ReviewBar` along the bottom (#624).

There are no other studio or client pages: the old `/songs/*` and `/listen/*` addresses were removed (#352, #417).

## How things move

- **Upload a version:** pick or drop → `audio-content` checks → `scan-audio` (peaks, loudness, hash) and, for an AIFF,
  the FLAC copy in a Worker (before those, `checkStorageRoom` refuses a file the studio has no room for) →
  `createUploadUrl` reserves room (`reserve_storage`, the 20 GB cap, ADR 0027) and signs PUTs → browser PUTs to R2 (a network error or 5xx retries by
  itself twice: `resignUpload` signs the same keys again with `If-None-Match: *`, #21) → `finishUpload` checks size, type and
  checksum in R2 → insert `versions` with the name from `versionNameFromFile` (the CHECK refuses one without, #375)
  → triggers number it and make it current.
  [Diagram](database.md#uploading-a-version).
- **Delete a version, track, project or extra file (#573):** the row delete writes delete rows in
  `private.storage_pending` (triggers), which still count against the studio; the action pokes the audio worker in
  `after()`, which deletes the objects from R2 and clears the rows (`runStorage` in `lib/audio-worker.ts`). Server
  Actions no longer delete from R2. [Diagram](database.md#deleting-files).
- **Play:** the page signs GETs at render; `playback-deck` opens the version picked; another track (Previous, Next, a
  row, play-on) goes on the same `<audio>` from 0:00, the page following it in place (`?track=`, #432), or, once decoded,
  joins on the sample from Web Audio (#658); the next
  track's URL is signed ahead so play-on needs no round trip, and 30 s before the end its page is rendered ahead (a
  full `router.prefetch`, #684) so the details change with the audio; after an hour the player asks
  `/api/versions/:id/playback` for a fresh URL. Which file is the database's call (`version_audio()`, #427): the
  original, or for a client on a Preview project the 192 kbit/s preview (409 while it isn't made, never the original). Loudness matching uses the numbers stored at upload (ADR 0010, #310).
- **Download (#92):** the player's Download asks `/api/versions/:id/download`, which reads the version through RLS, refuses
  any but the track's current version (409: a UX rule, since playback still signs any visible version's original), and
  signs a 5-minute GET for the original's `object_key` (never an AIFF's FLAC copy) with an `attachment` disposition
  naming the original file; the page then opens that URL. A client gets it only on an Open project (`version_audio()`'s
  `download_key`, 403 otherwise, #427).
- **What clients get before release (#427, ADR 0025):** the Share dialog asks "Get paid before files go out?",
  "What do clients hear?" (full quality unless the studio picks the preview, #849) and "Allow downloads before release?" on the first share, then under the live link; `set_client_access()` saves
  `projects.client_access` (Listen only, Open, Preview) and `payment_required` together (`lib/access-rules.ts`).
- **Comment:** the `postComment` Server Action (`app/comment-actions.ts`) → insert → `comments_stamp_author` and
  `comments_enqueue_email` triggers → `refresh()`, so the list, pins and counts re-render from the server while the same
  `<audio>` keeps playing (ADR 0022, #394). Edit, resolve, reopen and delete are `changeComment` / `deleteComment`, which
  call the comment's definer function.
- **Current version:** Make current in the player is the `makeCurrent` Server Action (`app/version-actions.ts`), and
  Manage versions' Save is `saveVersions` (renames, then `reorder_versions()`, then the current version). Both refresh
  the page, so the picker, the version and open-comment count under each track sheet title, and the change requests read the new current version
  from props (ADR 0022, #395).
- **Project and track edits:** reorder tracks, archive, edit details, rename and delete a track, delete a version and
  delete a project are Server Actions too (`app/project-actions.ts`, and `deleteVersion` in `app/version-actions.ts`).
  Each refreshes the page, so the heading's track number and Record client review follow a reorder; the track sheet
  shows the dropped order while it saves (`useOptimistic`). Delete project returns to Projects instead (#397).
  A row's ⋯ menu on the Projects page opens the same dialogs (#615, `app/projects/project-row-menu.tsx`). What Share and
  Delete show is read by `lib/project-dialogs.ts` (and mapped in `lib/share-details-rules.ts`) for one project, named in the URL (`/projects?share=<id>`,
  `?delete=<id>`), so a save re-renders the open dialog too.
- **Review:** the `submitReview` Server Action (`app/review-actions.ts`) → `submit_review()` validates and saves
  in one transaction → `refresh()`, so every status on the page re-renders from the server (ADR
  0022, #396). `recordReview` (the studio, for a client) and `withdrawApproval` work the same way; `submit_review()` and
  `record_review_for_client()` share one writer, `private.write_review()` (ADR 0023, #373). Approval status is
  computed when the page reads it (`project_review_status()`), never stored (#374).
  [Diagram](database.md#submitting-a-review).
- **Stage and turn (#229):** a project's stage (Draft, In review, Changes requested, Approved, Waiting for payment,
  Delivered) and whose turn it is come from one rule, `projectStage` in `lib/stage-rules.ts`, fed with the review counts,
  whether the link is live, and the active delivery. The Projects list reads every project's counts in one call
  (`project_progress()`); the project page uses the per-track statuses it already has. Only a sent review moves the turn,
  never a comment. Design: [`specs/920-whose-turn`](specs/920-whose-turn/README.md).
- **Email:** triggers (a client comment, a review, a new version, a release or marking it paid, a client saying they've paid, a withdrawn approval) write `private.email_outbox`; pg_cron calls `/api/email/drain` every minute;
  `email_claim_batch()` decides who gets what; the app renders and sends. A client gets new-version emails only if they
  gave an address on the review link (#262), kept on their grant (`project_access.notify_email`); the same address gets
  the "files are ready" email 10 minutes after a release (#456). [Diagram](database.md#review-comment-version-and-files-emails).
- **Client previews (#455, ADR 0026):** a new version's insert queues its preview job (`private.audio_jobs`);
  `finishUpload` (and Try again) pokes `/api/audio/work` in `after()`, at the address `siteUrl()` reads from the
  environment, never one from the request; pg_cron pokes it every minute on production for retries. The route claims a
  job (`audio_claim_job()`: at most two at once), ffmpeg reads the original from R2 and writes AAC to `/tmp` (at most
  3 hours; a longer version gets none), the worker PUTs it beside the original and `audio_finish_preview()` saves it.
  On a Preview project, the project page shows the job's state per track and refreshes while one is open. [Diagram](database.md#client-previews).
- **Release files (#103, ADR 0025):** Release files in the project header opens `/projects/:id/delivery`
  (`app/projects/[id]/delivery/`), which offers each track's approved version (or its marked delivery render,
  `lib/delivery-rules.ts`) and an explicit Free download or Require payment (already picked when `payment_required`
  is set at Share; free is never picked for the studio); `releaseDelivery` (`app/delivery-actions.ts`)
  calls `release_delivery()`, which writes an append-only delivery with every file's name and hash. Withdraw is a Server
  Action too. A delivery render is declared before it uploads (#585): Upload vN on an approved track asks "the file to
  deliver instead of vM, or a new mix for review?" (`render-ask.tsx`; in the upload dialog, or its own after a drop), and `finishUpload` saves the answer with the
  version, so a render never becomes current. While a delivery is
  active, its versions, tracks and project can't be deleted (triggers): Delete project withdraws it first, as its own step
  (#934); the track and version dialogs link to the Delivery page instead.
- **Extra delivery files (#358, ADR 0025):** the release page's Extra files section (`delivery/extra-files.tsx`; the
  same list in the project page's Extra files dialog, `extra-files-dialog.tsx`, from the ⋯ menu or the line saying what
  waits for the next release, #576, which stops drags so the page's own drop doesn't add them as tracks) hands
  dropped or chosen files to the app-wide upload queue (`TrackUploads`, entries keyed `file:…`), whose
  `components/delivery-file-upload.ts` hashes, PUTs to `{workspace_id}/{project_id}/files/{uuid}` and finishes through
  `app/delivery-file-actions.ts` (`add_delivery_file()`). Release waits while any is uploading; `release_delivery()` lists
  the files after the tracks. Remove (`remove_delivery_file()`) on a file the active delivery lists only takes it out of
  the list; after a release, a withdraw, an add or a remove `sweepRemovedFiles` (`lib/delivery-files.ts`) deletes what nothing
  lists, so a failed cleanup is retried.
- **Client's files (#359, ADR 0025):** the review page asks `client_delivery()` for the project's newest delivery and
  shows the Files card leading the page, above the track heading (`components/delivery-files.tsx`, #583): released,
  ready once paid, or withdrawn. On an album the card is a banner (summary, Download all, extra files) and each track
  downloads from its row in the track list (`FileDownload` in `review-sheet.tsx`, #603), which a line in the banner links to on a phone (#929); a single keeps its file in the card. Once released (or locked) the player's own Download goes on a version the delivery lists (`isDelivered`) and the review stays one line in the bar
  ("Review sent", from `project_review_status.my_verdict`, #624). A client back to a new mix (they reviewed or commented on
  an earlier version, not reviewed the current one: `lib/new-mix-rules.ts`, #927) is told so on the landing, in the player,
  the sheet, the comments and the bar. The link's landing (`app/s/[token]`) says "Your
  files for … are ready" only to a session that already holds a grant (`share_link_granted_project()`, then
  `client_delivery()` through RLS); anyone else gets the generic landing. Each Download fetches `/api/deliveries/items/:id/download`, which calls `download_delivery_item()` (live grant, active,
  free or paid; writes a `delivery_downloads` row) and only then signs the original's URL. The player's Download of a version
  the active delivery lists goes the same way (`delivery_item_for_version()`).
- **Download all (#384, ADR 0025):** on a computer the Files card's Download all (`components/use-download-all.ts`) builds
  one zip in the browser: for each file in turn it asks the same per-file route (with `?zip=<id>`, so
  `download_delivery_item()` logs the row with the zip's id for the delivery log) and streams the signed GET through
  `lib/zip-writer.ts` (stored entries, CRC-32 on the fly, ZIP64 past 4 GB; formats in `lib/zip-rules.ts`) to disk via
  `lib/zip-save.ts`: the Save dialog's file (File System Access API, Chrome and Edge) or, elsewhere, an ordinary
  download served by the worker `public/zip-sw.js` (scope `/zip-download/`). Nothing goes through Next.js (ADR 0003).
- **Delivery log (#360):** the studio's Delivery page reads `delivery_downloads` (members only, RLS) and lists the
  client's downloads of the active delivery by file in the Released card, one row per delivered file beside its
  record (what it stands for, hash; #601 made the panel and the record one card), with Every download one per line
  (`delivery/delivery-log.tsx`, rules in `delivery-log-rules.ts`); the studio's own downloads (members checking a file)
  are left out. Earlier deliveries (withdrawn or replaced) sit under the delivery or the release form, each with its
  downloads. The release form, the delivered list and a single's Files card also give each track's file details on one
  line (`fileInfoLine` in `lib/file-info-rules.ts`, #946). The release form also says who
  played each picked version, or for a delivery render the approved one (`lib/play-rules.ts`, #988). A row means a link was signed, not that the download finished. A Download all zip's rows share a
  `zip_id` and count and list as one entry (#384: `logEntries`, `downloadsWord`).
- **Marking a delivery paid (#94, ADR 0025):** on a Require payment delivery the delivery page shows "Waiting for
  payment" with Mark as paid (`delivery/delivery-payment.tsx` → `markDeliveryPaid` in `app/delivery-actions.ts` →
  `mark_delivery_paid()`, which sets `deliveries.paid_at` and logs a `delivery_payments` row); Mark as unpaid… locks
  it again. Paid unlocks what free does (the Files card, downloads, lossless on Preview, Open in Share), and the project
  header's meta line carries a "Waiting for payment" tag until then (#696). Releasing again with Require payment keeps a paid delivery paid.
- **The client says they've paid (#728, ADR 0025):** the locked Files card has I've paid (`claimDeliveryPaid` →
  `claim_delivery_paid()`), which records the claim on the delivery and emails the studio's members. It unlocks nothing.
  The Projects list, the project header and the Delivery page say so until the studio answers with Mark as paid or
  Payment hasn't arrived (`clearPaymentClaim` → `clear_payment_claim()`, which emails nobody).
- **Client access:** the studio makes a link → the client opens `/s/{token}` → an anonymous session redeems it into a
  `project_access` grant, checked live on every read (ADR 0005, 0020).
- **Client account (ADR 0034, #434):** on the landing, address → code by email → code typed → the landing again, signed
  in, then Listen as before. When they already had an account, what this browser did as a guest moves to it
  (`start_guest_handoff` before the code is checked, `finish_guest_handoff` after, #978). The same steps
  (`components/code-sign-in.tsx`) run on the review page: in a card once a guest has sent a review, and in a dialog at the
  name field of a first comment (#1008). Their name at the end of the header opens Sign out on this device and Delete account
  (`components/client-menu.tsx`, `delete_client_account`).

## Where rules live

| Kind of rule | Lives in | Example |
|---|---|---|
| Who may see or change what | Postgres: RLS policies, `security definer` functions | `can_access_track`, `submit_review` |
| Invariants that must hold against the raw API | Postgres: triggers, CHECKs, foreign keys | version numbers, "a track keeps one version" |
| Shape, wording and early messages | TypeScript `lib/*-rules.ts` (pure, unit-tested, shared by browser and server) | `parseReview`, `upload-rules`, `drop-rules` |
| Facts about audio files | TypeScript audio pipeline (area 1), browser only | content sniffing, tags, loudness |

When a rule lives in both, the database is the real one and the TypeScript copy is for messages. The full table, rule
by rule: [database.md, "Where does this rule live?"](database.md#where-does-this-rule-live).

**One way to save a change.** Every change made on a page is a Server Action that saves through RLS and calls
`refresh()`, so every part of the page reads the database's new state from props, and the playing `<audio>` keeps
playing (it lives outside React, #159; [ADR 0022](adr/0022-server-actions-refresh-and-app-wide-uploads.md)). The one
`window` event between components is `mixdown:rename-track` (`track-title.tsx`, #464): a track row's ⋯ Rename… asks the
player's heading to open its rename field, for a track that may only be selected on the next render. Route Handlers are left for what isn't a page change: the player's fresh URL and
download, the email drain and unsubscribe.

**Opening Manage versions.** The dialogs sit on the project page outside the player and the sheet (which remount when
the newest version is deleted). The track's ⋯ menu and the player's version picker open one with
`openManageVersions(trackId)` from a small context on the page (`components/manage-versions-context.tsx`).

## The specialist parts, in plain words

Parts of the app lean on knowledge most web developers don't use day to day. For each one: what it is, why the app has
it, and how much you can trust it without reading the code. "Tested against a reference" means a unit test compares
our output with a trusted outside answer, so a mistake would show up as a failing test.

**Audio file formats** (`audio-content.ts`, `pcm-format.ts`). An audio file is a header that describes the sound
(sample rate, bit depth, channels) followed by the samples. WAV and AIFF hold the samples raw, FLAC compresses them
without loss, and MP3 and AAC/M4A compress them with loss. We read headers ourselves because the browser won't tell us
what's inside a file, and we refuse files whose bytes don't match their extension. *Trust:* unit tests build files
byte by byte for every format. *Check by hand:* any odd file a real client sends, because real files break rules that
test files keep.

**Tags** (`audio-tags.ts`). Title, artist and the like are stored inside the file in one of several schemes (ID3,
RIFF INFO, Vorbis comments, MP4 atoms). We read them only to prefill forms and never store them, so a wrong tag costs a
retyped title. Low risk.

**Waveform and loudness** (`scan-audio.ts`, `loudness-rules.ts`). At upload the browser decodes the file with the Web
Audio API and measures two things. *Peaks* are the shape you see. *Loudness* is how loud it sounds, in LUFS (the
broadcast standard ITU BS.1770, which weights frequencies the way ears do). Loudness matching uses these numbers to
turn louder versions down (or quieter ones up, within limits) so that comparing v1 with v2 isn't fooled by volume (rule
in ADR 0010, #310). The same scan measures the *mastering stats* in the Stats panel (#190): short-term max and loudness
range (EBU Tech 3341/3342), true peak (the level between samples, BS.1770's 4× oversampling, which the match's −1 dBTP
ceiling uses) and DR (the "TT" method). Studio and clients see the same panel. *Trust:* tested against BS.1770's own
reference tone, EBU-shaped test signals and an unshortcut copy of the true-peak filter. *Check by ear:* that matched versions really
sound equally loud.

**The FLAC copy of an AIFF** (`flac-encoder.ts`, `playback-copy*.ts`, ADR 0021). Most browsers can't play AIFF, so at
upload a background Worker turns it into FLAC with libFLAC (the reference encoder, compiled to WASM). We write the FLAC
header ourselves, with a seek table, because the browser version of the library can't. Two MD5 checks prove the copy
holds exactly the same samples. *Trust:* high, the checks run on every upload and refuse a bad copy. The code is still
hard to read: treat it as a black box with a proof attached.

**Hashing** (`sha256.ts`, `md5.ts`). The SHA-256 is the file's fingerprint: an approval records which exact file was
approved. We wrote our own because the browser's built-in one needs the whole 500 MB file in memory at once. *Trust:*
tested against Node's own hashes.

**Seamless playback** (`playback-deck.ts`). The page keeps one `<audio>` element per version you've listened to (at
most two), so switching versions jumps without reloading, with a 20 ms crossfade. The deck belongs to the project page
(`project-player.tsx`, #432), not the track: a new track puts its URL on the element already playing (a locked iPhone
lets that element play on, not a new one), and when a track ends the next one starts unless a comment is being
written. **Gapless joins** (#658, ADR 0029 point 2): while a track with a next one plays, the deck fetches and decodes
both (at most two copies in memory, `gapless.ts`); it matches what the element just played against the copy
(`alignCopy` in `lib/gapless-rules.ts`, through an `AudioWorklet` tap) and hands over to the copy on that sample with a
20 ms cross-fade, then starts the next track on the sample the last one ends. From the hand-over the player reads its
time from `DecodedMedia` (`decoded-media.ts`), which looks enough like an `<audio>` that the transport, the waveform
(wavesurfer), the meter and the lock screen follow it unchanged; it fires `mixdown:joined` at each join and the page
follows in place. A jump, or a version switch, drops it and the element plays again; a track over 20 minutes, raw AAC
or a failed decode joins with play-on's short gap. Loudness matching sends each element
through a Web Audio `GainNode`, and since #191 every song plays through that graph (at 0 dB when not matched), because
the live meter (`live-meter.tsx`, maths in `lib/meter-rules.ts`) listens to it through an `AudioWorklet`. Browsers differ here (iPhone Safari above all), which is why the file is long and full
of comments. *Check on real devices* after changing it: tests run in desktop Chromium only.

**Storage: R2 and presigned URLs** (`lib/r2.ts`, ADR 0003). R2 is Cloudflare's file storage. A *presigned URL* is a
link the server signs that lets the browser upload or download one file for a limited time, so audio never passes
through our server. On upload the signature fixes the size, type and SHA-256, so R2 itself refuses a different file.
CORS (`infra/r2-cors.json`) must allow the app's domains, or browsers block uploads. Previews use their own bucket,
`mixdown-preview` (CORS `infra/r2-cors-preview.json`), so they never touch production audio. Locally RustFS stands in for R2.

**Supabase Auth** (`lib/auth.ts`, `lib/supabase/*`, `proxy.ts`). Supabase runs sign-in for us. Engineers sign in with
a magic link sent by email; `npm run invite` makes the account, then sends the first link in the invite's words (one
email, switched by an `invite` flag set only for that send, #733). Supabase makes the link, and our server decides whether
the email goes out and sends it (`api/auth/send-email`, `lib/sign-in-email.ts`; ADR 0035, #976); previews send
`supabase/templates/magic_link.html` instead. Clients don't have to sign in: opening a review link quietly creates an *anonymous* user.
One who wants the same comments and approvals on every device types their address on the link's landing
(`components/code-sign-in.tsx`), then the 8-digit code we email. That makes the anonymous user permanent, with the
same id and no studio, or signs them in to the account that already has the address (ADR 0034, #434). One hook sends both
emails: the page's return address, `/s`, is what tells it to send a code and not a link. A client who signs in at `/login`
gets the link too, and lands on the home page, which shows that they're signed in. The
session sits in cookies, and `proxy.ts` refreshes it on each request. Before either (Listen without a session, or Send on
the login page), the page gets a token from Cloudflare Turnstile and Supabase checks it (`lib/captcha.ts`; ADR 0035, #23;
production only). Invite-only is enforced by a database trigger
(`guard_auth_users`), not by a Supabase setting, because anyone can call Supabase's sign-up API directly (ADR 0004).
An engineer is someone with a studio, not anyone with an account: `isEngineer()` in the app, `private.is_engineer()` in the
database (ADR 0034 point 2, #1007).
Before their first studio page, an engineer accepts the beta Terms at `/welcome` (`app/welcome/`), and again whenever
the Terms version changes: `getCurrentWorkspace()` (`lib/workspace.ts`) sends them there until they have (ADR 0032, #734).
A first sign-in then lands on Projects with the New project dialog open (`/projects?new`, #833).

**Row-level security, RLS** (`supabase/migrations/`, ADR 0004). Postgres checks every query against *policies* that
say which rows the signed-in user may see or change. "A member of this studio" or "a client with a live grant to this
project" is written once, in SQL, and applies to every page and route. This is the security boundary: if a policy is
wrong, the app code can't save us. *Trust:* every policy has pgTAP tests (`npm run db:test`) that try to break it.
*Check:* any migration that touches a policy, line by line.

**Database functions and triggers** ([database.md](database.md)). Some rules must hold even when two requests race,
such as version numbers or "approved wins". These are SQL functions (some `security definer`, meaning they run with
the owner's rights and check the caller themselves) and triggers that run on insert or update. Everything is listed in
database.md with a diagram of each flow.

**Email from the database** (pg_cron, pg_net, ADR 0014). A trigger puts a row in an outbox table. A scheduled job in
Postgres (pg_cron) calls our `/api/email/drain` route every minute over HTTP (pg_net). The route asks the database
which emails are due, and the database applies the limits, then the route sends them. Only production has the URL and
key (in Supabase Vault), so local stacks and previews never send.

**The audio worker** (ffmpeg, ADR 0026). The same shape as email: the database queues a job, the app claims it with a
key only the server has, and the database decides what may be written. ffmpeg is a static program shipped with the
app (`ffmpeg-static`), started as a child process with fixed arguments: it reads the original over HTTPS from R2
(the demuxer forced from the stored format, so a disguised playlist can't make it fetch anything else) and writes the
preview to `/tmp`. It runs only in the `/api/audio/work` route (800 s, the binary traced into it alone): an upload
or Try again pokes that route at the app's own address from the environment (`siteUrl()`), never one from the
request, so the key can't be sent where a caller points it. A job that fails is retried after 2, 4, 8 and 16
minutes, then gives up and shows Try again; ffmpeg's time limit (480 s) or a full disk gets one retry, and a version
over 3 hours none ("longer than 3 hours", no Try again). Since #573 the worker also deletes files from R2: every
delete in the app (and through the raw API) leaves a row it clears, and an upload nobody finished is cleaned up after
2 hours (ADR 0027).

**The storage cap** (`lib/storage.ts`, `storage-rules.ts`, ADR 0027). Each studio may store 20 GB (the free tier;
`workspaces.storage_limit_bytes`, set by SQL only). The database adds up what a studio stores when asked, plus a ledger
of uploads it has allowed but not seen finish and deletes the worker hasn't done yet, and refuses (MX507) to reserve
room past the limit, or (MX508) past twice it counting uploads cancelled in the last 2 hours, since a cancelled
upload stops counting at once but its signed URL could still land. A client preview is never refused (a client must hear a saved version), so previews can take a
full studio a little past its limit. Members see it on Profile (a Storage card) and, from 90% used, in a note on
Projects (`components/storage-usage.tsx`).

**Review links** (`app/s/[token]/`, ADR 0005, 0020). A link holds a random token. Opening it creates an anonymous user
and calls `redeem_share_link`, which gives that user a `project_access` grant. Revoking the link cuts off every grant
at once, because RLS checks the grant is still live on every read (`grant_is_live`: not revoked, not past its closing
date, and the link's current password typed, ADR 0028). A link with a password asks for it on the landing; adding or
changing it asks every client already in to type it again. When the review page shows in a client's browser it calls
`record_link_open`, which keeps the link's first and last opening for the studio only (`share_link_opens`, ADR 0033). While
a client plays, `record-plays.tsx` adds up how long each version was heard, following whatever the deck has audible, and
saves it through `record_version_play` as one total per client and version (`version_plays`); the project page shows it on
each track's line and in the version picker (`lib/play-rules.ts`). A review waits for the last of it to be saved; each
verdict then keeps its own copy (`review_actions.heard_ms`), and the studio gets a caution for one with no play (#956).

**Preview databases and CI** (ADR 0018, `.github/workflows/`). Every PR gets its own Supabase database ("branching"),
built from the migrations, and Vercel builds a preview of the app against it. Merging applies the migrations to
production. CI runs lint, types, unit tests, the build, pgTAP and Playwright E2E on ready PRs. A Claude review comments
on each push.

## Where to look when something breaks

| Symptom | Look first | Then |
|---|---|---|
| An error on production, or Sentry's new-issue email | The issue in Sentry: its stack, route (`/s/[token]`, tokens scrubbed) and breadcrumbs | Vercel function logs at that time; `docs/development.md`, "Error reports on production" |
| An upload fails or hangs | The browser console and the message in the upload row | `createUploadUrl` / `resignUpload` / `finishUpload` in `upload-actions.ts` (Vercel function logs); R2 CORS (`infra/r2-cors.json`; previews `infra/r2-cors-preview.json`) if the PUT itself is blocked |
| A version or extra file is there but its audio is gone (can't play, failed download) | Whether the key is in R2 (`mixdown-dev`) | The nightly backup, `mixdown-backup` (ADR 0031): [runbook](runbook.md#restore-audio) |
| A file is refused at pick | `audio-content.ts` (content doesn't match the extension) or `upload-rules.ts` (type, size) | The file's real format, e.g. with `ffprobe` |
| An AIFF won't finish ("making playback copy") | Console errors from `playback-copy.worker.ts` | `playback-copy.ts` checks; the libFLAC files in `public/vendor/` |
| No waveform or loudness | `scan-audio.ts` returns null when the browser can't decode a file (by design) | The version row's peaks and loudness columns |
| A track won't play | The message in the player: it names the cause (`playback-problem-rules.ts`) | `/api/versions/:id/playback` in the network tab (404 = no access, 410 = file missing); the format on that browser |
| Versions sound different loudness when matched | The loudness panel on the player shows the measured LUFS, the gain and the reason | `loudness-rules.ts`, `use-loudness-match.ts` |
| Someone sees (or can't see) a project they shouldn't (or should) | RLS: the policy and helper for that table in the migrations | pgTAP tests for that table; for a client, is the link still live? |
| A client's link says not found | The link was revoked or regenerated, or the token is wrong | `share_links` row, `redeem_share_link` |
| A client already in is asked for a password | The studio added or changed the link's password: by design (ADR 0028 point 10) | `share_links.password_set_at` vs the grant's `project_access.password_ok_at` |
| A sign-in email or a client's code doesn't arrive | Locally Mailpit (port 55324); on production Vercel's logs for `/api/auth/send-email`, then Supabase's Auth logs | Is the address invited (`private.invites`)? Has it had its share (`private.sign_in_emails`)? |
| A comment, review, withdrawal, new-version or files email doesn't arrive | `private.email_outbox` rows: `sent_at`, `attempts`, `last_error`, `next_attempt_at`; `covered_by` on a comment waiting for a review's email (#931) | Vercel logs for `/api/email/drain`; the daily caps in `email_claim_batch` |
| An upload is refused with "Not enough room" | `workspace_storage(workspace)` as the member: used, limit, pending deletes | `private.storage_pending` rows for the studio (an old `claimed_until` or `check_after` in the past: is the worker running?) |
| A version has no client preview ("No client preview yet", or "Making…" for minutes) | `private.audio_jobs` for the version: `attempts`, `last_error`, `next_attempt_at`, `claimed_until` | Vercel logs for `/api/audio/work` and the upload's Server Action (`audio worker`); `AUDIO_WORKER_KEY` matches Vault's `audio_worker_key` |
| One part of the page doesn't update after an action | Does the Server Action call `refresh()`, and does that part read props (not a copy in `useState`)? | Reloading the page shows the database's truth |
| A database error code (23505, 42501, MX409…) | database.md: the function that raises it says why | The route maps it to a message |
| A PR's preview or migration fails | The Supabase preview branch logs in the PR's checks | Missing `grant`s on a new table (`supabase/AGENTS.md`) |

## Glossary

One word per concept on screen, in the database, in code and in URLs (ADR 0024, #352). Older migrations, ADRs, notes
and closed issues keep the names of their time: the "Formerly" column reads them. Some screen copy still says "song" or
"mix"; that's left for a design pass (epic #354 changes nothing users see).

| On screen | In the database | In code and URLs | Formerly | Meaning |
|---|---|---|---|---|
| Studio | `workspaces` | `workspace` | | The engineer's account space; owns all data. Members are `workspace_members`. Its `name` is the studio name clients see, null until the owner sets it on Profile (#80). |
| Project | `projects` | `project` | | A release or batch of tracks for one client; has one review link. |
| Track | `tracks` | `track`, `trackId`, `?track=` | `songs`, `song`, `songId`, `?song=`, `/songs/{id}` | One track in a project. |
| Version (v1, v2…) | `versions` | `version`, `/api/versions` | `mix_versions`, `mix`, `/api/mixes`, `MixCard` | One uploaded file of a track. A track has a *current* version and maybe an *approved* one. |
| Playback copy | `versions.playback_*` | `playbackObjectKey` | | The FLAC made from an AIFF; the browser plays it instead of the AIFF. |
| Client preview ("a 192 kbps preview") | `versions.preview_*`, `private.audio_jobs` | `preview_object_key`, `previewKeyFor`, `audio-worker` | preview copy (ADR 0025, #455 before ADR 0026) | The AAC file (192 kbit/s, `.preview.m4a`) the server makes from each version, what clients hear on a "Preview until release" project (#427) instead of the original. Screens never say "copy". |
| Review link | `share_links` | `share`, `/s/{token}` | `/listen/{songId}` | What the studio sends the client. Redeeming it creates a `project_access` grant. |
| Review | `review_submissions` + `review_actions` | `review` | | One client submission with a verdict per track; actions also record withdrawals. |
| Comment | `comments` | `comment` | | Pinned to a version and a time; can be resolved. |

## Known hotspots

Where the code is hardest to follow, as of 2026-12-01. Candidates for a later simplification pass, not bugs.

- `components/version-review.tsx` (~770 lines): player wiring and the composer in one component. The comment list moved
  to `comment-list.tsx` (#102).
- `components/playback-deck.ts` (~680), `app/review/[projectId]/review-bar.tsx` (~330, the sheet split in #624),
  and `app/projects/[id]/manage-versions.tsx` (~510). New project and Add track now share one queue and their file list
  (#351).
