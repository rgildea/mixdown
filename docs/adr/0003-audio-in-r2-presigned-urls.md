# 0003. Audio in Cloudflare R2 via presigned URLs; ownership checked in Supabase

- Status: Accepted (resumable multipart uploads amendment for #21 Proposed 2026-12-05)
- Date: 2026-11-19
- Decided by: Ryan (reviewed; replaces an AI-drafted Supabase Storage + TUS design)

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
   in the key, and returns a **presigned PUT URL** (15 min) with
   `Content-Type` and `Content-Length` signed in (`signableHeaders`), so storage rejects anything else.
3. Browser uploads with a **single PUT via XHR** (multipart parts once the resumable uploads amendment below is accepted) (for `upload.onprogress`), and shows a progress bar.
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

### Resumable multipart uploads (amendment, Sprint 12: #21, Proposed 2026-12-05)
Ryan made resumable uploads a must (spike #357, 2026-12-03): ADR 0025's extra files go up to 2 GB each (#358), and
audio gets it too. Today a dropped connection restarts a single PUT from zero. R2's limits (read 2026-12-05): up to
5 GiB in one PUT; multipart parts of 5 MiB to 5 GiB, all the same size except the last, up to 10,000 parts; an
incomplete multipart upload is aborted 7 days after it starts by every bucket's default lifecycle rule.

**Decision (proposed): every upload is multipart; storage checks every part; the browser remembers what it started,
storage says what arrived.**

- **One path.** Every object the browser uploads goes multipart: an audio file, an AIFF's FLAC copy (ADR 0021), the
  preview copy (#455) and the extra files (#358). No single-PUT branch to keep alive beside it; a small MP3 is one part.
- **Parts:** a fixed **16 MiB** (`UPLOAD_PART_BYTES`), the last one smaller; up to **3 parts in flight** per file
  (`MAX_PARTS_AT_ONCE`), inside the queue's 3 uploads at once (#338). 16 MiB × 10,000 parts is 156 GiB, so storage
  never sets the limit; ours do and are unchanged: **500 MB** for audio (`MAX_UPLOAD_BYTES`: the browser's analysis
  and copies set it, not storage) and **2 GB** per extra file (ADR 0025). A drop loses at most the parts in flight.
- **Flow** (the create → upload → finish shape stays; each Server Action authorizes itself as today):
  1. `startUpload({ trackId, filename, size, sha256 })` (was `createUploadUrl`): the same checks (own workspace, type,
     size, claims the next version number in the key), then `CreateMultipartUpload` for the key with its canonical
     Content-Type and **CRC-64/NVME full-object checksums** (see Integrity). Returns `{ key, uploadId, partBytes }`; an AIFF gets a second upload for
     its copy, as today.
  2. `signParts({ key, uploadId, parts: [{ number, size, crc64 }] })`: the browser checksums each part just before
     sending it and asks for a few URLs at a time. The server accepts only a key in a track folder of the caller's own
     workspace (the rule `finishUpload` already applies), a part size of `partBytes` or less and a part number within
     the 500 MB or 2 GB limit, and signs each `UploadPart` for 15 minutes with **Content-Length and
     `x-amz-checksum-crc64nvme` signed in** (`signableHeaders`, as #170 does for the PUT's SHA-256). An `uploadId` that isn't this
     key's fails at storage (`NoSuchUpload`).
  3. The browser PUTs each part with XHR (progress, as today) and retries a failed part 3 times with backoff; then the
     row shows the upload as paused, and it continues on the `online` event or when asked.
  4. `finishUpload({ ..., uploadId, crc64 })`: reads the parts from storage itself (`ListParts`, never the browser's
     list), checks their sizes add up to the declared size, sends `CompleteMultipartUpload` with those parts and the
     whole file's CRC-64/NVME (storage refuses it if the parts don't combine to that value), then HEADs the object
     and inserts the version as today. A retried finish is a success when a row on this track already holds a key
     with this upload's uuid, whatever its number (so also after step 5); otherwise, if the upload already completed
     (`NoSuchUpload`, object present at the right size), it carries on as today's retried finish.
  5. **Lost number race:** when another upload took the claimed number meanwhile, the finish copies **every object of
     the upload** (the original, an AIFF's `.play.flac` copy, a #455 preview) to the next number with the **same
     uuid** (`v{n+1}-{uuid}…`) inside R2 (`CopyObject`, nothing re-sent from the browser), inserts the row, then
     deletes the old keys, instead of today's "Try again uploads it again", which would mean re-sending up to 2 GB.
     The same uuid keeps the copy's key the original's twin (`playbackKeyFor`) and lets a retried finish whose
     response was lost recognise its row (step 4), so one file is still never saved as two versions.
- **Integrity (#170).** Today storage checks the whole file's SHA-256 (signed into the PUT) and `finishUpload` stores
  storage's own hash. R2 has **no full-object SHA-256 for multipart**: its SHA-256 is composite (a hash of the part
  hashes, which matches nothing a person can check against their file); the only full-object checksum is
  **CRC-64/NVME**. So, **option for Ryan:**
  - **A (recommended, $0): storage checks a whole-file CRC-64/NVME; the SHA-256 is the browser's.** In one read of
    the file the browser computes the SHA-256 (as now) and the CRC-64/NVME of the whole file and of each part. Storage
    checks every part against the CRC signed into its URL (a part URL writes only those bytes) and, at
    `CompleteMultipartUpload`, that the parts combine to the whole-file CRC; the finish also compares the CRC HEAD
    returns. That binds the stored object to the file the browser read, against accidents: a damaged part, a part
    re-sent from a different file on resume, a mismatched part list. It doesn't bind it against a deliberate forgery
    (a CRC isn't a cryptographic hash): `versions.sha256` becomes **the browser's own statement** about its file, and
    only the uploading studio's browser could make it false, about its own file. ADR 0025's delivery shows the client
    that SHA-256, as today.
  - **B ($5/month): a Cloudflare Worker re-hashes each finished object** inside R2 and the finish stores storage's
    own SHA-256, as today. Workers Paid's **$5/month minimum** (the free plan's 10 ms of CPU can't hash a 500 MB file)
    and a second deployable outside Vercel. The delivery shows a hash computed from the stored bytes.
  The `x-amz-checksum-crc64nvme` header joins the bucket's CORS (below). If R2 refuses CRC-64/NVME on presigned
  parts (the first build step checks), A falls back to composite SHA-256 per part with the SHA-256 still the
  browser's statement, and the mismatched-part case is then only caught by B.
- **Resume: how an upload finds its parts.** A `File` doesn't survive a reload, so after one the engineer drops or
  picks the same file again on the track. **Option for Ryan:**
  - **A (recommended): a record in the browser.** `localStorage` keeps each started upload: `{ key, uploadId,
    trackId, name, size, lastModified, sha256, crc64, partBytes, startedAt }`. Every tab of the same browser sees it, so a
    resume works from another tab. A file picked on that track matches by name, size and modified time, then by its
    SHA-256 (which the upload computes anyway). `uploadedParts({ key, uploadId })` (server, same ownership check,
    `ListParts`) returns the parts storage holds with their sizes and checksums; the browser re-checksums those
    slices of the file, skips the parts that match and sends the rest. A record older than 7 days is dropped (storage has
    aborted it). Two tabs sending the same part do no harm: a part number written twice keeps the last copy. $0, no
    migration. Another browser or computer starts over.
  - **B: a `pending_uploads` table** (workspace, track, key, upload id, size, SHA-256, part size, who, when; members
    read it through RLS; deleted at finish or cancel). Every member, on any device, sees "upload stopped" on the
    track and can resume with the same file. Costs a migration, pgTAP tests and a scheduled sweep for rows whose
    upload R2 aborted after 7 days. Worth it only if engineers move one file between computers mid-upload; the file
    normally lives on one.
  Without a reload, Resume needs no re-pick: the page still holds the file and asks storage which parts it has.
- **Cleanup.** Cancel, Cancel all, Remove track and Delete track send `AbortMultipartUpload` (a free operation) for
  the uploads they stop; deleting a track also lists the multipart uploads under its prefix
  (`ListMultipartUploads`) and aborts them, beside `deleteTrackObjects`. Everything else is the bucket's
  **default lifecycle rule: abort 7 days after the start**, which is also the resume window. No job of ours. The rule
  goes in `infra/r2-lifecycle.json` beside `r2-cors.json`, so the bucket's setup stays in code (one `wrangler r2
  bucket lifecycle set` by Ryan, like the CORS file). A completed object whose finish never ran stays the orphan
  sweep's (#134), unchanged.
- **CORS:** one header added: `x-amz-checksum-crc64nvme` (option A). `PUT`, `content-type` and `ETag` are already
  allowed or exposed. A one-time `wrangler r2 bucket cors set` by Ryan, as for #170.
- **First step of the build:** probe presigned `UploadPart` with a signed `x-amz-checksum-crc64nvme` and a
  full-object CRC at `CompleteMultipartUpload`, on RustFS (local) and on R2 from a preview, and time CRC-64 in the
  browser on a 500 MB file. R2's docs list CRC-64/NVME as full-object but don't list checksum headers on
  `UploadPart`; the fallbacks are composite SHA-256 per part, then a signed `Content-MD5` per part (listed for
  `UploadPart`; `md5.ts` exists).
- **Cost:** `CreateMultipartUpload`, `UploadPart`, `ListParts`, `CompleteMultipartUpload`, `ListMultipartUploads`
  and `CopyObject` are Class A ($4.50 per million, 1 million free a month); `AbortMultipartUpload` is free. A 500 MB
  WAV is 32 parts + 3 = 35 operations instead of 1; a 2 GB extra about 131. A thousand 500 MB uploads a month use
  35,000, 3.5% of the free tier. Abandoned parts are stored for up to 7 days at $0.015 per GB-month (10 GB free):
  10 GB abandoned for a week is about $0.04. **$0 a month at our scale** with both A options; option B of the
  integrity question adds $5 a month.
- **UI:** a paused upload, and the "drop the same file to resume" state on a track after a reload, change what the
  engineer sees: #21 needs a mockup Ryan approves before it is built.

Why not the others: tus or Uppy's companion server (bytes would pass through a server of ours, against this ADR);
a single PUT up to 5 GiB (not resumable); keeping the `File` in IndexedDB so a reload needs no re-pick (copies up to
2 GB into browser storage, with quotas and eviction that differ by browser).

## Alternatives considered
- **Supabase Storage + TUS resumable uploads** (original draft): storage policies in SQL are
  elegant, but egress pricing and a 50 MB Free cap. Rejected in ADR 0002.
- **S3 multipart with presigned parts:** resumable and parallel, about 3× the code. Revisit only if
  real uploads fail on large files or poor connections; the create → upload → finish flow stays the same.
  (Revisited for #21: proposed in the resumable uploads amendment above.)
- **Upload through a Next.js route:** blocked by the body limit, and doubles bandwidth.
- **Public bucket with unguessable keys:** leaks unreleased music if a URL is forwarded.

## Consequences
- A failed upload leaves a song with no version ("No mix uploaded"), which is fine. An upload whose
  `finishUpload` never runs leaves an orphaned object; cleanup goes on the Later list.
- A dropped connection restarts the upload from zero (single PUT). With the resumable uploads amendment above, it
  resumes from the parts storage already holds.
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
| 2026-12-05 | Proposed: resumable multipart uploads (#21). Every upload goes multipart (16 MiB parts, up to 3 in flight); each part's CRC-64/NVME signed into its URL and the whole file's CRC checked by storage at completion; the whole-file SHA-256 becomes the browser's statement (R2 has no full-object SHA-256 for multipart); a resume finds its parts from a browser record plus storage's own ListParts after the same file is picked again; abandoned uploads aborted on Cancel and by R2's default 7-day lifecycle rule, kept in `infra/`; a lost version-number race copies every object of the upload inside R2 under the same uuid instead of uploading again; limits unchanged (500 MB audio, 2 GB extras per ADR 0025); two options for Ryan (who checks the whole-file hash, where the resume record lives). | Ryan made resumable uploads a must (spike #357, 2026-12-03): extras up to 2 GB (#358) and audio. #529. PR (this one). |
| 2026-12-05 | Proposed amendment revised: whole-file CRC-64/NVME checked by storage at completion (parts too), SHA-256 stated as the browser's statement, not storage-bound; lost-race copy keeps the uuid, moves every object of the upload, and a retried finish matches its row by uuid; CORS adds `x-amz-checksum-crc64nvme`. | Claude review of PR #546 (2 medium, 1 low). |
