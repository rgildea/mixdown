# Browser or server for upload processing (spike #556)

RG, 2026-12-05: we keep adding work to the engineer's browser, we can't see or control how fast it runs there, and
uploads are already slower than they could be. #455 (the preview copy, a second encode at upload) is paused on this.
Measured 2026-12-05. No app code was changed.

**Status: decided, and the gate test passed (below).** RG chose on 2026-12-05: the encodes move to a server (the #455 preview
copy first, the AIFF copy later), inside the Vercel app; the waveform and loudness analysis stays in the browser for
now. [ADR 0026](../../adr/0026-audio-worker-in-the-app.md) (Accepted 2026-12-05) has the design. The sections below are the
spike as it was argued, with RG's picks marked.

**The short version.** RG's worry was two things: the browser's work makes uploads slow, and we can't see or control
it. The measurements don't support the first. On RG's Mac and on his iPhone the browser's work is about 0.6 s for a
WAV and 5 to 6 s for an AIFF, with no freeze over 44 ms; an upload takes far longer than that. They do support the
second: the #455 preview that takes 0.9 s on the Mac fails on the iPhone (a bug in one step on Apple's engine,
found only by running it there), Firefox and desktop Linux can't encode AAC at all, and a slowed main thread stutters. So the recommendation below rests on sameness and reliability,
not on speed, and "stay in the browser" is a real option whose cost is chasing encoder differences per browser.

## The questions, and what I recommend

**1. Where should the encodes run (the #455 preview copy, the AIFF's FLAC copy)? On a server.**
*RG picked this on 2026-12-05.*
Not because they are slow: the AAC encode is 1 s on RG's Mac, and the FLAC copy about 5 s on both his Mac and his
iPhone. Because they are the part that differs by browser. Firefox and desktop Linux have no AAC encoder, so #455
needs a second encoder (WASM MP3) and clients get a different file depending on where the engineer uploaded; on RG's
iPhone the preview failed in the step that measures the encoder's delay (Apple's decoder rejects the test burst;
probably fixable, not yet fixed). They are also the reason for "keep this tab open",
and the AIFF copy is the one step that holds an upload back before it starts. On a server one ffmpeg makes the same
file for every upload, the upload starts at once, and the engineer can leave. Preview copy first (#455 resumes on
this), the AIFF copy second.

**The other option, staying in the browser,** costs $0 and nothing new to run. It means #455 as built plus: find and
fix the iPhone failure (below), ship and maintain the MP3 fallback, keep "keep this tab open", and accept that the next
browser difference shows up as a client not getting a version. Speed is not an argument against it.

**2. Where should the server job run? In the Vercel app we already have, as a second worker beside the email one.**
*RG picked this on 2026-12-05, over Cloud Run, Cloudflare and staying in the browser (compared further down).*
The app already has this shape: `pg_cron` pokes `/api/email/drain` with a worker key, the route answers and does the
work in `after()`, and it writes through key-checked database functions (ADR 0014). An audio worker is the same thing
with ffmpeg in it. **No new fixed fee**: the team is on Vercel Pro (the $20/month already in ADR 0002; RG confirmed
on 2026-12-05); usage is about **$0.0003 per five-minute upload**, so about $0.03 a month for a studio uploading 100
versions, and it draws on Pro's included usage credit first. The alternatives all add a host and a deploy pipeline
(prices [below](#what-a-server-costs)). It needs one gate test first, because I could not run it from here:
ffmpeg inside a Vercel function, reading a 500 MB WAV from R2, within time and memory (see
[What isn't measured](#what-isnt-measured)).

**3. Should the hash and the waveform scan move too? Not now. Move them off the main thread instead.**
*RG picked this on 2026-12-05: encodes now, analysis later.*
The SHA-256 has to be known before the upload starts, because storage checks the file against it (ADR 0003 as amended
on 2026-12-05), so it stays in the browser whatever else moves. The scan is fast on a desktop (1.5 s for a
five-minute WAV), and moving it means the waveform appears some seconds after the upload instead of with it. But both
run on the page's main thread today and get in each other's way: with the main thread slowed six times, the upload
waited 10 s to start and the page froze for up to half a second at a time, while the same hash in a Worker took
0.8 s. One small story (hash and PCM scan in a Worker) removes most of that. Revisit the scan once the server worker
has run reliably for a sprint: it would fix #63 (no waveform for long MP3s) and stop the database trusting numbers the
browser sent.

**4. Do we replace our own analysis code with open source once there is a server? For decoding and encoding, yes; for
the numbers, piece by piece.** (RG asked on 2026-12-05, pointing at sounddiff's dependencies.) ffmpeg replaces the
WASM FLAC encoder and the MP4 writer #455 would add, and reads every format. Its `ebur128` and `drmeter` filters give
the standard loudness numbers, which engineers can check against tools they trust. Our own loudness code is plain
TypeScript with no browser APIs, already unit-tested in Node, so it runs on a server unchanged: no rewrite is forced.
Keep it for the two things nothing off the shelf does (the 2,000 loudness slices behind the waveform bars, and the
live meter, which runs during playback), and test ours against ffmpeg's before swapping anything. sounddiff itself
(MIT, alpha) is something to try in #555's spike, not a product dependency.

**5. What do we give up?**
- The waveform-style "everything is ready the moment the upload ends" for the copies: a preview exists some seconds
  after the upload, not before it. On a Preview project the client gets that version when the job is done.
- A new thing that can fail out of sight. It needs a job table, retries and a visible state on the row ("Making the
  preview…", "Couldn't make the preview · Try again"). #455's mockup B already has the first.
- ADR 0010's and ADR 0021's "$0 compute" line. It becomes "a few cents per studio per month".
- #555 (what changed between versions) may assume a server once this exists; its spike says which method it uses.
- #554 (audio encrypted in the browser) would have been ruled out. RG dropped that idea on 2026-12-05, so nothing is
  lost there.

## What happens next
1. **Gate test: passed on 2026-12-05** ([numbers below](#the-gate-test-ffmpeg-in-a-vercel-function)). ffmpeg runs in
   a Vercel function and encodes a file at the upload limit in 37 s. The throwaway route (PR #562) was never merged.
2. **ADR 0026: accepted by RG on 2026-12-05** (in this PR): the worker route, the job table, how a job starts and
   retries, how the worker writes, what the row shows.
3. **#455 resumes** with the worker making the copy: its migration, columns and playback rules carry over; the
   browser encoder, the MP4 writer and the MP3 fallback are dropped. Its row states change (no percentage, no "keep
   this tab open"), which departs from approved mockup B; RG approved that with the ADR.
4. **A small story, filed as `later` (#561):** the hash and the PCM scan in a Web Worker (question 3).
5. **#451 stays open** as the tracking issue for what moves later, each its own story: the AIFF copy, then the scan
   (#63).

## What an upload does in the browser today

| Step | Where | Blocks the upload from starting? |
|---|---|---|
| SHA-256 of the file (#170), our own JS hasher | main thread | yes: the upload URL is signed with it |
| Waveform peaks, loudness slices, LUFS-I, peaks, LRA, DR (ADR 0010, #190) | main thread | no, runs beside the upload |
| File info from the header (#505), tags (#253) | main thread | no (a few small reads) |
| AIFF only: FLAC copy, its MD5 and SHA-256, a decode check (ADR 0021) | Worker | yes: both files upload together |
| #455 would add: decode, then AAC encode | decode by the browser, encode in a Worker | no (mockup B: after the original) |

## What it costs, measured

One synthetic five-minute stereo file at 24-bit/48 kHz (86 MB as WAV and AIFF, 32 MB FLAC, 12 MB MP3 at 320 kbit/s),
in headless Chromium 158 on a cloud container (4 cores, Xeon 2.3 GHz), running the app's own modules through the
[bench page](bench/). "Slowed" is Chrome's CPU throttle, which slows the page's main thread only, not Workers.

| | Normal | Main thread 4x slower | 6x slower |
|---|---|---|---|
| **WAV** hash alone | 0.8 s | 3.0 s | 4.3 s |
| WAV scan alone | 1.5 s | 5.7 s | 8.7 s |
| WAV, as the app runs them (together): upload can start after | 1.9 s | 6.6 s | 9.9 s |
| WAV: everything done | 2.2 s | 8.6 s | 12.8 s |
| **AIFF** FLAC copy (Worker) | 4.9 s | 5.2 s | 5.2 s |
| AIFF: upload can start after | 5.0 s | 6.8 s | 9.8 s |
| **FLAC** scan (browser decodes it first) | 2.1 s | 5.7 s | 7.3 s |
| **MP3** scan | 2.2 s | 5.4 s | 7.5 s |
| Worst single freeze of the page while it all runs | 0.07 to 0.10 s | 0.3 to 0.5 s | 0.5 to 0.8 s |
| #455's decode step: worst freeze | 0.1 to 0.2 s | 0.5 to 0.6 s | 0.8 to 1.1 s |
| The same hash in a Worker | 0.8 s | 0.8 s | 0.8 s |
| The same hash with the browser's built-in SHA-256 (needs the whole file in memory) | 0.2 s | 0.7 s | 1.0 s |

For scale: uploading 86 MB takes about 35 s at 20 Mbit/s and 70 s at 10 Mbit/s.

What this says:
- **On a desktop-class machine the processing is a small share of an upload** (2 s of 35 or more) for WAV, FLAC and
  MP3. The AIFF copy is the exception: 5 s before the upload even starts.
- **The hash and the scan share one thread.** Alone, the WAV hash takes 0.8 s; beside the scan the upload waits 1.9 s
  for it, and under a slow main thread 10 s. In a Worker it doesn't care what the page is doing.
- **A slow main thread makes the page stutter**, with freezes of half a second, which is the "we can't see the user's
  CPU" worry made concrete. The cause is that the work is on the main thread, not only that it's in the browser.
- **Phones:** see RG's iPhone below. It is as fast as his Mac, not the slow case spike #156's 3.7 MB/s suggested.

### On RG's devices
2026-12-05. **Mac:** 14 cores, 32 GB, Chrome 156 engine inside the Claude desktop app. **iPhone:** iOS 27.2, Chrome
(which runs on Apple's WebKit engine there) and then Safari. The AIFF is the same 99.9 MB file everywhere.

| Step | Mac, 53.5 MB WAV | Mac, AIFF | iPhone Chrome, AIFF | iPhone Safari, AIFF |
|---|---|---|---|---|
| Hash, our JS hasher, main thread | 0.27 s (198 MB/s) | 0.52 s (192 MB/s) | 0.61 s (164 MB/s) | 0.61 s |
| Scan | 0.36 s | 0.96 s | 1.07 s | 0.97 s |
| AIFF only: FLAC copy in a Worker (67.4 MB out) | | **5.33 s** | **5.40 s** | **5.89 s** |
| As the app runs them: upload can start after | 0.57 s | **5.42 s** | **6.42 s** | **6.94 s** |
| Everything done | 0.62 s | 5.42 s | 6.42 s | 6.94 s |
| Worst freeze of the page | 24 ms | 25 ms | 31 ms | 44 ms |
| #455 preview: decode | 0.07 s | 0.37 s (from the FLAC copy) | 1.00 s | 1.02 s |
| #455 preview: AAC encode in a Worker | 1.02 s (4.6 MB out) | 0.90 s (4.1 MB out) | **failed** | **failed** |

- **The browser's work is small on both devices.** Hash, scan and (on the Mac) the AAC encode are each about a second
  or less. A server would not make a WAV upload feel faster: whatever is slow there is the network.
- **The phone is not the weak case I expected.** Spike #156 measured the FLAC copy at 3.7 MB/s on RG's iPhone; here it
  runs at about 18 MB/s, the same as the Mac. I had predicted "several times slower" and was wrong.
- **The AIFF's FLAC copy is the one real wait:** 5.3 to 5.4 s before the upload can start, on either device. The
  encoder is single-threaded WebAssembly, so more cores don't help.
- **The #455 preview failed on the iPhone, in both browsers, and it's our code path, not the phone.** Safari reports
  AAC encoding as supported (constant and variable bit rate). The error is `EncodingError: InternalAudioDecoderCocoa
  decoding failed`, 0.02 s in: the step where #455 encodes a short test burst and decodes it back to measure the
  encoder's delay (`aacPriming` in `preview-copy.worker.ts`). Apple's decoder rejects what it's handed there. Probably
  fixable (how the encoder's config reaches the decoder, or measuring the delay another way); not fixed or proven
  here. #455 had never been run on an iPhone.
- A first attempt at the AIFF on the Mac showed 17.85 s in "file info". That was the Mac fetching the file from a
  network drive, not our reader; the bench now times the first read of a file on its own line.

### The same work on a server
ffmpeg 6.1, pinned to one core of the same container, reading the same files from disk:

| | Time | Memory |
|---|---|---|
| Loudness, short-term, LRA, true peak (`ebur128`) and DR (`drmeter`) | 1.8 s | |
| AAC preview at 192 kbit/s | 4.0 to 4.3 s | |
| Stats, AAC preview and FLAC copy in one pass | 6.4 to 6.8 s | 66 MB |
| SHA-256 of 86 MB (`sha256sum`) | 0.06 s | |

The source format made no difference (WAV, AIFF, FLAC or MP3 in). A 500 MB WAV scales to about 40 s on one core.
This used ffmpeg's built-in AAC encoder; picking the encoder (and checking the copy lines up with the original, #159)
belongs to #455.

## What a server costs

Prices read on 2026-12-05 from each provider's own pricing page. "Per upload" is the one-pass job above (about 6.5
CPU-seconds, 2 GB held for about 15 s) for a five-minute file.

| Where | New fixed fee | Per upload | 100 uploads a month | What else it adds |
|---|---|---|---|---|
| **A function in the Vercel app** (Pro: up to 2 vCPU, 4 GB, 800 s) | **$0** on top of Pro's $20/month | about $0.0003 ($0.128 per CPU-hour, $0.0106 per GB-hour, Washington region) | $0.03 | nothing: same repo, same deploy, same preview per PR |
| Cloudflare Containers, beside R2 | **$5/month** (Workers Paid plan) | $0 inside the plan's allowance: about 600 a month on the 1 GiB size, about 100 on the 6 GiB size (memory is billed while the container is awake, 25 GiB-hours included), then $0.0004 to $0.002 | $5.00 | a Worker, a queue, a container image, a second deploy |
| Fly.io Machine started per job | $0, plus about $0.15/month for the stopped machine's disk | about $0.00005 (1 GB shared CPU, $0.0000022 per second) | $0.16 | a second host and deploy, something to start it |
| A small always-on host | about $5/month (ADR 0021's estimate, not re-priced) | $0 | $5.00 | a server to patch and watch |

- **The Cloudflare allowance** assumes each upload wakes the container on its own and it stops two minutes after
  the job (the timeout in Cloudflare's own example). Uploads that arrive together share one awake container and cost less.
- **R2:** reading the original from R2 costs nothing in egress. Each job adds one read and one or two writes, inside
  the free operations allowance at this scale. Storage for the copies is already priced in ADR 0021 and ADR 0025.
- **Per studio (for #143):** even 1,000 five-minute uploads a month is about $0.30 on the Vercel route. Compute for
  processing is not a number the subscription price has to be built around.
- **Not Vercel-only:** it is a Node route that runs ffmpeg. It would run the same on any Node host, so PROJECT.md's
  portability rule holds.
- Supabase Edge Functions are not on the list: they can't run a native ffmpeg.

## Vercel or Cloudflare, side by side

RG asked for this on 2026-12-05. Limits and prices read that day from each provider's docs. "Cloudflare Workers" here
has to mean **Cloudflare Containers behind a Worker**: a Worker on its own runs JavaScript and WebAssembly only, in
128 MB of memory, so it can't run ffmpeg on a 500 MB file.

| | A function in the Vercel app | Cloudflare (Worker + queue + container) |
|---|---|---|
| New fixed fee | $0 on top of Pro's $20/month (RG confirmed the team is on Pro) | **$5/month** (Workers Paid), every month, used or not |
| Per five-minute upload | about $0.0003 | $0 inside the allowance (see the table above), then $0.0004 to $0.002 |
| Room for the job | 2 vCPU, 4 GB, 800 s (1,800 s in beta); 250 MB bundle | up to 4 vCPU, 12 GiB, 20 GB disk; no time limit |
| Distance to the audio | reads R2 over the internet from Washington at about 80 MB/s (the gate test) | in Cloudflare's network; R2 is a binding, no keys |
| How a job starts | `pg_cron` pokes a route with the worker key, as the email worker does (ADR 0014) | R2 tells a queue when an object lands; a Worker hands it to the container |
| How it writes the result | the key-checked database functions, the pattern we have | the same functions, called from Cloudflare: the worker key lives in a second place |
| Deploy | none new: same repo, same build, same `git push` | `wrangler`, a Dockerfile, an image build in CI (Actions minutes), a second set of secrets and logs |
| A pull request's preview | each preview deployment carries the worker, started by the upload itself (the once-a-minute poke is production only, as for email) | one worker for everything; previews share it, skip previews, or need their own setup |
| Running it locally | the route runs in `next dev` with a local ffmpeg | a container plus a Worker emulator beside the local stack |
| Shares a machine with page requests | maybe: Vercel can put several requests on one instance; in the gate test the function's event loop stalled 8 ms at most while ffmpeg ran | no: its own container |
| What ties us to the provider | nothing: a Node route that starts ffmpeg | the Worker, queue and Durable Object glue; the container image itself runs anywhere |
| Maturity for this use | ffmpeg in a function is common, but not tried by us | Containers launched in 2025; cold start 1 to 3 s by their docs; not tried by us |

**What it comes to.** Cloudflare is the better home for heavy audio work: more room, no time limit, next to the
files, and nothing shared with the web app. Vercel is the cheaper and smaller change: no new bill, no new deploy,
and it reuses a pattern that already runs in production. At today's job (seven CPU-seconds, 66 MB) the extra room
buys nothing yet.

**What would change the answer:** the gate test failing (the binary doesn't run, reading 500 MB from R2 is slow, or
an encode slows page requests); files or jobs that outgrow 4 GB or 800 s (multi-gigabyte sessions, or a heavy #555
comparison); or wanting jobs to start from the upload itself with no app involved.

**What makes a later move cheap:** the job table, its states and the key-checked database functions are the same in
both. Only "who runs ffmpeg" moves. ADR 0026 should say so, so starting on Vercel doesn't close the Cloudflare door.

### Workflows, Schedules and Daemons in the Vercel dashboard

RG asked about these (2026-12-05); read from Vercel's docs the same day. A Vercel **function** has no entry there
because it isn't created in the dashboard: every route file in the repo (`app/api/email/drain/route.ts`) becomes one
at build. The three in the sidebar are separate products:

| | What it is | For this job |
|---|---|---|
| **Daemons** (public beta) | an always-on container built from a Dockerfile in the repo; 1 to 8 GiB, up to 4 vCPU; pulls work in a loop | Vercel's own answer to the Cloudflare container: ffmpeg from a package, no 800 s limit, same repo and env vars. But memory is billed for every hour it runs (about **$8/month** for the smallest, 1 GiB, at the $0.0106 per GB-hour read above, if Daemons use that rate; their page only says "see Pricing"), production only in the beta (no PR previews), and `vercel dev` doesn't run it. The fallback to try before leaving Vercel if the function fails the gate. |
| **Schedules** (beta) | runs a route on a timer; replaces Vercel's Cron Jobs | not needed: runs land within a 1 to 15 minute window, and `pg_cron` already pokes our worker route every minute. |
| **Workflows** | multi-step jobs that survive crashes, with retries; state kept by Vercel; billed by events and data stored | more than a one-step job needs. The row has to show the job's state from our own database anyway, and rules live in Postgres (ADR 0023). Worth a look if a job grows several steps (#555). Not priced here. |

All three are Vercel services, which PROJECT.md's "no Vercel-only services" rule steers away from (the Workflow SDK
is open source and can run on Postgres elsewhere; Daemons are a plain Docker image). The recommendation stays a plain
route plus a job table in Postgres. Vercel can also run a function from a container image that scales to zero; that
is a second fallback for the gate if a static ffmpeg binary won't fit in the Next route. Not tried.

### Other places to run it

RG asked what else is out there (2026-12-05), Fly's Sprites included. Prices and limits read that day from each
provider's own pages. Every one of these runs ffmpeg in a normal Linux container, so none is short of capability for a
seven-second job; they differ in the fixed fee, whether they stop when idle, and how much new plumbing they add. All
of them except the Vercel rows mean a second account, a container image, a second deploy and a second set of secrets
and logs. "Per upload" uses the same job as above.

**Pay per job, stops when idle**

| Where | New fixed fee | Per upload | Room | Note |
|---|---|---|---|---|
| A function in the Vercel app | $0 | about $0.0003 | 2 vCPU, 4 GB, 800 s | nothing new to run |
| **Google Cloud Run** | $0 | $0 for about the first 18,000 a month (180,000 vCPU-seconds free every month), then about $0.0003 | 8 vCPU, 32 GiB, 60 minutes a request | started by an HTTPS call, so `pg_cron` can poke it exactly as it pokes the email worker |
| AWS Lambda | $0 | $0 for about the first 13,000 a month (400,000 GB-seconds free), then about $0.0005 | 10 GB; 15 minutes (the time limit is from memory, not re-read) | what Vercel's functions run on, bought direct: more room, an AWS account to manage |
| Fly.io Machine, started per job | about $0.15/month (the stopped machine's disk) | about $0.00005 | sized as needed | priced in the first table |
| Fly.io Sprite | $0 inside the free plan's $5 of usage a month | well under a tenth of a cent | a persistent Linux computer with a 100 GB disk | made for AI agents: set up by hand and kept on its own disk, not built from a file in the repo. It would work, but Fly's Machines are their product for this job |
| Modal | $0 inside $30 of free credit a month | about $0.0001 | sized as needed | jobs are defined in Python; our repo is TypeScript |
| Cloudflare Containers | **$5/month** | inside the plan (see above) | 4 vCPU, 12 GiB | the only one next to R2 |

**Always on, billed whether or not anyone uploads**

| Where | Monthly | Note |
|---|---|---|
| Vercel Daemon (beta) | about $8 for 1 GiB | same repo and deploy; production only |
| Render background worker | $7 (0.5 CPU, 512 MB) or $25 (1 CPU, 2 GB) | no free tier for workers |
| Railway | $5 plan, which includes $5 of usage; memory is about $10 per GB-month | always on from the Hobby plan up |
| A small VPS | about $5 (ADR 0021's estimate, not re-priced) | a server to patch |

**What it comes to.** An always-on worker is the wrong shape for a studio that uploads a few times a day: it bills
for the idle hours. Among the pay-per-job hosts, Cloud Run is the strongest outside option: no fixed fee, a free
allowance far above our volume, eight times the memory and four times the time of a Vercel function, and it is called
the same way our email worker is. So the order is: the Vercel function first (nothing new to run); if the gate test
fails, **Cloud Run**; Cloudflare only if being next to R2 turns out to matter, which the gate test's read speed will
show.

## The gate test: ffmpeg in a Vercel function

Run by RG on 2026-12-05 on a preview deployment (Washington, the default 1 vCPU and 2 GB, a 512 MB scratch disk,
Node 26). A throwaway route (PR #562, never merged) made a 24-bit 48 kHz stereo WAV, stored it in R2, and had a
static ffmpeg 7.0.2 (`ffmpeg-static` 5.3.0, a 76 MB binary, inside the 250 MB bundle limit) read it back from R2
through a signed URL, one thread, one job at a time.

| | Five minutes (82 MB) | 28 minutes (461 MB, the most the scratch disk could make) |
|---|---|---|
| Read the file from R2, no encode | 0.9 s (89 MB/s) | 5.9 s (79 MB/s) |
| **The preview job** (AAC-LC 192 kbit/s in MP4) | **7.0 s**, 6.4 CPU-seconds, 41 MB | **37.1 s**, 36.3 CPU-seconds, 30 MB |
| The same with the loudness and DR filters | 9.2 s, 8.7 CPU-seconds, 31 MB | 48.3 s, 47.5 CPU-seconds, 35 MB |
| Preview file made | 6.9 MB | 38.8 MB |
| Longest stall of the function's event loop meanwhile | 8 ms | 4 ms |
| Writing the test file to R2 from the function | 44 MB/s | 70 MB/s |

- **It passes.** A file at the upload limit takes under 5% of the 800 s limit and under 2% of the memory, on the
  smallest function size. The worker never needs the scratch disk for the input, only for the copy it makes (39 MB
  at most).
- **Cost, from these numbers:** about $0.0003 for a five-minute upload and about $0.0015 for the largest.
- **Not tested:** compressed inputs and concurrent jobs (see below).

## What isn't measured
- **Whether the iPhone failure in #455 is fixable**, and how long the AAC encode takes there once it is.
- **Machines weaker than RG's.** A 14-core Mac and a recent iPhone are the good case. The slowed-main-thread rows
  above are the only evidence for an old laptop or a budget Android phone, and they don't slow Workers. The
  [bench page](https://claude.ai/artifact/KcudLhDyWxLh5FwvDXPwYL) runs on any device if one turns up.
- **Compressed inputs on Vercel.** The gate read WAV. M4A, MP3, FLAC and AIFF read from R2 over HTTPS (an M4A with
  its index at the end needs ffmpeg to seek) ran here locally but not on Vercel. For #455's tests.
- **Several jobs on one instance at once.** The gate ran one at a time. ADR 0026 caps it at two.
- **Real music.** One synthetic file (noise and a tone). Timings depend on length, bit depth and rate, not on the
  music, except FLAC's file size.
- (Measured since: Vercel's CPU did the preview job in 6.4 CPU-seconds, the same as this container's 6.5.)

## The bench
[bench/](bench/) holds the page's sources: `bench.ts` (the steps), two small Workers, `page.html`, and `build.mjs`,
which bundles them with the app's `src/lib` into one HTML file. It needs #455's `preview-copy*.ts` files in the lib
folder it's pointed at (branch `s12/455-preview-copy`) and esbuild, which is not a repo dependency. The published page
was built from a copy of #455's `preview-copy.worker.ts` with a few bench-only lines added, so a failed encode also
reports the error's text and what `AudioEncoder.isConfigSupported` says; without them the page still runs and shows
only "failed: error".
