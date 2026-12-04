# Week 3 check-in (Versions and loudness-matched comparison), 2026-11-23
**Goal (kickoff, 2026-11-22):** I upload v2 of a song, and the client, on the same link, switches between versions at
the same spot, each with its own waveform and comments. **Met on `main` and production** (both migrations pushed,
#91 checked on desktop Safari and an iPhone on silent).

**1. What did I ship?** https://mixdown-three.vercel.app/
- **All 7 stories in epic #10**, core and stretch:
  1. CI on every PR and push to `main`, now a required check; docs-only PRs green in seconds (#71, PRs #126, #128).
  2. Upload a new version (v2, v3…), numbered per song, race-safe (#113, PR #130).
  3. Listen to any version at the same spot, with its own waveform and comments; `?v=N` links (#87, PRs #140, #151).
  4. Pick a song's current version; a new upload becomes current (#90, PR #158).
  5. Waveform from loudness, so a loud master shows its dynamics (#65, PR #161).
  6. Integrated LUFS and sample peak per version at upload, members only; equals ffmpeg to 0.1 LU (#114, PR #161).
  7. Loudness-matched playback when switching versions, with a toggle (Web Audio gain, CORS-proven in E2E) (#91, PR #164).
- **Both decisions running alongside:** approval design spike #95 → ADR 0015 (PR #162), and roles ADR 0012 (#85, PR #175):
  studio roles owner/admin/member; clients and approvers are no-login guests (approver = personal link). ADR 0015
  amended to match, ADR 0004 exception withdrawn. #93 (approve a version) is now unblocked, split into #169, #170, #171.
- **Unplanned:** the version picker redone as a dropdown after #87 shipped a segmented row Ryan hadn't pictured (#142,
  PR #160), which led to the mockup rule: UI stories need an approved mockup and no `needs-design` before `ready`
  (#147, PR #148). Unit tests that run on every check, which found an open redirect in `safeNext` (#118, PR #124). Bug
  fixes #62 (share-page error flash, PR #109) and #108 (preview share links, PR #111). E2E in parallel, CI ~5.5 → ~3 min
  (#163, PR #165); a flaky 300 MB timing test fixed (#173, PR #174). Weeks became ~2-day sprints (#176, PR #177).
- Tests: pgTAP 145 → 189 plans, Playwright E2E 71 → ~91, unit 5 → 87. Two migrations (current version, loudness).
- 26 PRs merged in ~1.5 days (Nov 22–23), including docs and kickoff PRs.

**2. What did I cut or move to Later?**
- Cut on day one (kickoff scope cut): all comment, resolution and notification work moved to Sprint 4 behind two ADRs:
  #119 → #121 edit, #122 delete, #115 resolve; #120 → #116 client-comment email, #79 settings.
- #93 approve a version moved to Sprint 4 (it was blocked on #85 and #95 all week).
- To Later: backfill loudness for old versions (#166; the rule stays: any unmeasured version turns matching off),
  seamless switching with no silence (#159), request changes (#172), record an approval for the client (#178), plus
  ideas filed this week (#131, #132, #139, #141, #152–#157).
- Closed as not planned: #149, #150 (fixed in #151).

**3. What slowed me down?**
- **Ryan:** about 10 hours (Week 2: ~6), across ~1.5 days.
- Design calls arriving after the build: #87's switcher didn't match what Ryan pictured, so it was rebuilt (#142). Now
  mockups come first (#147), and #90, #91 and #95 each had one before code.
- Approval changed shape twice: listener-approves → invited account → guest approver link. The cheap moment to change
  was the ADR (nothing was built), which is where it happened.
- CI: first ~5 min and slowing as E2E grew, then a flaky timing budget on shared runners (#163, #173). Cloud sessions
  hit Docker Hub rate limits once, so one PR's pgTAP/E2E were only proved by CI.
- Production still lags `main`: each migration needs a `db push --remote` from the Mac. Both Week 3 migrations are on
  hosted (Ryan, 2026-11-22: current version 19:51 UTC, checked in prod; loudness 20:42 UTC). Ryan's #91 checks passed on
  2026-11-23: desktop Safari, and an iPhone with the silent switch on.
- AI mistakes caught: a loudness CHECK that failed every row without a waveform (CI caught it); K-weighting filters
  going subnormal on silence (9 s scans, bot review); Web Audio routed before the context ran, which would play silence
  on Safari (bot review); a re-upload retry that would have saved one file as v2 and v3; a PostgREST embed made ambiguous
  by a new FK; a branch cut from stale `main`; a throwaway PR (#127, one blank line in `NOTES.md`) merged by mistake, harmless.
- New bugs found: #167 (sign out on one device → redirect loop on the other), #168 (playhead draws over the open
  version list).

**4. Triage** (decided by Ryan)
- **Into Sprint 4:** #167 (sign out on one device → redirect loop on the other; p2, sev:medium), because a real
  client project means working from a phone and a laptop; #168 (playhead over the open version list; p2, sev:low),
  because clients see it. Neither is in the epic's checklist: the Sprint 4 kickoff orders them.
- **Priorities on the Later list:** #155 (beta feedback and report-a-bug) p2, since the private beta #145 needs it. p3:
  #125, #131, #132, #139, #141, #143, #152, #154, #156, #157, #159, #166, #172, #178. All three "needs" filters are empty.
- **Sprint 4 unchanged** (14 issues). #93 is unblocked, as #169, #170, #171, which wait for the kickoff's `ready`.
- Unplanned work done this week (#62, #108, #118, #163, #173) filed under the Week 3 milestone. Epic #10 closed.

**The goal for Sprint 4** is set at the Sprint 4 kickoff.
