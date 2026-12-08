# 0003. Audio in Cloudflare R2 via presigned URLs; ownership checked in Supabase

- Status: Accepted (amended 2026-12-05: single PUT kept, resumable uploads decided against, #529)
- Amended by: [ADR 0026](0026-audio-worker-in-the-app.md) (2026-12-05): a server worker also reads originals from R2 and writes copies to it. The text below says so (#455).
- Date: 2026-11-19
- Decided by: Ryan (reviewed; replaces an AI-drafted Supabase Storage + TUS design; single PUT over multipart decided 2026-12-05)

## Context
Mixes are 10–500 MB WAV, AIFF, FLAC, MP3, AAC or M4A files (FLAC, AAC and M4A from #24, AIFF from #305). Unreleased client music must never be publicly reachable.
Vercel functions cap request bodies at ~4.5 MB, so files can't pass through our server.
ADR 0002 puts audio in R2 (zero egress fees) and authorization in Supabase.

## Decision
**Supabase decides who may touch a file; R2 only stores bytes; the browser talks to R2 directly.**

Upload:
1. Browser validates type by extension (`.wav`, `.aiff`/`.aif`, `.flac`, `.mp3`, `.aac`, `.m4a`, each stored as one
   canonical type: `audio/wav`, `audio/aiff`, `audio/flac`, `audio/mpeg`, `audio/aac`, `audio/mp4`) and size (≤ **500 MB**,
   one constant `MAX_UPLOAD_BYTES`), and checks the file's first bytes match its extension and that an M4A holds AAC,
   not Apple Lossless (`audio-content.ts`, a friendly early error only: storage takes the bytes as sent), then a Server Action creates the `songs` row (new song), or the
   engineer picks "Upload a new version" on the song page (v2, v3…).
2. Server Action `createUploadUrl({ songId, filename, size })`: confirms the user, re-checks
   type/size (type decided by file extension, stored as one canonical MIME type), loads the song
   through RLS **and requires it to be in the user's own workspace** (read access alone isn't
   enough once share links exist), reads the song's next version number (highest + 1, per song; from #138, the song's
   `next_version_number` counter, so a deleted number is never reused, ADR 0016) and puts it
   in the key, and returns a **presigned PUT URL** (15 min; 60 min for ADR 0025's extra files, which can take ~30 min
   on a slow connection: S3 checks the expiry when the request starts, and `scripts/r2-put-checks.mjs` confirms R2 does too) with
   `Content-Type` and `Content-Length` signed in (`signableHeaders`), so storage rejects anything else. *Since ADR 0027
   (#573) it first reserves room for every key it signs (`reserve_storage`): a studio past its 20 GB is refused
   (MX507) before anything is signed, and the finish (or `add_delivery_file`) takes the reservation at the stored size.*
3. Browser uploads with a **single PUT via XHR** (for `upload.onprogress`), and shows a progress bar. A PUT that
   fails on the network or with a 5xx is **retried by itself**, twice (after 1 s, then 3 s), before the row offers
   "Try again" (#21; the row reads "Retrying (1 of 2)…"). A 4xx (a bad signature, an expired URL, bytes that don't
   match the signed hash) isn't retried: the same request can't succeed. (On R2 a signature-error 403 carries no CORS
   header, so the browser sees it as a network error and retries it twice anyway: ~4 s before "Try again", and an
   expired URL gets a fresh one. `scripts/r2-put-checks.mjs` shows it; the 412 and 200 are readable.) A retry asks `resignUpload` for the PUTs that
   didn't arrive, **for the same keys** (an AIFF whose original arrived but whose copy failed re-sends only the copy),
   so a retry neither orphans a stored object nor claims a new uuid. Storage may have saved an object although its
   response was lost: the re-sign's HEAD finds it and signs nothing for it (`stored`), and the finish follows with the
   keys already issued (no second upload). The re-sign action takes a key from the browser, so it checks more than
   the finish does: the key's track folder in the caller's own workspace, **no `versions` row holding that key**
   (`object_key` or `playback_object_key`, refused), and no object at it yet (HEAD 404, else `stored`); and it signs
   `If-None-Match: *` into the PUT (in `signableHeaders`, so a PUT without the header fails its signature), so storage itself refuses to overwrite a stored object (R2 supports
   conditional PUTs; `scripts/r2-put-checks.mjs` confirms it on a presigned URL: 412 once an object is there). A saved version's bytes, and so its SHA-256, can
   never be replaced. A tamper E2E test re-signs an existing version's key and must be refused. An object left by an upload that is
   abandoned altogether is cleaned up by the audio worker 2 hours after it was last signed (ADR 0027, #573); only
   objects from before that, and worker crashes, are left to the orphan sweep (#134).
4. Server Action `finishUpload({ songId, key, filename, size })`: accepts only a key this song could
   have been issued (its prefix, and a number no higher than the song's next), `HeadObject` to confirm the
   object exists with the expected size and type, then inserts `mix_versions` with the key's number.
   The DB never points at a missing file. The `unique (song_id, version_number)` constraint decides
   between two uploads that claimed the same number: if the row with that number has this key, it was a
   retried finish and counts as success; otherwise the upload lost the race, and "Try again" uploads it
   again under the next number (the first object is an orphan, like any abandoned upload). After a lost
   finish response the browser retries the finish with the same key rather than uploading again, so one
   file is never saved as two versions.

AIFF (#305, ADR 0021): Chrome and Firefox can't play it, so before step 2 a Worker in the engineer's browser makes a
FLAC **playback copy** and checks it (ADR 0021). `createUploadUrl` then also takes the copy's size and SHA-256 and signs
a second PUT for `{workspace_id}/{song_id}/v{n}-{uuid}.play.flac` (the same uuid as the AIFF's key); both PUTs run in
parallel under one progress bar, and one `finishUpload` HEADs both objects and inserts one row holding both keys
(`playback_object_key` and its size, SHA-256, PCM MD5, kind and clip count). The database refuses an AIFF without a
copy, a copy on anything else, and a copy key outside the version's own folder (`20261130010000_aiff_playback_copies`).

Client previews (#455, ADR 0026): **one server process reads and writes audio in R2.** After a version is saved, the
audio worker (a route in the app, `lib/audio-worker.ts`) signs a GET for the original and hands the URL to ffmpeg,
which reads it with range requests; the file is never copied through Next.js or to a browser. The preview it writes
to `/tmp` is PUT with the SDK to `{workspace_id}/{track_id}/v{n}-{uuid}.preview.m4a` (the key the database builds, in
the version's own folder) with the SHA-256 checked by storage and `If-None-Match: *`, so it never overwrites. Only
`audio_finish_preview`, gated by the worker's key, records it. A version delete removes it with the original.

Playback: the song page and the client's listen page (Server Components) read the mix through RLS
and generate a **presigned GET URL (1 h)** on each render, for the version's playback copy if it has one (an AIFF),
else its original upload (`playbackObjectKey`). `<audio>` streams it with range requests.
The player keeps that URL for the page view (a re-render must not swap it mid-playback) and re-signs
it via `GET /api/mixes/:versionId/playback`, which does the same RLS-checked read of the
version before signing (401 without a session, 404 if not visible). The player calls it before
playing or seeking a URL older than 50 min, and when the audio fails to load; the fresh URL loads on a second
element that cross-fades in at the same time, so there's no gap (`PlaybackDeck`, #159). Other versions are signed
when picked, each on its own element.
A revoked or expired share grant can't re-sign, so open audio still lasts at most an hour. It signs any
version the caller can read, so a client can play every version of a shared song (Ryan, 2026-11-21:
ADR 0005 already lets clients read versions, and Week 3 adds version history).

Details:
- Bucket: private, no public dev URL. CORS allows `PUT`/`GET`/`HEAD` from our origins
  (localhost, production `mixdown.audio` and `www.`, and `*.vercel.app` for Vercel previews and the old production
  URL). CORS is not the security layer; signatures are.
  Every origin the app is served from must be listed exactly (apex and `www.` separately); a new production
  domain (#16) means updating `infra/` and the bucket, or uploads and playback fail.
- The audio element sets `crossorigin="anonymous"` on every song, so GETs are CORS requests. That's required
  for loudness-matched playback through Web Audio (ADR 0010), which receives silence from a cross-origin file
  fetched without CORS. So playback, like upload, fails on any origin missing from the bucket CORS.
- Object key: `{workspace_id}/{song_id}/v{n}-{uuid}.{ext}`; an AIFF's playback copy beside it, `….play.flac`. Original
  filename lives only in the DB.
- Library: `@aws-sdk/client-s3` + `@aws-sdk/s3-request-presigner`, endpoint
  `https://<account_id>.r2.cloudflarestorage.com`.
- Deletes (ADR 0016): the server deletes objects only for a song or version row the caller just deleted through RLS,
  by the prefix or key built from that row's own columns (`deleteSongObjects` in `src/lib/r2.ts`). Deleting an AIFF
  version deletes its copy too, only at the key its original implies (`deletableKeys`). The database row
  goes first; a failed R2 delete leaves unreachable bytes for the orphan sweep (#134), never a row without audio.
- Credentials: an R2 API token scoped to this bucket (Object Read & Write). Env vars
  `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET`. Only read
  in `src/lib/r2.ts`, which imports `server-only`.

## Alternatives considered
- **Supabase Storage + TUS resumable uploads** (original draft): storage policies in SQL are
  elegant, but egress pricing and a 50 MB Free cap. Rejected in ADR 0002.
- **S3 multipart with presigned parts:** resumable and parallel, about 3× the code. Revisit only if
  real uploads fail on large files or poor connections; the create → upload → finish flow stays the same.
  Weighed again for #21 and rejected on 2026-12-05 (Ryan): R2 has no full-object SHA-256 for multipart (only a
  composite of part hashes; CRC-64/NVME is the only full-object checksum), so the storage-checked SHA-256 of #170,
  which ADR 0025 shows the client at delivery, would become the browser's own statement, or need a Cloudflare
  Worker re-hashing every object ($5/month minimum). Resuming only saves time after a dropped connection (a 2 GB file
  is ~27 min on a 10 Mbit/s upload), and no upload has failed on production. R2's 5 GiB single-PUT limit covers
  ADR 0025's 2 GB extra files. The full proposal and its two reviews are in PR #546's history.
- **Upload through a Next.js route:** blocked by the body limit, and doubles bandwidth.
- **Public bucket with unguessable keys:** leaks unreleased music if a URL is forwarded.

## Consequences
- A failed upload leaves a song with no version ("No mix uploaded"), which is fine. An upload whose
  `finishUpload` never runs leaves an orphaned object; cleanup goes on the Later list.
- A dropped connection restarts the upload from zero (single PUT), automatically twice, then by "Try again". On a
  slow upload a late drop costs the time already spent (up to ~27 min for a 2 GB extra file at 10 Mbit/s), and two
  failed retries cost up to three times that before "Try again".
- Week 2 client share pages reuse the same presigned-GET path after validating a share token.
- Later list: a compressed streaming copy (AAC/MP3) for faster client playback; stored waveform peaks (Week 2 ADR).

## Changelog
| Date | Change | Why |
|---|---|---|
| 2026-11-19 | Drafted by AI: Supabase Storage + TUS resumable uploads, 50 MB cap. | Followed the original stack. |
| 2026-11-19 | Rewritten for R2: presigned PUT/GET, server checks ownership, single PUT, 500 MB limit (`52e185f`). | Follows the R2 decision in 0002. Multipart deferred until real uploads fail. |
| 2026-11-19 | Amended after the PR #34 review: type decided by extension; **Content-Type signed** (`signableHeaders`); upload requires the song in the user's *own* workspace; a duplicate finish counts as success; key prefix `{workspace_id}` (PR #34). | A probe showed the SDK signs only Content-Length by default. The independent review found that read access was being treated as upload permission. |
| 2026-11-21 | Playback re-signing: the player keeps its URL for the page view and re-signs via `GET /api/mixes/:versionId/playback` (same RLS-checked read) before the 1 h expiry or after a load error; any readable version, so clients can play every version of a shared song (PR #74). | #72: a re-render's new URL reloaded the player and stopped playback; freezing the URL then needed a way to renew it without a reload. |
| 2026-11-22 | Audio element uses `crossorigin="anonymous"`; CORS origins must list every serving domain exactly. Bucket CORS unchanged (production is on `*.vercel.app`) (PR #112). | Loudness-matched playback (ADR 0010 amendment, #91) routes audio through Web Audio, which needs CORS-fetched media. |
| 2026-11-22 | Upload to an existing song (v2, v3…): `createUploadUrl` claims the next per-song number in the key, `finishUpload` inserts it and lets the unique constraint settle a race; a retried finish re-sends the same key (#113, PR #130). | Week 3 versions. Keys keep the real number (`v{n}-`), and no global sequence (#3 review). |
| 2026-11-23 | From #138, version numbers come from a per-song counter (`songs.next_version_number`) advanced by an insert trigger that refuses a reused number with 23505, so the finish's retry and race handling is unchanged (ADR 0016). | Deleting one version (#138) must never give its number to a new upload. |
| 2026-11-23 | Server may delete R2 objects (song delete, later version delete): DB row first, prefix from the deleted row (proposed with ADR 0016). | #133 / #25: engineers need to delete songs. |
| 2026-11-24 | CORS origins add production `mixdown.audio` (apex and `www.`) and previews on `*.preview.mixdown.audio` (ADR 0018); `*.vercel.app` stays until production and previews have moved (PR #206). | Production moves to its own domain and previews to a Preview Deployment Suffix on it (Ryan, #11, #16). |
| 2026-11-24 | `*.preview.mixdown.audio` removed from CORS: previews stay on `*.vercel.app` (ADR 0018). | The Preview Deployment Suffix was dropped ($100/month). PR #208 |
| 2026-11-30 | FLAC, AAC (ADTS) and M4A (AAC only; Apple Lossless refused) accepted, by extension, with canonical types `audio/flac`, `audio/aac`, `audio/mp4`; the `mime_type` check also allows `audio/aiff` for #305; the browser checks the content matches the extension when the file is picked (#24, PR #316). | Sprint 7: engineers export more than WAV and MP3; ADR 0021 plays these as uploaded. |
| 2026-11-30 | AIFF (`.aiff`, `.aif`; AIFF-C uncompressed only) accepted as `audio/aiff` with a second object, its FLAC playback copy made in the browser: a second presigned PUT, one finish that checks both, playback signs the copy, a version delete removes both (#305). | ADR 0021: Chrome and Firefox can't play AIFF. PR (this one) |
| 2026-11-29 | A re-signed URL loads on a second element that cross-fades in, instead of replacing the playing element's `src`; each version picked gets its own element (PR #309). | #159: re-signing or switching on one element left a gap of silence and a jump to 0:00. |
| 2026-12-05 | Single PUT kept for every upload, including ADR 0025's extra files (up to 2 GB; R2 takes 5 GiB in one PUT); a failed PUT retries from zero by itself twice before "Try again" (#21); resumable multipart uploads rejected. | #529: multipart was drafted in full (PR #546), but R2 can't check a whole-file SHA-256 on a multipart object, and Ryan kept the storage-checked hash over resuming. PR #546 |
| 2026-12-05 | Retry made precise: a retry first finishes with the issued keys (an object stored behind a lost response), then re-signs only the failed PUTs for the same keys; extra files get a 60-minute PUT URL; minute figures made consistent. | Claude review of PR #546 (3 lows), fixed at Ryan's OK. |
| 2026-12-05 | The same-key re-sign refuses a key a version already holds or an object that exists, and signs `If-None-Match: *`, so a saved version's bytes can't be overwritten; tamper test for #21. | Claude review of PR #546 (medium). |
| 2026-12-05 | Built (#21): the retry's first step is the re-sign, whose HEAD finds an object stored behind a lost response and signs nothing for it (`stored`), instead of a `finishUpload` call first (one round trip, same outcome); waits 1 s then 3 s; a 4xx isn't retried; `If-None-Match` in the bucket CORS; `scripts/r2-put-checks.mjs` checks R2's conditional PUT and expiry-at-start. | Building #21: the re-sign already HEADs every key it is asked for, so a separate finish first only added a call. PR (this one) |
| 2026-12-05 | Checked on R2 (`scripts/r2-put-checks.mjs`, run by Ryan): a presigned PUT signing `If-None-Match: *` is refused without the header (403), writes once (200), then 412; expiry is checked at the start (a 5 s URL took an 11 s PUT). R2's signature-error 403 has no CORS header, so a browser retries it as a network error. | #21 Done when box 4, and the PR #557 review's low on hidden refusals. PR (this one) |
| 2026-12-05 | Marked as amended by ADR 0026: besides the browser, a server worker (`/api/audio/work`) reads an original through a signed GET and PUTs the copy it makes, with the SHA-256 checked by storage and `If-None-Match: *`. Body edits land with #455. | Spike #556: upload encodes move to a server. PR #558 |
| 2026-12-05 | A server process (the audio worker) reads originals from R2 by a signed GET and writes each version's client preview beside it, checksum-checked and never overwriting (#455). | ADR 0026: encodes move to the server. PR (this one) |
| 2026-12-08 | Uploads reserve room before signing (the storage cap, MX507), the finish takes the reservation, and an abandoned upload is deleted by the audio worker after 2 hours. | ADR 0027, built in #573. |
