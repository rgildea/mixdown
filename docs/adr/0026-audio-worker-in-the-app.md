# 0026. Upload encodes run on a server: an audio worker inside the Next.js app

- Status: Accepted
- Date: 2026-12-05
- Decided by: Ryan, 2026-12-05 (direction in the #556 thread, then accepted as drafted after the gate test; drafted
  by AI)
- Spike: #556, `docs/specs/556-processing/README.md` (measurements, prices, the hosts compared).
- Amends (each with the story that builds it): ADR 0003 (a server process reads and writes audio in R2), ADR 0025
  (the preview copy is made by the worker, always AAC; no MP3 fallback, no browser encoder), ADR 0021 (the AIFF's FLAC
  copy moves to the worker in a later story; its "$0 compute" line becomes a fraction of a cent per upload).

## Context
RG, 2026-12-05: we keep adding work to the engineer's browser, where we can't see or control how it runs. #455 would
have added a second encode there (the preview copy) and was paused for spike #556. What the spike found:

- **Speed is not the reason.** On RG's Mac and iPhone the browser's work is about 0.6 s for a WAV and 5 to 6 s for an
  AIFF. An AAC encode is 1 s on the Mac.
- **Sameness and reliability are.** Firefox and desktop Linux can't encode AAC, so the browser route needs a second
  encoder and clients get a different file depending on where the engineer uploaded. The #455 encoder failed on RG's
  iPhone in a step that only running it there revealed. A browser encode also needs "keep this tab open".
- **A server job is small.** One ffmpeg pass over a five-minute 24-bit file took 6.5 s of one core and 66 MB.
- **#451 said "not a Vercel function"** (500 MB files, a decoder binary, time limits). What changed: the limits read on
  2026-12-05 are 2 vCPU, 4 GB and 800 s on Pro, which RG is on; and the job never holds the file, because ffmpeg reads
  it from R2 as a stream. The gate test (point 11) showed the binary runs there.

RG chose (2026-12-05): **encodes now, analysis later**, and **inside the Vercel app** over Google Cloud Run,
Cloudflare Containers and staying in the browser.

## Decision
**The server makes the copies. A worker route in the Next.js app runs ffmpeg; Postgres holds the queue and decides
what the worker may write.** It is the email worker's shape (ADR 0014) with a different job.

1. **What moves, and what doesn't.** The preview copy (#455) is made by the worker from the first build. The AIFF's
   FLAC playback copy moves in a later story, once the worker has run reliably. The SHA-256 stays in the browser
   (storage checks the upload against it, ADR 0003). The waveform, loudness and mastering stats, file info and tags
   stay in the browser for now (ADR 0010); a separate story moves the hash and the scan off the page's main thread.
2. **Where it runs.** `POST /api/audio/work`, a route handler on the Node runtime with `maxDuration = 800`. The logic
   lives in `src/lib/audio-worker.ts` (`import "server-only"`). ffmpeg is a prebuilt static binary shipped with the
   function and started as a child process. Nothing here is a Vercel service: it is a Node route that starts a
   program, so it runs on any Node host (PROJECT.md).
3. **The queue is a table.** `private.audio_jobs` (no grants to `anon` or `authenticated`): `id`, `kind` (`preview`
   first), `version_id` (FK, `on delete cascade`, unique with `kind`), `created_at`, `attempts`, `next_attempt_at`,
   `claimed_until` and `claim_id` (a lease), `started_at`, `done_at`, `duration_ms`, `input_bytes`, `last_error`. An
   `after insert` trigger on `versions` adds the job in the version's own transaction, so a version never exists
   without one.
4. **Worker functions, gated by a key.** As in ADR 0014: definer functions that do nothing unless `p_key` matches
   `audio_worker_key` in Vault (the server's `AUDIO_WORKER_KEY`, read only in `audio-worker.ts`; a separate key from
   the email worker's, so each key can do one thing).
   - `audio_claim_job(p_key)` returns one job with the object to read and the key to write (the database builds the
     key, in the version's own folder), and sets a 15-minute lease, longer than the route can run. It returns nothing
     while two leases are active, so **at most two encodes run at once**: a batch of twelve uploads queues instead of
     starting twelve ffmpegs.
   - `audio_finish_preview(p_key, claim_id, job_id, size, sha256)` is the only writer of the version's preview
     columns (set once), and marks the job done.
   - `audio_fail_job(p_key, claim_id, job_id, error, final)` clears the lease and retries after 2, 4, 8, 16 minutes;
     a job gives up after 5 attempts, or at once when `final` is set (point 8). An expired lease (the function died) frees the job for the next claim.
   - *Since ADR 0027 (#573):* `audio_claim_storage(p_key, p_limit)` leases due storage ledger rows (deletes, and
     uploads nobody finished) and `audio_storage_gone(p_key, object_key, claim_id)` clears one after the worker deleted
     its object or folder. A separate pair of functions, not a job kind in `audio_jobs`: ledger rows aren't encodes and
     don't count toward the two-at-once limit. Each run clears the due ledger rows first, then claims encodes as before.
   No service-role key, and the no-update policy on `versions` is not loosened (ADR 0023).
5. **How audio moves.** The worker signs a GET for the original and hands the URL to ffmpeg, which reads it from R2
   with range requests; the file is never copied to the function's disk or through a request to Next.js. ffmpeg
   writes the copy to `/tmp` (about 7 MB per five minutes), the worker hashes it and PUTs it to R2 with the SDK, with
   the SHA-256 checked by storage and `If-None-Match: *` (never overwrites). Then it calls finish.
6. **How a job starts.** Two ways, so neither is a single point of failure:
   - **At once:** `finishUpload` saves the version, then in `after()` sends `POST /api/audio/work` with the key to
     the app's own address and doesn't wait for the work. That address comes from `siteUrl()` (`src/lib/site-url.ts`),
     which reads only the environment: production's own domain on production (not behind Deployment Protection),
     `VERCEL_URL` on a preview, localhost in development. **The key is never sent to an address taken from the
     request** (Origin, Host or a forwarded header), because a Server Action is a public endpoint and its caller
     chooses those; #455 tests this. The route answers 202 and encodes in its own `after()`, as the email
     drain does. The encode never runs in `finishUpload` itself, because a Server Action runs
     in the function of whichever page called it, under that page's time limit (300 s by default) and bundle, not the
     route's 800 s and its ffmpeg binary. The copy normally starts a second or two after the upload ends. This works
     on production and locally. Preview deployments sit behind Deployment Protection, so there the request also
     carries `x-vercel-protection-bypass` from `VERCEL_AUTOMATION_BYPASS_SECRET`, which Vercel sets once Protection
     Bypass for Automation is switched on for the project (free on every plan); without it a preview deployment
     makes no preview copies.
   - **Safety net:** `pg_cron` pokes `/api/audio/work` every minute through `pg_net` with the key, on production only,
     exactly as it pokes the email drain. It picks up retries and jobs whose first run died.
   Each run claims jobs one at a time until none are left or 180 s have passed, so the last job claimed still has
   its full 480 s of encoding (point 8) and time to store the copy inside the route's 800 s. **Off production only
   the first attempt starts by itself:** no cron runs there, so a retry, or a job still queued when a run's window
   closes, waits for the next poke. The row's Retry (point 9) pokes the route, and E2E calls the route itself, as
   the email tests do.
7. **The file made.** AAC-LC in MP4 at 192 kbit/s, for every upload, from one encoder. ffmpeg writes the edit list
   that hides the encoder's start-up samples, so the copy's timeline lines up with the original's; #455's alignment
   test (within 10 ms, #159) stays as the proof. The MP3 fallback and `preview_codec` are dropped.
8. **ffmpeg is given nothing to choose.** Fixed arguments; the input is our own signed URL; the demuxer is forced
   from the version's stored format (`-f wav`, `-f flac`, …) and the protocols are limited to `https,tls,tcp`, so an
   uploaded file that is really a playlist can't make ffmpeg fetch other addresses or read local files. Only where
   `R2_ENDPOINT` is set (local storage, which is plain http) is the list `http,tcp` instead; hosted environments
   never set it. A unit test feeds it a playlist posing as a WAV, with the hosted list, and expects a failed job.
   **A preview is at most 3 hours long** (RG, 2026-12-06): ffmpeg is told to stop 10 s past that, and only a copy
   longer than 3 hours means the version is too long; that copy is thrown away and the job gives up at once. That keeps
   the largest copy near 260 MB (3 hours at 192 kbit/s) on a 512 MB disk and, at the gate test's speed, the longest
   encode near 4 minutes. The process is killed at 480 s, which leaves the run 140 s to hash and store the copy.
   The length limit is a failure a retry can't fix, so `audio_fail_job` is called with `final` and the job gives up
   at once. The time limit and a full disk get one automatic retry first and are final the second time: two
   encodes can share one instance's disk and CPU (not measured), so a neighbour can cause either.
9. **What the engineer and the client see.** The original plays as soon as it is uploaded, as today. The row shows
   that a preview is being made, with no percentage and no "keep this tab open", then nothing; a job that gave up
   shows a Retry, which queues the job again and pokes the route; a version longer than 3 hours says it has no
   preview and why, with no Retry. Only a project set to Preview shows any of this (#847); on a full-quality project
   the preview is made silently, and choosing Preview starts again one that gave up. The page refreshes itself while a job is open (ADR 0022). On a Preview project, clients don't get a
   version until its copy exists (ADR 0025, unchanged). **This departs from #455's approved mockup B** (a percentage
   bar and the tab line); RG approved the new row states when he accepted this ADR (2026-12-05).
10. **Seeing what it does.** The job row is the monitor RG asked for: attempts, the last error, how long the job took
    and how big the input was. `docs/development.md` gets the queries (jobs that gave up, the slowest jobs, the
    queue's age).
11. **The gate test passed (2026-12-05).** On a preview deployment, with the default 1 vCPU and 2 GB, a static ffmpeg
    read a 461 MB WAV from R2 at 79 MB/s and made its preview in 37 s using 30 MB; a five-minute file took 7 s; the
    function's event loop stalled 8 ms at most while ffmpeg ran (numbers in the spike's write-up). If the worker
    later fails in a way the gate didn't cover, the runner becomes a container on Google Cloud Run (RG has an
    account; no fixed fee) and this ADR is amended. Points 3 to 10 don't change in that case.

## Alternatives considered
- **Stay in the browser (#455 as built):** $0 and nothing new to run. Needs the iPhone fix, an MP3 fallback for
  Firefox and Linux, and "keep this tab open"; the next browser difference shows up as a client without a version.
- **Google Cloud Run:** no fixed fee, free for about 18,000 uploads a month, 8 vCPU, 32 GiB and 60 minutes, and ffmpeg
  from a Linux package. But a second thing that deploys separately (so the job's contract can drift from the app's),
  an image build per change, previews that don't get a worker, and a second set of secrets and logs. The fallback.
- **Cloudflare Containers by R2:** next to the audio, but $5/month (Workers Paid) and a Worker, a queue and a
  container to deploy. A plain Worker can't run ffmpeg (128 MB, JavaScript and WebAssembly only).
- **Always-on workers** (Vercel Daemons about $8/month, Render, Railway, a VPS): billed for idle hours a studio that
  uploads a few times a day mostly has.
- **Running the encode in `finishUpload`'s own `after()`** (this ADR's first draft): no request to make, but the
  work would run in the page's function, so every page an upload can finish on would need a longer time limit and
  the ffmpeg binary in its bundle.
- **A trigger on `versions` that pokes the route through pg_net** (RG asked, 2026-12-05): it would cover every path
  that makes a version, but the database knows only production's address (previews, local and CI would get no start
  at once), and ADR 0014 forbids, with a test, any trigger from reaching pg_net, so that a user's save can't cause an
  outbound request. The job row's trigger and the per-minute cron already cover a missed poke.
- **Vercel Workflows or Queues instead of a table:** the job is one step that reruns from the start, the row has to
  show its state from our own database anyway, and they are Vercel-only services (PROJECT.md).
- **Moving the analysis too:** the same ffmpeg pass can do it at no extra cost, and it would fix #63, but the
  waveform would appear seconds after the upload instead of with it. RG chose to land the worker with one job first.

## Consequences
- One encoder: every client hears the same kind of file, whatever the engineer uploaded from. The engineer can close
  the tab once the original is up.
- A preview exists some seconds after the upload, not at the moment it ends.
- Something new can fail out of sight. The job table, the retries and the row's retry state are what make it visible.
- **Cost:** no new fixed fee on Vercel Pro. About $0.0003 per five-minute upload ($0.128 per CPU-hour and $0.0106 per
  GB-hour, read 2026-12-05), so about $0.03 a month per 100 uploads; one extra R2 read and write per upload, inside
  the free allowance. ADR 0021's and ADR 0025's "$0 compute" becomes this.
- **A ceiling per job, not on volume:** 4 GB, 2 vCPU, 800 s. Today's job is far under it. A much heavier job (#555)
  or larger files would be the reason to move the runner; the table and functions stay.
- **A version longer than 3 hours has no preview.** A compressed file near the upload limit is hours of audio
  (500 MB of 320 kbit/s MP3 is about 3.5 hours), and its copy would be hundreds of MB. On a Preview project clients
  don't get that version, as for any version without a copy (ADR 0025). Not measured; #455's tests cover a long
  compressed file under and over the limit.
- The function's bundle grows by the ffmpeg binary (76 MB in the gate test; the limit is 250 MB). The scratch disk is
  512 MB; the largest copy is about 260 MB (3 hours), and a WAV at the upload limit makes 39 MB.
- The binary's licence (GPL or LGPL, by build) covers the binary. We run it as a separate program and don't link it;
  which build, and that reading of its licence, are confirmed when the package is chosen.
- Each hosted environment stores one more key in Vault by hand, and production one more URL (as for email).
- #451 stays open as the tracking issue for what moves later (the AIFF copy, then the scan and #63).

## Changelog
| Date | Change | Why |
|---|---|---|
| 2026-12-05 | Created (Proposed). | Spike #556; RG chose server encodes inside the Vercel app, analysis later. |
| 2026-12-05 | Gate test result recorded (point 11): passed. | RG ran it on a preview deployment (throwaway PR #562). |
| 2026-12-05 | Accepted as drafted. | RG accepted it after the gate test passed, including the upload row states that depart from #455's mockup B (PR #558). |
| 2026-12-05 | Point 6: an upload pokes `/api/audio/work` instead of running the worker in the Server Action's `after()` (preview deployments need the protection bypass secret); runs claim for 180 s. Point 8: protocol list by environment, ffmpeg killed at 600 s, a time-limit failure is final. The long lossy file added to Consequences. ADRs 0003, 0021 and 0025 marked as amended. | Claude review of PR #558 (1 medium, 3 low); RG chose the poke from the app over a pg_net trigger (Alternatives). |
| 2026-12-05 | Point 6: the poke's address comes from `siteUrl()` (environment only: the production domain, `VERCEL_URL` on a preview, localhost in development); the key is never sent to an address taken from the request. | Second Claude review of PR #558 (medium): a request-derived address would hand the worker key to a host the caller names. |
| 2026-12-06 | A preview is at most 3 hours long (longer versions get none, a final failure); ffmpeg killed at 480 s, not 600 s; a full disk is final too; the largest copy corrected from 39 MB to about 260 MB. Off production only the first attempt starts by itself: the row's Retry pokes the route and E2E calls it. | Second Claude review of PR #558 (2 low); RG chose the 3-hour limit over leaving the cutoff to the disk and the clock. |
| 2026-12-06 | ffmpeg stops 10 s past 3 hours and only a longer copy is too long (a version of exactly 3 hours gets its preview); the time limit and a full disk are final on the second attempt, not the first. | Third Claude review of PR #558 (2 low): two encodes can share one instance's disk and CPU. RG said yes. |
| 2026-12-08 | The worker also deletes files from R2 (storage ledger rows: `audio_claim_storage`, `audio_storage_gone`); `audio_work_tick` pokes when a ledger row is due; a delete action pokes the route. | ADR 0027, built in #573. |
| 2026-12-21 | Point 9: the row's preview states show only on a project set to Preview; choosing Preview restarts a preview that gave up. | #847: "Making a 192 kbps preview for clients…" on a full-quality project read as if clients would hear it. RG chose to fix it now. |
