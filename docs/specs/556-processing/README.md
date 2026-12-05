# Browser or server for upload processing (spike #556)

RG, 2026-12-05: we keep adding work to the engineer's browser, we can't see or control how fast it runs there, and
uploads are already slower than they could be. #455 (the preview copy, a second encode at upload) is paused on this.
Measured 2026-12-05. No app code was changed.

**Status: draft.** The cloud numbers, the prices and RG's Mac are in. His iPhone is not (see
[What isn't measured](#what-isnt-measured)); question 3 below could move when it is.

## The questions, and what I recommend

**1. Where should the encodes run (the #455 preview copy, the AIFF's FLAC copy)? On a server.**
They are the slowest steps (the AIFF copy holds an upload back 5 s even on RG's 14-core Mac; the AAC encode is only
1 s there, so for the preview speed on a good desktop is not the argument), they are the part that differs by browser (no AAC encoder in Firefox or on desktop Linux), and
they are the reason for "keep this tab open". On a server one ffmpeg makes the same file for every upload, the upload
starts at once, and the engineer can leave. Preview copy first (#455 resumes on this), the AIFF copy second.

**2. Where should the server job run? In the Vercel app we already have, as a second worker beside the email one.**
The app already has this shape: `pg_cron` pokes `/api/email/drain` with a worker key, the route answers and does the
work in `after()`, and it writes through key-checked database functions (ADR 0014). An audio worker is the same thing
with ffmpeg in it. **No new fixed fee** if the team is on Vercel Pro (the $20/month already in ADR 0002; RG to
confirm); usage is about **$0.0003 per five-minute upload**, so about $0.03 a month for a studio uploading 100
versions, and it draws on Pro's included usage credit first. The alternatives all add a host and a deploy pipeline
(prices [below](#what-a-server-costs)). It needs one gate test first, because I could not run it from here:
ffmpeg inside a Vercel function, reading a 500 MB WAV from R2, within time and memory (see
[What isn't measured](#what-isnt-measured)).

**3. Should the hash and the waveform scan move too? Not now. Move them off the main thread instead.**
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

## If RG agrees
1. **Gate (half a day):** a throwaway route on a preview deployment that runs ffmpeg on a 500 MB WAV and a 5-minute
   file in R2, and reports time and memory. Stop and re-price a container if it fails.
2. **ADR 0026 (new):** the upload worker: where it runs, the job table, how it's triggered and retried, how it
   writes, what the row shows meanwhile. Amends ADR 0003 (a server now reads audio from R2, never through a request),
   ADR 0021 and ADR 0025. I'll draft it once the direction is picked.
3. **#455 resumes** with the server making the copy. Its migration, columns and row states carry over; the browser
   encoder, the MP4 writer and the MP3 fallback are dropped.
4. **A small story:** hash and PCM scan in a Worker.
5. **Later, each its own story:** the AIFF copy on the server; then the scan (#63).

#451 stays the tracking issue for the worker; its open questions are answered by ADR 0026.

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
- **Phones:** not measured here. Spike #156 measured the AIFF copy at 3.7 MB/s on RG's iPhone, which is about 23 s for
  this file before the upload starts.

### On RG's devices
**Mac** (14 cores, 32 GB, Chrome 156 engine inside the Claude desktop app), 2026-12-05, one file of each kind:

| Step | 53.5 MB WAV | 99.9 MB AIFF | Worst freeze |
|---|---|---|---|
| Hash, our JS hasher, main thread | 0.27 s (198 MB/s) | 0.52 s (192 MB/s) | 12 ms |
| Scan | 0.36 s | 0.96 s | 21 ms |
| AIFF only: FLAC copy in a Worker | | **5.33 s** (67.4 MB out) | 1 ms |
| As the app runs them: upload can start after | 0.57 s | **5.42 s** | 25 ms |
| Everything done | 0.62 s | 5.42 s | |
| #455 preview: decode | 0.07 s | 0.37 s (from the FLAC copy) | 8 ms |
| #455 preview: AAC encode in a Worker | 1.02 s (4.6 MB out) | 0.90 s (4.1 MB out) | |

- **On a machine like this the hash, the scan and even the AAC encode are close to nothing**, and a server would not
  make a WAV upload feel faster: whatever is slow there is the network.
- **The AIFF's FLAC copy is the exception, even here:** 5.3 s before the upload can start. The encoder is
  single-threaded WebAssembly, so more cores don't help, and a phone is several times slower (3.7 MB/s on RG's iPhone
  in spike #156, about 27 s for this file). It is the one step where moving to a server changes what the engineer
  waits for, because the upload would start at once.
- A first attempt at the AIFF showed 17.85 s in "file info". That was the Mac fetching the file from a network drive,
  not our reader; the bench now times the first read of a file on its own line.

So the Mac doesn't weaken the reasons for question 1 (browsers that can't encode AAC, "keep this tab open", one
encoder for every upload, slower machines, the AIFF wait), but it removes "the hash and scan are slow on the
engineer's desktop" from the list, which is question 3's point.

**iPhone:** not run yet.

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
| Cloudflare Containers, beside R2 | **$5/month** (Workers Paid plan) | $0 for roughly the first 3,400 a month (375 vCPU-minutes included), then about $0.0002 | $5.00 | a Worker, a queue, a container image, a second deploy |
| Fly.io Machine started per job | $0, plus about $0.15/month for the stopped machine's disk | about $0.00005 (1 GB shared CPU, $0.0000022 per second) | $0.16 | a second host and deploy, something to start it |
| A small always-on host | about $5/month (ADR 0021's estimate, not re-priced) | $0 | $5.00 | a server to patch and watch |

- **R2:** reading the original from R2 costs nothing in egress. Each job adds one read and one or two writes, inside
  the free operations allowance at this scale. Storage for the copies is already priced in ADR 0021 and ADR 0025.
- **Per studio (for #143):** even 1,000 five-minute uploads a month is about $0.30 on the Vercel route. Compute for
  processing is not a number the subscription price has to be built around.
- **Not Vercel-only:** it is a Node route that runs ffmpeg. It would run the same on any Node host, so PROJECT.md's
  portability rule holds.
- Supabase Edge Functions are not on the list: they can't run a native ffmpeg.

## What isn't measured
- **RG's iPhone.** The cloud browser's CPU throttle doesn't reach Workers, so the phone numbers have to come from a
  real one. The [bench page](https://claude.ai/artifact/KcudLhDyWxLh5FwvDXPwYL) runs the same steps on files you
  pick; nothing is uploaded. Results go in "On RG's devices" above when he has run it there, with an AIFF.
- **ffmpeg in a Vercel function.** Not run: this spike changes no app code and has no deployment. Vercel's documented
  limits fit (800 s, 4 GB, a 250 MB bundle, which a static ffmpeg build should fit well inside; its size wasn't checked), and the job used 66 MB here, but
  whether a static ffmpeg binary runs there and how fast it reads 500 MB from R2 is what the gate test is for.
- **Real music.** One synthetic file (noise and a tone). Timings depend on length, bit depth and rate, not on the
  music, except FLAC's file size.
- **Vercel's CPUs against this container's.** The per-upload price assumes similar speed; twice as slow is still
  under a tenth of a cent.

## The bench
[bench/](bench/) holds the page's sources: `bench.ts` (the steps), two small Workers, `page.html`, and `build.mjs`,
which bundles them with the app's `src/lib` into one HTML file. It needs #455's `preview-copy*.ts` files in the lib
folder it's pointed at (branch `s12/455-preview-copy`) and esbuild, which is not a repo dependency.
