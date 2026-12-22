# CI timings spike (#441)

Where a full CI run spends its time, measured from GitHub's own run data (no extra runs), and what that means for the
Leaner CI stories (epic #449). Measured 2026-12-04. Nothing in CI was changed by this spike.

## Sources
- **Step times:** the jobs API for every CI run from Nov 28 to Dec 4 (505 jobs; 180 green full runs, 42 of them since
  Dec 3, after the 17-minute Chromium installs were fixed by #440).
- **Per-test times:** the Playwright HTML reports of the three newest failed runs, the only runs that kept one when this was measured
  (artifacts of runs 47257395819, 47191695177 and 47090282443, Dec 3 and 4; about 200 passing tests each). Read with
  [scripts/report-timings.py](scripts/report-timings.py).
- **Not measured: the serial tests.** In all three reports a chromium test had failed, so the `serial` project (which
  depends on it) was skipped. Its time is still an estimate (below).

## A full run today (green runs since Dec 3, medians)

| Step | Time | Share |
|---|---|---|
| E2E | 258 s (p90 307 s) | 60% |
| Start local stack | 64 s | 15% |
| Lint, typecheck, unit tests | 32 s | 8% |
| Checkout, Node, `npm ci` | 17 s | 4% |
| Build | 16 s | 4% |
| Install Chromium | 11 s (max 697 s, one run since #440) | 3% |
| pgTAP | 5 s | 1% |
| **Job** | **7.1 min** (p90 8.6 min) | |

Everything before E2E runs one after another, so the stack's 64 s is the second-biggest target (#442 runs it
alongside check and build). Runs that skip everything (docs only, or files a green run already tested: 205 of 505) take about 10 s.

## Inside E2E (3 reports)

**1. The workers finish unevenly: 20 to 30 s lost.** The chromium project takes 215 to 244 s, but its tests add up to
575 to 645 worker-seconds, which three evenly loaded workers would finish in 194 to 214 s. Files are handed out in
alphabetical order and each file stays on one worker (`fullyParallel: false`), so the second-biggest file,
`versions.spec.ts` (48 s), starts last (at 166 to 184 s) and runs alone for the final 15 to 25 s, with
`waveform.spec.ts` (31 s) just before it.

Biggest files (worker-seconds, median of 3): `drop-on-project` 55, `versions` 49, `comments` 38, `waveform` 31,
`client-share` 25, `comment-views` 25, `project-page` 24, `review` 22, `upload-aiff` 20, `loudness-match` 20.
Slowest tests: `comment-views` "Open: the client sees every open comment…" 16 s, `waveform` "a scan that never
finishes…" 11 s, `upload` "the progress bar advances during a slow upload" 11 s (both wait on purpose, #447).

**2. UI setup: about a quarter of E2E.** 67 to 69 tests per run start with sign in → New project → Add track → upload
a WAV → create the share link (`engineerShares()`, or the same steps written inline, as in `comments.spec.ts`). That
setup takes a median **1.9 s** per test (p90 2.7 s), **142 worker-seconds per run**: 25% of all test time, about
48 s of wall time on three workers. Those tests spend half their time in it.

| Setup part | Median |
|---|---|
| Sign in (the session is reused, so this is mostly the redirect) | 0.31 s |
| New project, open Add track | 0.46 s |
| Fill, upload, wait for the track page | 0.70 s |
| Create the share link | 0.22 s |

**3. Serial tests: estimated, not measured.** 8 tests in six `*.serial.spec.ts` files run after chromium on one
worker. The E2E step on green runs (258 s) against the three failed runs that skipped them (236 to 254 s, with
retries) puts them somewhere around 15 to 40 s.

## The four questions

**1. What costs most?** Setup (25% of test time) and the uneven finish (20 to 30 s of wall time). No single test is
the problem: only three take over 10 s, and two of them wait on purpose.

**2. What does `engineerShares()` cost?** 1.9 s per call, 142 worker-seconds per run, about 48 s of wall time. The
evaluation's guess (2 s, 57 calls) was close; with the inline copies there are 68 calls.

**3. Can a seed use the real write path?** Yes, without app code. A Node helper, signed in as the engineer (as
`adminAddVersion` already does), can: create the project and track; call the two upload Server Actions,
`createUploadUrl` and `finishUpload`, with the same arguments the browser sends; PUT the WAV to the presigned URL in
RustFS; and create the share link the way the Share dialog does. The browser's measured values (waveform, SHA-256)
are fixed for the fixed test WAV, so they can be captured once from a real upload, not hand-written. Calling the
actions from Node needs their ids, which change with each build: capture them once per worker with `captureAction()`
(already in `e2e/tamper.ts`) or read them from the build. The seed then saves new project + upload + share link (about
1.4 s) but costs a few HTTP calls and a page load (about 0.4 s): **about 1 s per test, 60 to 65 worker-seconds, about
20 s of wall time**, less than the evaluation's 30 to 60 s.
Keep the UI upload where the upload is what's tested: `upload*.spec.ts`, `new-project-files`, `drop-on-project`,
`waveform`, `loudness-match` (the browser measures loudness), version uploads in `versions.spec.ts`, and one
`client-share` test that does the whole share by hand.

**4. Can the email tests run in parallel without test-only app code?** Partly. Nothing but the four email specs reads
the outbox or the send log, so they could run as their own project on a fourth worker alongside chromium (still one
at a time among themselves) with no app change. The risks: a drain also sends other workers' due rows (a submitted
review has no quiet hold), all of them count toward the 50-a-day cap the tests reset, and a fourth worker shares the
runner's 4 vCPUs with three browsers, the app and the stack, which can slow every test. Scoping the drain to one
project needs app code that exists only for tests, which #448 already rules out. The saving is unmeasured (at most
the serial time above, less the slowdown).

## Options

| | Change | Saves (wall) | Effort and risk |
|---|---|---|---|
| A | Even out the finish (#446): split `versions.spec.ts` and `drop-on-project.spec.ts`, or let files whose tests don't depend on each other run in parallel | 20 to 30 s | Small; no coverage change |
| B | Seed setup through the Server Actions (#445) | about 20 s | Medium: about 25 spec files change, a helper to keep in step with the upload actions |
| C | Email tests alongside chromium (#448) | unknown, at most 15 to 40 s | Flakiness from the shared cap and CPU; measure first |

**Recommendation:** A first (cheapest and safest, and it works with or without B), then B; park C (`later`) until the
serial time is measured. The stack alongside check and build (#442, 45 to 60 s) is still the largest single saving
and is outside E2E.

**Decided (RG, 2026-12-04): A then B.** #446 next, then #445; #448 parked as `later` until the serial time is measured.

## Keeping per-test times
#496 (merged) uploads the report and JSON results when a test fails or is flaky. Uploading the JSON on every run
as well (a few MB, a few hundred kB zipped) would measure the serial tests and give every Leaner CI PR its
before/after numbers: #499, kept out of this spike so it changed no CI. Done by #499: every run with E2E uploads the JSON as
`e2e-results-<attempt>-part-<1|2>` (14 days), read with [scripts/results-timings.py](scripts/results-timings.py).
