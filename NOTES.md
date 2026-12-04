# Notes: working log

How I worked with AI tools on this project: what I asked, what it got wrong, what I
decided. Raw material for the Week 6 write-up and interviews. Keep entries short.

## 2026-11-19: Kickoff (Claude Code, cloud session)
- **Asked:** Turn the six-week plan + Week 1 spec into a repo: monorepo layout, ADRs,
  agent memory, GitHub issues, and Session 1 scaffold.
- **AI did:** Scaffolded Next.js 16 + Tailwind v4 in `apps/web` (npm workspaces),
  Supabase clients via `@supabase/ssr`, `supabase init`, PROJECT.md/CLAUDE.md, ADRs 0001–0007,
  issue templates, and a script that creates labels, milestones and the backlog.
- **Caught:** Next.js 16 renamed `middleware.ts` → `proxy.ts`; the spec's
  "middleware" wording would have produced outdated code. Recorded in CLAUDE.md.
- **Decided:** Later list lives in GitHub Issues (`later` label) instead of a markdown list,
  so ideas are one command to capture and easy to triage. Client access (Week 2) left as a
  *proposed* ADR so I make that security call myself.
- **Blocked:** The AI session couldn't create the GitHub repo; I created it by hand.

## 2026-11-19: ADR review (Claude Code)
- **Why:** The Week 1 plan and stack came out of an earlier AI chat that made the decisions for
  me. Before writing code, I went through every ADR and chose deliberately.
- **Changed:**
  - Audio storage: Supabase Storage + TUS → **Cloudflare R2 + presigned URLs**. Audio streaming
    is egress-heavy and R2 has zero egress fees; also removes the 50 MB Free-plan file cap.
    Upload limit set to 500 MB, single PUT for now (multipart only if real uploads fail).
  - Ownership: per-user → **workspaces** with members. The one data-model choice that's painful to retrofit.
  - Signups: open → **invite-only**. Open magic-link signup would let strangers fill my R2 bucket.
  - Client access: token-checking DB functions → **share link redeemed into an anonymous session +
    grant, then plain RLS**, so client features (and future client accounts) don't need a
    parallel permission system.
  - Agent rules moved to tool-neutral `AGENTS.md`; `CLAUDE.md` imports it.
- **Kept:** Next.js (hiring signal, AI-tool support), Supabase for auth + Postgres, Vercel
  (Hobby until Week 4, then Pro; Netlify's metered free deploys and adapter weren't worth ~$20/mo),
  npm workspaces, migrations as the only way to change schema, dev/prod split before Week 4.
- **AI got wrong / missed at first:** assumed open signups were fine; the original plan's
  Supabase Storage choice ignored egress costs for an audio-streaming product.
- **Lesson from the old repo:** `mixdown-cloudflare` (Epic Stack) hand-rolled auth, ORM and upload
  plumbing across ~60 dependencies before any product feature. This time: managed services, own only the product.

## Weekly check-ins
<!-- Weekly review, Sunday (docs/plan.md): What shipped (link)? What did I cut? What slowed me down? Triage (close,
     priority + severity, pull into the next milestone what fits). The week's goal is set at kickoff, not here. -->

### Week 1 check-in (Foundation), 2026-11-20
**1. What shipped?** https://mixdown-three.vercel.app/
- Invite-only magic-link sign-in. Links work across devices. Custom email from `mail.mixdown.audio`.
- Workspaces own the data; Postgres RLS isolates studios (19 pgTAP tests).
- Create a song and upload a WAV/MP3 up to 500 MB **straight to Cloudflare R2** with a progress bar. The
  server only signs and verifies.
- Song page with playback via a fresh 1-hour signed URL; private bucket.
- 30 Playwright tests, including 9 that tamper with Server Action requests to prove the server enforces
  the rules. Local-first dev (Supabase + Mailpit + RustFS in Docker) that also runs in AI cloud sessions.
- Every box in spec §2 and §9 checked on production, including the signed URL failing after an hour
  and working again on refresh (results on #7).
- 7 feature PRs merged (#30, #32, #34, #35, #37, #40, plus the CI workflow #31).

**2. What did I cut or move to Later?**
- Moved to Later (17 open `later` issues): multipart/resumable uploads, compressed streaming copies,
  orphaned-object cleanup, edit/delete songs, a mix-file error message (#38), a layout error page (#39),
  and more.
- Changed rather than cut: my review overturned 4 of the 7 AI-drafted decisions (R2 instead of Supabase
  Storage, workspaces, invite-only, the share-link model), and Cache Components was turned off (ADR 0008).
- **Pulled forward, not cut:** the local Docker stack and E2E tests were planned for Week 6 and landed
  in Week 1 (ADR 0009), because testing against hosted email limits wasn't workable. That was extra
  scope, but it paid for itself immediately.

**3. What slowed me down?**
- Infrastructure surprises, each about an hour: Supabase's built-in email cap (~2/hour), CleanMyMac
  holding port 54321, Supabase CLI v3 defaulting to the local stack (`--remote`), MinIO no longer
  publishing Docker images, and the 1Password SSH agent not running after a `brew upgrade`.
- AI-tool issues: the GitHub review bot was **blind** (it couldn't read the PR) and later skipped PRs
  it had already commented on. Its "No issues found" was meaningless until fixed and canary-tested. An
  independent review agent found real bugs on both #34 and #37 that the bot missed.
- AI mistakes I had to catch: making the mix optional (I created songs without uploads), claiming "lint
  clean" with a warning present, a flaky clock-based test helper, and `Closes #7` written in the commit
  message ahead of the live checks.
- **Time:** about 10 hours, at the top of the 8–10 h budget, but done in **2 days instead of a week**. The
  infrastructure surprises above ate a good share of it; the feature work itself went fast with AI tools.

**4. The single goal for Week 2:** a client opens a share link (no account), sees a waveform, and leaves
comments pinned to timestamps, which I see on my song page. That's the full v1 loop (#9). The first task
is the 15-minute check that anonymous sign-ins work with signups disabled.

**Also for Week 2:** the 1-hour old-repo lessons review (#3), still open. The Week 4 client project is
lined up (#2 closed).

### Week 2 check-in (Core loop), 2026-11-21
**1. What shipped?** https://mixdown-three.vercel.app/
- **The v1 loop:** an engineer makes a share link; the client opens it with no account (one click on
  **Listen** → anonymous session → grant), sees a waveform and leaves comments pinned to timestamps or on the
  whole mix; the engineer sees them on the song page, and clicking a pin seeks there.
- Invite-only moved into the database (`private.invites` + `guard_auth_users`, fails closed), so signups and
  anonymous sign-ins could be turned on safely. Invite = allowlist + account in one step.
- Share links: one active per song, re-copyable, revocable; revoking cuts the client off from audio and comments.
- Waveform from 2,000 peaks measured in the engineer's browser during upload (ADR 0010): shows instantly, and
  the audio still streams by range requests. A 300 MB WAV uploads with no visible jank.
- Comments post in the background: playback never stops, and an expired audio URL is re-signed in place (#72).
- Engineer profiles with a display name, and a **Studio** badge on engineer comments set by the database, so a
  client can't pass as the studio (ADR 0011, #69, #70).
- The "Control room" design system: dark-first with an equal light theme, tokens and our own components.
- A review bot we can trust: project-specific prompt, Opus, every push re-reviewed, canary-tested on #55
  (caught 3 of 3 planted bugs). A developer guide (`docs/development.md`) and a refreshed README.
- Spike: a loudness-based waveform (#73) shows the sections a loud master's peaks hide; the decision is on #65.
- Tests: pgTAP 19 → 145, Playwright 30 → 71. Every new policy mutation-checked (a loosened policy fails a test).
- 10 feature PRs merged (#50, #52, #57, #60, #68, #74, #98, plus #56 share-URL fix, #58 + #66 design), the review
  CI (#54), 2 spikes (#49, #96) and 3 docs PRs (#84, #97, #100).
- **The loop works end to end on production** (#47): Ryan ran the checklist by hand; Claude ran it again from the
  desktop app's browser (engineer UI + client via the raw API, Studio badge spoofing refused, revoke). Results on #47.

**2. What did I cut or move to Later?**
- Cut from #46 on purpose: no Realtime (refresh to see others' new comments), no editing or deleting comments.
- **Pulled forward from Later:** visual design (#28), engineer profile (#70) and the Studio badge (#69). Three, not
  one, and the week still finished early. #17 (dark mode) closed by the design system.
- The Later list grew from 17 to 43: Week 2 follow-ups (#53, #59, #61, #63, #64, #67, #71), profile ideas (#75–#83),
  and Ryan's Week 3+ brainstorm (#85–#95: roles, versions, current version, approval, downloads, payment gate).
- Open bug carried over: a red error flickers on the share page for a signed-in engineer (#62).

**3. What slowed me down?**
- **Ryan:** not much. Lots of short check-ins on parallel work by Claude, so they were easy hours.
- Supabase's global "signups off" also blocks anonymous sign-ins, which share links need. A spike and two probes
  before choosing the DB allowlist.
- Security holes that only show up from the raw API: an allowlisted email could be claimed with a password
  signup; a member could un-revoke a link; anonymous sign-in in a Server Action put every client behind one
  shared 30/hour limit. Found by the independent review and the bot, not by the AI that wrote the code.
- Hosted migrations lag behind `main`: each merge needs a manual `db push` from the Mac, so production (and the
  run-through) waits on it.
- Review loops: the bot found real bugs on every feature PR, but on a docs PR (#84) it took three rounds of lows.
- AI mistakes I had to catch: two more vacuous tests (an "attack" that inserted nothing), a songs policy that broke
  `insert … returning`, a silent `localhost` fallback in production share links (I found it on production), size caps
  that didn't bound decoded memory, `on delete cascade` that would have erased client comments, an auth test with
  random ids that couldn't fail, a CSRF check that assumed `nextUrl.origin` is the browser's host, and work started
  on a tool-named branch. Playback stopping on post (#72) was a gap in my own spec.
- **Time:** about 6 hours (budget 8–10 h). Done in 2 days, two weeks ahead of the Dec 6 milestone.

**4. Triage** (43 open `later` issues; decided by Ryan)
- **Into Week 3:** #87 (listen to any version), #90 (current version), #93 (approve a version): the detailed stories
  for epic #10. #71 (CI on every push) and #79 (email notification settings, alongside alerts). #65: implement the
  loudness-based waveform from spike #73 (needs the ADR 0010 amendment the spike proposed).
- **Also into Week 3** (after the bot's review of #106): spike #95 (what approval means when versions change) and the
  roles ADR #85, because #93 can't be `ready` until both are done.
- **Stays Later:** #63 (server-side peaks job).
- **Process changes from this review:** no fixed pull-in limit (pull in what fits the budget); the week's goal is
  set at the kickoff, not here; a weekly kickoff (ADRs, stories, `ready`); triage assigns priority and, for bugs,
  severity (`docs/plan.md`).
- Open: #62 (share-page error flash) has no milestone yet.

**The goal for Week 3** is set at the Week 3 kickoff.

### Week 3 check-in (Versions and loudness-matched comparison), 2026-11-23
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

### Sprint 4 check-in (Comments, then first real client), 2026-11-24
**Goal (kickoff, 2026-11-23):** comments work fully on production (edit, delete, resolve, email when a client
comments) and test songs can be deleted, so a real client can be invited. **Met on production** (Ryan checked comment
edit, delete and resolve, the client-comment email and song delete on 2026-11-23). No real client has been invited yet.

**1. What did I ship?** 20 PRs merged on Nov 23–24.
- **Decisions:** ADR 0013 comment edit/delete/resolve (#119), ADR 0014 notification email (#120: outbox, 10-minute
  batching, 20 per recipient and 50 in total a day), ADR 0016 archive and delete songs (#133). PRs #181–#183, #195, #196.
- **Comments:** edit your own, delete, resolve and reopen (#121, #122, #115, PR #197).
- **Songs:** delete a song with a typed-title confirm (#25, PR #200).
- **Email:** the studio is emailed when a client comments, drained by pg_cron + pg_net (#116, PR #202); pg_net's grants
  to anon/authenticated accepted, since only supabase_admin can revoke them on hosted (PR #204).
- **Bugs:** sign-out redirect loop on the other device (#167, PR #184); playhead over the version menu (#168, PR #185).
- **Environments (#11):** every PR gets its own Supabase preview database (Branching), migrations apply to production on
  merge (ADR 0018), explicit table grants for new projects, branch email via Supabase's built-in sender; Supabase Pro and
  Vercel Pro. PRs #206, #208, #211, #213.
- **Unplanned:** positioning doc (#193, PR #194); Sprint 5 refocus on projects and approvals (#198, PR #201); README
  (#205, PR #207); agent bug fixer workflow, ADR 0019 (#214, PR #215; first run waits for a bug).
- Tests: pgTAP 189 → 376 plans, E2E ~91 → 100, unit 87 → 112. Four migrations.

**2. What did I cut or move to Later?**
- At kickoff: approval (#169, #93, #171) and #79 to Sprint 5. At the refocus: #79 to Later (folded into #186), #13 to Later.
- Not done: the #170 SHA-256 stretch (to Sprint 5), and the real client run-through (no client yet; #223, Sprint 5).
- Dropped: the Vercel Preview Deployment Suffix add-on (~$100/mo). Filed for later: #203 (cross-session lock test),
  #209 (preview R2 bucket).

**3. What slowed me down?**
- **Ryan:** about 8 hours (Week 3: ~10).
- Preview databases took four PRs and two throwaway test PRs. Two surprises only a real branch showed: branches copy
  production's SMTP settings but not the password (sign-in failed), and new Supabase projects no longer grant table
  privileges by default (songs page failed). Both fixed in #211.
- A paid add-on was recommended before its price was stated. Rule now: every recurring cost up front.
- pg_net's grants can't be revoked on hosted. One round went into a hand revoke that did nothing, then the state was
  accepted in ADR 0014.
- The three feature migrations still needed a hand `db push`; from #211 on, migrations apply on merge.
- AI mistakes caught: a redirect glob on `vercel.app` that anyone could claim (bot review); ADR 0018 assumed branches use
  the built-in sender; the agent bug fixer took ADR number 0017, already reserved for projects; the coordinator's notes
  said #168 was still open after it had shipped; `bootstrap-github.sh` was described as safe to re-run, but matching
  issues by title re-opened a shipped Week 1 story (#216, deleted); the script no longer creates issues.

**4. Triage** (proposed in the review doc, applied 2026-11-24)
- **Priorities:** #186 and #192 p2; #188, #190, #191, #203, #209 p3; all stay Later. All three "needs" filters are
  empty; no open bugs. #214 keeps only `type:chore`.
- **Into Sprint 5:** #170 (carried), #223 first real client run-through (Ryan's task), and #222, a basic Terms and
  privacy page, because Ryan chose a Terms page over dropping the terms line on the approver link page (#169). Nothing
  pulled from Later: Sprint 5 is already ~14–18 session-hours.
- Epic #12 ticked and closed. Sprint 4 milestone: 0 open issues; Ryan closes it by hand.

**Sprint 5 kickoff** (same day): goal unchanged from the refocus (epic #198). Due date stays Fri Nov 27 despite
Thanksgiving; #171 is stretch and #199 moves to Sprint 6 if it hasn't started by Thursday. #171 unblocked (ADR 0014
covers approval emails). #169 and #93 note that new tables need explicit grants (ADR 0018).

### Sprint 5 check-in (Projects and approvals), 2026-11-27
**Goal (re-cut 2026-11-25):** a client submits one review (approve or request changes per track) from one no-login
review link, and every song lives in a project. **Met in code and merged to production** (migrations apply on merge);
no real client has used it yet.

**1. What did I ship?** 13 PRs on Nov 24–27.
- **Decisions:** ADR 0020 review-link approvals, superseding ADR 0015, and a positioning rewrite (PR #225, after the
  approvals product review); ADR 0017 projects (#89, PR #236, Accepted with #199).
- **Projects and reviews:** projects replace songs (#199, PR #239); one review link per project (#20, PR #240); submit a
  review with per-track verdicts and Approve all (#93, PR #241); project page around one player (#246, PR #252, unplanned).
- **Integrity:** SHA-256 of each upload, checked by R2 (#170, PR #245); each review action records its file hash
  (#250, PR #251).
- **Stretch, both shipped:** record a review for the client (#178, PR #255); studio review emails (#171, PR #256).
- **Also:** Terms and privacy page (#222, PR #254); favicon (#231, PR #232); CI port-clash fix (#233, PR #234).
- Tests: pgTAP 376 → 572 plans, E2E 100 → 123, unit 112 → 162. Seven migrations.

**2. What did I cut or move to Later?**
- At the re-cut: #169 approver link closed as not planned, #172 folded into #93.
- Not done: the first real client run-through (#223). Ryan isn't ready to bring a client in until table stakes across
  the themes are in.

**3. What slowed me down?**
- **Ryan:** hours not recorded.
- The approvals product review held all Sprint 5 stories for about a day; it replaced per-song approver links with one
  review link and one review model.
- AI mistakes caught: #199's first mockups grouped the old song list when the ask was project-first; a migration draft
  could revoke a client's album access through a revoked link; the first #170 build trusted the browser's hash (Claude
  review); "approved wins" let a changes-requested review complete approval (Claude review); a mistaken tap on a
  decision card was taken as a pick.

**4. Triage** (full backlog review, Ryan agreed 2026-11-27)
- Closed 16 of 72 open issues: duplicates folded into #189, #248, #102, #139, #156, #141, #94, #186, #230, #19, #242;
  #64 done by preview databases (#11); #166 (prod data is wiped before beta) and #18 (browser first) not planned.
- Priorities: #223 p1, #243 p2, #230, #242, #244, #253 p3; #23 p1 → p2. Two low bugs filed: #257, #258.
- Theme epics #259 Projects and tracks, #260 Listening and audio. #145's checklist refreshed. Epic #198 closed.

**Sprint 6 kickoff** (same day): Ryan rejected all three proposed goals (real client plus "whose turn", make it
hireable, ready for an invited engineer): table stakes come before any client. Agreed road: Sprint 6 organise projects
(epic #263), Sprint 7 lossless and seamless listening, Sprint 8 upload first, Sprint 9 what clients expect from a review
tool, then #223. New: #261 reorder tracks, #262 tell the client a new version is ready. #229 and #14 to Later.

### Sprint 6 check-in (Engineers can organise their projects), 2026-11-29
**Goal:** an engineer can keep a project tidy before a client sees it: rename, archive, reorder and remove mistakes,
with real version names. **Met on the due date, in code and on production** (migrations apply on merge). Epic #263
closed.

**1. What did I ship?** 24 PRs on Nov 28–29, plus RG's probe-result commits.
- **Decisions:** ADR 0016 amendment for projects and tracks (PR #265); one mockup pass, approved (PR #267); spike #156
  playback measurements (PR #287) and ADR 0021 accepted, option A: originals play as uploaded, FLAC copy for AIFF only
  (PR #296); real-device probe on iPhone and Firefox (PRs #303, #304).
- **Organise:** rename a track (#137, PR #271), delete a version (#138, PR #272), archive a project (#136, PR #273),
  reorder tracks (#261, PR #274) and versions (#248, PR #275), version names (#131, PR #278), hide Resolve where
  nothing can be resolved (#249, PR #279).
- **Unplanned:** database docs (#276, PR #277); run-through fixes #280, #282, #284 (PRs #281, #283, #285); reorder
  rework with lift and placeholder (#288, PR #289); review note in the track sheet (#290, PR #291); comments are the only
  feedback channel, ADR 0020 amendment and build (#292, PRs #293, #294); squeezed phone titles (#297, PR #298); Next
  plugin warnings in `npm run check` (#299, PR #300); copied competitor wording scrubbed (#301, PR #302).
- Tests: pgTAP 572 → 707 plans, E2E 123 → 144, unit 162 → 180. Eight migrations.

**2. What did I cut or move to Later?** Nothing from the goal. Track notes were dropped by design (#292). The spike
changed Sprint 7: #227 is now a what's-playing label, and "FLAC for every lossless upload" is off.

**3. What slowed me down?**
- **Ryan:** ~6 hours.
- RG's run-through found five issues the tests missed (#280, #282, #288, #290, #297); #288 rebuilt reorder a second time.
- The iPhone probe needed a fix before it could report (#303); AAC/Opus first looked broken because test files were
  missing.
- AI mistakes caught: a reorder *mode* proposed where RG wanted direct drag; competitor sentences copied into docs
  (#301); `"use client"` on non-boundary files gave editor-only warnings our checks missed (#299).

**4. Triage**
- Needs priority: #286 → p2 (with #262 in Sprint 9), #266 → p3. Needs type and bugs without severity: empty.
- Theme epic #260 refreshed (#156 done, #227 unblocked, #295 and #305 added).
- **Into Sprint 7** (`later` dropped): #159, #125, #24, #227, #38 (p1), #105 (p2, stretch). #24 split: AIFF and its
  FLAC copy are now #305.

**Sprint 7 kickoff** (same day, epic #306): goal **a listener hears every version cleanly: they can see it's the
lossless original, switch versions with no gap, and are told when a mix can't play; engineers can upload FLAC, AIFF,
AAC and M4A.** No new ADR (ADR 0021 covers it; #24/#305 update ADR 0003, and #305 also updates ADR 0010, as ADR 0021 says). One mockup pass first for #227, #38 and #305
(AIFF encode progress: the iPhone encodes ~23× slower than the Mac); #159 needs none. Recommended order: mockups,
#159, #125, #24, #305, #227, #38, stretch #105; RG sets the final order on the milestone page. #38 rewritten into the
story template. Left out: #295 data saver, #226 facelift, #190, #191.

### Sprint 7 check-in (Lossless, seamless listening), 2026-11-30
**Goal:** a listener hears every version cleanly: they can see it's the lossless original, switch versions with no gap,
and are told when a mix can't play; engineers can upload FLAC, AIFF, AAC and M4A. **Met on Nov 30, a day before the
due date**, in code and on production (migrations apply on merge), stretch included. Epic #306 closed.

**1. What did I ship?** 13 PRs on Nov 29–30 (#308 to #325).
- **Mockups:** #227, #38 and #305 approved (PR #308); loudness-match panel for #310 (PR #312).
- **Stories:** seamless switching (#159, PR #309), WAV parser tests (#125, PR #315), FLAC/AAC/M4A uploads (#24, PR #316),
  AIFF with a FLAC copy made in the browser (#305, PR #317), what's-playing tag and Tooltip (#227, PR #320), can't-play
  message (#38, PR #321), stretch: phone player card with our own transport (#105, PR #323).
- **Unplanned:** loudness-match rule and panel, loudest version stays at 0 dB (#310, PR #322); player height jump (#311,
  PR #313); FLAC with an ID3 tag in front won't play in Firefox (#318, PR #319); iPhone zooms into form fields (#324,
  PR #325).
- Tests: pgTAP 707 → 753 plans, E2E 144 → 168, unit 180 → 328. Three migrations.

**2. What did I cut or move to Later?** Nothing from the goal. #105 pulled #226's transport row forward; the rest of the
#226 facelift stays Later.

**3. What slowed me down?**
- **Ryan:** about 12 hours (given at the Sprint 8 review).
- Three bugs found by using the player, not by tests (#311, #318, #324).
- #310 was a late rule change that needed its own mockup round.
- The project Library adds an ID3 tag to generated audio, which is how #318 was found; test audio now goes out as a .zip.

**4. Triage** (RG agreed to every suggestion, 2026-11-30)
- Needs priority: #314 → p3, #326 (license, new) → p2. Needs type and bugs without severity: empty.
- Filed #331 (RF64 or non-PCM WAV a browser can't decode is called damaged), `later`, p3, sev:low, under #260.
- No issue for the ID3-tagged test FLACs on prod: prod is test data and gets wiped before the beta.
- #39 and #83 rechecked: both still apply, now to `/projects` and the client review page; retitled.
- Theme epics #259, #260, #268, #269 refreshed.
- **Into Sprint 8:** #189 and #253 (`later` dropped, p1). #189 split into #327, #328 and #329 and closed into epic #330.
- **Sprint 9 changes:** #243 home page moves to Sprint 10 (private beta); #286 joins Sprint 9 with #262 (one ADR); #230
  trimmed to a message to the client and comments off (now p2); #83 if there's room.
- **Sprint 10 placeholder** (RG asked): ready for the private beta (#145): #243 and basic marketing pages that all say
  "we're in private beta", request an invite, invite email, terms on first sign-in, first-run phase 1, feedback, and
  running it safely (storage cap, monitoring, #39, usage report, runbook, R2 recovery). Likely two sprints.

**Sprint 8 kickoff** (same day, epic #330): goal **an engineer starts from the files: drop one or more mixes and get a
project with its tracks, titles and artist filled in from the files.** No ADR and no migration: tags are read in the
browser and not stored. One mockup pass first for #328, #253 and #329; #327 (tag reader, no UI) can run alongside it.
Recommended order: mockups, #327, #328, #253, #329; RG sets the final order on the milestone page. Answers to #189's
open questions are in #330. Left out: #187 (needs an ADR), #21, #134, #247.

### Sprint 8 check-in (Upload first), 2026-12-01
**Goal:** an engineer starts from the files: drop one or more mixes and get a project with its tracks, titles and artist
filled in from the files. **Met on Dec 1, two days before the due date**, in code and on production. No migrations, no
ADR. Epic #330 closed.

**1. What did I ship?** 10 PRs on Nov 30 to Dec 1 (#333 to #356).
- **Mockups:** #328, #253, #329, option A for all (PR #333).
- **Stories:** tag reader (#327, PR #334), drop files to start a project (#328, PR #337), show tags and prefill (#253,
  PR #340), drop on a project page, a track row or a Projects-page row (#329, PR #343).
- **Unplanned:** cancel uploads of dropped tracks (#344, PR #345), up to 3 uploads at once (#338, PR #348), cut Actions
  minutes (#341, PR #342), architecture map `docs/architecture.md` (#346, PR #347), ask before a link leaves running
  uploads (#355, PR #356).
- Tests: pgTAP 753 plans (unchanged), E2E 168 → 188, unit 328 → 421.

**2. What did I cut or move to Later?** Nothing from the goal. Filed for later: stored tags (#335), match a new round to
tracks by title (#336), SPA spike (#339), withdrawn-approval email (#349), epic #354 (#350 to #353). The withdrawn-approval
line on a track went into #235.

**3. What slowed me down?**
- **Ryan:** about 6 hours.
- Using it found the next stories: 12 files dropped by mistake gave #344, slow one-at-a-time uploads gave #338.
- The code grows faster than I can follow (#346). The map helps; epic #354 is the real answer.
- Actions minutes hit 90% of the free pool after the repo went private (#341).
- Not verified anywhere: a real Finder drag in Safari and Firefox (E2E uses synthetic Chromium drags), a real iPhone
  multi-select picker.

**4. Triage** (RG agreed to the proposal, 2026-12-01)
- Needs priority: #339, #353, #352 → p1 (Sprint 9 deep dives; #352 is the ADR draft only); #350, #351, #336 → p2;
  #335 → p3. #326 → p1, Sprint 9. Needs type and bugs without severity: empty.
- #258 closed as a duplicate of #349 (which fixes the withdraw vs final-approval race).
- **Into Sprint 9** (`later` dropped, p1): #235, #230 (a message to the client and comments off), #102, #262, #286, #80,
  #92 (trimmed to the original file of the current version); #83 p2 stretch.
- **Road** (RG agreed): Sprint 10 Simplify (build what the deep dives decide, while production data is test data),
  Sprint 11 Listening (#226 rest, #190, #191, which RG wants before the beta), then the private beta (#145), likely two
  sprints. The first real client (#223) is out of every sprint: RG runs one when it feels ready, about when it's ready
  for the beta.
- **Delivery** (RG raised it at the review): approved projects release their deliverables to the client; later a log and
  payment as a gate. Needed for the private beta. Epic #228 groomed (`later` dropped): spike #357 first (since ADR 0021
  every listener streams the lossless original, so any release gate is honour-system until that changes), #103
  rewritten, new #358 extra files, #359 client delivery view; later #360 log, #94, #361 payment provider. RG chose "groom
  only": its sprint is set at the Sprint 9 review.
- **Going public:** license FSL-1.1-MIT (the kickoff's recommendation, which RG agreed to), first item of Sprint 9 (#326).

**Sprint 9 kickoff** (same day, epic #362): goal **a client gets what they expect from a review tool: a note from the
engineer on the link, an email when a new version is ready, every version's comments in one list, a record of who
approved what, the studio's name, and the mix to download.** Due Sat Dec 5. New ADRs: an ADR 0014 amendment for #262 and
#286 (how a client's email is asked for, stored and removed), and the #352 rename draft. Recommended order: #326, mockup
pass 1 (#80, #230, #102, #235, #92) with the ADR and deep dives alongside, #80, #230, #102, #235, #92, mockup pass 2
(emails), #286, #262; stretch #83. RG sets the final order on the milestone page.

### Sprint 9 check-in (What clients expect from a review tool), 2026-12-02
**Goal:** a client gets what they expect from a review tool: a note from the engineer on the link, an email when a new
version is ready, every version's comments in one list, a record of who approved what, the studio's name, and the mix to
download. **Met on Dec 2, three days before the due date, with the stretch (#83).** 6 migrations, all applied to
production on merge. ADRs 0022, 0023 and 0024 accepted, and ADR 0014 amended. Epic #362 closes with this check-in.

**1. What did I ship?** 21 merged PRs on Dec 1 to Dec 2 (#364 to #392).
- **First:** license FSL-1.1-MIT and the pre-public checklist (#326, PRs #364, #368, #370). The repo is public again.
- **Deep dives:** spike #339 (ADR 0022: Server Actions + refresh, uploads in `/projects`; PRs #367, #371), #353 (ADR
  0023: rules stay in Postgres, simplify in place; PR #372), #352 rename ADR 0024 (PR #376).
- **Mockups:** pass 1 (PR #366), pass 2 for the emails (PR #386), #83 (PR #391).
- **Stories:** studio name (#80, PR #377), message to the client and comments off (#230, PR #379), comments across
  versions (#102, PR #381), approval record (#235, PR #382), download the original (#92, PR #383), ADR 0014 amendment
  (PR #385), studio version emails (#286, PR #387), client version emails (#262, PR #388), site header on the review
  link (#83, PR #392).
- **Unplanned:** Turn off stops an address on every device (#389, PR #390); Dependabot cross-spawn (PR #369).
- Tests: pgTAP 753 → 958, E2E 188 → 200, unit 421 → 479.

**2. What did I cut or move to Later?** Nothing. The #352 rename build moves to Sprint 10, as planned.

**3. What slowed me down?**
- **Ryan:** about 9 hours, across Dec 1 to Dec 2.
- Two permission mistakes were caught only by the Claude review: a second update policy that would have let a member
  un-revoke a link (#230), and one client on two devices getting two emails with unsubscribe stopping one (#262, then
  #389).
- The "not verified" list grows: a real Resend send of the version emails, Gmail and Apple Mail rendering, Safari's Save as
  PDF, iPhone playback through a refresh (now the gate for #350), real phones.
- PR #392 was opened ready instead of as a draft (against AGENTS.md); CI didn't start and was started by hand.

**4. Triage** (RG agreed to the proposal, 2026-12-02)
- #380 (revoked links: the landing page still offers Listen, and Revoke can hit a newer link) → p1, sev:medium, Sprint 10,
  first story. #384 → p3. #352 drops `needs-adr` (ADR 0024 accepted).
- **Into Sprint 10** (`later` dropped): epic #354 with #350 (split into #393 gate, #394 to #397), #365, #351, #373,
  #374, #352; stretch #375 (RG OK'd its raw-API change). Alongside, no app code: #357 delivery spike.
- **New (RG):** spike #398 design audit (is the UI busy; menus plus dialogs instead of functions listed under the track
  card) and spike #399 full-width layout (app feel, information density, practicality), both alongside Sprint 10.
- **Sprint 11** milestone made: Listening (#226, #190, #191) plus the light/dark switch #242 (RG pulled it in).
- Delivery's sprint is set once spike #357 answers whether release can be enforced.

**Sprint 10 kickoff** (same day, epic #354): goal **the code reads the way the app works: one way to save a change (a
Server Action that refreshes the page), one upload queue, one review writer in the database, and the screens' words
(track, version) everywhere, with nothing users see changing.** Due Sun Dec 6. No new ADR (0022 to 0024 accepted in
Sprint 9). Order: #380, #393 (gate: WebKit and iPhone keep playing through a refresh), #394 to #397, #365, #351, #373,
#374, #352 database then code; stretch #375. RG sets the final order on the milestone page.

## 2026-11-19: Issue #4, magic-link auth (Claude Code)
- **Asked:** Build #4: invite-only magic-link login, callback, sign-out, protected `/songs`.
- **Built:** `src/proxy.ts` + `lib/supabase/proxy.ts` (session refresh via `getClaims()`, optimistic
  redirects), `/login` with a Server Action (`shouldCreateUser: false`, same response for unknown
  emails), `/auth/callback` (PKCE `code` or `token_hash`), `signOut` action, `lib/auth.ts`
  `getCurrentUser()` as the authoritative check in the `/songs` layout, `safeNext()` against open redirects.
- **Next 16 surprises:** create-next-app enabled `cacheComponents`, so any cookie/searchParams read
  outside `<Suspense>` fails the build. The AI first kept it and added boundaries; after walking
  through the trade-off I **turned it off** (ADR 0008): nearly every page, share links included, is
  per-request, so the static shell buys little and the forced boundaries cost on every page.
  `LayoutProps`/`PageProps` types come from `next typegen`, so `typecheck` now runs it first.
- **Also fixed earlier today:** `apps/web/.gitignore` (from create-next-app) ignored `.env.example`,
  overriding the root `.gitignore` exception.
- **Known limitation:** the default email template uses PKCE, so the link must be opened in the same
  browser that requested it. Switching the template to `token_hash` would lift that; the callback already supports it.

## 2026-11-19: Dev workflow decision (Claude Code)
- **Trigger:** testing #4 on the hosted dev project hit Supabase's built-in email limit after a few
  sign-ins ("Too many attempts").
- **Decided (ADR 0009):** local Supabase (Docker) is the default for dev *and* AI cloud sessions;
  hosted dev is only for Vercel previews; real magic links everywhere (no dev password backdoor);
  `token_hash` email templates so links work across devices; custom SMTP on hosted projects.
- **AI checked before recommending:** confirmed Docker runs in cloud sessions (needed Docker Hub,
  since the default registry refused the shared IP), then ran the full login loop end to end via Mailpit.
- **AI got wrong:** the first E2E helpers were flaky: Supabase's 1-email-per-user-per-second limit and
  stale emails in the inbox. Then `getByRole("alert")` also matched Next's route announcer. Fixed;
  the suite passed 3 runs in a row. Also caught: appending `?token_hash` to a redirect URL that already
  had `?next=` breaks on Supabase's fallback redirect, so `next` moved into a cookie.
- **Mac setup snag:** `db:start` looped on "Transport error … 127.0.0.1:54321". Cause: CleanMyMac listens on
  54321 (Supabase's default API port). Moved the project to 553xx, added a fail-fast port check, and
  made retries cloud-only (locally `supabase start` tears its containers down on failure, so retrying looped).

## 2026-11-19: Hosted email + #4 shipped
- Resend on `mail.mixdown.audio` (DNS added through Resend's Cloudflare integration), custom SMTP on
  the dev project, `token_hash` templates pasted into the dashboard, Site URL → `/auth/callback`.
- Verified: sign-in via the new email on a preview, then cross-device (laptop requests, phone opens)
  on production after merging PR #30.
- Gotcha: opening a preview link on the phone hit **Vercel's SSO page**. Preview deployments are
  protected by Vercel Deployment Protection by default (production isn't). Kept it on; cross-device
  checks happen on production or while logged into Vercel.

## 2026-11-20: Issue #5, schema + songs (Claude Code)
- **Asked:** #5 with pgTAP tests; migration reviewed by me before it touches hosted.
- **Built:** one migration (workspaces, members, songs, mix_versions, `private.is_member()`, select/insert-only
  RLS, anon revoked, personal-workspace trigger that skips anonymous users, backfill), 19 pgTAP tests,
  generated DB types, `getCurrentWorkspace()`, song list (newest first), new-song form + Server Action,
  3 Playwright tests incl. the second-account isolation check from spec §9.
- **AI got wrong:** first draft of the "Bob can't add a version to Alice's song" test selected the id
  through RLS, got zero rows, and inserted nothing, so it could never fail. Rewritten to use Alice's real id.
  Then **mutation-checked** the suite: loosened the songs read policy, and exactly the two isolation tests failed.
- **Decided:** no UPDATE/DELETE policies until editing/deleting is built (least privilege; Later list).
- **AI got wrong (E2E on the Mac):** the Mailpit helper picked "the new email" by comparing Mailpit's
  `Created` timestamp (Docker VM clock) with the test's clock (Mac). Passed in the cloud (one clock),
  failed on the Mac. Suspected Docker VM clock drift after sleep; unconfirmed (clocks matched when
  checked afterwards, and a stale dev server would also explain it). Now matches by unseen message ID,
  which removes the clock dependency either way.

## 2026-11-20: Issue #6, uploads (Claude Code)
- **Decided:** local audio storage = RustFS. The AI probed before recommending: MinIO's Docker Hub
  images no longer exist; RustFS passed presigned PUT/HEAD/range GET/CORS checks.
- **Caught by the probe:** the AWS SDK signs only `content-length` into presigned PUTs by default, so a
  wrong content type would have been accepted by R2 too. Fixed with `signableHeaders`; mismatches now 403.
- **Built:** shared upload rules (by extension, canonical MIME), `lib/r2.ts` (server-only; R2 or RustFS),
  `createSong` → `createUploadUrl` → XHR PUT with progress → `finishUpload` (key-prefix check, HEAD
  size/type check, then the `mix_versions` row), "Try again" without creating a second song, "No mix yet"
  in the list. 5 new E2E tests (WAV, MP3, no file, 600 MB sparse file, .txt/.aiff).
- **Verified:** progress bar on a throttled 200 MB upload (screenshot at 43%); canary build shows no R2
  secret or S3 code in client chunks. The first grep "found" hits, but they were React's `-canary` version string.
- **AI got wrong:** used refs for render-visible state; the React lint rules flagged it, so it switched to state.
- **UX fix from Ryan's local test:** the bare file input was easy to miss (two songs created without a mix).
  Now a bordered picker with a real button and a "Ready to upload: name (size)" confirmation, the mix is
  required (matches the spec flow; "Skip for now" remains after a failed upload), and the button says
  "Create song and upload". Making the mix optional in the first place was the AI's call, and a bad one.
- **Independent review (separate AI agent) of PR #34 found real issues** that the GitHub review action
  missed ("No issues found"): thrown Server Action errors froze the form on "Finishing…"; `ext in TYPES`
  accepted `x.constructor` (prototype chain); upload access inferred from read access (breaks once share
  links grant reads); retry looped on "already has a mix". All fixed.
- **Server checks now have tests that bypass the browser:** Playwright intercepts and tampers with the
  Server Action JSON (foreign song, prototype extension, 600 MB, string size, foreign key, size mismatch,
  wrong content type at storage, retry without a duplicate song, lost finish response). Mutation-checked:
  removing each of six server checks makes its test fail. Not independently testable yet: the
  own-workspace check (RLS already hides foreign songs; meaningful once share links exist).
- **The GitHub review action was blind:** its `allowedTools` contained only the inline-comment tool (no
  `gh pr diff`/`Read`), with a depth-1 checkout. 4 turns, 12 s, $0.15 per "review". Fix in a separate PR.
- **Fixed review bot, verified:** canary PR #36 with two planted bugs (open redirect, `using (true)` RLS
  policy disguised as an index migration). The fixed reviewer flagged both, correctly. Lesson: the run's
  cost and turn count weren't a reliable "is it reviewing?" signal (the working run was cheaper than the
  blind ones); planting known bugs was.
- **Second gotcha:** the reviewer skips PRs it has already commented on. #34's stale blind "No issues
  found" made re-runs exit in 2–3 turns. Deleting it, then close and reopen, gave a real 6-turn review
  (no issues on the fixed code). Inferred from run behavior; I couldn't read the plugin's rule. In AGENTS.md.

## 2026-11-20: Issue #7, song page (Claude Code)
- **Built:** `/songs/[id]` (RLS read; another studio's song, a missing id and a malformed id all give the
  same 404, so nothing leaks about which songs exist), fresh 1-hour presigned GET per request,
  `<audio>` playback, "No mix uploaded", a `not-found` page, an error boundary for `/songs/**`, list
  titles link to their pages, uploads land on the song page. README describes what works and why.
- **Next 16 drift caught from the bundled docs:** error boundaries get `retry()` (re-fetch), not
  `reset()`, and `error: unknown`.
- **Tests (30 total):** playback verified in the browser (duration decoded, currentTime advances), signed
  URL expiry 3600 s and range support (206), unsigned URL 403, fresh URL on reload, 404 cases, signed-out
  redirect returns to the song.
- **Independent review of PR #37 vs the review bot:** the bot (a real 6-turn run this time) said "No issues
  found". The agent found one medium issue the bot missed: the song page relied on RLS alone, which
  would expose another studio's song on the engineer page once share-link grants exist (ADR 0005). It
  also found a lint warning, a test name promising more than it checked, and always-v1 playback. All
  fixed. Conclusion: the bot catches blatant bugs; it doesn't replace a design-aware review.
- **AI got wrong:** reported "lint clean" while lint had a warning (it was grepping for errors only).
  Lint now runs with `--max-warnings=0`, so a warning fails it.

## 2026-11-20: ADR changelogs (Ryan's suggestion)
- Every ADR now ends with a `## Changelog` (date, change, why, PR/commit), backfilled from git history.
  The convention is in `docs/adr/README.md` and AGENTS.md. Goal: look back later at how solid each decision was.
- From the backfill: 4 of 7 original ADRs were substantially changed by Ryan's review (stack storage,
  upload design, ownership, client access). Two more were amended after reviews or surprises during
  implementation (0003 after the #34 review; 0006 twice).

## 2026-11-20: Week 2 S1 (#42), invite allowlist in the database (Claude Code)
- **Why:** the Week 2 spike found that Supabase's global "signups off" also blocks anonymous sign-ins,
  which share links need. Two more probes: an auth hook works but fails open if it's not configured on a new
  project, and it misses anonymous users adding an email. Ryan chose the DB allowlist (fails closed).
- **Built:** `private.invites`, `guard_auth_users` (before insert/update on `auth.users`),
  service-role-only `invite_user()`; signups and anonymous sign-ins on; the login form allows first
  sign-in for invited emails; the seed script invites before creating. ADR 0004 amended + changelog
  rows on 0004 and 0005.
- **Tests:** 16 new pgTAP + 3 E2E. Mutation-checked: dropping the guard, opening `invite_user` to
  clients, and removing the UPDATE guard each fail tests. Dropping the guard makes the uninvited E2E
  test receive a real sign-in email, which is the regression alarm for the most important security property.
- **Gotcha recorded:** `db:reset` doesn't reload auth config; config changes need a stop + start.
- **AI got wrong:** told Ryan to stop + start the stack after pulling. A restarted stack keeps its DB and
  doesn't apply new migrations, so the seed script's `invite_user()` call failed. `db:start` now runs
  `supabase migration up` before seeding; reproduced the failing case and verified the fix.
- **Independent review of PR #50 found a HIGH issue, confirmed live:** with signups on, an allowlisted
  email with no account yet could be claimed by anyone via the public `/auth/v1/signup` with their own
  password. Ryan asked how, since the app only does magic links. Answer: the auth API is public (anon key),
  and password signup exists whether or not our UI uses it. **The UI is not a security boundary.**
  Fix (Ryan's call): invite creates the account in the same step (`npm run invite`), the login form never
  creates accounts, anonymous users never become permanent, and email changes are restricted. Four API
  attack tests added. A mutation check showed the anonymous-takeover test really depends on the guard
  (my first manual probe of that attack had "failed" for an incidental reason; it is exploitable).
- **AI got wrong:** proposed and built "allowlist-only invites" without modelling the raw API as an
  attacker would. The review agent did; the bot review on #50 hadn't run yet.

## 2026-11-20: Week 2 S2 (#43), share links, engineer side (Claude Code)
- **Decided (Ryan):** store the share token in plain text so engineers can re-copy links ("these are just
  streaming audio links, not bank account numbers"), overriding ADR 0005's hash-only line. Recorded in
  the changelog.
- **Built:** `share_links` (one active per song), `song_access` grants created only by
  `redeem_share_link()`, `has_active_grant`/`can_access_song` helpers, read policies switched to
  members OR active grantees, and a song-page panel (Create / Copy / Revoke, re-copy after reload).
- **Tests:** 28 new pgTAP tests covering the full client lifecycle (redeem → read → revoke → cut off → new link →
  expire), mutation-checked 5 ways; 2 E2E.
- **AI got wrong (twice):** (1) another vacuous test: a client's "attack" insert selected the link id through
  RLS, got zero rows and inserted nothing. Same trap as in #5; fixed with an admin-captured id. (2) The new
  songs read policy re-queried `songs`, which can't see a row inserted in the same statement, so creating a
  song failed. pgTAP missed it (no `insert … returning` test); the E2E suite caught it. Fixed, a regression
  test was added, and the rule is in AGENTS.md.
- **Independent review of PR #52:** nothing exploitable at high or medium severity. It found that a member could
  **un-revoke** a link via the raw API (confirmed live; now refused), plus untested claims: revoking
  cutting off *versions*, grant privacy, and cross-studio revoke. All now tested and mutation-checked (4 more
  mutations caught). Also: token format enforced, link↔song check in grants, share URLs from
  `NEXT_PUBLIC_SITE_URL` instead of request headers, honest "audio already open lasts up to an hour"
  text. Per-row RLS function cost moved to Later #53.
- **AI got wrong:** miscounted pgTAP plans twice (the harmless kind of failure).

## 2026-11-20: Making the bot review trustworthy (Claude Code)
- **Asked:** research why the `code-review` plugin said "No issues found" on #37 and #52 when independent
  reviews found medium issues, then fix it. Write-up: `docs/research/2026-11-claude-code-review.md`.
- **Found (in the plugin's source):** it skips any PR Claude has already commented on, keeps only bugs that are
  certain from the diff alone, and lists "lack of test coverage, general security issues" as false positives.
  Our runs never used Opus, so its multi-agent steps didn't run either. And the action's default auto
  permission mode meant our "read-only" tool list wasn't strict.
- **Changed:** a project-specific prompt (`.github/review-prompt.md`, pointing at AGENTS.md), Opus at high
  effort, strict read-only tools, every push re-reviewed, one comment edited in place, posted by a separate job.
  Cost per push goes up (estimate $1–3); validation is a canary PR after merge.

## 2026-11-21: Review canary + share-URL fix (Claude Code)
- **Canary PR #55 for the new review (#54):** three subtle planted bugs (songs policy re-query that breaks
  `insert … returning`, a song page relying on RLS alone, a vacuous pgTAP attack). The review caught all three with
  correct severities (1 high, 2 medium), then edited the same comment after a fix push (fixed one dropped,
  two "still open"). About $0.47 and 66 s per run. Our own pgTAP regression also caught the policy bug; the other
  two pass every test, which is why the review matters. It pointed out that no CI runs `db:test`.
- **Bug (found by Ryan on production):** share links said `http://localhost:3000/s/…`. `NEXT_PUBLIC_SITE_URL`
  wasn't set for Production, and the code silently fell back to localhost. **AI got wrong:** a silent fallback to a
  plausible-but-wrong value. Now `siteUrl()` falls back to Vercel's runtime `VERCEL_PROJECT_PRODUCTION_URL` and
  ignores localhost values on Vercel; a production build with no URL at all throws instead of guessing.

## 2026-11-21: Week 2 S3 (#44), client share page (Claude Code)
- **Built:** `/s/[token]` (no side effects on load; **Listen** click → anonymous sign-in → redeem →
  `/listen/[songId]`; returning visitors go straight through), the client listen page (RLS-only access,
  fresh signed audio URL, revoked → 404 "This mix isn't available"), and anonymous sessions are never treated as engineers
  (proxy + `getCurrentUser`); "no studio" is now a 404, not a 500 (#9 item).
- **Decided (AI, recorded in ADR 0005):** click to listen rather than signing in on load, so link previews
  (iMessage/Slack/email) can't create anonymous users. A test asserts that viewing the link creates no user.
- **Tests:** 5 new E2E across two browsers (client plays the mix with no account; revoke cuts off; bad
  links; anonymous blocked from engineer pages; engineer opening their own link).
- **AI got wrong:** two pgTAP assertions from #52 counted revoked links across the WHOLE database as admin,
  so they failed once E2E runs had revoked real links locally. Now scoped to the fixture's song; verified on
  a dirty and a clean database.
- **Bot review of #57 (first real one under #54) found a medium issue, fixed:** I'd put `signInAnonymously()` in
  a Server Action, so Supabase saw Vercel's IP and every client shared one 30/hour anonymous limit. Since it signed in
  before checking the token, anyone could exhaust it with junk tokens and block all clients. Now the browser
  signs in (per-visitor IP) and the server only redeems, never creating users. Also: everyone clicks Listen
  (loading the page used to redeem for existing sessions, a write on GET), plus 3 new tests: no grant from loading the
  link while signed in; a replayed redeem without a session creates no user; a replayed engineer action with an
  anonymous session creates nothing, **with a positive control** (the same replay as the engineer does create a link).
- **Also:** `db:start` now removes a stale Docker pid file left by a container restart.
- **Bot re-review:** all four fixed; one new low: the browser trusted `getSession()` (cookie only), so a
  deleted anonymous user's browser would be stuck on "Try again". Now `getUser()` validates and a stale session
  is cleared locally and replaced. The new test deletes the user mid-session (mutation-checked: the old code
  gets stuck).
- **Bot re-review of that fix (medium):** it treated *any* `getUser()` error as a dead session, so a network
  blip, 5xx or 429 signed the browser out and replaced the client's anonymous identity (losing earlier grants) or
  logged an engineer out. Now only "no session" or a 401/403 replaces the session; anything else says "Couldn't
  reach the server" and keeps it. New test fails `/auth/v1/user` once (network, then 500) and checks no new
  anonymous user is made (mutation-checked: fails on the previous code). Lesson: a fix that adds a network call
  adds a new failure mode; test the failure, not just the happy recovery.
- **Share page copy by visitor (Ryan's ask):** reviewed the flow for each visitor; a signed-in engineer was
  told "No account needed". Now the page reads (never writes) the session: your own link → "This is your share
  link" + preview + back to song; another account → "Signed in as …, the mix will be added to this account";
  anonymous → unchanged. Decided: an engineer's grant stays on their real account (no guest option).

## 2026-11-21: Design tokens and UI components, ahead of a Claude Design import (Claude Code)
- **Asked:** tidy colors, type, spacing and components so a `/design-sync` or Claude Design repo import comes
  out clean. Plan shown first and approved.
- **Built:** semantic color tokens (`primary`, `muted`, `subtle`, `line`, `danger`…) and `rounded-control` /
  `rounded-card` in `globals.css` (Tailwind v4 `@theme`), with the same values as before; `src/components/ui/`
  (`Button`/`ButtonLink`, `Input`, `Field`, `ErrorText`, `Alert`, `Card`, `EmptyState`, `PageHeader`,
  `Wordmark`); every page switched over, no raw zinc/red/emerald left; `docs/design-system.md`.
- **Visible changes (small, on purpose):** primary buttons now have a hover shade and pointer cursor; the
  login-link error box has the same padding as the success box, and the login label sits closer to its input
  (same `Field` spacing as the new-song form). Songs list and song page are pixel-identical before and after.
- **AI got wrong:** first draft mapped `--radius-control: var(--radius-control)` inside `@theme inline`, a
  self-reference; radii now live in a plain `@theme` block.
- **After #57 merged:** its `/s` and `/listen` pages moved onto the components too. Not done: dark mode (later issue).

## 2026-11-21: Week 2 S4 (#45), waveform (Claude Code)
- **Decided (Ryan accepted ADR 0010 as drafted):** the engineer's browser measures peaks (2,000 values) and the exact
  duration from the local file while it uploads; `finishUpload` stores them on `mix_versions` (`peaks real[]`,
  `duration_ms int`, both nullable, bounded by CHECKs). Both pages pass them to wavesurfer.js 8.1 over the existing
  `<audio>` element, so the waveform shows at once and audio still streams by range requests. Rejected: decoding on
  every view (downloads the whole file, can crash a phone), a server/queue worker (the old post-processor trap),
  peaks as a JSON file in R2.
- **Built:** WAV scanner (walks RIFF chunks, PCM 8/16/24/32-bit and float, `WAVE_FORMAT_EXTENSIBLE`, 4 MB slices),
  MP3 via `decodeAudioData` (≤ 100 MB), shared `checkWaveform` for the Server Action, `MixCard` + `WaveformPlayer`
  used by `/songs/[id]` and `/listen/[songId]`, duration in the mix meta line. An unscannable or tampered waveform
  never fails the upload: the mix is stored without one and the plain player shows.
- **Tests:** pgTAP (20: bounds, null/NaN/2-D peaks, write-once, who can read), mutation-checked by dropping the
  null-element check (`0 <= all(...)` lets a null through). 6 E2E: stored peaks match a quiet-then-loud 24-bit file
  with a JUNK chunk; clicking seeks and the file is never fetched; unscannable MP3; tampered values dropped; client page;
  a **300 MB WAV uploads with the longest main-thread gap ~45 ms**. Mutation-checked: without peaks wavesurfer fetches
  the file (test fails); one 400 MB chunk freezes the tab ~620 ms (test fails).
- **Process:** this session first worked on a tool-named `claude/project-thread-*` branch. Ryan wants one
  `w<week>/<issue>-<slug>` branch per story, pushed at the start; moved to `w2/45-waveform` and wrote the rule into
  `AGENTS.md`.
- Not verified: Safari/Firefox and a real phone (Playwright runs Chromium only); existing uploads have no waveform
  (no backfill, nothing in production yet).
- **Bot review of #60 (1 medium, 2 low), all fixed:** (medium) MP3s up to 100 MB went through `decodeAudioData`,
  enough decoded PCM to crash a tab mid-upload, the peak loop didn't yield, and "Finishing…" waited on the scan
  forever. Now: 20 MB cap, sliced loop, 10 s grace then save without a waveform (new test stubs a decoder that never
  settles). (low) `1e-50` passed the 0–1 check but Postgres `real` rejects it, failing the upload; now rounded like the
  scanner (new tamper test). (low) ADR body drifted from the code; updated with a changelog row, plus a note that #46
  must not rely on `duration_ms` being set. Both new tests fail on the old code. **AI got wrong:** "never blocks the
  upload" was claimed but only true for WAV; checking a property needs a test of the path that breaks it.
- **Bot re-review (1 low):** my 20 MB MP3 cap comment quoted the mono decoded size; a long 128 kbps stereo MP3 still
  decodes to ~460 MB. **AI got wrong:** a file-size cap doesn't bound decoded memory (bitrate varies). Now capped by
  estimated decoded size (duration from metadata, no decode; ≤ 300 MB, ~14 min). Two small generated MP3 fixtures
  (5 s tone; 15 min at 8 kbps, under 1 MB) prove an MP3 gets a waveform and a long one is never decoded (fails on
  the old code). **Ryan:** "This is why I wanted to do it on the server": later issue #63 for an async server-side
  peaks job (needs an ADR).

## W2: Apply the "Control room" design system (#28)
- **Asked:** apply Ryan's Claude Design system ("Control room") to the app for a more elegant look, and write
  design guidelines into the docs. The artifact was readable directly from the session; no export needed.
- **Built:** dark-first token values with an equal light theme (`prefers-color-scheme`), new tokens
  (`surface-raised`/`-sunken`, `accent-*`, `focus-ring`, `waveform-*`, `playhead`), Hanken Grotesk + JetBrains Mono,
  6/10px radii, a type scale (`text-display`/`title`/`heading`, 15px body), 960px shell, a global amber focus ring.
  `Button` gains `secondary` (now the default) and `ghost`; every page's one main action is now explicitly
  `variant="primary"`. Waveform sits in a sunken well; amber is only the playhead. Wordmark gets meter bars.
  `docs/design-system.md` rewritten as the rulebook; pointers in `PROJECT.md` and `AGENTS.md`.
- **Decided:** the design's review components (Player, Comment, VersionSwitcher, ApprovalBar…) are not built here;
  their tokens get added with the story that first uses them. Light/dark follows the OS (no toggle).
- Not verified: Safari/Firefox; the native `<audio>` controls follow `color-scheme` but still look like the browser's.
  The waveform reads its colours once at mount, so switching OS theme mid-page leaves it in the old colours until reload.

## W2 S5: Timestamped comments (#46)
- **Asked:** next story after #28. Proposal first; Ryan then shaped the UX in the thread before any code.
- **Decided (Ryan):** focusing the composer captures the playhead as a time pill; playback never moves it, only a
  seek does (intentional, and a seek re-adds a cleared time, so no "Add time" button); the pill's × makes a whole-mix
  comment; clicking the waveform while paused seeks and never resumes playback; typing never pauses playback. The
  draft gets its own mark on the waveform that coexists with the playhead at the same time.
- **Decided (AI, accepted in the proposal):** engineers can comment too; everyone picks a display name (no email shown to
  clients); no Realtime (refresh); no edit/delete yet.
- **Built:** `comments` table + RLS via `can_access_song`, column-limited inserts, composite FK version↔song,
  `addComment` Server Action, `MixReview` (composer + list) on both pages, pins on a rail above the waveform, a hollow
  draft pin + dashed line under our own playhead (wavesurfer's cursor is off so we control the layering).
- **Tests:** pgTAP 22 for comments, mutation-checked with 8 loosened variants (read policy open, insert check open,
  author check dropped + all columns granted, update/delete granted, anon granted, plain FK…); each fails at least one
  test. 2 E2E: client comments at 1:23 → engineer sees it and clicking seeks there without playing; the draft rules
  (seek moves it, × clears it, seek re-adds it, Esc cancels, whole-mix comment via ⌘/Ctrl+Enter).
- **AI got wrong (caught before commit):** the first draft put the dashed draft line and the playhead at the same height,
  so the 2px playhead hid the 1px line completely; now the playhead spans only the bars. The textarea showed the
  global focus ring inside the composer's own focus border.
- Not verified: Safari/Firefox, a real phone, Realtime (not built), screen-reader pass beyond labels.
- **Bot review of #68 (1 medium, 2 low):** (medium) `author_user_id ... on delete cascade` would let an anonymous-user
  cleanup erase client feedback; now `on delete set null`, with a pgTAP test that fails on cascade. (low) the name couldn't
  be changed after the first comment; now "Posting as … · Change name". (low) `author_name` can be spoofed by anyone
  with the link: Ryan filed it as later #69 (server-derived Studio badge), plus #70 (engineer profile to set the name
  up front). **AI got wrong:** chose cascade by habit without thinking about throwaway anonymous users.

## W2 bug: posting a comment stopped playback (#72)
- **Asked (Ryan):** file it as a bug (a UX gap in the #46 spec: nothing said playback must survive a post) and fix it
  now; posting should be a background request with no page reload.
- **Cause (confirmed with a failing E2E on main):** the `addComment` Server Action wrote cookies (saving the display
  name), so Next re-rendered the route; the page re-signed the audio URL and the new `src` reloaded `<audio>`.
- **Built:** `POST /api/comments` Route Handler (same `checkComment`, same RLS-checked insert, returns the row), called
  with `fetch` from `MixReview`; the Server Action is gone. The Route Handler checks `Origin` and a JSON content type
  itself (against the Host / x-forwarded-host header, like Server Actions), since Server Actions did that for us. `MixReview` keeps the first audio URL for the page view, so any other
  refresh can't stop playback either (MixCard keys it by version). `COMMENT_COLUMNS` shared by both selects (asked by
  the #69/#70 thread).
- **Tests:** E2E plays the mix, posts twice (first post saves the name), asserts no RSC/Server Action request, same
  `<audio>` and URL, never paused, time kept advancing, comment in list and pin; a second test checks the endpoint
  refuses a cross-site Origin, a form post, and no session.
- Not verified: Safari/Firefox, hosted (the comments migration may not be applied there yet). A page left open past
  the URL's 1 h expiry now needs a reload (before, any re-render happened to re-sign it).
- **Bot review of #74:** (medium) the first CSRF check compared Origin with `nextUrl.origin`, which outside Vercel is the
  configured hostname, so posts from 127.0.0.1, a LAN IP or a reverse proxy got 403 (reproduced with curl). Now compares
  the Origin's host with the Host header; E2E covers 127.0.0.1. (low) the frozen audio URL could expire mid-review.
- **Asked (Ryan):** fix the low too: when the URL is expired, fetch a new one and update the player in place.
  **Built:** `GET /api/mixes/:id/playback` (RLS-checked read of the version, then sign; 401/404) and
  `useFreshAudioUrl`: re-signs before playing or seeking a URL older than 50 min, and on an audio load error; keeps the
  position and play state, doesn't move a draft's time; a second error within 30 s shows "Reload the page".
  **AI got wrong:** two URLs signed in the same second are identical, so swapping `src` did nothing; now it calls
  `load()` then. E2E: Playwright `clock.setFixedTime` for the 51-minute case, a route that 403s the first audio request.
  **AI got wrong:** assumed `nextUrl.origin` reflects the browser's host.
- **Bot review of the re-signing (1 medium, 3 low):** (medium) the endpoint's auth test used random ids, so it couldn't
  fail; now a real version: owner 200, a client with an active link 200, another studio 404, a client after revoke 404,
  and it fails (404 expected, 200 received) with the mix_versions select policy loosened to `true`. (low) a fresh URL
  that also failed left the hook `busy` forever with no message; fixed, with an E2E that failed on the old hook. (low)
  ADR 0003 updated with a changelog row. (low) clients can re-sign any version they can read:
  **Decided (Ryan):** allowed, recorded in ADR 0003.

## Spike #73: loudness-based waveform (for #65)
- **Asked:** research computing waveform bars from RMS or short-term loudness instead of sample peaks, libraries
  welcome. Spike doc + prototype in `docs/spikes/2026-11-21-loudness-waveform/`; no production code changed.
- **Found:** per-slice K-weighted (BS.1770) loudness in a 400 ms window, on a dB scale relative to the track (adaptive
  8–24 dB window), shows sections that sample peaks hide. Our ~40-line analyzer matches `ffmpeg ebur128` within 0.1 LU.
  It fits the existing upload scan (300 MB WAV: 2.5 s vs 1.5 s), but chunks hit 50–60 ms, so 2 MB chunks or a Worker.
  No library fits better: they need a fully decoded file or give whole-file numbers only.
- **Proposed (RG to decide):** ADR 0010 amendment with a nullable `mix_versions.loudness real[]`; display falls back
  to peaks.
- **AI got wrong (caught in the prototype):** the first synthetic "cymbal wash" was a random walk, all subsonic energy,
  which made the chorus look quieter; and the first master was squashed to 1 LU LRA. Both regenerated.
- Not verified: real music (music downloads are blocked in the cloud session; RG to run `render.mjs` on the #65 file),
  Safari/Firefox timings, a Web Worker version.

## W2: Engineer profile + Studio badge (#70, #69)
- **Asked (Ryan):** pull #69 and #70 out of `later` into Week 2, plan them together, show the plan first. Approved
  ("go ahead and implement the profile page"); built the badge too, as planned, in its own commit.
- **Decided:** ADR 0011 (Proposed). `public.profiles` holds an engineer's display name (self-only RLS, anonymous users
  can't have one, only `display_name` writable, backfilled from user metadata). `comments.author_is_studio` is a stored
  column set by a `BEFORE INSERT` trigger from workspace membership (not a view: cheaper reads, and the badge survives
  the author leaving). The trigger also sets an engineer's `author_name` from their profile. Clients keep their name
  in user metadata.
- **Built:** `/profile` page (Server Action), shared `SiteHeader` with a Profile link, composer shows "Posting as … ·
  Change in profile" for engineers, Studio tag in the comment list (neutral StatusBadge look).
- **Tests:** pgTAP `profiles.test.sql`, `studio_badge.test.sql`; each confirmed failing with its policy/trigger
  loosened (badge trigger trusting grant holders: 4 failures). E2E `profile.spec.ts` and a Studio tag test in
  `comments.spec.ts` (client using the engineer's name, raw API with `author_is_studio: true`). Full suite: 71 passed.
- **AI got wrong:** a profile upsert would send `user_id`, which isn't in the column grant; now update-then-insert.
  The profile Card's aria-label clashed with the field label in Playwright.
- Also filed `later` issues for the profile page (#75–#82) and the listen-page header (#83); closed #17.
- Not verified: hosted (both migrations need the comments migration applied first), Safari/Firefox.
- **Bot review of #98 (4 low):** fixed (1) every engineer comment tried a profile insert that failed on the primary key;
  now `upsert … ignoreDuplicates` (insert … on conflict do nothing: no error, still only `display_name` sent; no
  `profiles_pkey` errors in the DB log after the E2E run). Fixed (2) pgTAP now covers a studio member with no profile
  (keeps the typed name, gets the badge); fails 3 tests with the trigger's null guard removed. **Decided (Ryan):**
  ignore (3) "Change in profile" losing a draft; ADR 0011 accepted (4).

### 2026-11-21: #86 competitive analysis spike
- **Asked:** compare Mixup, Samply, Pibox, Filepass, Dropbox Replay, DISCO and others on versions, approval, loudness
  matching, sharing, downloads, payment and pricing; recommend for #85, #87, #89–#94. Docs only, 2-hour timebox.
- **Got:** `docs/research/2026-11-competitive-analysis.md`. Engineer-focused newcomers (Mixrounds, Soneam, ClearMix,
  Opusonix) already ship loudness-matched A/B, approval and pay-to-download; in none of the dedicated review tools read does a client need an account or pay.
- **AI got wrong / limits:** competitor sites were blocked from the cloud container, so pages were read through a web
  fetch tool; some facts come from third-party listings or competitors' posts (marked). Mixup's "starred current
  version" wasn't found on its public pages. No trial accounts used.

## W2 S6: Production run-through + Week 2 review (#47)
- **Asked (Ryan):** start #47 (plan first), draft the check-in, then run the Week 2 review; along the way add a Later
  triage step, a weekly kickoff, priority/severity labels, and fix the bot's lows on the dev-guide PR #84.
- **Decided (Ryan):** review and kickoff are separate; the week's goal is set at kickoff; no pull-in limit; triage sets
  `p1`–`p3` and, for bugs, `sev:*`; `ready` gates story work; GitHub's default labels replaced by `type:*` and close
  reasons. Week 3 gets #87, #90, #93, #71, #79 and #65 (loudness waveform); #63 stays Later; #62 unplanned.
- **Done:** every open issue labelled (type, needs-adr, priority; #62 sev:low); both triage filters empty.
- **Production run (Claude):** from the Claude desktop app's built-in browser on Ryan's Mac, after he signed it in. The
  cloud session can't reach production (egress proxy). Generated the test WAV in the page and set it on the file input,
  so no real music was used. The client side ran through the raw API with an in-memory anonymous session, because the
  built-in browser has one cookie jar and the engineer had to stay signed in.
- **AI got wrong:** advised Ryan to run `migration repair` after a hand-run migration without first checking that hosted
  matched the file (the bot caught it on #84). Lost the client's token on a page reload, so "the existing client is cut
  off after revoke" wasn't checked on production (pgTAP covers it). First suggested closing #65 as a duplicate of #73;
  the spike made #65 the decision issue instead.
- Not verified: the home page's new line visually (needs the local stack); the client UI on production by Claude.

### 2026-11-22: #62 share-page error flash (PR #109)
- **Asked (Ryan):** open a PR for the existing #62 fix branch, then fix the review's low about test coverage.
- **Cause (confirmed):** `redeemSharedMix` ended with `redirect()`, which throws inside the Server Action; the client's
  bare `catch` around `await redeemSharedMix()` turned it into "Couldn't reach the server" for one frame before the
  navigation. Fix: the action returns `{ songId }` and the button calls `router.push`. Lesson: don't `redirect()` from
  a Server Action that a client calls inside `try/catch`, or rethrow framework errors there.
- **Tests:** `watchErrorFlash()` in `client-share.spec.ts` records any `ErrorText` during a successful open, in the
  anonymous client, owner "Preview as client" and other-engineer "Listen" tests. With the fix reverted, all three fail
  with that message; with it, the spec passes (10/10). RG checked the non-owner engineer case by hand.
- **AI got wrong:** the fix was first committed on a tool-named branch (`claude/issue-62-…`); the commit was
  cherry-picked unchanged onto `w3/62-share-error-flash`. The first test only covered the anonymous client and one string.
- **Decided (Ryan):** drop the review's other low (button may read "Listen" again before /listen loads); no `later` issue.

### 2026-11-22: #108 preview share links point to production
- **Asked (Ryan):** fix #108 (first said #110, which is a merged docs PR; corrected to #108).
- **Cause:** `siteUrl()` preferred `NEXT_PUBLIC_SITE_URL` (the production URL on Preview too), then
  `VERCEL_PROJECT_PRODUCTION_URL`; neither varies per preview deployment.
- **Decided (Ryan):** on `VERCEL_ENV=preview`, use `VERCEL_URL` (set by Vercel, not by the request) rather than a
  Host header + allowlist, keeping ADR 0005's "no request headers" rule. The link is the deployment's unique URL, not
  the branch alias. ADR 0005 amended. Trade-off (raised by the Claude review): a link copied on a preview needs a
  Vercel login, so client links come from production; the old page comment said previews pointed at prod on purpose.
- **Tests:** selection moved into a pure `pickSiteUrl(env)` (`site-url-rules.ts`) tested by `unit/site-url.spec.ts`
  (`npm run test:unit`: Playwright runner, no browser, stack or dev server). With the preview rule removed, the preview test fails; with it, 5/5 pass.
- **Not verified:** a real preview deployment; whether the Supabase redirect allowlist accepts preview URLs for login.

## W3 kickoff (2026-11-22, #10)
- **Asked (Ryan):** run the Week 3 kickoff; write a story for loudness-normalized playback, and discuss whether it needs
  a spike first.
- **Decided (Ryan):** goal as in `PROJECT.md`. No loudness spike: the design went straight into an ADR 0010 amendment
  (measure per-slice loudness, integrated LUFS and sample peak at upload; matched playback through Web Audio, −1 dB
  ceiling, +12 dB cap built into the target, `crossorigin` on every song, only for songs with 2+ measured versions, toggle on by default) plus an ADR 0003 note
  (`crossorigin` audio; bucket CORS unchanged because production is on `*.vercel.app`), PR #112. A new upload becomes
  current. Studio members and a comment's own author can resolve it. Stretch stories stay in the week.
- **Done:** new stories #113 (upload v2), #114 (measure loudness), #115 (resolve), #116 (client-comment email, needs an
  ADR); #91 rewritten and pulled in; Out of scope / Done when added to #71, #87, #90, #65, #79; CORS step on #16;
  #10 has the goal and the ordered checklist. Ryan adds `ready`.
- **AI got wrong:** first said bad CORS would make Web Audio play silence. With `crossorigin` set, it makes the audio
  fail to load; silence only happens when the attribute is missing. Also overstated the CORS change: production
  already matches `*.vercel.app`.
- **Found:** the epic had no story for uploading a second version (`finishUpload` hardcodes `version_number: 1`).

### 2026-11-22: Week 3 scope cut (#10)
- **Asked (Ryan):** add comment edit and delete before resolve; then punt all comment, resolution and notification work
  to Week 4, behind ADRs.
- **Decided (Ryan):** Week 3 = #71, #113, #87, #90, #65, #114, #91. Moved to Week 4: #115 resolve, #116 client-comment
  email, #79 settings, new #121 edit and #122 delete. New ADR issues #119 (comment changes: who may edit, delete,
  resolve; trigger vs definer functions) and #120 (sending email), drafted for the Week 4 kickoff.
- **Found:** column grants apply to every `authenticated` user, so author-only edits and member-or-author resolves
  need a trigger or definer functions; #115's original Done when assumed grants alone.

### 2026-11-22: #118 unit tests that run and cover the src/lib rules
- **Asked (Ryan):** review the test procedure after #108 added `test:unit` ("a suite that never gets run is useless; so is
  a suite with one test"). Recommendation approved: keep it, run it, give it real tests.
- **Done:** root `npm run check` (lint + typecheck + `test:unit`) is the verify step in `AGENTS.md`, `docs/development.md`
  and the PR template; #71 amended to run `test:unit` before `db:start`. Rule: every edge case of a pure `src/lib`
  function gets a unit test; E2E keeps one test per rule proving the server enforces it. Review prompt flags missing ones
  (takes effect after merge: it is read from the base branch). 5 → 36 unit tests, ~1 s. Review follow-ups: `SHARE_TOKEN` tests; over-limit size rounds up (500 MB + 1 byte read "500 MB").
- **Found:** an open redirect in `safeNext`: `/%09/evil.example` passed the prefix checks, and `new URL()` drops tabs and
  newlines, so the callback redirected to `//evil.example`. Fixed by resolving against a dummy origin and refusing any
  other origin; the new test fails on the old code.
- **Left alone:** a file named just `wav` (no dot) counts as a WAV; harmless. WAV header parser tests need
  `readWavFormat` exported (`later` issue #125).

### 2026-11-22: #71 CI on every PR
- **Asked (Ryan):** start #71 (first Week 3 story).
- **Done:** `.github/workflows/ci.yml`, one job: `npm ci`, `npm run check`, build, `db:start`, `db:test`, `test:e2e`
  (Chromium, including the 100 MB slow-upload test). ~5 min per run. Runs on pull requests and pushes to `main` (not on
  every branch push, which would run each PR commit twice). Playwright report uploaded on failure; CI retries a failed
  test once and records a trace. Studio is skipped in CI. Red check shown once each for lint, a unit test, a pgTAP test
  and an E2E test, each reverted in the PR.
- **Decided (AI, for Ryan to overrule):** no Docker image cache. Measured: pulling Supabase's images takes ~50 s;
  restoring and loading the 1.8 GB cached tarball took ~60 s, and saving it costs ~70 s on each miss.
- **AI got wrong:** the first image cache path had `..` in it, which actions/cache refuses, so it silently saved
  nothing; and editing `db-start.sh` while it ran locally broke that run (bash reads scripts as it goes).


### 2026-11-22: #113 upload a new version (v2, v3…)
- **Asked (Ryan):** start the next story (#113, second in the Week 3 checklist).
- **Done:** "Upload a new version" card on the song page (members only; not on `/listen`), sharing the new-song form's
  file picker, progress bar and upload hook (`src/components/mix-upload.tsx`). `createUploadUrl` / `finishUpload` moved to
  `src/app/songs/upload-actions.ts` and take any song in the user's own workspace. The latest version plays on the song
  page and the share link; comments stay with their version. ADR 0003 amended. No migration: the existing
  `unique (song_id, version_number)` and insert policy already enforce it (new pgTAP file proves both, and fails when loosened).
- **Decided (AI, for Ryan to overrule):** the number is claimed in the key at `createUploadUrl` (so the key has the real
  `v{n}`) and the unique constraint settles a race at finish. The loser is told and "Try again" re-uploads under the next
  number. Rejected: a definer function that locks the song row (the insert happens minutes after the claim, so a lock
  can't span it) and copying the object server-side to a new key on conflict (more failure modes for a rare race).
- **AI got wrong:** the first version of the hook re-uploaded after a lost finish response, which would have saved the
  same file as v2 and v3 (before, a duplicate v1 was harmless). Now a retry re-sends the finish for the same key.

### 2026-11-22: #87 listen to any version
- **Asked (Ryan):** start the next Week 3 story (#87, third in the checklist).
- **Done:** a version switcher (the design system's VersionSwitcher, a segmented radio group) at the top of the mix card
  on the song page and `/listen` once a song has 2+ versions. Switching keeps the same `<audio>` element: it signs the
  picked version's URL with the existing `/api/mixes/:id/playback` route (RLS-checked, ADR 0003 unchanged), then restores
  the position (clamped to the new length) and play/pause. Waveform and comments switch to that version's; a comment
  posts to the version on screen. `?v=N` opens a version (pure `pickVersion` in `version-rules.ts`, unit-tested); an
  invalid N opens the latest. Uploading a new version drops `?v` and opens the new one. No migration, no RLS change.
- **Decided (AI, for Ryan to overrule):** the page sends every version's peaks and comments (one query) and signs only
  the opening version's URL, so a switch costs one small request. The URL follows with `replaceState`, so Back leaves
  the page instead of stepping through versions. An unsent draft survives a switch. The switcher sits in the mix card,
  not the page header as in the design, because the player state lives there. 7+ versions scroll sideways (no "Older" menu).
- **AI got wrong:** after an upload with `?v=1` in the URL, `router.replace` to the bare path was served from the router
  cache and kept v1 open; now it clears `?v` with `replaceState` and calls `router.refresh()`.

### 2026-11-22: #147 mockups before UI stories are ready
- **Asked (Ryan):** lightweight process so UX/UI stories have wireframes or mockups he reviews before `ready`. Trigger:
  #87 shipped the design system's segmented VersionSwitcher; Ryan had pictured a dropdown (#142).
- **Done:** `needs-design` label (blocks `ready`, Ryan removes it); Definition of Ready and kickoff step 2 in
  `docs/plan.md`; `## Design` section in the feature template; rule in `AGENTS.md`. #142 labelled as the first case.
- **AI got wrong:** the proposal put design review in kickoff step 1, but stories are only written in step 2, so it
  lives there instead. Ryan decided bugs and his direct asks are exempt unless they change a layout; label added to
  `scripts/bootstrap-github.sh` (both from the Claude review). #87 passed the old "UX that matters is decided" line because a design-system component
  existed, though nobody had seen it on the real screen.

### 2026-11-22: #90 pick a song's current version
- **Asked (Ryan, via the coordinator):** build #90, the next Week 3 story. It changes what users see and had no
  mockup, so the session made two first (Claude Design canvas): A, a "Make vN current" button in the mix's file row;
  B, a status line under the picker. Ryan picked A.
- **Done:** `songs.current_version_id` (composite FK to `mix_versions (song_id, id)`, `on delete set null` of that
  column only), backfilled to each song's latest version; members may update only that column (column grant + update
  policy on the row's own `workspace_id`); an invoker trigger makes each upload current unless a higher number already
  exists. `POST /api/songs/:id/current-version` (fetch, like comments, so the player keeps playing). The picker tags
  the current version, the song page offers "Make vN current", and the song page, `/listen` and the song list open on
  or show it (`pickVersion`'s default is now `currentVersion`). pgTAP `current_version.test.sql`; E2E in `versions.spec.ts`.
- **Decided (AI, for Ryan to overrule):** the trigger rather than a second statement in `finishUpload`, so upload and
  "make current" are one step and cover the new-song flow too; out-of-order finishes keep the highest number. The tag
  uses the design system's badge radius (`rounded-control`), not the mockup's full pill.
- **AI got wrong:** the new FK made `songs` → `mix_versions` embeds ambiguous for PostgREST; the three queries now name
  `mix_versions!mix_versions_song_id_fkey`. The first branch was cut from a stale `origin/main` and was reset.

### 2026-11-22: #142 version picker as a dropdown
- **Asked (Ryan):** mockups for #142 (needs-design), then implement the one he picked: variant B, a custom menu in the
  mix card (canvas https://claude.ai/artifact/AozmT92X35Pxo2uXt52VFj, his pick in a #142 comment).
- **Done:** the design system's VersionSwitcher changed to a dropdown in Claude Design first (bundle, CSS, README,
  preview, ListenScreen), then the app: `version-switcher.tsx` is a button showing `v{n} · date` that opens a listbox,
  newest first, with file names; the current version keeps its Current tag (#90). `newestFirst` in `version-rules.ts`
  replaces `byVersionNumber`. E2E finds the picker by its button and listbox roles and adds a keyboard-only switch.
  Switching logic unchanged.
- **AI got wrong:** the global focus-visible rule drew a ring around the whole list while arrowing; the listbox now
  skips it (unlayered rule in `globals.css`), since the highlighted option's tint and ring show focus. A GitHub comment
  (Ryan's pick) didn't reach the thread, so the AI didn't see it until he asked.

### 2026-11-22: #65 loudness-based waveform
- **Asked (Ryan, via the coordinator):** "pick up the next story", #65 (`ready`, p1). The layout doesn't change (only bar
  heights), and the look is spike #73's row F, which Ryan chose at the kickoff; no separate mockup was made.
- **Done:** nullable `mix_versions.loudness real[]` (−70…+6 LUFS, one per peak, needs peaks; CHECK-bounded, pgTAP); the
  scanner adds per-slice K-weighted energy in the same pass as peaks (`LoudnessMeter` in `src/lib/loudness-rules.ts`), WAV
  chunks down to 2 MB; `checkWaveform` drops only the loudness when it's invalid; `barHeights()` (400 ms energy average,
  8–24 dB adaptive window from the 99th percentile, 12 % floor, 0 for silence) feeds wavesurfer on the song page and
  `/listen`; null loudness falls back to peaks. Integrated LUFS and sample peak stay with #114.
- **Measured:** 300 MB 18 min 24-bit WAV in Chromium: 1.5 s → 2.4 s total, longest main-thread gap 25 → 28 ms (2 MB
  chunks); 4× CPU throttle 98 → 106 ms. Synthetic master vs `ffmpeg ebur128` momentary: median 0.3 LU, p90 1.1 LU (our
  window is slice-aligned and centred, ffmpeg's ends at t).
- **AI got wrong:** the loudness CHECK required `peaks is not null` without a `loudness is null or` guard, so every
  row without a waveform failed it (CI pgTAP caught it; this session couldn't run it). The bot review found the K-weighting filters decaying into
  subnormal floats after audio stops: 30 s of tone + 10 min of silence scanned in 9.3 s with 132 ms chunks; flushing
  tiny state to 0 made it 1.2 s / 18 ms. Also NaN/Infinity samples now count as silence. A unit test expected the quietest level of a 12 dB spread above the floor; the window is defined so the
  5th percentile sits at the floor. Not verified here: `db:test` and E2E (Docker Hub rate-limited the Postgres image in
  this session; CI runs both), and RG's real test file.

### 2026-11-22: #114 measure each version's loudness (in PR 161 with #65)
- **Asked (Ryan):** ship #114 together with #65 in PR 161. Done on the same branch (`w3/65-loudness-waveform`), so the
  PR closes both; main (#142 dropdown) merged in first.
- **Done:** `integrated_lufs` (−70…+6, null when silent) and `sample_peak_dbfs` (−120…+24) in the same migration as
  `loudness`, plus a CHECK that an integrated value needs its peak. The meter keeps 100 ms block energy and computes
  BS.1770 gated integrated loudness; the sample peak is the largest raw slice peak. `checkWaveform` drops a bad pair,
  never the waveform. The song page shows "−9.7 LUFS · −0.3 dBFS" (mono, its own line under the file name) to members
  only; the client page payload leaves the numbers out. Older versions show "Not measured".
- **Measured:** integrated loudness equals `ffmpeg -af ebur128` to 0.1 LU on 5 files (synthetic master WAV/MP3, sparse
  solo, premaster, tone + silence). MP3 sample peak reads 0.0 dBFS where ffmpeg says +2.5: Chromium's decoder clamps to
  ±1, which is also what the browser plays. 300 MB scan: 2.8 s, longest gap 29 ms.
- **AI got wrong:** first put the numbers at the end of the file row; on a phone that squeezed the file name to one
  letter, so they moved to their own line. The #65 tamper E2E expected the old admin row shape and would have failed in CI.
- **Verified here this time:** the local stack started (Docker Hub limits had reset): `db:test` passes and the new CHECK
  tests fail with the constraints dropped; all 84 E2E pass.

### 2026-11-22: #91 loudness-matched playback when switching versions
- **Asked (Ryan):** "implement 91". #91 had no mockup, so two placements were shown first; RG picked **A** (switch on the
  version picker row). Recorded in #91's `## Design` and `docs/specs/91-loudness-match/`.
- **Done:** `matchGains()` in `src/lib/loudness-rules.ts` (ADR 0010 rule, 0.1 dB, null + unmeasured list otherwise),
  computed in `MixCard` on the server, so the client's page gets `gain_db` per version but not LUFS/peak (the listen
  page now reads both columns for this). `useLoudnessMatch` builds `MediaElementAudioSourceNode → GainNode` on the
  first Play, only on songs where matching applies, resumes the context on every Play, sets
  `navigator.audioSession.type = "playback"`, and ramps gain changes over 30 ms. The gain follows the version whose URL
  is on the element (`srcVersion` from `useFreshAudioUrl`), so a switch changes level when the new audio starts.
  `crossOrigin="anonymous"` on every `<audio>`. New `Switch` component; the preference lives in `localStorage` via
  `useSyncExternalStore` (works with storage blocked). Studio-only note names unmeasured versions.
- **AI got wrong:** the first E2E expected the ceiling to set the target, but two sines at −20 and −2 dBFS hit the
  +12 dB cap instead; and a "LUFS not in the client page" check matched an unrelated "-2" in the dev HTML (and the
  page's props aren't in the HTML after a client-side navigation). Both fixed.
- **Verified here:** `npm run check`, `npm run build`, all 87 E2E against the local stack. The E2E taps the GainNode with an
  analyser: with `crossorigin` removed it reads RMS 0 (silence) and fails, so it really proves CORS against RustFS.
  **Not verified:** the Vercel preview (behind Deployment Protection) and production CORS on real R2, desktop Safari,
  and an iPhone with the silent switch on: RG's checks in #91.
- **Bot review of PR 164 (all three fixed):** (1) the element was routed into Web Audio on the `play` event even if the
  context never started (Safari may not count `play` as a gesture), which would play silence. Now the context is
  created and resumed on `pointerdown`/`keydown` and the element is routed only once the context is `running` (also on
  `statechange`); until then it plays at its real level. Headless Chrome runs every context, so the E2E stubs a context
  that stays suspended. (2) The AudioContext is now closed on unmount. (3) A silent or under-400 ms version was called
  "uploaded before loudness was measured"; `matchGains` now returns `silent` separately and the note says "silent or too
  short to measure".
- **Bot re-review (fixed):** touch `pointerdown` isn't a user activation, so the hook now listens for mouse
  pointerdown, touch pointerup, touchend, click and keydown, only inside the player (`[data-player]`), so typing a
  comment doesn't start iOS's audio session. Routing mid-playback ramps from 1.0. The switch reads "real level" while
  the song plays unrouted. The note no longer says "upload it again": an upload always adds a new version. Whether old
  unmeasured versions should block matching forever (ADR 0010 says "re-uploading a version measures it", but nothing
  replaces a version) is an ADR call for RG.
- **Decided (RG):** keep the rule (any unmeasured version turns matching off for the song); backfill is `later` issue
  #166. ADR 0010 corrected: an upload never re-measures an old version.

### 2026-11-22: #95 approval design spike (with Ryan)
- **Asked (Ryan):** work through #95 together, interactively; output a design, mockups and a draft ADR, no code.
- **Decided (Ryan):** an approval survives new uploads and current changes (shown as "Approved v3 · v4 in review");
  only the current version can be approved; listeners aren't approvers: one approver per song, invited by email by
  the engineer, signs in to approve (engineers inviting people is new scope); per-song approval, no project flag; no
  "Request changes" yet; only the approver withdraws; green Approved tag beside Current. Data shaped so "many
  approvers, any one may approve" is a lifted limit; consensus not planned and not designed for.
- **AI got wrong:** first proposed "any named share-link client can approve" (Ryan: a band's point of contact is the
  only approval that counts). Then proposed amending ADR 0004 to allow allowlist-only invites, which would reopen the
  PR #50 pre-claim hole; the ADR draft instead refuses password signups in the guard trigger. Also proposed deriving
  the approved status from a rule over the log; Ryan asked if it was overkill, and for single or any-one-of-many
  approvers it was, so it was dropped.
- **Output:** `docs/spikes/2026-11-22-approval/` (decisions, state diagram, 7 mockup frames in both themes),
  ADR 0015 (Accepted; tightened after the Claude review: approve takes the version id, withdraw only by the approver
  who approved, approver changes logged).
### 2026-11-22: #163 E2E in parallel
- **Asked (Ryan):** CI is getting slow; add workers? Picked: per-worker users + skip Realtime.
- **Measured:** E2E was ~210 s of a ~330 s run (84 tests, ~3 s each, none dominant). A 3-worker trial failed 17 tests:
  everyone signed in as `dev@`, and Supabase allows one email per user per second. Mailpit was not the problem (lookups
  are by recipient).
- **Done:** `e2e/users.ts` gives each worker its own users, seeded by global setup; `workers: 3`. Three tests assumed
  they ran alone (global anonymous-user counts, deleting "the newest" anonymous user) and now check this browser's
  session and this song's grants. One keyboard test pressed Enter before ↓ had landed; it now waits. Realtime skipped.
- **AI got wrong:** first blamed #162's PNGs on the docs-only rule; the PR had a merge conflict, so no CI ran at all.
- **Review fix:** the Claude review showed two security tests had lost their global proofs ("redeem creates no users",
  "Listen creates exactly one"). They moved to `client-share.serial.spec.ts`, a project that runs after the parallel one.
- **Sign-in reuse (Ryan: "Yes, in this PR"):** `signIn()` keeps each user's first session per worker and reuses it
  (local E2E ~180 s → ~135 s). First try looped (`ERR_TOO_MANY_REDIRECTS`) after a test signed out: a revoked session
  still passes the proxy's `getClaims()` but fails pages' `getUser()`, so /songs ↔ /login bounce. The helper now checks
  the session with Auth first. The app bug itself is #167.
- **AI got wrong:** reported ~4 min from one CI run; three runs showed 4.2–5.5 min (runners vary a lot).
- **E2E on the production build (Ryan: "do this"):** CI's E2E now runs against `next start` on the build the job
  already makes (env file copied before the build). Local full E2E ~135 s → ~56 s. Two tests leaned on dev-mode
  slowness: the URL re-sign test got the same signed URL back within one second, and the keyboard test's parked
  mouse highlighted an option on hover. Both fixed in the tests.
- **Third CI run red:** the 300 MB WAV test's main-thread budget (<250 ms) hit 260–289 ms. With the faster server, that
  CPU-heavy test overlapped other workers' browsers on a 4-vCPU runner. It moved to `waveform.serial.spec.ts`; the
  serial project now runs with `workers: 1` (before, two serial files ran side by side). Also from the review: only the
  explicit `E2E_SERVER=start` (set on CI's E2E step) switches to the build, not any shell with `CI` set.
### 2026-11-23: #85 roles and permissions (ADR)
- **Asked (Ryan):** do #85, the last Week 3 item. Output is a draft ADR plus a pgTAP plan, no code.
- **Found:** `workspace_members.role` is never read; every studio right is `is_member`. ADR 0015 already settled
  approval as a per-song grant with no self-approval, which contradicts the brainstorm's "Owner can approve".
- **Drafted:** ADR 0012 (Proposed): studio roles owner/admin/member for people in the studio, per-song grants
  (share-link listener, ADR 0015 approver) for everyone else; one `has_studio_right` function holding the matrix,
  introduced by #19 rather than now, since nothing distinguishes the roles yet. Download is a link switch (#92),
  payment a separate check (#94), album scope left to #89.
- **AI got wrong:** the issue says "ADR 0011", which was already taken by engineer profiles; 0012 was the reserved number.
- **Approvers (Ryan):** listeners stay no-login; torn on approvers, asked for account-vs-guest trade-offs. Picked guest
  approver links (bind to the first browser, typed name, receipt email to the engineer-typed address). ADR 0015 amended
  (invite/sign-in machinery dropped, never built), ADR 0004 exception withdrawn, #169 rewritten. Ryan asked about
  converting approvers later: email is joined to the guest, but it's transactional; conversion only by opt-in, legal
  check in #146.

### 2026-11-23: #173 flaky 300 MB upload timing test
- **Asked (Ryan):** main's check failed after #165; flaky or real?
- **Found:** flaky. The 250 ms main-thread budget measured 36–326 ms on the same code across the day's CI runs (main too,
  before #165). Diagnostic CI runs: every long task (80–210 ms) fell while the XHR upload overlapped the scan, none after
  the upload ended, so it's the runner under upload load, not the scan. Locally 35–55 ms even with all cores busy.
- **Decided:** budget 750 ms. A scan that reads the file in one piece (the regression the test exists for) measured
  1420 ms locally. The 750 ms budget misses mid-sized slices (Claude review), so `unit/scan-audio.spec.ts` pins slices
  at ≤ 4 MB; it fails with 64 MB. One diagnostic run also failed at `db:start` (Docker networking on the runner), unrelated.
### 2026-11-22: #176 weeks become sprints
- **Asked (Ryan):** "these aren't weeks, they're turning out to be days… they feel like sprints?" Start in Sprint 4, and
  "update the due dates to expect sprints to last 2 days".
- **Done:** milestones Week 4–6 renamed Sprint 4–6 and due Nov 25 / 27 / 29; Week 3 re-dated to Nov 23 (name kept); epics
  #12–#14 renamed. Docs say sprint review / kickoff; branches are `s<sprint>/<issue>-<slug>` from Sprint 4. ADR 0007
  changelog row. No labels mentioned weeks. Old issue text saying "Week 4" left as written.
- **AI got wrong:** said no labels mentioned weeks; `epic` and `later` descriptions did (Claude review). Fixed live and in
  `scripts/bootstrap-github.sh`, plus ADRs 0002/0006/0009 deadlines now say Sprint 4/6, and Weeks 1–2 show their close dates.
- **Not decided:** the per-iteration hour budget (was 8–10 h/week); the plan no longer states one.

### 2026-11-23: Week 3 review (#10)
- **Asked (Ryan):** review and close Week 3.
- **Done:** check-in above; triage applied after Ryan's go (#167, #168 into Sprint 4; Later priorities); unplanned work
  filed under Week 3; epic #10 ticked and closed. Ryan confirmed both migrations on hosted and the #91 device checks.
- **AI got wrong:** nothing caught yet. The session's GitHub tools can't close milestones, so Ryan closes Week 3 by hand.

### 2026-11-23: Sprint 4 kickoff (#12)
- **Asked (Ryan):** run the Sprint 4 kickoff.
- **Proposed:** the milestone held 16 issues (~30 session-hours) for a ~2-day sprint; first cut kept approval and moved
  the comment changes to Sprint 5.
- **Decided (Ryan):** "get comments working fully before inviting a real client", so the comment scope stays. Goal:
  comments work fully on production (edit, delete, resolve, email when a client comments) and test songs can be
  deleted, so a real client can be invited. Approval (#169, #93, #171) and #79 moved to Sprint 5; #170 is stretch.
  Only one hosted Supabase project exists (`mixdown-dev`), so #11 creates `mixdown-prod`. #167: fix the loop, keep
  global sign-out.
- **Done:** #12 goal + order; #11 lost "disable signups" (contradicts ADR 0004/0005) and gained auth/SMTP/CORS steps;
  #93 and #171 reworded for guest approver links; `needs-design` on #25, #121, #122, #115, #116; #133 targets ADR 0016.
- **AI got wrong:** #133 and #25 named ADR 0015 for songs, but 0015 had become the approver ADR; songs is 0016.

### 2026-11-23: Positioning doc (#193)
- **Asked (Ryan):** worried Mixdown copies Mixup (the name) and Soneam (metrics, projects, comment carry-forward); asked
  for a short positioning doc and a name/trademark check in the public beta epic (#146).
- **Proposed:** `docs/positioning.md`: "mix approval for bands", what's ours vs table stakes, what we won't copy, an
  8-question checklist for product decisions. Name/trademark search split into its own #146 checklist line.
- **AI got wrong:** the brief listed loudness-matched playback (#91) as a differentiator; our own research says four
  competitors ship it, so the doc calls it table stakes.
- **Decided:** from Ryan's Soneam help-page link, approved vs current (#90, ADR 0015) and an approval record that keeps
  withdrawals are parity with Soneam, not differentiators; only the device-bound approver link (forwarded copies
  can't approve) stays ours. The one-line pitch now leads with that. Research docs marked superseded on that point.

### 2026-11-23: Comment edit, delete and resolve (#121, #122, #115)
- **Asked (Ryan):** build the three comment stories (ADR 0013, mockup A) as one PR.
- **Done:** four definer functions, PATCH/DELETE `/api/comments/:id`, edit in place, inline delete confirm, resolved
  styling with grey pins and a Show resolved switch. pgTAP matrix of 55 tests; each rule was loosened once to see its
  tests fail (dropping the access check, letting any client moderate, dropping the null-author guard, granting anon).
- **AI got wrong:** the first draft of the moderation check returned null (not false) for a comment whose author's
  account was deleted, which `if not …` treats as allowed; a pgTAP test now covers it. The first anon tests passed even
  with execute granted (the functions refuse a null caller anyway), so they check the privilege directly.
- **Decided (AI, flagged in the PR):** store `resolved_by_name`, since clients can't read profiles and the approved
  mockup shows "Resolved by R.G." to them (ADR 0013 changelog). Edit isn't offered on a resolved comment (as in the
  mockup); the database doesn't forbid it.

### 2026-11-23: Delete a song (#25)
- **Asked (Ryan):** build song delete after the comment actions (ADR 0016, mockup A).
- **Done:** delete policy on `songs` (members of the row's workspace), `DELETE /api/songs/:id` (database first, then
  every R2 object under the deleted row's prefix), the typed-title dialog (a bottom sheet on phones), and "Deleted
  {title}." on Songs, carried in sessionStorage so nothing about the song goes in the URL. pgTAP checked to fail with
  a loosened policy; E2E checks RustFS is empty for the song afterwards.
- **AI got wrong:** `waveform.test.sql` fails after an E2E run (it reads `version_number = 1` as the test runner, and
  E2E leaves many songs); `npm run db:reset` first. Not caused by this change.
- **Not yet testable:** ADR 0016's pgTAP cases for approvals (ADR 0015) and the email outbox (ADR 0014) wait for those
  tables; the outbox case lands with #116.

### 2026-11-23: Email the studio when a client comments (#116)
- **Asked (Ryan):** build #116 after the comment actions and song delete (ADR 0014, approved mockup).
- **Done:** `private.email_outbox` and `email_sends`, the comment trigger, key-gated claim/mark functions (advisory
  lock, 10-minute window and gap, 20/day per recipient and 50/day total as budgets, leases, backoff), the
  pg_cron + pg_net drain job (gated on a production-only Vault URL), `POST /api/email/drain`, the nodemailer sender
  and the template. Mailpit's SMTP port is exposed (config change: recreate the stack). 53 pgTAP tests; each rule
  loosened once to see its tests fail. E2E against Mailpit as a serial test.
- **AI got wrong:** ADR 0014 assumed a migration can revoke pg_net's grants from anon/authenticated; Supabase makes
  them as `supabase_admin`, so `postgres` can't. Ryan chose to revoke them by hand on production (a
  `docs/development.md` step; as `postgres` it may do nothing). The tested protections stay as a second layer. nodemailer 7 had open
  advisories; pinned 10.4.0.
- **Not done:** the cross-session dblink ordering test from ADR 0014's Tests list (the advisory lock is tested in one
  session only); deferred to #203.
- **Review on PR #202 (AI got wrong):** groups the sender skipped at its deadline, or whose comments were all
  deleted, kept their `email_sends` entry and used an attempt, so emails that never went out spent the caps. Added
  `email_release`. The pg_net check only grepped `public` for `net.http`; it now follows calls through other
  functions in every schema, and checks `net` isn't exposed (pgTAP, a config.toml unit test, a production step).
  Supabase's own trigger functions (webhooks, pg_net grant helper) reach pg_net and are executable by anon, but
  can't be called directly, so the check skips trigger functions. Song delete review (PR #200): the "Deleted" alert
  cached its read per module, so in-app navigation never showed it; now read once per mount.

### 2026-11-24: pg_net grants accepted (#116 follow-up)
- **Asked (Ryan):** record the current state as accepted after the production revoke did nothing (`anon` still has
  usage on `net` and execute on `net.http_post`; no `pgrst.db_schemas` entry exposes `net`).
- **Done:** ADR 0014 body and changelog say the grants stay, accepted; `docs/development.md` drops the revoke step and
  keeps the exposed-schema checks plus a query that records the grants.

### 2026-11-23: Sprint 5 refocus (#198)
- **Asked (Ryan):** "Amend the focus of Sprint 5 to be Projects and Approvals". Projects comes from Soneam's model
  (everything is a project: a single or an album, optional artist; uploading a file starts one).
- **Proposed:** both in full don't fit a ~2-day sprint with Thanksgiving in it: approvals are ready to build (ADR 0015),
  but Projects needs an ADR and mockups first. Split: build approvals, decide and design Projects and build its first slice.
- **Decided (Ryan, decision card):** that split. Goal: a song's point of contact can approve a version from a no-login
  link, and every song lives in a project. New epic #198; #89 is the ADR 0017 decision issue (Sprint 5, p1); new story
  #199 (every song belongs to a project, `needs-adr` + `needs-design`); #13 AI notes and #79 (folded into #186) to Later;
  #189, #187, #20 to Sprint 6, ahead of "Make it hireable".
- **AI got wrong:** the first edit to `docs/positioning.md` (which said we wouldn't use a projects model) presented
  ADR 0017's projects model as decided before the ADR existed; the PR review caught it, and it now says "planned". The
  GitHub tools can't remove a milestone, so Ryan clears Sprint 5 from #13 and #79 by hand.

### 2026-11-24: Preview databases with Supabase Branching (#11)
- **Asked (Ryan):** pull #11 back into Sprint 4: migrations (first PR #197) can't be tested on Vercel previews, because
  the only hosted project, `mixdown-dev`, is production and every preview uses it. Ryan pointed at Supabase branches.
- **Decided (Ryan):** Supabase Branching on `mixdown-dev`, which stays production (no `mixdown-prod`: $10/month more
  and an hour of setup, and it wouldn't test a PR's migration). Proposed ADR 0018; ADRs 0006 and 0009 amended.
- **Done:** ADR 0018; `config.toml` allows this Vercel team's preview URLs as auth redirects (branches take `[auth]`
  from the repo); `apps/web/vercel.json` skips docs-only preview builds (Hobby hit 100 deployments in a day);
  `docs/development.md` gains Environments, testing a migration on a preview, and the one-time setup.
- **AI got wrong:** first numbered the ADR 0017, already reserved for Projects (#89).
- **Not verified:** nothing here runs until Ryan turns on Pro, Branching and the Vercel integration. Unchecked until
  then: whether a branch copies production's SMTP, and whether the integration's per-branch
  `NEXT_PUBLIC_SUPABASE_ANON_KEY` overrides the project-wide Preview value (it should; PR #197 is the test).
- **Review on PR #206 (AI got wrong):** the `mixdown-*-<team>.vercel.app` redirect glob was called team-scoped, but
  anyone can name a Vercel project to match it. Ryan chose an own preview domain: Preview Deployment Suffix
  `preview.mixdown.audio`, and production moves to `mixdown.audio` (#16's domain part). R2 CORS and ADR 0003 updated.

### 2026-11-24: Preview sign-in without the Preview Deployment Suffix (#11 follow-up)
- **Asked (Ryan):** the suffix costs $100/month, not worth it for a personal project, and I hadn't said so.
- **AI got wrong:** recommended a paid add-on while its price was "unknown". Rule now: state the price before
  recommending anything paid.
- **Decided (Ryan):** previews stay on `vercel.app`; every PR gets a Supabase preview branch ("Supabase changes only"
  off), so no preview signs in against production. Branches allow `mixdown-git-*-ryan-gildeas-projects.vercel.app`
  (claimable glob, risk accepted for branches only); production's dashboard never gets a `*.vercel.app` glob.
  Production still moves to `mixdown.audio` (free).
- **Review on PR #208 (AI got wrong):** "every PR gets a branch, so no preview signs in against production" was false
  for previews built before the branch exists (story branches pushed before the PR, each PR's first build): they used
  production, and anonymous share-link sign-in needs no redirect allowlist. Now project-wide Vercel Preview env points
  at no database (`https://no-preview-database.invalid`) and holds no production Supabase secrets, set right after installing
  the Supabase Vercel integration, which may sync production's keys to Preview.
  Preview still holds production's R2 read-write token (pre-existing); separate preview bucket is later issue #209.

### 2026-11-24: First preview branch, and explicit table grants (#11 follow-up)
- **Tried:** test PR #210 (closed unmerged). Supabase built the branch and ran migrations and seed; inviting worked.
- **Found:** sign-in email failed with SMTP `535`: branches copy production's custom SMTP settings but not the password,
  so ADR 0018's "branches use the built-in sender" was wrong (AI got wrong). Workaround: `generate_link` with the branch's
  service-role key, then open `/auth/callback?token_hash=…&type=magiclink`. How branches should send email: Ryan to decide.
- **Found:** every table read on the branch failed with "permission denied for table workspace_members". Production
  and the local stack were created when Supabase granted every table to `anon`/`authenticated`/`service_role` by default;
  new projects and branches don't, and our migrations relied on it (functions already had explicit grants).
- **Decided (Ryan):** a migration with explicit grants matching what production allows today (no production change),
  an AGENTS.md rule that new tables grant explicitly, and a pgTAP test of the grants.
- **Review on PR #211:** ADR 0018 still said branches use the built-in sender (fixed), and the grant rule couldn't fail
  in CI. **Decided (Ryan):** new tables in `public` start with no grants on production and locally too (`alter default
  privileges for role postgres`), so a forgotten grant fails `db:test`/E2E like it would on a branch.
- **Decided (Ryan):** branches send sign-in email through Supabase's built-in sender: `config.toml` sets
  `[auth.email.smtp] enabled = false` (branches only; production's SMTP lives in its dashboard).
- **Verified (Ryan, 2026-11-24):** test PR #212 from `main` got a fresh branch; invite, built-in-sender magic link and
  the songs page all worked. Production's Redirect URLs (no `*.vercel.app` glob) and Resend SMTP were unchanged after
  PR #211's Deploy to production (Ryan checked). #210 and #212 closed unmerged. **AI got wrong:** closed out after the grants fix without
  testing sign-in email on a branch that had it; Ryan caught it.
- **Closing PR:** ADR 0018 Accepted (Ryan's call, by merging); AGENTS.md, development.md and ADR 0006 no longer say to
  `db push` before merging: Deploy to production applies migrations, `db push` is the fallback.

### 2026-11-24: README brought up to date (#205)
- **Asked (Ryan):** update the README for current progress; it still said "Week 2 of 6" and didn't mention email alerts.
- **Done:** status is now Sprint 4 of 6 with the goal met on production and what's next (#11, #12, #198, #14); "What
  works today" adds versions, the loudness waveform, loudness-matched playback, comment edit/delete/resolve, email
  alerts and song delete; positioning line, ADR summary, testing + CI, stack, hosted note and repo layout refreshed.
- **AI got wrong:** the first draft said resolved comments are hidden by default; the "Show resolved" switch is on
  by default, so they're shown.
- **Merged main (Ryan asked, 2026-11-24):** NOTES.md conflict (both sides appended entries; kept both, this one last).
  The README now says preview databases per PR are built (ADR 0018) with the dashboard setup finishing in #11, and
  Sprint 6 includes projects part 2. Later the same day: preview databases are set up and verified (#11), so the
  README says so instead of "finishing".

### 2026-11-23: agent bug fixer (#214, ADR 0019, accepted)
- **Asked (Ryan):** how people run semi-autonomous Claude agents (fix verified, prioritized bugs and open PRs; later
  features, deploys, monitoring, rollbacks, escalation); then "that sounds great" to drafting an ADR and a workflow.
- **Done:** ADR 0019 (Proposed), `.github/workflows/claude-bugfix.yml`, `.github/agent-bugfix-prompt.md`, and
  `ready_for_review` added to `ci.yml`. Same shape as the PR review: the model job has read-only GitHub permissions
  and a strict tool list; deterministic jobs enforce protected paths and a size limit, open a DRAFT PR or comment
  `agent:blocked`. Deploys/rollbacks stay deterministic; feature agents and an automatic CI loop are later.
- **Not verified:** the workflow has not run (the Claude App OIDC check only allows workflows identical to `main`'s,
  so the first real run is after merge). YAML parses and the guard regex/slug logic were tested locally; actionlint
  was not run. Labels `agent:*` don't exist yet.
- **AI got wrong:** numbered the ADR 0017 (taken by Projects, #89; 0018 is preview databases), so it's 0019; and
  pushed to a tool branch with no issue. Moved to #214 on `s4/214-agent-bug-fixer` (2026-11-24).
- **Decided (Ryan, 2026-11-24):** limits stay at 15 files / 400 lines, $10 and 120 turns per run, Opus; no extra rule
  for `sev:high` bugs (Ryan's `agent:go` decides).
- **Accepted (Ryan, 2026-11-24):** ADR 0019 accepted in the thread; merged main into the branch (NOTES.md and ADR
  index conflicts, both sides kept).
- **Review on PR #215 (AI got wrong):** the design said the model job held no GitHub write token, but it kept
  `id-token: write`, so the action (or code the model wrote and ran through `npm run`) could mint the Claude App's
  write token and skip the guard. Fixed: read-only `github_token`, no OIDC, no npm cache in that job. Also: the
  prompt read comments posted after `agent:go` (now a snapshot at label time); the guard parsed quoted paths and
  missed `.claude/` and config files that run code; workflow-level concurrency could drop an `agent:go`; publish
  used a newer `main`. The review workflow has the same `id-token` pattern (its model runs no npm), not changed here.
  Second review: the bot's pushed branch got a Vercel preview build, and previews hold production's R2 read-write
  token (#209), so `vercel-ignore-build.sh` now skips agent commits; the prompt kept HTML comments and invisible
  Unicode that Ryan never sees rendered (now stripped). AI got wrong: pushed this fix's first commit without the ADR
  0019 and NOTES edits (a failed script); added in the next commit.
  Third review: the Vercel skip would also have skipped production (a squash merge may keep the bot as author), so it
  now applies to previews only; the strip now covers variation selectors and blank letters, keeps visible
  `[x]: …` log lines inside code fences, and the ADR names link URLs and alt text as a residual risk.
  Fourth review: the fence tracking could be fooled (mismatched fences, state carried across comments) and an
  unclosed `<!--` hid every later comment. Now each body is stripped on its own, every possible link definition is
  replaced with a marker, and the ADR calls it best effort: Ryan reads a stranger's raw source before `agent:go`.
  Fifth review: the per-comment loop read from a process substitution, whose failure bash ignores, so a failed
  fetch would have run the model without the comments; now fetched first. Cf put back next to Default_Ignorable.

### 2026-11-24: Sprint 4 review and Sprint 5 kickoff (#12, #198)
- **Asked (Ryan):** close Sprint 4 and kick off Sprint 5.
- **Proposed:** a review and kickoff doc with six questions; nothing changed on GitHub until Ryan answered.
- **Decided (Ryan):** ~8 hours; no real client yet (run-through → #223); keep the Nov 27 due date; make a Terms page
  (#222, `needs-design`) instead of dropping #169's terms line; #216 came from re-running `bootstrap-github.sh`.
- **Done:** check-in above; triage; #170 to Sprint 5; #12 closed; #169, #93, #171, #198 updated; `bootstrap-github.sh`
  stops creating issues (ADR 0007 changelog row).
- **AI got wrong:** the script's "safe to re-run" claim (title matching) let a re-run open a duplicate of a shipped story.
- **Then (Ryan, 2026-11-24 evening):** Sprint 5 is on hold until the approvals product review settles track-level vs
  project-level approval (Soneam approves per project). #169, #93 and #171 are likely to change, so they stay unready.

### 2026-11-25: CI port clash (#233)
- **Seen:** PR #232's CI failed twice in Start local stack: `failed to bind host port 0.0.0.0:55322: address already in use`;
  checks and build passed, and `main` had started the stack fine minutes earlier.
- **Decided (Ryan):** fix it in CI. The job now reserves 55320–55349 before anything opens connections (the stack's
  ports sit in Linux's ephemeral range) and logs any socket already there, so a repeat shows the culprit.
- **Not proved:** that an ephemeral connection was the cause; the logging step is there to confirm it if it recurs.

### 2026-11-25: Favicon (#231)
- **Asked (Ryan):** "we need a favicon".
- **Proposed:** three options in the Control room system (A meter tile, B bare meter that follows the OS theme, C amber
  tile), previewed dark and light at tab size, 16 px zoomed, 32 px and home-screen size.
- **Decided (Ryan):** A, the meter tile.
- **Done:** `scripts/favicon.mjs` draws `favicon.ico` (16/32/48, bars snapped to whole pixels per size) and
  `apple-icon.png` (180); no SVG icon, because browsers prefer it and it blurs at 16 px.
- **AI got wrong:** the first previews scaled one 32 px drawing down, so the 16 px bars fell on half pixels.

### 2026-11-25: approvals product review (#198, ADR 0020)
- **Asked (Ryan, 2026-11-24):** step back with a product lens before Sprint 5; worried the narrow approver design (ADR 0015)
  was the wrong thing. After trying a competing tool hands-on: one link type (listen, comment, approve, request
  changes, no sign-in), project-level links, a note on approval, and an engineer view that makes "all approved" and the
  next step obvious. Mixdown is a portfolio piece: it should make sense and show product judgement, not beat anyone.
- **Decided (Ryan, 2026-11-25):** supersede ADR 0015 with ADR 0020 (Proposed): anyone with the review link approves
  over a track checklist or requests changes; recorded per song version; studio records approvals for the client
  (was #178). #93 is committed for Sprint 5, not stretch, even if hours run over. Positioning rewritten ("send a mix,
  get a clear answer, and always know what's next"). Open: whether to test bet 2 (messy notes into one revision list).
- **AI got wrong:** called the loudness waveform "ours" (Ryan: competitors render it better and show more stats);
  repeated a competitor help-page claim (engineer-recorded approval) as fact before checking it in the product (it
  turned out true, but the docs gave no location); guessed a zero amount was the free-delivery path (it's an empty
  line item). Competitor help docs read as AI-assisted SEO content, so they're a design reference, not evidence.
- Product direction doc (Claude Doc, not in the repo) holds the bets and the whose-turn model.
- **Then (Ryan, 2026-11-25, after reading ADR 0020):** several approvers per track leak band politics, so one approval
  counts per track version and later ones are kept as "also approved". A track is approved only when its current version
  is. Ryan proposed review sessions and revision rounds; a competitor already sells rounds as its core feature (per song,
  counted against the contract), so we compared three models in a Claude Doc and Ryan chose **Submit review**: one review
  per person over the whole project, a verdict per track (with Approve all), one note, comments still live, one email per
  review, no rounds now. Project approval record filed as #235 (guests can see it).
- **AI got wrong:** the first draft let "latest approval counts" decide status, which made "is the project approved?" a
  puzzle with several approvers.

### 2026-11-25: projects (#89, ADR 0017)
- **Asked (Ryan):** work through #89 together, after ADR 0020 made reviews project-wide.
- **Proposed:** nine calls with a recommendation each (shape, derived kind, artist and client name, order, live
  project grants, repointing existing links, deleting, moving songs, guest visibility).
- **Decided (Ryan):** all nine recommendations. Every song is in one project, links and grants move to projects with
  tokens kept, `client_name` moves to the project, empty projects allowed, project delete cascades. ADR 0017 (Proposed);
  ADR 0005, 0012, 0016 and 0020 amended.

### 2026-11-26: projects build (#199, ADR 0017)
- **Asked (Ryan):** mockups for #199, then build it. First round showed three ways to group songs under projects on
  the song list; Ryan stopped it: the Songs page goes away, the engineer's home is a list of projects, and a project
  opens its own page of tracks. Edit details as a modal over the project page, not a panel above the tracks.
- **Decided (Ryan):** Projects home as one track sheet, a row per project, no tracks expanded; every row opens the
  project page, singles too. New project form with an optional first track (a single in one form); Add track from the
  project page. A project's state (approved, changes requested) matters more than its track count: #229 replaces the
  Tracks column with a Stage column. Filed later #237 (drop a file on Projects) and #238 (drop several tracks).
- **AI got wrong:** the first mockups kept the song list and grouped it, when the ask was a project-first app; a
  mistaken tap on a decision card was taken as a pick. While building: `songs.position` was left for the caller to
  set, so the raw API could put a track first (now an insert trigger always appends, with a pgTAP test); a `<dialog>`
  inside `PageHeader`'s meta `<p>` broke hydration.
- Production: the migration backfills one project per existing song (title, artist and client name copied) and applies
  on merge (ADR 0018).

### 2026-11-26: project review link (#20, ADR 0017)
- **Asked (Ryan):** start #20. Mockups first: two ways for a client to move through a project's tracks, A (the track
  sheet on top) and B (a compact switcher). Ryan liked A but wanted the player on top with the sheet beneath (A2), and
  asked for Previous / Next track buttons beside Play/Pause, added to the player facelift story (#226).
- **Built:** links and grants move from songs to projects (`share_links.project_id`, `project_access`), checked live;
  every link keeps its token. Client view `/review/[projectId]` (the old `/listen/[songId]` redirects to that track);
  the share panel moves to the project page; deleting a track no longer revokes a link.
- **AI got wrong:** the first migration draft revoked the extra song links of an album built between #199 and #20 and
  let a client's newest grant win, so a client could lose the album through a grant on a revoked link. Caught by
  running the migration on hand-made pre-migration data; now their grants move onto the kept link.
- Production: the migration repoints every existing link and grant on merge (ADR 0018).

### 2026-11-26: submit a review (#93, ADR 0020)
- **Asked (Ryan):** start #93. Mockups first: A (a verdict column in the client's track sheet), B (the verdict in the
  player card) and C (a separate review panel), plus shared states (confirm, note required, sent, stale mix, single,
  studio status). Ryan picked A and approved it on #93.
- **Built:** `review_submissions` / `review_actions` (append-only, definer functions only, members-only reads),
  `submit_review`, `withdraw_approval`, `project_review_status` (one call per page; ADR changelog), the
  `songs.approved_version_id` cache. Client: Approve / Request changes per track, Approve all, a review card with the
  note, a confirm step, picks kept in the browser until sent, the status column after sending, Withdraw mine. Studio:
  a status column, "n of m approved" and the latest review on the project page, a status on the projects list. New
  `Tag` component and `success-line` token. The comment Post button drops to secondary (Submit review is the primary).
- **AI got wrong:** "Already approved by J.M.." (a name ending in a full stop doubled it; E2E caught it, now
  `endSentence`); the confirm dialog's "Your name" clashed with the composer's in tests while closed (now rendered
  only when open). In pgTAP every row shared one `now()`, so "earliest approval" was decided by random ids:
  `created_at` defaults to `clock_timestamp()`.
- Production: the migration adds tables and a column only; it applies on merge (ADR 0018). Studio emails are #171.
- **Asked (Ryan, review of the built sheet):** Approve all should also override Request changes, with an Undo; no
  "verdict" in client copy; explore change requests per track. Mockups: X (comments), Y (a note per track), Z (tags);
  Ryan picked Y, then A for the studio view (notes under the track's row, times link to the track at that point).
  Built in the same PR (the migration hadn't merged): `review_actions.note` (required on change requests only), the
  overall note optional, `project_review_status.requests`, `?t=` on the song page, "Add the playhead time". An
  engineer-only list of open change requests across projects went to #229.
- **AI got wrong:** "Add the playhead time" inserted at the start of the note (the button takes focus, and a remounted
  textarea's cursor is 0); it now remembers the reviewer's last cursor, else the end. The long two-guest E2E story
  passed alone but timed out at 30 s with 3 workers: marked `test.slow()`.

### 2026-11-26: SHA-256 of each upload (#170)
- **Asked (Ryan):** pick up the next Sprint 5 story while PR #241 (#93) is in review. #170 was the first `ready` story
  left, with no UI and no overlap with #93's code.
- **Built:** nullable `mix_versions.sha256` (64 lowercase hex, CHECK, written once at insert), hashed by the browser in
  2 MB slices. Old versions stay null (no backfill).
- **Decided (AI, common default):** an incremental SHA-256 in `src/lib/sha256.ts` instead of Web Crypto, because
  `crypto.subtle.digest` takes the whole file at once (a 500 MB buffer in the tab). It is checked against Node's
  SHA-256 in unit tests; 300 MB hashes in ~4 s in Chromium with no main-thread task over ~40 ms.
- **AI got wrong:** the first version saved whatever hash the browser sent, after the upload. The Claude review pointed
  out that nothing tied it to the stored file (and the 15-minute upload URL could swap the file after finish). **Decided
  (Ryan):** storage verifies it: hash first, sign it into the upload URL, store storage's checksum (ADR 0020 changelog).
  Uploads now show "Preparing the upload…" while hashing. R2's CORS must allow `x-amz-checksum-sha256`.
- Follow-up #250 (after this merges): `submit_review` copies `mix_versions.sha256` into `review_actions.file_sha256`;
  until then review rows keep a null hash.

### 2026-11-27: file hash on each review action (#250)
- **Asked (Ryan):** go on #250 (labelled `ready`), the follow-up from #170: approvals stored a null hash.
- **Built:** a BEFORE INSERT trigger on `review_actions` copies the version's `mix_versions.sha256` into `file_sha256`,
  so `submit_review`, `withdraw_approval` and #178's future writer all get it, and a passed value is overwritten.
  No backfill (append-only); older versions keep null.
- **Decided (AI):** a trigger instead of redefining `submit_review` (the issue's suggestion): one small function covers
  every writer and leaves #93's function bodies alone. ADR 0020 changelog row.

### 2026-11-26: Project page around one player (#246)
- **Asked (Ryan):** make the engineer's project page work like the client's review page, with the song page's tools
  moved onto it; keep a song page only if a design that does everything there turns out too crowded. Mockups A/B; Ryan
  picked A (player, track sheet, comments), then "build it now".
- **Built:** the project page selects a track with `?song=` (any track, even one with no mix yet), plays it in the one
  player (picker, Make current, Match loudness as before) with the sheet between the player and the comments. Each row
  has Upload vN and a ⋯ menu (Upload, Delete track); a single has them in its player. `/songs/{id}` redirects there,
  keeping `?v` and `?t`; Add track, New project and change-request times link straight to the track. New `Menu`
  component. Hiding and reordering versions (#247, #248) will go in a Versions… menu item.
- **Decided (AI, common default):** the comment email still links `/songs/{id}`, which now redirects; linking the
  project directly needs the project id in the email outbox's SQL (a migration) for no visible gain.
- **AI got wrong:** the first row upload refreshed the page when another upload took its version number. The player is
  keyed by its latest version, so the refresh remounted the single's actions and lost the error and its Try again.
  The button now counts the skipped number itself.

- **AI got wrong (Claude review):** that fix only covered singles. On an album the sheet sits inside the player, which
  remounts on every track switch and new version, so a row's upload lost its progress, error and Try again. Uploads
  now live in the project's layout (`track-uploads.tsx`, which survives `?song` changes); a finished upload only
  reselects its track if the engineer hasn't moved on. Make current also didn't update the sheet's VERSION column (no
  page refresh, to keep playback): the player now tells the sheet with a window event.

### 2026-11-27: beta Terms and privacy page (#222)
- **Asked (Ryan):** the next story. The epic's checklist put #222 first; Ryan's own order on the milestone page is #178,
  #171, #222 (that manual order isn't readable through GitHub's API), but since #222 was started he said finish it first.
- **Mockups and text:** one `/terms` page (Terms, Privacy, Contact), a faint "By listening/signing in you agree…" line
  under the share page's Listen and the login button, and a footer on the client's review page. Ryan approved with:
  operator Ryan Gildea Productions, LLC; contact `privacy@mixdown.audio`; no commitments in private beta (no notice
  period, no deletion deadline, no email on changes); also link from `/login`. The issue's `/a/[token]` line went to
  `/s/` and `/review/` (the approver link was dropped with #169).
- **Built:** `src/app/terms/page.tsx` (static), version and date in `src/lib/terms.ts` for #146's acceptance records,
  `TermsNote` and `BetaFooter` in `src/components/terms-note.tsx`. Nothing is recorded on acceptance (out of scope).

### 2026-11-27: record a review for the client (#178)
- **Asked (Ryan):** after #222, his milestone order is #178 then #171. Mockups A (full review, the client's own
  controls, then a confirm step with the client's name, how it arrived and a tick) and B (approvals only); Ryan picked A.
- **Built:** `record_review_for_client` (member of the project's studio only, `recorded_by` on every row, a live recorded
  approval for the same client name isn't added twice), `review_submissions.arrived_via`, and `project_review_status`
  now says who recorded an approval or change request ("the studio" to guests) and gives members the live approvals to
  withdraw. UI: "Record client review…" next to Add track, "J.M. · recorded by R.G." in the sheet and Latest review card,
  "Withdraw J.M.'s approval…" in a track's ⋯ menu. `VerdictToggle` moved to `src/components/` to share it.
- **AI got wrong:** the first status column was named `approved_recorded_by`, which tripped #93's pgTAP check that the
  guest read never returns `recorded_by` (a regex on the result). Renamed to `approved_recorder` rather than weaken it.
- **Decided (AI, common default):** the Latest review card names the recorder from the signed-in user's own profile
  (profiles are readable only by their owner), else the label the track statuses show for that client, else "the
  studio". The Claude review notes that's a guess when a studio has several members (left as is; one per studio today).
- **AI got wrong (Claude review):** no pgTAP case for a verdict on another project's track (added, confirmed failing
  without the check); the confirm step told the engineer the client sees "recorded by you" (they see "the studio").

### 2026-11-27: review emails to the studio (#171)
- **Asked (Ryan):** #171 after #178. Mockups of three emails (a client's review, a recorded review, all tracks
  approved), approved as drawn with three AI calls: no 10-minute window for reviews (a review is already one batch);
  the review that approves the last track sends only "all approved"; a member isn't emailed a review they recorded.
- **Built:** ADR 0014 point 8. A deferred constraint trigger on `review_submissions` (it must see the review's actions,
  which are written after the submission row) adds `review_submitted` or `project_approved` rows; `project_approval_mail`
  makes "all approved" once per transition; `email_claim_batch` now groups review rows by submission, with no window or
  gap for them. Templates `renderReviewEmail` / `renderProjectApprovedEmail`; the link is the project page.
- **Departed from the mockup:** no time of day under the heading (the server doesn't know the reader's time zone; the
  email's own date shows it).
- **Note for tests:** pgTAP never commits, so `set constraints all immediate` runs the deferred trigger. The comment
  email E2E's cleanup used `song_id <> …`, which skips review rows (null `song_id`); now `is distinct from`.
- **AI got wrong (Claude review):** "approved wins" lets a review that requests changes complete approval, and the
  "all approved" email dropped those requests (now shown); any withdrawal reset the sent state, so a later note could
  be mailed as "approved" (now only a withdrawal that unapproves a track, and only a review with an approval can
  complete it); tracks with no mix blocked "all approved" though the page ignores them; two reviews committing at once
  could both miss completion (per-project lock).

### 2026-11-27: Sprint 5 review and Sprint 6 kickoff (#198)
- **Asked (Ryan):** "next?", then a fresh Sprint 6 goal and a full backlog review ("it's getting really big with lots
  of different complex ideas"). Proposal doc first; nothing changed on GitHub until Ryan agreed.
- **AI got wrong:** all three proposed goals started from "bring a real client in"; Ryan wants table stakes first
  (organising, seamless switching, upload first with tags, lossless FLAC playback and a callout when the client isn't
  hearing the original, approval record, link options). The first issue count in the doc was off by one epic.
- **Decided:** the four-sprint road above. GitHub MCP can't create or clear milestones: Ryan creates Sprint 7 to 9 and
  clears Sprint 6 from #14, #187, #189, #229, #235.

### 2026-11-28: Sprint 6 mockups, then #137 rename a track
- **Asked (Ryan):** a pencil to the right of the track name that turns it into an input and saves on blur; reorder by
  dragging with no mode; a star in Manage versions to make any version current. Approved the mockups, then marked the
  seven stories `ready`. #137 first (the API can't read the milestone's manual order).
- **Built:** `grant update (title) on songs` under the songs update policy (renamed "members can update a song"),
  PATCH /api/songs/:id, `TrackTitle` in the sheet rows and the player heading.
- **AI got wrong:** the first E2E reloaded before the PATCH answered (the route compiles on first use in `next dev`),
  so the rename looked lost; the test now waits for the response. Three older pgTAP tests used a title update as
  "members can't update other columns" and needed another column.
- **Note:** a single whose track title equals the project title shows no player heading, so no pencil there (as before).

### 2026-11-28: #138 delete a version
- **Asked (Ryan):** build the stories in order after #137 merged.
- **Built per ADR 0016:** delete policy, `delete_version` (song lock first), the comments FK as NO ACTION, an
  after-delete trigger (only version refused, current falls back to the latest), `songs.next_version_number` with a
  membership-first insert trigger (numbers never reused), `DELETE /api/mixes/:id`, and the Manage versions dialog
  with delete only (names, reorder and the star come with #131 and #248).
- **AI got wrong:** the dialog first lived in the track's actions, inside the player; deleting the newest version
  remounts the player (keyed by the latest version), which closed the dialog. It now sits on the page, opened by a
  window event from the ⋯ menu and the version picker.
- **Note for tests:** the number trigger has no bypass, so 14 pgTAP files insert their fixture versions with the
  owner's claims, and `adminAddVersion` signs the member in with a minted magic link instead of the service role.
- **Review (PR #272):** 3 lows fixed before merge: the only-version trigger now locks the song (two racing direct
  deletes), a `songs` insert trigger starts the counter at 1 (the table-wide insert grant let a member set it), and a
  stale function name in a comment. Preview branches only apply NEW migration files, so the edited one wasn't re-run
  there.

### 2026-11-28: #136 archive a project
- **Asked (Ryan):** next story after #138 merged.
- **Built per ADR 0016 and the approved mockup:** `projects.archived_at` with `grant update (archived_at)` under the
  existing update policy; `PUT /api/projects/:id/archive` `{archived}`; the Archive row above Delete, a banner on an
  archived project's page ("J.M.'s link still works", or "Your client's link"), the Projects list without archived
  projects plus "Archived (n)", and `/projects/archived` with Unarchive. The list's table moved into
  `projects-table.tsx`, shared by both pages.
- **AI got wrong:** the archived list's Unarchive button was clipped at phone width; the Tracks column hides there
  now and the action column shrinks to its button.
- **Note:** the loosened pgTAP run showed another studio is also stopped by the projects select policy (an update
  needs the row to be visible), so the guest cases are the ones that prove the update policy.

### 2026-11-28: #261 reorder tracks
- **Asked (Ryan):** next story after #136 merged.
- **Built per ADR 0016 and the approved mockup (no mode):** `public.reorder_tracks(project_id, song_ids)` (definer;
  membership checked before the project lock, then the lock, then "exactly the project's tracks, each once", 22023
  otherwise); `private.append_song_position` now locks the project row first; `PUT /api/projects/:id/order`; a drag
  handle on every sheet row (pointer events, so mouse and touch; keyboard Space / arrows / Space / Escape), save on
  drop, "Moved from 03" on the row and a notice with Undo. Moving rules (`moveItem`, `gapToIndex`, `gapAt`) and the
  body parser are pure functions in `project-rules.ts`.
- **Deviation from the ADR's step 1:** membership is checked with a plain read before taking the lock, so a
  non-member can't hold a stranger's project row even briefly; the error is the same.
- **AI got wrong:** the handle was `disabled` while saving, which dropped keyboard focus after a drop; it uses
  `aria-disabled` now. `project-page.spec.ts` indexed sheet cells and needed the new handle column counted.
- **Review on PR #274 (3 lows, all fixed):** a second drop before the refreshed page landed briefly showed the wrong
  order (the handles now stay busy until `router.refresh()` finishes, in a transition); the insert trigger locked the
  project through the member's own update rights (it is now definer and locks for a member, or a caller with no user);
  the ADR changelog named no PR.
- **AI got wrong (again):** the first fix for the lock was a definer helper in `private`, called from the invoker
  trigger. The service role has no usage on `private`, so every admin-made test song failed ("permission denied for
  schema private"); 11 E2E setups broke, found only in the full run. Making the trigger itself definer avoids it.
- **Re-review low (fixed):** the E2E check for "busy until the refresh lands" passed without the fix. It now holds
  the refreshed page back 1.5 s with `page.route`, asserts the handles are busy and ignore a keyboard move meanwhile;
  confirmed it fails with `refreshing` removed from `busy`. Second pass: it waits for the PUT response first, so
  only the refresh (not the save) can be holding the handles.

### 2026-11-28: #248 reorder versions
- **Asked (Ryan):** next story after #261 merged (epic order: #248, then #131, #249).
- **Built per ADR 0016 and the approved mockup:** `mix_versions.position` (backfilled from `version_number`, so today's
  newest-first order holds); the existing `claim_version_number` insert trigger also puts a new upload on top, under
  the song row lock it already takes; `public.reorder_versions(song_id, version_ids)` (definer, membership before the
  lock, "exactly the track's versions" or 22023); `PUT /api/songs/:id/order`. Manage versions gets a drag handle and a
  star per row, held until Save (Cancel/Escape drops them); Save sends the order, then the existing current-version
  route. The picker (studio and client) lists the highest position first (`pickerOrder`). Names in the same dialog
  are #131.
- **Also changed:** the player's Current tag now follows the server after a refresh (it kept its own state from Make
  current, so a current version changed in the dialog stayed stale in the player). The ⠿ icon moved to
  `components/grip-icon.tsx` for both lists. delete-version.spec's "Done" is now "Cancel".
- **Deviation from the ADR:** no new invoker trigger; the position rides on the existing definer number trigger (ADR
  changelog row). pgTAP: 20 tests, 9 fail with the membership check, the duplicate check and the on-top rule removed.
- **Review on PR #275 (2 lows, both fixed):** the player kept a stale Current tag when the dialog set the current
  version back to the one the page loaded with (the prop never changed); it now also listens to the current-version
  event, with an E2E test that fails without it. A version uploaded in another tab while the dialog held a draft was
  hidden; it now shows on top.

### 2026-11-28: #276 document the database's triggers and functions
- **Asked (Ryan):** document the logic that lives in Postgres, with no change to behaviour: every trigger and function
  (what fires it, what it changes, which story/ADR), data-flow diagrams for upload, submitting a review and review
  emails, `comment on` statements, a "where does this rule live?" table, rule-named tests, and a rule that keeps them
  current.
- **Built:** `docs/database.md` (14 triggers, 17 API functions, the private helpers, the pg_cron job, three Mermaid
  sequence diagrams, the rule table); migration `20261128070000_document_triggers_functions.sql` (comments only);
  `database_rules.test.sql`, which checks the documented lists against the catalog and that every trigger and function
  has a comment, plus rule tests for three triggers no feature file covered (personal studio, studio notes row,
  profile `updated_at`). Rule in AGENTS.md and the development guide.
- **AI got wrong:** the first migration also commented the two `auth.users` triggers; that fails ("must be owner of
  relation users") because `auth.users` belongs to `supabase_auth_admin`. They are documented through their functions.
- **Proved the guards:** an undocumented function and trigger plus a dropped comment fail tests 1–4; disabling the
  three triggers fails their rule tests.
- **Depends on #275:** the docs and lists include `reorder_versions` (#248), so this branch carries #275's commits
  until it merges.
- **Review on PR #277 (2 lows, both fixed):** the trigger guard only saw triggers firing a public/private function (now
  also any trigger on a public/private table, proved with a trigger on an `extensions` function); the
  `append_song_position` comment said it always locks the project (it locks only for a member or no user). AGENTS.md
  now says a behaviour-changing `create or replace` re-runs `comment on`, since the test can't spot a stale comment.
  
### 2026-11-28: #131 version names
- **Asked (Ryan):** next story after #248 merged (epic order: #131, then #249).
- **Built per ADR 0016 and the approved mockup:** `mix_versions.name` (not null, 1 to 200 characters after trimming),
  backfilled from the file name (last extension stripped, trimmed, cut to 200, `v{n}` if nothing is left); the upload
  pre-fills it by the same rule (`versionNameFromFile`, unit-tested). The first update policy on `mix_versions`
  (members of the song's workspace) with the table-wide update revoked and `update (name)` granted;
  `PATCH /api/mixes/:id`. Manage versions has a name field per row, held until Save with the order and the star
  (names first, then order, then current; a later failure says the earlier ones are saved). The picker, the player
  title and the play label show the name; the studio also sees the file name small in mono; the client page no
  longer selects `original_filename` at all (the raw API still returns it, as the ADR records).
- **Deviation from the ADR:** a `before insert` trigger also fills a blank name by the same rule, so inserts that
  don't name a version (admin E2E setups, older clients during a deploy) still pass the CHECK. ADR changelog row.
- **AI got wrong:** the revoke turned four older pgTAP files' "an update changes nothing" checks into permission
  errors; they now expect 42501, which is the stronger statement. A first E2E check for "no file name on the client
  page" matched `.wav` in the audio URL's storage key; it checks the actual file names instead.
- **Review on PR #278 (1 low, fixed):** the CHECK limited `btrim(name)`, which strips only spaces, while the app
  trims with JavaScript's `trim()`; the raw API could store a name of tabs or Unicode spaces, or one padded with
  hundreds of spaces. The CHECK now refuses whitespace at either end, listing `trim()`'s exact set, and the backfill
  and trigger trim with it. pgTAP: 5 new cases, confirmed failing with the old CHECK. The preview database keeps the
  first version of the migration (only new files are pushed to it); production gets the fixed one on merge.
- **Merged main after PR #277 (database docs):** both PRs had a `20261128070000_*` migration, so this one moved to
  `20261128080000_version_names.sql`, made re-runnable (the preview database already ran it under the old number).
  The new trigger and function got their `comment on`, a row in `docs/database.md` and entries in
  `database_rules.test.sql`; renaming a version joins the "plain table writes" list.
- **Re-review after the merge (2 lows):** the upload diagram and "Where does this rule live?" in `docs/database.md`
  didn't show the name trigger and rule (added). The preview database had recorded version `20261128070000` for the
  first copy of this file, so it likely skips main's comments migration with that number, and re-running the backfill
  there resets renames: preview data only, accepted. Production has main's `070000` already and gets `080000` fresh.

### Bug #280: "Manage versions…" did nothing on a phone (2026-11-28)
- **Asked:** RG, reviewing Sprint 6 on production on his phone: tapping "Manage versions…" in the version picker closed
  the picker and the dialog never appeared.
- **Cause:** Safari (every iPhone browser) doesn't focus a tapped button, so focus went to the body, the picker's list
  closed itself on blur, and the button was unmounted before its click. Chromium focuses a tapped button, so desktop
  Chrome and E2E never saw it. **Got wrong:** the picker's blur-to-close (#142) was only ever tested in Chromium.
- **Fix:** the button keeps focus in the list on press (`mousedown` preventDefault). New `manage-versions-touch.spec.ts`
  at iPhone size taps both ways in; a small init script makes Chromium move focus like Safari. It fails without the fix.
  Not verified on a real iPhone (no WebKit in the cloud session).
  
### 2026-11-28: #249 hide Resolve where nothing can be resolved yet
- **Asked (Ryan):** next story after #131 (epic order). Ryan's answers on the issue: both open questions yes, and an
  engineer can resolve any comment (theirs, another engineer's or a listener's).
- **Built:** `commentActions` takes whether the comment is on the current version. The studio gets Resolve on every
  comment; a client gets it on their own comment only on an older version ("fixed in a later version"); Reopen
  stays wherever the author or studio may act. Display only: `resolve_comment`'s rights are unchanged (ADR 0013
  body note and changelog row). Unit tests cover author/studio/other, current/older, open/resolved. The E2E resolve
  test now posts on v1, checks no Resolve on the current version, uploads v2 and resolves on v1; confirmed it fails
  with the old rule.
- **Review on PR #279 (1 low, fixed):** the ADR note said Reopen shows on every resolved comment (it shows to the author
  or the studio), and the tests called the non-current case "older". Since #248 a non-current version can be newer
  than the current one; the rule is "not the current version" and the tests now say so.

### Bug #282: a track's ⋯ menu was cut off in a short track list (2026-11-28)
- **Asked:** RG, reviewing Sprint 6 on production: the ⋯ menu on a track row gets cut off when the project has few tracks.
- **Cause:** the track list's rounded box has `overflow-hidden`, and the menu was `absolute` under its button, so on
  the last rows it was clipped. **Got wrong:** #246/#261 tests only opened menus on the first row or the player.
- **Fix:** `Menu` places its list `position: fixed` from the trigger (opens upward when there's no room below, follows
  scroll/resize). New `track-menu-clipped.spec.ts` checks every item of the last row's menu can be hit, at desktop and
  phone widths; it fails without the fix.
- **Review on PR #283 (3 low, fixed):** the menu is raised to `z-50`, above the reorder notice (`z-40`), which could
  cover its last items; the test now checks a press outside closes it, and a new 390×500 test proves it opens upward
  when there's no room below (confirmed failing with the flip disabled).

### 2026-11-28: #290 review notes in the track sheet
- **Asked (Ryan):** where does the client's overall review note ("Note to the studio") show to the engineer? Answer: only
  on the "Latest review" card at the very bottom of the project page (newest review only, so a later review hid an
  earlier note) and in the review email. No test checked the note on the card.
- **Got wrong:** the first mockup (A) put the card above the player. Ryan: the page is already dense, and that buys
  attention by pushing the player down on every visit. Mockup C (approved): the note is the track sheet's last row,
  next to the statuses and track notes it belongs with, plus a collapsed "Earlier reviews" list.
- **Built:** `ReviewNotes` (sheet footer for an album; with the change requests above the player for a single). The
  bottom card is gone (its verdict line repeated the STATUS column). Reads the last 50 submissions; no database change.
  E2E: the overall note shows, and a second review with no note moves it to Earlier reviews instead of hiding it.
- **Idea raised (not built):** a view of reviews from the Projects list (Ryan has an idea; separate story).
- **Review on PR #291 (2 medium, 2 low, all fixed):** the earlier reviews named recorders by matching the client's
  typed name against live verdicts (wrong for history), and said "you" where the STATUS column says the member's name.
  Now: your own recordings show your profile name (as `recorder_label` does), another member's say "another member"
  (members can't read each other's profiles; a member-only label lookup would need a new function). A single-track
  E2E checks the note above the player; "Earlier reviews N" counts every review and says when only the latest 50 show.

### 2026-11-29: #292 comments are the only feedback channel (ADR 0020 amendment, then the build)
- **Asked (RG):** after #290, it's still unclear where an engineer works through a review, and track notes (with
  times) duplicate comments; as a reviewer he couldn't tell when to use which.
- **Decided (RG, 2026-11-28):** comments carry what should change; a review is the verdict per track plus the optional
  overall note. Track notes go: drop `review_actions.note`, no data migration (production is test data). Request
  changes needs a comment by the reviewer on that version, or the overall note. Studio sees open comments per track.
- **Got wrong earlier:** option Y (#93, 2026-11-26) added track notes as a to-do list, which made two to-do lists.
- Mockups: project files `comments-feedback-292/` (client sheet, missing-comment error, studio page, phone, email).
- **Build (RG approved the mockups and the rule, 2026-11-29):** migration `comments_carry_feedback` drops the column and
  replaces `submit_review`, `record_review_for_client`, `project_review_status` and `email_review_payload`. The client's
  sheet counts the reviewer's own comments per track live: the player fires a `mixdown:comment-counts` window event on
  every change (posting doesn't re-render the page, #72), and the studio sheet's OPEN CMTS uses the same event, so
  resolving a comment updates the count in place. Submit with a reason missing focuses the comment box when that track
  is open, else the note. pgTAP: the new checks fail when the rule is loosened (10 + 4 tests went red).
- **Chose without asking:** the record dialog (no mockup) drops its track note box for one line ("Write what they asked
  for in their note below, or comment on … first"). The `?t=` link from times in a track note has nothing left to link
  from; `startAt` stays for now (harmless) and could go in a cleanup.
- **Review (PR #294), lows 1–3 fixed at RG's ask:** (1) the note box stayed red after a track with no reason was
  switched to Approve: a reason now counts as missing only while the track is still Request changes. (2) OPEN CMTS and
  the change-request line kept counting the old version after Make current (no refresh): the event now carries the
  version id, the player re-sends its counts on Make current, and the request line hides while another version is
  current here (it's about the server's current version). (3) Counts came from comment rows, which PostgREST caps at
  `max_rows` (1000): now counted by the database (`mix_versions` with two filtered `comments(count)` embeds). Low 4
  (the old build meets the new functions for the minutes between migration and deploy) is accepted: test data.
- **Re-review low, fixed at RG's ask:** the playing track's live counts still came from `getSongComments`, a plain row
  list cut at 1000. It now reads in pages of 1000 (ordered by time, then id, so pages never overlap). New E2E: 1000
  studio comments plus the guest's own, which loads as row 1001 and still counts for Request changes; it fails
  without the paging.
- **CI flake, then the next review low:** the Make current E2E step posted a studio comment through the player on a v2
  that has no audio file (`adminAddVersion`), and Post comment waits for the audio to load; it passed locally, timed out
  in CI. The comment now goes straight to the database. Paging now reads until the first page's exact count (a
  `max_rows` below 1000 can't end it early) and drops repeated ids (a comment posted between two pages).

### #288 Reorder rework: lift and placeholder with dnd-kit (2026-11-28)
- **Asked (RG, Sprint 6 run-through on his phone):** drag to reorder tracks and versions was hard to use on mobile and
  didn't look the way he expected. He wanted the row to lift and leave a blank slot, with the other rows animating around
  it, and an off-the-shelf library was fine. Also: the yellow "Moved from 03" line made rows grow and shrink (and
  sometimes stuck until a reload), and reordering tracks must never interrupt playback.
- **Decided:** RG approved a clickable prototype (dnd-kit, MIT, $0). Built in `src/components/sortable.tsx`, shared by
  the track sheet and Manage versions. Each track is its own `<tbody>` (row plus change requests), and its cells carry
  the slide. The "Moved from" line is gone: the moved row glows instead, and the Undo notice stays the fixed toast, so
  nothing shifts. A track drop saves in the background with no `router.refresh()`. I couldn't reproduce playback
  stopping in Chromium; the refresh re-rendered the whole page from the server, so it's the likely cause on Safari. The
  new test asserts no refresh request and that the audio keeps playing. `gapAt`/`gapToIndex` (the old drop-line maths)
  and their unit tests were removed.
- **Got wrong:** dnd-kit's keyboard moves need a moment between key presses (the next key acts on the moved row), and
  "Picked up" is replaced at once by the first "is at" announcement. The tests now wait on each announcement.
- **Not verified:** real iPhone/Safari (no WebKit in the cloud session). Touch is tested in Chromium with touch events.
- **Review (PR #289):** with no refresh, the open track's heading number, "Track N of M" and Record client review's
  numbers went stale after a reorder (medium). They now follow a `mixdown:track-order` window event that the sheet fires
  after each saved order (`track-order.tsx`); the E2E checks all three. A drop was announced twice (dnd-kit's "Dropped…"
  plus ours); now dnd-kit only speaks for a drop in place ("stays where it was"). Two flaky test steps fixed: a click
  landed on the lifted row while it settled (200ms), and an arrow pressed before the lifted row was measured was
  ignored; the tests wait for `[data-lifted]` first.
  Re-review (medium): with no refresh, a failed save after a successful one fell back to the page-load order; it now
  falls back to the last saved order (E2E: one move, then an aborted PUT; confirmed failing without the fix).

### 2026-11-28: spike #156 robust playback (lossless, lossy, HLS)
- **Asked (Ryan):** last Sprint 6 story; test his direction (every lossless upload plays back as FLAC, float as a 24-bit
  preview) before #227 and #24 are built.
- **Did:** a playback probe (`docs/spikes/2026-11-28-playback/`) measured start, seek, stalls and version switching for
  WAV, FLAC, AAC, Opus through `crossorigin` + `GainNode` in headless Chromium on four throttled networks, and a browser
  FLAC encoder (libflac.js in a Worker) that writes its own MD5 and seek table. Draft ADR 0021 (Proposed).
- **Found:** a FLAC copy of a WAV starts no faster and seeks about 2× slower in Chromium; only lossy survives 1.6 Mbit/s.
  So the recommendation departs from Ryan's direction: originals by default, FLAC copy only for AIFF, lossy data saver later.
- **Got wrong first:** the first seek table (a point every 10 s) made FLAC seeks slower than no table; Chromium lands on
  the point before the target and downloads forward. Points every 0.25 s fix most of it. And the probe's first run
  measured a stale analyser buffer as "instant start" (waits for silence now).
- **Not verified:** Safari, iPhone, Firefox, real music (no devices or music downloads in a cloud session); Ryan runs the probe.
- **Decided (2026-11-29):** Ryan chose option A; ADR 0021 Accepted. #227 rewritten as the what's-playing label, #24 holds the
  AIFF copy (both unblocked), data saver filed as #295 (later p2), switching numbers added to #159.

### 2026-11-29: bug #297 squeezed track titles on phones
- **Asked (Ryan):** file and fix the bug seen during #292: on a phone, the project page's track titles shrink to a letter or two.
- **Cause:** a track's change requests row spans `colSpan={5}` after a phone-hidden cell. A `display: none` cell isn't a
  column, so on a phone (4 visible columns) that row added 2 empty columns, and the `table-fixed` sheet took their width
  from TITLE (72 px instead of 216 px at 390 px wide). Every title shrank, not only the one with changes requested.
- **Fix:** VERSION, STATUS and OPEN CMTS collapse to no width on a phone instead of `display: none`, so every row keeps all
  7 columns; the change requests cell spans TRK to the end on every screen (`sm:pl-18` keeps it under the title on wider
  ones). Desktop is pixel-identical. The record-review E2E checks the title width at 390 px (fails without the fix: 72).
- **Not verified:** real iPhone/Safari (Chromium only in the cloud session).

### 2026-11-29: #299 catch Next.js plugin warnings in our checks
- **Asked (Ryan):** the editor shows warnings `npm run check` misses (e.g. `mix-upload.tsx` "setPhase is a function
  that's not a Server Action").
- **Found:** they come from Next's TypeScript plugin in `tsconfig.json`, which only the editor's TS server loads. Run over
  the whole app: 12 warnings, all rule 71007, in 5 `"use client"` files imported only by other client files, so all
  false positives (two flagged exports aren't even components). Renaming to `*Action` would mislabel callbacks.
- **Did:** removed `"use client"` from those 5 files; `npm run lint:next` (`apps/web/scripts/next-ts-check.mjs`) runs
  the plugin from the CLI and is part of `check`, so CI runs it (~8 s, $0). Confirmed it fails when a directive is put back.
- **Risk:** it uses Next's internal `next/dist/server/typescript`; a Next upgrade that moves it fails the script loudly.
- **Review (PR #300, low):** `verdict-toggle.tsx` has no hooks, so without the directive nothing stopped a Server
  Component importing it until render time. The 5 files now `import "client-only"` (a direct dependency now), which
  fails the build on a server import and doesn't count as a client entry for the plugin.

### 2026-11-29: spike #156 probe, Copy results did nothing on the iPhone
- Asked: RG ran the probe on his iPhone 17 (Chrome and Safari); **Copy results** did nothing in either browser.
- Got wrong: the probe used `navigator.clipboard`, which only exists in a secure context (https or localhost). The phone
  opens it over http on the Mac's Wi-Fi address, so the click threw. Desktop runs on localhost hid it.
- Fixed: Copy falls back to `execCommand("copy")` on a results textarea that is always shown; a new **Save results to the
  Mac** button posts the JSON to `serve.mjs`, which writes it to `results/`. Encode results no longer include the file name.

### 2026-11-29: spike #156 probe on real devices
- Asked: RG ran the probe on iPhone Safari and Chrome and on Firefox (Mac), plus one real WAV encode; analyse against
  ADR 0021 option A.
- Got wrong: the first iPhone run showed AAC/Opus "code 4"; that was missing test files (no ffmpeg then), not a
  playback failure. The first Firefox save had no encode section because Save ran before the encode.
- Decided (Ryan OK'd the proposal): option A stands; desktop Safari skipped (same engine as the iPhone). Float WAV plays everywhere tested (no WAV preview); AIFF fails only in Firefox (copy still
  needed); FLAC started ~0.55 s faster than WAV on the iPhone, recorded as the evidence to revisit option B if phone
  starts feel slow. #24 and #227 no longer wait on the probe.
- Second iPhone run (test files present): AAC plays; Opus in WebM gave no sound through the GainNode, so #295 needs AAC
  on iPhones. A real 65 MB WAV took 17.5 s to encode on the phone (3.7 MB/s, ~23× slower than the Mac), so AIFF uploads
  from a phone need encode progress in the upload form (#24).

### 2026-11-29: Sprint 6 review and Sprint 7 kickoff (#263, #306)
- **Asked (Ryan):** "done" after the last Sprint 6 PR: close Sprint 6 and kick off Sprint 7. Proposal doc first; nothing
  changed on GitHub until RG said "go ahead".
- **AI got wrong:** the kickoff note listed only ADR 0003 as amended; the Claude review caught that #305 also amends
  ADR 0010 (fixed in this PR, and in #305's Done when). GitHub MCP can't close milestones or read their order: RG closes the
  Sprint 6 milestone and orders Sprint 7.
- **Decided:** Sprint 7 goal and scope above; #24 split into #24 (FLAC, AAC, M4A) and #305 (AIFF with a FLAC copy).

### 2026-11-29: #159 seamless version switching
- **Asked (Ryan):** start Sprint 7 with #159 (his order). No mockup needed: the UI doesn't change.
- **Built:** a `PlaybackDeck` replaces `useFreshAudioUrl`: one `<audio>` per version heard (the one playing and the last one
  heard; the rest released). A picked version loads off screen while the current one plays on, lines up at the same
  time, then cross-fades in over 20 ms and takes its place on screen. Going back to a version heard before reuses its
  element with no new request. An expiring URL is re-signed the same way (fresh element, crossfade), so #72's re-sign
  has no gap either. Loudness matching (#91) routes each element with its own gain and a fade node. The server still
  renders the first `<audio>` (as raw HTML React never re-renders), so the page plays before hydration as before.
- **AI got wrong:** the first run of the quick-switch tests failed because v3 was still held as "the last one heard", so
  it never needed a URL; the test now reloads on v1 first. That's the new behaviour, not a bug.
- **Not verified:** iOS Safari and Android Chrome (no devices here). iOS may refuse to start an element the listener never
  pressed play on; the deck then falls back to the old one-element swap (gap, but it plays). Needs RG's phone check.

### 2026-11-29: player jumps when switching versions (#311)
- **Asked (Ryan):** switching to a non-current version adds "Make vN current", which grows the file row and pushes the
  player down; keep the player's height as stable as possible across its states. Before/after screenshots first (RG OK'd),
  plus fix the loudness note's wording for a version the browser couldn't scan, in the same PR.
- **AI got wrong:** the first proposal only covered the file row and the no-waveform well. The new E2E test found a third
  jump on phones: the picker's width (each version's name, the Current tag) decided whether the toolbar wrapped. On
  a phone the picker now has its own line and the gain label has one width. The button's "Make <span>v1</span> current"
  also picked up the Button's flex gap between words until wrapped in one span.
- **Decided:** file row keeps the button's height; phones say "Make current" (accessible name unchanged); a version with
  no waveform gets an empty well of the same height; the unmeasured note says "has no loudness measurement" (a pre-#114
  upload and an unscannable file look the same). Playback errors under the player stay until #38 moves them into the well.

### 2026-11-29: #125 WAV header parser unit tests
- **Asked (Ryan):** pick up the next Sprint 7 story (#310 last). #125 is next in the kickoff order; a chore, no UI.
- **Built:** `readWavFormat` (and its `WavFormat` type) exported from `src/lib/scan-audio.ts`, no behaviour change.
  `unit/read-wav-format.spec.ts` builds WAVs chunk by chunk and covers fmt after bext/LIST/JUNK, odd-sized chunks and their
  pad byte, long fmt chunks, chunks after data, 8/16/24/32-bit int, 32/64-bit float, WAVE_FORMAT_EXTENSIBLE (PCM, float,
  compressed, cut short), streamed/oversized data sizes, partial last frames, a data chunk shorter than one frame, and 22 headers it must refuse (non-RIFF,
  RIFX, AVI, truncated, data before fmt, ADPCM, bad block align, 0 channels/rate…).
- **Checked the tests can fail:** removing the pad byte, the EXTENSIBLE lookup, the data-before-fmt check, the streamed
  size-0 rule, the frame trim, the block-align check or the rate check each fails at least one test.
- **AI got wrong:** the first doc comment said the parser returns null for anything scanWav can't read, but a data
  chunk shorter than one frame comes back with dataBytes 0 (the Claude review's one low); comment fixed and a test added.

### 2026-11-30: #24 FLAC, AAC and M4A uploads
- **Asked (Ryan):** "start 24": accept FLAC, AAC and M4A (alongside WAV and MP3), playing as uploaded (ADR 0021). AIFF is
  #305; Apple Lossless M4A is refused (RG, 2026-11-27).
- **Built:** `upload-rules.ts` takes `.flac`/`.aac`/`.m4a` with canonical types `audio/flac`, `audio/aac`, `audio/mp4`;
  `audio-content.ts` checks the first bytes match the extension when a file is picked (RIFF/WAVE, fLaC, ID3 or MPEG frame,
  ADTS after an optional ID3 tag, ftyp) and walks an M4A's boxes to the sound track's `stsd` codec (moov may be at the
  end; only box headers are read), refusing ALAC with #24's message. FLAC/AAC/M4A are measured with `decodeAudioData`
  like MP3; FLAC's file cap is 200 MB (MP3/AAC/M4A keep 40 MB) under the same 300 MB decoded cap. The `mime_type` check
  also allows `audio/aiff` so #305 needs no second migration.
- **AI got wrong:** the content check broke every E2E test that uploaded a fake MP3 (`Buffer.alloc(n, 1)`) or a sparse
  WAV with no header; they now use an ID3-tagged unscannable MP3 or a real WAV header. The first fixture tones came out
  at −30 dBFS (ffmpeg's `sine` source is 1/8 scale), so the loudness assertion failed; fixtures now use `aevalsrc`.
- **Decided:** decode FLAC with `decodeAudioData` and a higher file cap rather than a streaming WASM decoder (no new
  dependency; the 14-minute decoded cap is the same either way).
- **Claude review (1 medium, 3 low), all fixed:** version delete only recognised `.wav`/`.mp3` keys, so deleting a FLAC,
  AAC or M4A version would have left its audio in R2 (now any `UPLOAD_EXTS` key); RF64/BW64 WAVs and ID3-tagged FLACs
  were refused by the content check; the decoded-size estimate assumed stereo (now reads the channel count from the
  FLAC, ADTS or M4A header); submitting during the pick check could upload the previous file (the old pick is cleared first).

### 2026-11-30: #305 AIFF uploads with a FLAC playback copy
- **Asked (Ryan):** "start the next story": #305, AIFF/AIF uploads played from a FLAC copy made in the browser (ADR 0021,
  mockup A approved 2026-11-29).
- **Built:** `.aiff`/`.aif` (AIFF, and AIFF-C `NONE`/`twos`/`sowt`/`fl32`/`fl64`) as `audio/aiff`; compressed AIFF-C is
  refused on pick with its type. `pcm-format.ts` walks WAV and AIFF chunks with one IFF walker (readWavFormat moved
  there), and the scanner reads big-endian samples. The spike's `flac-writer.js` became `flac-encoder.ts` (STREAMINFO MD5,
  SEEKTABLE every 0.25 s, 24-bit preview with an exact clip count) and `playback-copy.ts` runs it in a Worker with both
  checks (the AIFF's own bytes' MD5 vs libFLAC's, then a full decode). libflac.js 5.6.0 is vendored in
  `public/vendor/libflac/` (a unit test keeps it identical to the npm package, which the unit tests run in Node). The
  AIFF and its copy upload in parallel under one bar; one finish checks both objects. Migration
  `20261130010000_aiff_playback_copies` adds the playback columns, refuses a copy key outside the version's folder
  (`claim_version_number`) and makes `delete_version` return the copy's key.
- **Checked:** ffmpeg decodes the copies of the 16- and 24-bit fixtures to the AIFF's exact PCM (same MD5); the pgTAP
  file fails 10 of 22 with the key check and the all-or-none/only-AIFF CHECKs removed.
- **AI got wrong:** the coordinator's note said no migration was needed (#24 only widened `mime_type`); the playback
  columns need one. libflac.js hands decoded 24-bit samples back 4 bytes wide, so the first decode check failed every
  24-bit copy; the stride is now read from the buffer. `mismatchError` said "a AIFF".
- **Decided:** check 1's MD5 is computed in the Worker beside the encoder rather than by the waveform scanner (one read
  of the file; ADR 0021 changelog). The phone row says "About N s left. Keep this tab open." without "on this phone"
  (the app can't tell a phone from a narrow window).
- **Not verified:** Firefox, Safari and the iPhone (Ryan, on the preview); deleting an AIFF version removes the copy
  (unit-tested `deletableKeys`, no E2E).

### 2026-11-30: #318 FLAC with an ID3 tag in front won't play in Firefox
- **Asked (Ryan):** every test FLAC failed in Firefox on production ("Couldn't load the audio"; console: `NS_ERROR_DOM_MEDIA_METADATA_ERR`).
- **Cause:** the test FLACs downloaded from the project's file library had a 5.8 KB ID3 tag (a C2PA content-credentials
  manifest the library adds to generated media) in front of `fLaC`. Firefox can't decode that; Safari and Chrome can.
- **AI got wrong:** PR #316 accepted ID3-prefixed FLAC on a review suggestion ("browsers decode it") without checking Firefox.
- **Decided:** refuse it at pick with its own message; never strip the tag (the original is stored as uploaded, #170).

### 2026-11-30: #227 what's-playing label
- **Asked (Ryan):** "Go" on #227: mockup A (a tag after the version line: Lossless, 24-bit preview or the codec) plus
  tooltips, approved 2026-11-29.
- **Built:** `playback-label-rules.ts` (the label and tooltip text from `mime_type`, and for an AIFF its copy's
  `playback_kind`), a new `Tooltip` component (menu look; 300 ms hover, keyboard focus or tap; Esc, tap elsewhere or
  blur closes; `aria-describedby`), `tagClasses()` on `Tag`, and the studio's clip note under the loudness line. A
  phone drops the file size from the version line to keep room for the tag (as in the mockup).
- **AI got wrong:** the mockup's tooltip says "32-bit float", but the database only stored `preview_24bit`, which can't
  tell float from 32-bit integer. Asked Ryan (decision card): he chose storing the format over saying "above 24 bits".
- **Decided:** migration `20261130020000_aiff_source_format` adds `source_sample_format` (int/float) and `source_bits`,
  read from the AIFF's header in the Worker and checked by finishUpload and by CHECKs against `playback_kind`. The
  format is required on insert by `claim_version_number`, so AIFFs saved before keep none and say "above 24 bits"
  (ADR 0021 changelog). The
  tag labels the picked version, like the version line beside it, not the one still audible mid-switch.
- **Checked:** pgTAP fails 3 tests with the kind CHECK dropped (more with all-or-none dropped too); E2E on the upload,
  AIFF, format, loudness-match, versions, project-page and client-share specs (60 passed).
- **Claude review (1 medium, 1 low), fixed:** I first required the format with a NOT VALID CHECK, but Postgres checks
  a NOT VALID constraint on every later UPDATE too, so older AIFF versions could no longer be renamed or reordered; the
  insert-only rule moved into `claim_version_number`, with pgTAP proving a legacy row still renames and reorders (those tests fail with the NOT VALID CHECK put back). The
  docs said "32-bit integer" where the tooltip says "32-bit".
- **Not verified:** Safari, Firefox and a real phone's tap (Playwright's Chromium only).

### 2026-11-30: #38 can't-play message
- **Asked (Ryan):** "Go" on #38: mockup A (the message inside the waveform well over faded bars, Try again only where a
  retry helps), approved 2026-11-29.
- **Built:** `playback-problem-rules.ts` (a failure sorted into network, missing or format, and the approved words for
  each, studio and client), the deck's `problem` and `retry()`, and the message in the well (`WaveformPlayer`); the
  native controls stay in place, faded and `inert`. The playback route takes `?check=1` and answers 410 when the
  file isn't in storage, asked only after a failure, so plays and switches cost no extra storage request.
- **Decided:** on a phone the second line stays inside the well too, so the player never changes height (Ryan, decision
  card, over the mockup's line below the well; #311). A failed switch now stays on the version picked and shows its
  message there (the mockup's "replaces today's text"), pausing what was playing; before, it went back to the old one.
  "Format" = storage confirms the file AND the browser itself fetched its first bytes (a Range request) yet won't open
  it. Storage refusals, CORS and blockers look like a format error to the media element, so without the browser's own
  fetch they'd be blamed on the codec (second review). First drafts asked `canPlayType`, then trusted the server's HEAD.
- **Ryan ("Fix it", PR #321 review low):** the format line no longer names a browser ("Try another browser to listen"),
  since the listener may already be in Chrome; a decode error on bytes the browser fetched is a damaged file, with its
  own words (studio: upload again; client: ask the studio). WAV and MP3 play in every supported browser, so one that
  won't open is called damaged too; only AAC/M4A/FLAC failures name the browser.
- **Claude review (3 medium, 2 low), fixed:** a failed refresh ahead of expiry paused audio that still played (now only
  a failure of the audible element shows the message); a draft on a version that couldn't load kept the old version's
  time, past its end (now clamped); `canPlayType` says "maybe" for formats browsers then refuse, so real codec failures
  showed "Check your connection" (fixed with the bytes probe above); 401/404 say reload, not retry;
  the resting bar colour now also applies to a waveform created after the failure.
- **Not verified:** a real codec failure in Firefox or Safari (E2E simulates it in Chromium with unreadable bytes); a real phone.

### 2026-11-30: #310 loudness-match rule and panel
- **Asked (Ryan):** "Do 310 first" (ahead of the #105 stretch): the loudest version plays at 0 dB, quieter ones are
  raised within their headroom (peak at or under −1 dBFS, at most +12 dB), and only if that isn't enough are the louder
  ones lowered; show the target, LUFS-I, peak, gain and reason in a panel (mockup A, PR #312), clients included.
- **Built:** `matchGains` with the new rule, doing its sums in tenths of a dB so "raised by all its headroom" and "at the
  target" are exact; it returns the target, what set it and a reason per version, in the wording of frame 310-a-cases.
  A new `Popover` design-system component; the readout beside the switch is now its trigger (a button can't sit inside
  the switch, so they're two buttons side by side). The review link sends each version's LUFS-I and sample peak.
  ADR 0010 amended.
- **Decided along the way:** the footnote also says "not true peak" and names BS.1770-4 (Ryan's rule that labels name
  the measure); the column headers carry the full measure in an `abbr` title. When two versions hold the target down
  equally, the oldest is named. A peak at exactly −1 dBFS says "peaks at", not "above".
- **Not verified:** Firefox, Safari and a real phone (the cloud session has Chromium only; installing Firefox or WebKit
  was refused by the network).

### 2026-11-30: #105 the listen page on a phone (Sprint 7 stretch)
- **Asked (Ryan):** "start the next story", then "we've jammed a lot into the player card and it definitely looks messy
  and poorly formatted on mobile". #105 was `ready` without a mockup, so the session audited the page at 320–390 px
  first (the picker poked out of the card at 320 px, the version name showed twice and cut off, Match and the review
  sheet's verdicts were 18–22 px tall) and drew two options: A, tidy rows and keep the browser's audio bar; B, our own
  transport (the transport row of #226). Ryan picked B.
- **Built:** a `Transport` (Previous / Play / Next, the time, Mute and volume, Match loudness beside them), the waveform
  as the keyboard's seek slider, lock-screen controls via Media Session, Previous / Next track that keeps playing, the
  listener's volume in the playback deck (through loudness matching's fade node once Web Audio routes the element). On a
  phone: the picker spans the top row, the version's name shows once, a single's Upload is its menu's first item, targets
  are 32 px or more. A Playwright "phone" project (iPhone 13 profile in Chromium).
- **Decided along the way:** the phone page gutter is now 16 px (it was 24; every phone mockup draws 16), because Match
  didn't fit beside Previous / Play / Next at 390 px otherwise. Previous / Next are 36 px on a phone, Play stays 44.
  Below ~375 px Match wraps to its own line; its readout keeps one width, so that depends on the screen, never the version.
- **Ryan checked:** on an iPhone (iOS 27.2.1) playback keeps going with the screen locked.
- **AI got wrong:** the first mockup render lost its styles (a missing `</style>`), and the first build put the
  can't-play message's Try again inside the `aria-disabled` seek slider, which disabled it (caught by looking at the
  render, and by E2E).
- **Not verified:** a real phone with this build (Safari's lock-screen controls, Next autoplaying on iOS), Firefox.

### Bug #324: iPhone zooms into form fields (2026-11-30)
- **Asked:** on an iPhone, Edit details zoomed in on Title as it opened and cut off the modal's right side.
- **Cause:** iOS Safari zooms into a text field under 16 px when it gets focus, and `showModal()` focuses the dialog's
  first field. Our fields were 15 px (`--text-base`), the record-review note 13 px, so every form on a phone zoomed.
- **Fixed:** one unlayered rule in `globals.css`: on any device with a touch screen (`any-pointer: coarse`, so an iPad with a trackpad too) editable
  inputs, textareas and selects are 16 px. Read-only fields (the share link) keep their size. Desktop unchanged.
- **Decided along the way:** no `maximum-scale` (blocks pinch-zoom), and the dialog keeps focusing its first field.
- **Checked:** a phone E2E (`form-zoom.phone.spec.ts`) that every visible editable field is 16 px or more on sign in,
  new project, profile, project page, Edit details, Record client review, Delete project and the client's review page;
  it failed before the fix.
- **Not verified:** a real iPhone (Chromium doesn't zoom on focus, so the test checks the cause, not the zoom).

### 2026-11-30: Sprint 7 review and Sprint 8 kickoff (#306, #330)
- **Asked (Ryan):** "start the next story" with every Sprint 7 story merged, so the review and kickoff came next; then a
  backlog review against the Sprint 8 and 9 themes, a Sprint 10 placeholder for the private beta, and a reminder of the
  theme epics. Proposal doc first; GitHub changed only after RG said he was good with all the suggestions.
- **AI got wrong:** the theme epics had stale checklists (#249, Sprint 6 stories and Sprint 7 stories still unticked);
  fixed in this pass.
- **Decided:** Sprint 8 scope and order above; #243 to Sprint 10, #286 into Sprint 9; Sprint 10 is a placeholder that
  will probably split in two.

### 2026-11-30: #327 read tags from audio files
- **Asked:** a pure `src/lib` module (no UI) that reads title, artist, album, album artist, track number, date, genre,
  ISRC, composer, copyright and artwork format/size from WAV (ID3 chunk + RIFF INFO), AIFF, MP3, FLAC and M4A, values
  exactly as stored, RIFF INFO left out when its encoding is ambiguous. Sprint 8, epic #330; #253 builds the UI on it.
- **Built:** `audio-tags.ts`, our own parser (no library): it reuses the IFF chunk walker in `pcm-format.ts` and the MP4
  box walker in `audio-content.ts`, needs raw RIFF INFO bytes, and stays a few KB. Reads only header regions; a 30 MB
  cover or a 20 MB data chunk is never read (tests count the bytes sliced). 46 unit tests, plus real ffmpeg-tagged files.
- **Decided along the way:** several values for a field are joined with "; "; an M4A track number (two integers) is
  written "n" or "n/total"; RIFF INFO's `ISRC` means "source", so it isn't read; Shift-JIS private-use characters count
  as implausible, so cp1252 "Björk" isn't called ambiguous. ID3 `TXXX:ISRC` and M4A `gnre` (genre as a number) aren't read.
- **AI got wrong:** `\u` escapes typed into a tool call arrived as literal characters (an invisible private-use range in
  a regex); rewritten as escapes.
- **Review fixes (Claude review, 3 lows):** RF64/BW64 WAVs read (ds64's data size steps over the placeholder);
  one read budget per call (4096 slices) since nested loop caps multiply; BMP and WebP size tests.
- **Decided after review (RG):** RIFF INFO prefers valid UTF-8. The first rule (drop any value with two plausible
  readings) dropped every accented UTF-8 value, which is what ffmpeg and most DAWs write; Windows-1252 text is almost
  never valid UTF-8 by chance. Only non-UTF-8 bytes go through the Windows-1252 / Shift-JIS ambiguity check.
- **Not verified:** a browser (the tests run in Node; nothing imports the module until #253).

### #328: Drop files to start a project (2026-11-30)
- **Asked (Ryan):** start the next Sprint 8 story while #334 (tag reader) was in review: build #328 to mockup A.
- **Built:** files dropped anywhere on Projects open New project with them (handed over in memory, since a File can't
  travel in a URL); the form takes drops and a multi-file picker (iPhone). One file is a single (no list, title from the
  file name until you type); several are a track list to rename, reorder (grip, keyboard) and remove. Create makes the
  project and every track first, then uploads one file at a time with a row each, Try again per file on the same track.
  Title rule (`titleFromFileName`) and the uploading summary are pure functions with unit tests.
- **AI got wrong:** a keyboard-reorder E2E waited for the "Picked up" announcement, which dnd-kit replaces at once with
  the first "Over" one; the test now waits for that, as the track-order test does.
- **Left for later stories:** a drop on a project row (#329); track-number-tag order and tag prefill (#253, now that #334
  has merged).
- **Not verified:** a real drag from Finder in Safari and Firefox (E2E sends synthetic drag events in Chromium); a real
  iPhone's multi-select picker.

### #253: Show file tags and prefill from them (2026-11-30)
- **Asked (Ryan):** start the next Sprint 8 story: #253 to mockup A (approved). Mid-story, Ryan tested store-bought AIFFs
  on prod with #328 and asked why the album didn't fill the title (#328 doesn't read tags; this story does), what tags
  AIFF uses, and whether the AIFF `AUTH` (author) chunk could stand in for a missing artist.
- **Built:** rules in `tag-rules.ts` (title precedence file name < title tag < typed, clearing restores; track number
  order when every file has one; tag list; project title from a shared album tag, artist from a shared album artist,
  else artist, with the values listed when files disagree). New project rows show a "Title tag" label and an "N tags"
  list that opens in place; one quiet line when no file has tags. Add track reads the picked file's tags, shows them
  under the picker, and its title tag (else file name) fills the title; no artist or track number there.
- **Checked against real files:** Ryan's store-bought AIFFs carry a full ID3v2.4 chunk (plus AIFF `NAME`/`ANNO`, no
  `AUTH`); Finder's "Author" is the ID3 artist. Album and artist fill. Their ISRC was in `TXXX:ISRC`, so the reader now
  reads that too (the standard `TSRC` wins).
- **Decided along the way:** the Artist field isn't refilled when cleared (no artist is a valid answer); a project title
  that's only spaces stays when there's nothing to restore, so the server's message still shows. `AUTH` as a fallback
  artist: suggested as a `later` idea, not built.
- **AI got wrong:** the first blur-restore emptied a spaces-only title even with no file, which broke the server-check
  E2E; fixed to restore only when there's a tag or file name to go back to.
- **Not verified:** Safari and Firefox (E2E is Chromium); a real iPhone.

### #329: Drop files on a project page (2026-12-01)
- **Asked (Ryan):** start #329 to mockup A (approved 2026-11-30), including the Projects-page row drop handed over from
  #328 and Add track taking several files on a phone.
- **Built:** `useFileDrop` now reports the `data-file-drop` target under the pointer. Project page (`ProjectDrop`): a drop
  anywhere but a track row makes one track per file at the end (title tag, else file name; file-name order), all made
  first, then uploaded one at a time from the project layout (`TrackUploads.addTracks`) with "Waiting" / progress / Try
  again in each row; the page stays where it was. One file on a track row is its next version (same upload as Upload vN);
  several, or a row already uploading, are refused with the row's red edge and a message. Projects page: a row shows
  "Add N tracks" (amber, design-system exception) and a drop opens that project with the files uploading there. Add
  track: picking several files shows New project's track list (extracted to `track-file-list.tsx`), numbered after the
  last track; "Add N tracks" hands them to the project page. Labels are pure functions (`drop-rules.ts`) with unit tests.
- **Departures:** new-track rows keep the existing row layout (file name and progress under the title, Upload mix
  greyed while waiting) rather than progress in the right-hand columns; the one-file Add track hint now says several
  files can be picked; files dropped on the one-file Add track page open the several-file list (with any file already
  picked, keeping the title typed for it), so a stray drop never opens the file and ends the project's uploads.
  Ryan accepted these departures as built (2026-12-01, PR #343). No migration.
- **Not verified:** a real drag from Finder in Safari (whether it gives the file count during a drag; if not, the
  refusal shows on drop) and Firefox (E2E sends synthetic drag events in Chromium); a real iPhone's multi-select picker.

### #341 Cut GitHub Actions minutes (2026-12-01)
- **Asked:** Ryan was at 90% of the 2,000 free Actions minutes; cut usage without weakening the checks that matter.
- **Found:** minutes only count since the repo went private (~Nov 25); ~500 min/day since, so the free pool lasts ~4
  days. Private runners have 2 cores, so a full run went from ~4 to ~9 min (E2E ~75 s to ~5.5 min). Last 3 days:
  CI on PRs 640 min (165 cancelled), CI on main 414, Claude review 370 (132 of it the 5-second `post` job).
- **Built:** no CI on drafts (agents open PRs as drafts); main skips when its files match a tree a green full PR run
  tested (36 of the last 40 merges would have); main runs queue with only the newest kept; no stack/E2E when no app code
  changed.
- **Not built:** moving the review's `post` job to `ubuntu-slim` (auto mode refused editing the review workflow; left
  for Ryan). Faster E2E on 2 cores. Public vs paid vs self-hosted is Ryan's call.
- **AI got wrong (caught by the Claude review):** main trusted its parent for the diff rules even when the queue had
  dropped the parent's run (now: one-commit push and a green parent run, else everything); `apps/web/unit/` helpers were
  treated as test-only though E2E imports `unit/tag-builders` (now only `*.spec.ts` there).
- **Not verified:** the main-skip path end to end; it needs this PR's own run to leave the annotation, then the merge.

### #344 Cancel uploads of dropped tracks (2026-12-01)
- **Asked:** Ryan wanted to cancel pending or running uploads of tracks added by a drop (12 files dropped by mistake)
  and remove those tracks. Mockups in `docs/specs/344-cancel-uploads/`; Ryan picked A (Cancel all, no confirm).
- **Built:** a line above the track sheet ("Adding 12 tracks · 1 uploading, 11 waiting") with Cancel all; Cancel per
  new row (its track is deleted through `DELETE /api/songs/:id`); Cancel upload on an existing track's next version
  (not while it's finishing: the save may already be in); Remove track beside Try again on a failed new track; Delete
  track… no longer greyed out during an upload (it stops the upload first). Cancel all also stops a drop whose tracks
  are still being made. Wording in `drop-rules.ts` with unit tests; two E2E tests hold storage PUTs so nothing finishes.
- **Decided:** a file that reached storage before its cancel is an orphan like any abandoned upload (ADR 0003/0016). No
  migration, no ADR.
- **Gotcha:** an aborted AIFF playback copy never settles, so a cancelled upload's wait is raced against a stop signal.
- **Not verified:** Delete track… during an upload (no E2E), Safari/Firefox, a real phone.

### #346 Architecture map (2026-12-01)
- **Asked:** Ryan felt the codebase was growing faster than he could follow, and asked for an honest opinion on its
  complexity, then for a one-page map to get the mental model back.
- **Found:** ~18k lines of app TypeScript, ~15.5k of tests, 17 tables, 63 DB functions/triggers, 21 ADRs, in ~10 days.
  Size fits the scope; the risk is pace (most code never read by a human) plus a few hotspots: `mix-review.tsx`, the
  `window` events between components, five upload entry points, and the song/track, mix/version naming split.
- **Built:** `docs/architecture.md` (areas, key files, flows, where rules live, events, the specialist parts in plain
  words, where to look when something breaks, glossary, hotspots), linked
  from README and AGENTS.md, with a rule to keep it current. Docs only.
- **AI got wrong:** the first opinion counted six hidden `window` events (two were localStorage keys; there are four)
  and called the FLAC encoder our own (it wraps libflac.js WASM; we write the header).
- **Decided (opinion, not yet Ryan's decision):** a cleanup pass is worth doing, ideally before the private beta while
  production data is still test data; a small per-sprint budget meanwhile.

### #338 Up to 3 uploads at once (2026-12-01)
- **Asked:** Ryan pulled #338 into Sprint 8 alongside #344: several files upload up to 3 at a time instead of one by one.
- **Built:** `startUploads` + `MAX_UPLOADS_AT_ONCE` in `track-file-rules.ts` (unit tests); the project page's drop
  queue (`track-uploads.tsx`) and New project's `UploadQueue` start up to 3 in track order, and each one that ends starts
  the next. Layout unchanged (no mockup). E2E holds storage PUTs to prove the cap, then releases them: one version each.
- **AI got wrong:** the #328 retry test failed "the 2nd PUT", which is no longer a fixed file with 3 at once; it now
  fails the file by its size. Running a `*.serial.spec.ts` without `--project serial --no-deps` runs every chromium
  test first (its dependency), which looked like a hang.
- **Not verified:** main-thread gaps with 3 large files (the waveform serial test uploads one: 43 ms), Safari/Firefox,
  a real phone.

### #355 Warn before a link leaves running uploads (2026-12-01)
- **Asked:** Ryan clicked Projects mid-upload and lost the running and queued uploads with no warning; only tab
  close/reload warned (`beforeunload`, which a Next `Link` navigation never fires). Keep it small: no new UI.
- **Built:** `useUnloadWarning(busy, keepWithin?)` also catches link clicks (document capture listener, before Next's
  `Link`) that leave `keepWithin` and asks with `window.confirm`; the project layout passes `/projects/{id}`, so moving
  between its tracks doesn't ask. `leavesUploads` + the message in `drop-rules.ts` (unit tests); one E2E (dismiss stays,
  accept goes, a track link doesn't ask), confirmed failing without the listener.
- **Not covered:** Back/Forward (popstate can't be cancelled) and `router.push` from code. Uploads that survive
  navigation are spike #339's job (requirement noted there).

### Sprint 8 review and Sprint 9 kickoff (2026-12-01)
- **Asked:** run the Sprint 8 review and the Sprint 9 kickoff, and place the Simplify epic (#354), the listening work
  RG wants before the beta, and going public.
- **AI got wrong:** the proposal still made the first real client (#223) a gate after Sprint 9; RG asked to stop putting
  #223 in sprints (it happens when RG feels it's ready, about at the private beta). Delivery wasn't on the road until RG
  raised it.
- **Decided:** the check-in above.

### #326 License and pre-public checklist (2026-12-01)
- **Asked:** which license fits; then (Sprint 9) add it and do the pre-public checks an agent can do before RG makes the
  repo public again.
- **AI got wrong:** the first draft of the story said the repo was public; it went private on 2026-11-25.
- **Decided:** FSL-1.1-MIT (`LICENSE.md`, `license` in both `package.json`s, README section). Third-party licenses are
  compatible: npm deps are MIT/Apache/BSD/ISC, sharp's libvips is LGPL (an optional prebuilt binary, not vendored),
  caniuse-lite data is CC-BY-4.0 (build only), the vendored libflac is MIT with its own `LICENSE.txt`, fonts are OFL.
  `claude.yml` now only runs for OWNER/MEMBER/COLLABORATOR, and only on threads one of them (or the bug-fixer bot)
  opened, since it uses the Claude token and an outsider's issue text would become the prompt (Claude review low). History scan was pattern-based (gitleaks download was blocked in the session): only local-dev demo keys
  and test values found, no personal emails or client details. Interaction limits and the visibility flip are RG's.

### Spike #339 Simpler client state and uploads across navigation (2026-12-01)
- **Asked (RG):** would an SPA or newer Next.js features make the code simpler? Decide it as sprint deep-dive work, not
  in chat. Main criterion: code an average full-stack developer can follow and explain.
- **Found:** #72's reason for avoiding re-renders no longer holds: since #159 the `<audio>` element is created once,
  outside React. A comment posted by a Server Action with `refresh()` re-rendered the whole page while the same element
  kept playing (Chromium), and the review sheet's count updated from props with no event. Moving `TrackUploads` to the
  `/projects` layout (+17/−15 lines) let an upload survive visiting another project. Server Actions run one at a time
  per tab (Next docs), so playback signing stays a Route Handler.
- **Proposed:** ADR 0022 (Server Actions + `refresh()` instead of `window` events; upload queue in `/projects`; no SPA;
  Cache Components stay off). Write-up `docs/spikes/2026-12-01-client-state/`; prototype branch `s9/339-prototype`.
- **AI got wrong:** first spike test copy lost its import line; dev route types went stale after deleting a layout
  (`rm -rf apps/web/.next/dev/types`).
- **Not verified:** Safari, iPhone, Firefox (the #288 notes suspected a refresh stopped playback on Safari, before
  #159); payload size for a track with many versions; production timings.

### #353 Where rules live: TypeScript vs SQL (2026-12-01)
- **Asked (RG):** for each rule in `docs/database.md`'s "Where does this rule live?" table, must it stay in the
  database or could it move to the app, and what would it cost and buy? Assessment only.
- **Found:** a rule is in the database for one of four reasons (writes through the Data API, no transactions in
  supabase-js, races, no service-role key in the app); ADR 0022 changed none of them. Of 24 rules, none should move;
  3 could but cost more than they buy; 3 can get simpler in place.
- **Proposed:** ADR 0023 (keep the split, no move before the beta) and three Sprint 10 Simplify stories: one shared
  review writer, drop the version-name trigger, drop the approval cache. Write-up
  `docs/spikes/2026-12-01-where-rules-live/`.
- **AI got wrong:** first said S1-S3 keep behaviour with the same tests; the Claude review found S2 touches ~32 pgTAP
  fixtures and changes a raw-API edge case, and S3 must move its approval assertions first.
- **Decided:** RG accepted ADR 0023 (2026-12-01).
- **Not verified:** query timing for computing the approved version on read (S3); a project has a handful of tracks.

### #352 Rename ADR draft (2026-12-01)
- **Asked (RG, Sprint 9 kickoff):** draft the ADR for renaming `songs` / `mix_versions` / routes to match the screens;
  status Proposed, no code renames (built in Sprint 10).
- **Proposed:** ADR 0024: `songs` → `tracks`, `mix_versions` → `versions`, `song_id` → `track_id`, `?song=` →
  `?track=`, `/api/songs` → `/api/tracks`; two PRs (database, then code and URLs), last in Sprint 10 after the other
  Simplify stories; no compatibility views, no redirects; a pgTAP guard against old names in the catalog.
- **Found:** renames follow Postgres objects (grants, policies, FKs stay attached) but function bodies are text and
  must be re-created; renaming a parameter means drop and create, which loses grants and comments.
- **Decided:** RG accepted ADR 0024 as recommended (`versions`, no redirects, two PRs), 2026-12-01.
- **Not verified:** nothing built; the footprint counts are from `grep` over the types and migrations.

### #80 Studio name shown to clients (2026-12-01)
- **Asked (RG):** build #80 as mockup A: a Studio card on Profile, "From <studio>" above the project title, the studio
  in the browser tab, and the studio on the `/s/` landing page.
- **Built:** `workspaces.name` is the studio name, null until the owner types it (the generated "<email>'s studio"
  names are cleared on migrate); owner-only `update (name)`; clients read only the name through
  `project_studio_name` and `share_link_studio_name`. ADR 0004 amended.
- **AI got wrong:** the first name check called `private.trim_ws`, which the owner's own update can't execute
  (permission denied); now an inline regex. Caught by the new pgTAP file before any app code ran against it.
- **Not verified:** the preview database and production (migration applies on merge).

### #230 Message to the client and comments off (2026-12-01)
- **Asked (RG, Sprint 9):** build #230 as mockup A: a message to the client and a Comments switch in the share card;
  the message under the project title on the review page; comments off keeps earlier comments, read only.
- **Built:** `share_links.client_message` (1 to 500 characters, line breaks kept), `client_message_from` (stamped by
  the `share_links_stamp_client_message` trigger from the writer's profile) and `clients_can_comment`; clients read
  their link's settings through `review_link_settings`. A new `can_comment_on_song` gates the comments insert policy,
  `edit_comment` and `may_moderate_comment`, so a client can't add, edit, delete, resolve or reopen while comments are
  off; members can. ADR 0013 and 0017 changelog rows.
- **Changed after review (RG):** first built on the project so both carried over to a new link, as the mockup said;
  RG wants each link to get its own note (a new link often means a new person), so they moved to `share_links`.
- **AI got wrong (2):** a second permissive update policy on `share_links` would have let a member un-revoke a link
  (USING and WITH CHECK are OR'ed across policies separately); caught by `share_links.test.sql`. Now one policy covers
  settings and revoking, on active links only.
- **AI got wrong:** the pgTAP fixture inserted a comment with an explicit id (not in the column grant), and a "no session"
  check kept the previous login's JWT claims; both caught by the test run. The loosened-policy run failed 7 assertions.
- **Kept as is:** `submit_review`'s rule (a comment on the version or the note) is unchanged, so with comments off a
  client's earlier comment still counts as a reason; the hint under the track points at the note.
- **Not verified:** the preview database and production (migration applies on merge); real phones.

### #102 Comments across versions (2026-12-01)
- **Asked (RG, Sprint 9):** build #102 as mockup A: This version / All versions / Open on the Comments header, with
  counts; All versions grouped by version, newest first; Open a flat to-do list with a version tag and Undo after
  Resolve.
- **Built:** display only, no migration. The list moved out of `mix-review.tsx` into `comment-list.tsx`; the view rules
  (`commentViewCounts`, `commentGroups`, `openComments`, `elsewhereNote`) are in `comment-rules.ts` with unit tests.
  Pins stay the player's version's; an older comment's time seeks the version in the player. Resolve and Reopen follow
  #249 and comments off (#230) as before. Groups follow the picker's order (#248), so a reorder moves them too.
- **AI got wrong:** the group label's spaces vanished before a truncated part (`truncate` sets `nowrap`), and upper case
  on the whole label made "v3" read "V3"; both seen in the screenshots, not the tests.
- **Not verified:** real phones; the Undo fade's timing by eye (5 s, as the mockup's "a few seconds").

### #235 Approval record (2026-12-01)
- **Asked (RG, Sprint 9):** build #235 as mockup A: one block per track with a summary, every action oldest first
  (when, version, what with the note, who with "guest", short SHA-256), withdrawn approvals kept and greyed, a print
  stylesheet ("Print or save as PDF", no PDF library), and the quiet withdrawn line on the project page and review sheet.
- **Built:** migration `20261201030000_approval_record`: `project_approval_record()` (definer, display names and
  `recorder_label` only; withdrawals folded into their approval) and `project_review_status.withdrawn` (dropped and
  created again for the new column). Pages `/projects/[id]/record` and `/review/[projectId]/record` share
  `components/approval-record.tsx`; the print layout is a separate paper-only block with full hashes and the printed
  time. Grouping and summary wording are pure (`recordTracks`, `recordSummary`, `withdrawnLine` in `review-rules.ts`).
- **AI got wrong:** E2E setup minted a magic link (adminAddVersion) right before signing in, and Supabase refused the
  sign-in email (1 s per user); sign in first. The record's block regions were named "01Title" (no space) until they
  got their own `aria-label`.
- **Review (Claude, 3 findings, all fixed):** guests read every reviewer's "Note to the studio" (now: a
  guest sees only their own; members all; RG chose this 2026-12-02, ADR 0020 amended); `LocalDate` rendered times on the server in UTC and
  React kept that text (suppressHydrationWarning only hides the mismatch), so it now renders in the browser only, with
  an E2E in New York time that failed before the fix; the record summary dropped a change request on an approved track.
- **Not verified:** real printers and Safari's Save as PDF (Chromium's PDF only); real phones.

### #92 Download the original (2026-12-02)
- **Asked (RG, Sprint 9):** build #92 as mockup A: a secondary Download after the file's details while the current
  version is in the player; on an older version a line offers the current one. The file is exactly the upload, byte for
  byte, under its original file name (AIFF's original, not its FLAC copy); everyone with the link and the studio.
- **Built:** no migration. `GET /api/mixes/:id/download` reads the version and its song through RLS (404 when not
  visible, e.g. a revoked link), refuses any but the current version (409; a UX rule, not a boundary: playback still
  signs any visible version's original, so keeping originals back needs an ADR with #357, per the review), and signs a 5-minute GET for `object_key` with `response-content-disposition` from `attachmentDisposition`
  (`lib/download-rules.ts`: `filename*` UTF-8 plus an ASCII stand-in; separators and controls become `_`). The player
  fetches it, shows a refusal inline, and opens the URL.
- **Departed from the mockup (phone), approved by RG 2026-12-02:** a track with several versions keeps Download in the details row on a phone,
  since Match loudness fills the transport row (#105's one-row test caught it); a one-version track has it at the end
  of the transport row as mocked. The studio on an older version sees Make current there, not the line.
- **AI got wrong:** the link's hidden-on-phone words were separate flex items, so the button's gap split "current
  version ( v2 )"; caught by the E2E role name.
- **Found:** headless Chromium names a non-ASCII download "download" unless its locale is UTF-8 (this container has no
  LANG), so the E2E checks the non-ASCII name on storage's Content-Disposition header and an ASCII name on the file.
- **Not verified:** real R2 honouring `response-content-disposition` (RustFS does; R2 documents it), iPhone Safari's
  save to Files, and the preview deployment.

### #286 Email the studio about new versions (2026-12-02)
- **Asked (RG, Sprint 9):** email the other studio members when a track gets a new version, batched per project
  (ADR 0014 point 9, amended in PR #385; approved mockup 286-email in `docs/specs/362-version-emails/`).
- **Built:** migration `20261202010000_version_email` (prod migration on merge). A `mix_versions` after-insert trigger
  queues one `version_uploaded` outbox row per studio member except the uploader, none for an archived project.
  `email_claim_batch` groups them per recipient and project and holds the group until no version has arrived for 10
  minutes, or an hour after the first, with the 10-minute gap per recipient and project; it drops rows of a project
  archived since and of a version a newer upload replaced (the email names the newest). `email_version_payload` gives
  the sender the tracks in project order with the uploader's name. Caps unchanged (20 per recipient, 50 a day).
- **Tests:** `version_email.test.sql` (each rule checked to fail when loosened: uploader, archived on enqueue and on
  claim, quiet hold, one-hour limit, gap, superseded drop, one email per project); unit tests for the template; a serial
  E2E (two tracks, one email to the other member, none to the uploader). The comment and review email tests now clear
  the version rows their fixtures queue.
- **Departed from the mockup, approved by RG 2026-12-02:** no upload time under "Uploaded by" (we don't know the
  reader's time zone; the mail app shows when it arrived). Mock and PNGs updated. Also wrote down the #262 rule that B
  hides at the 5-address cap, as A does (review low on #386).
- **Not verified:** a real Resend send on production, and how Gmail and Apple Mail render the version email.

### #262 Email clients about new versions (2026-12-02)
- **Asked (RG, Sprint 9):** let a client give an address on the review link and get an email when there's a new
  version (ADR 0014 point 10, amended in PR #385; approved mockups 262-* in `docs/specs/362-version-emails/`, "A and B").
- **Built:** migration `20261202020000_client_version_email` (prod migration on merge). `project_access` gets
  `notify_email`, `notify_since`, `notify_token`; definer functions set, read, remove and unsubscribe (at most 5 per
  project, `MX429`); revoking a link or redeeming a new one clears the address; the version trigger queues client rows,
  and claim reads the address at send time, drops rows that lost it or their live link, and keeps client emails to 20
  of the 50 a day. Review page: card A under the review, prompt B after a review is sent; the studio's share card lists
  the addresses with Remove. Email with `List-Unsubscribe` one-click; `/unsubscribe/{token}` page (button, not GET) and
  `/api/unsubscribe/{token}` (POST only). Terms text updated (version beta-2).
- **Tests:** `client_version_email.test.sql` (71, each rule checked to fail when loosened); unit tests for the address
  rule and the client template; serial E2E: opt-in, one email with the review link, GET changes nothing, one-click POST
  without cookies clears it; B after a review, studio Remove, the page's Unsubscribe button, Turn off.
- **AI got wrong:** named a returned column `full` (a reserved word); the E2E first forgot the review link's Listen
  gate. Missed (Claude review, PR #388) that one person on two devices holds two grants: the same address got two
  emails and unsubscribing stopped only one. Fixed: an address is one subscription per project (unsubscribe and
  Remove clear every grant with it, Turn off only that device's; one email per address, dropping a duplicate only once
  the other email was sent; cap counts different addresses). Also from the review: the
  send log keeps a hash of a client's address, not the address, and anon/neighbour calls are tested.
- **Not verified:** a real Resend send on production, Gmail's and Apple Mail's own unsubscribe buttons, and the
  preview deployment.

### #389 Turn off stops the address on every device (2026-12-02)
- **Asked (RG, project chat):** after #262, Turn off on the review link should stop emails to that address on every
  device, not just the one it's pressed on: someone typing the same address on a private link is almost certainly the
  same person, and the worst case is a bandmate turning it off, which they can turn back on.
- **Built:** migration `20261202030000_turn_off_every_device` (prod migration on merge): `set_version_email` clearing now
  matches unsubscribe and Remove. Change still acts on one device. ADR 0014 point 10 and `docs/database.md` updated. No
  UI change: the approved copy ("Turn off deletes the address") is now true for every device.
- **Tests:** the pgTAP rule flipped (two devices, mixed case, a third address untouched); checked it fails both with
  the old own-grant clear and with a clear that ignores the address.
- **AI got wrong:** in #262 chose own-grant-only to stop a stranger turning off someone's emails, which made the card
  copy untrue for a client with two devices.

### #83 Site header on the client review page (2026-12-02)
- **Asked (RG, project thread):** with every committed Sprint 9 story done, do the #83 stretch before the review: mockups
  first. RG picked A (PR #391) and both open questions as recommended: no sign out for clients, and Back to project goes
  to that project.
- **Built:** `ReviewHeader` on the pages a share link reaches (review page, its approval record, the `/s/…` landing page,
  the not-available pages): a signed-in engineer gets the usual `SiteHeader`; anyone else gets the mark alone, not a
  link, with the rule under it. A studio member of the project also gets a "Client preview" line with Back to project.
  The header now sits outside `<main>`, so it's a banner landmark like on Projects. No migration.
- **Tests:** E2E `site-header.spec.ts`: studio member (review and record, Back to project), client (landing, review,
  record, not-available: no sign out, no email, no link on the mark), another studio's engineer (own header, no preview
  line).
- **AI got wrong:** the first E2E looked for the project title as the client record page's heading (it's "Approval
  record").

### #380 Revoked links: landing page and stale Revoke (2026-12-03)
- **Asked (RG, project thread):** the first Sprint 10 story, bug #380 (p1), labelled `ready`. The agent bug fixer had
  stopped on it because problem 1 needs a migration.
- **Built:** migration `20261203010000_share_link_active` (prod migration on merge): `share_link_active(token)`, anon
  and authenticated, definer, stable, true for a link that exists and is neither revoked nor expired (the same test as
  `redeem_share_link`). The `/s/…` landing page asks it with the studio name and, for a dead or unknown link, shows
  "This link is no longer active" / "Ask for a new one." with no Listen button; the studio's own link page is
  unchanged. If the check itself errors, the page still offers Listen (the tap refuses a dead link). `revokeShareLink`
  now takes the card's link id, like the link settings (#230), and answers "This link was already revoked. Reload the
  page." when that link is no longer active, so a stale card can't revoke a newer link. ADR 0004 changelog,
  `docs/database.md`, `database_rules.test.sql` updated.
- **Tests:** pgTAP (`studio_name.test.sql`): active, unnamed-studio active, unknown, expired, revoked, signed-in; checked
  they fail with the revoked or the expiry condition removed. E2E: the revoked link's landing page and an unknown token
  show the message on load with no Listen; a stale card's Revoke is refused and the newer link stays live (checked it
  fails without the link id filter).

## 2026-12-03: Why #365 reached Sprint 10 without its mockups (Claude Code)
- **Asked (RG):** why wasn't #365 caught as `needs-design` up front?
- **Found:** it was. #365 has had `needs-design` since it was filed (Dec 1), and the kickoff proposal noted "needs
  small mockup". But the Sprint 10 kickoff planned no mockup pass, and its goal promised "nothing users see changing".
  The kickoff's design review (`docs/plan.md`, step 2) only covered new stories made from the epic, not issues pulled
  in at the review. #351 (`ready`) builds on #365, so it waits too.
- **Decided (RG):** mockups for #365 now (`docs/specs/365-uploads-elsewhere/`, A recommended), and a needs-design
  check in kickoff step 2: list every `needs-design` issue in the milestone and plan one mockup pass first.

### #395 Current version and Manage versions as Server Actions (2026-12-03)
- **Asked (RG, project thread):** the next Sprint 10 story after #394 (`ready`, part of #350, ADR 0022), plus the low
  finding carried from PR #407: OPEN CMTS showed "—" after Make current until a refresh.
- **Built:** `app/version-actions.ts`: `makeCurrent` (the player) and `saveVersions` (Manage versions' Save: renames,
  then the order, then the current version, stopping at the first refusal, "Some changes are saved, but: …"), each
  calling `refresh()`. `CURRENT_VERSION_EVENT`, `MANAGE_VERSIONS_EVENT` and their overlays are gone; the player, track
  sheet, Manage versions and change requests read the current version from props, so OPEN CMTS and the change requests
  show the new version's at once. Manage versions opens through `components/manage-versions-context.tsx`. Routes gone:
  `POST /api/songs/:id/current-version`, `PUT /api/songs/:id/order`, `PATCH /api/mixes/:id` (DELETE stays until #397).
  Also moved version rename and order (not named in #395 or #397) because they share the dialog's Save. No migration.
- **Tests:** tamper tests replay the actions (`captureAction` / `recordActions` + `replayAction`). Learned: Next only
  runs an action posted to a page whose code uses it (otherwise it answers `{}`), and the proxy sends a client away
  from the studio's page, so a client can't reach `saveVersions` at all; pgTAP still proves the database refuses them.
  `review.spec` now checks OPEN CMTS reads "0" right after Make current, and the change requests line follows it.
- **Review low (RG: fix as recommended):** cross-site tamper cases accepted any error. `expectOriginRefused` (tamper.ts)
  now checks Next's Origin refusal: HTTP 500 and an error row, "Invalid Server Actions request." in dev (redacted in a
  production build). Checked it fails (200) when the Origin is ours. Also used for `postComment` in `comments.spec`.

### #351 One flow for adding audio (2026-12-03)
- **Asked (RG, project thread):** "Next?" after #365 merged: #351 (`ready`, ADR 0022), plus the low left from PR #412:
  Cancel all deleted its new tracks one Server Action at a time (N requests, N re-renders).
- **Built:** every way to add audio ends in the queue in the `/projects` layout. New project makes the project, hands its
  files to `addTracks` and opens the project on track 01 (its own upload screen, `UploadQueue`, is gone; progress is in
  the rows, and the uploads carry on wherever you go in `/projects`). Add track's several files call `addTracks` and open
  the project (no more hand-off through `file-drop.tsx`, which now only carries a Projects page drop to New project).
  Add track's one file goes through `send` and the form shows its progress, then opens the track, so nothing users see
  changes there; leaving the form no longer stops it. The forms share `useFileRows` / `checkFiles` / `LeftOutNote` and
  `badTitleMessage`; `useMixUpload` and `uploadSummary` are gone. Cancel all calls one `deleteTracks({ songIds })`
  (RLS decides, one `refresh()`). `upload-actions.ts` moved to `app/projects/`. No migration.
- **Got wrong first:** New project opened the project page before its (small) upload finished, because Next queues a
  navigation behind in-flight Server Actions; the page arrived without the mix and nothing refreshed it. The queue now
  marks a project stale when an upload finishes while another page shows, and the project page refreshes as it opens
  (`freshen`).
- **Review (PR #418):** medium: New project's tracks had become "new" tracks that Cancel / Cancel all delete, a change
  users would see. Fixed: `addTracks(…, { keep: true })` queues them as first versions, so Cancel only stops the upload
  and the track stays, as before. Lows fixed in the same push: New project's Try again follows `createTrack`'s own
  `retryable`; `deleteTracks` takes at most 100 ids (they go in the database request's URL) and Cancel all sends more in
  several requests.
- **Tests:** unit for `parseSongIds` and `badTitleMessage`; E2E: New project's failed file and Try again now asserted
  in the project's rows; a tamper test for `deleteTracks` (another workspace removes nothing, bad lists refused whole,
  cross-site refused, the owner's call works).

### #419 Skip full PR CI when only docs changed (2026-12-03)
- **Asked (RG, project thread):** a docs-only push to a PR that already touched code reran the full job (~10 min),
  because CI diffs the PR's merge commit against `main` (the whole PR). RG's rule: if docs are the only thing that
  differs between what the branch's last green full run tested and what would be tested now, `main` included, skip.
- **Got wrong (Claude):** first proposed an extra merge-base check; RG pointed out a back-merge that brings code shows
  up on the branch side anyway, so it was dropped.
- **Built:** green PR runs annotate `tested-base`/`tested-head` (the merge commit's parents) beside `tested-tree`.
  A PR run finds the PR's newest such run, rebuilds its merge with `git merge-tree` (must equal `tested-tree`; checked
  it matches GitHub's merge on PRs #418 and #420) and skips if only docs differ from now. RG picked this over comparing
  `main` and the branch separately: it's exact, and "Update branch" that changes no files skips too. A skipped run
  records its own merge, so `main` still skips after the merge. Anything uncertain runs in full.
- **Recommended (RG's setting):** "Require branches to be up to date before merging" in `main`'s ruleset, so a PR can't
  merge over code on `main` it never tested.
- **Claude review on PR #420 (2 rounds):** medium: any output line can become an annotation, so a test or an echoed
  file name could forge `tested-*` values. Fixed: trust a run only if its "Tested tree" step ran (jobs API), each key
  has one value, `tested-head` is the run's own commit, and `tested-base` is an ancestor of the current base; echoed
  paths are indented. With those, a forgery needs code that stays in the PR's final diff. A separate job for the
  annotations (review's option b) wasn't needed. Low: check-runs lookup now uses `filter=all`. Slip: I fixed round
  one without telling RG in the thread; he had to ask.

## #373 One review writer (Sprint 10, 2026-12-03)
- **Asked:** RG "start the next story"; #351 was already in PR #418, so #373 was next in the epic order. It had no
  `ready` label yet; RG picked "start #373" on a card and fixed the labels.
- **Done:** `private.write_review()` holds the steps `submit_review` and `record_review_for_client` shared (verdict
  checks, song locks, stale version, Request changes reason, skip held approvals, inserts, approval recompute). Each
  public function keeps who may call, the verdict-list check, the name rule and (record) `arrived_via`, so checks run in
  the same order with the same codes and words. The two messages and the duplicate-approval rule that differ branch
  on `p_recorder`. Live function text: ~200 lines to ~150.
- **Checked:** pgTAP 966 pass; breaking the guest duplicate message fails `reviews` test 23. Gap found: no test noticed
  if the record path's "same client already approved" match by name broke; added one (another client's approval of the
  same version is recorded) and confirmed it fails when the match is removed.

### Feature comparison against the competition (2026-12-03)
- **Asked (RG, project thread):** compare what Mixdown does today with the competitors in the two November research
  docs and name the major gaps and opportunities; then a second, independent pass; then one merged doc for the repo.
- **Built:** `docs/research/2026-12-feature-gap-comparison.md`. Mixdown's side checked in the code and open issues;
  competitors' side only from the November docs (no site re-read).
- **Found:** level with the field up to approval, nothing after it (#228, #357). Download of the current original is
  always on and the link has no password or expiry (`share_links.expires_at` exists and the database already honours
  it, but nothing sets it; #230 closed without them, no open issue). A download switch means little until #357 settles
  lossless streaming.
- **Got wrong (Claude):** the second pass first called itself fully independent, though it had seen the first pass's
  headlines; corrected in the doc. Its counts ("seven of nine", "eleven rows") were off and fixed before sending.
- **Decided (RG):** six `later` stories filed from the doc, no priority: #427 download switch, #428 link password and
  closing date, #429 open notes as pins when Open is selected, #430 marker export (no plugin), #431 client upload
  link, #432 gapless album playback. Then #433 for option E (feedback from outside), and a note from the doc on the
  stories behind the other options (#229, #357, #103, #360, #157, #266, #143, #423, #378, #152). New stories added to
  theme epics #268, #269, #260.
- **Decided (RG), same day:** the comparison feeds spike #357; link controls before the private beta (#428 now, #427
  after #357); replies #266 to p2; #229 after the Delivery work; range comments #139, reference compare #141 and
  gapless playback #432 are pre-private-beta features (added to #145); the "gaps to leave alone" list is agreed.
  `docs/plan.md`'s road is not updated here: that belongs to the next sprint check-in.
- **Missed (Claude):** RG named two gaps the report didn't have: inviting engineers to a workspace (it was folded
  into "plans, sign-up and seats") and reviewers registering an account so their feedback and grants follow them
  across sessions (not there at all; the report only checked what competitors list). Added to the report; #19 got
  the detail, and #434 was filed (needs the "client accounts" ADR that ADR 0012 calls for).
- **Decided (RG):** reviewer accounts (#434) are wanted before the public beta. The public beta removes the invite;
  that is the main difference between the private and the public beta (noted on #146).

## #374 Drop the approval cache (Sprint 10, 2026-12-03)
- **Asked:** RG "start the next Sprint 10 story". #373 and #351 had merged; #374 is next in the epic #354 order and
  labelled `ready` (the milestone page's manual order can't be read from the API).
- **Done:** `project_review_status` computes `approved_version_number` (highest version number with a live approval)
  from `review_actions` on read. Dropped `songs.approved_version_id`, its FK, `private.recompute_approved_version` and
  its calls in `write_review` and `withdraw_approval`. Same columns and values, so no app change beyond the regenerated
  types. ADR 0020 body and changelog, `docs/database.md`, `docs/architecture.md` updated.
- **Tests:** the four "pointer" assertions in `reviews.test.sql` and the one in `record_review.test.sql` now read
  `project_review_status` as the signed-in user, proving the same rules; "members can't set approved_version_id" went
  with the column, replaced by a new check, so the plan stays at 77. pgTAP passes; counting withdrawn approvals in the
  new subquery fails it.

## #375 Drop the version-name trigger (Sprint 10, 2026-12-03)
- **Asked:** RG "start the next story". #374 had just merged; the epic order says #352 next, but ADR 0024 lists #375
  among the stories that land before the rename (which starts with no other story branch open), so #375 went first.
  RG agreed ("I think I had the order wrong").
- **Done:** migration drops `mix_versions_default_name` and `private.default_version_name()`. The app already names
  every version (`versionNameFromFile`); a raw-API insert without a name is now refused by the CHECK (23514) instead
  of named (RG OK'd that change, 2026-12-02). ADR 0016 body and changelog, `docs/database.md`, `docs/architecture.md`
  updated. No app change.
- **Tests:** every pgTAP insert into `mix_versions` now sends a name (the file name without its extension, added by a
  script). `version_names.test.sql` swaps the trigger's seven naming checks for five: a sent name is kept, and an
  insert with no name, a blank one or an untrimmed one is refused (plan 24 to 22). pgTAP passes; with the trigger put
  back by hand it fails.
- **Missed (Claude):** the E2E helper `adminAddVersion` (`e2e/tamper.ts`) inserted versions through PostgREST
  without a name; my search only covered SQL inserts and `.from("mix_versions")`, so CI's E2E went red (9 tests) and
  the Claude review flagged it (medium). It now sends `name: "concurrent"`.
- **Fixed:** the #374 entry above said the `reviews.test.sql` plan went from 77 to 76; it stays at 77.

## #352 One vocabulary, PR 1: the database (Sprint 10, 2026-12-03)
- **Asked:** RG "start 352". ADR 0024 starts it after #375 with no other story branch open, so the prep (inventory,
  migration, query changes) ran locally while #439 waited; the branch was rebuilt on main once it merged.
- **Done:** one migration, `20261203050000_rename_tracks_versions`, generated from the catalog (every object whose
  name or body says `song` or `mix_versions`) and read by hand: tables, `song_id` columns (also on the private email
  tables), constraints, indexes, triggers and policy names renamed in place; `append_track_position` renamed in place;
  `is_track_member`, `can_access_track`, `can_comment_on_track` created, their policies repointed, the old ones
  dropped; `may_moderate_comment`, `reorder_tracks`, `reorder_versions`, `project_review_status` and
  `project_approval_record` dropped and created (new parameter or output names), with grants and comments re-applied;
  every other function body re-created with the new names and JSON keys. Types regenerated; every `.from`, embed
  hint, `rpc` argument and JSON key in the app, E2E and unit tests follows. Identifiers (`songId`), routes and the
  comment email's `/songs/{id}` link wait for PR 2 (with #417).
- **Tests:** pgTAP files renamed mechanically (`song_delete` became `track_delete`); `database_rules.test.sql` gains a
  guard: no relation, column, constraint, policy, trigger, function or parameter in public or private says song or
  mix. It fails with `tracks` renamed back. An index keeps the column names it was built with (`song_id`), which
  nothing reads, so index columns are left out of the guard.

## #352 One vocabulary, PR 2: code and URLs (Sprint 10, 2026-12-03)
- **Asked:** continue #352 after PR 1 (#452) merged; #417 (old `/songs` and `/listen` redirects) folded in.
- **Done:** identifiers renamed with a TypeScript-aware script (identifier tokens only, so string literals, JSX text
  and UI copy stay as they were); files follow their main export (`version-card.tsx`, `version-review.tsx`,
  `version-upload.tsx`, `track-delete-rules.ts`); `/api/mixes` became `/api/versions`; `?song=` became `?track=`.
  `app/songs/` and `app/listen/` are deleted, `/songs` left the proxy's protected prefixes, and their E2E checks are
  rewritten to the project page's URLs or dropped (redirect-only tests). Comments say track; "mix" in prose comments
  stays where it quotes screen copy ("No mix yet", "Couldn't load the mix.") or means the audio.
- **Catch (#417):** the client-comment email linked to `/songs/{id}`, which looked up the project. The drain has no
  user session to look it up, so `email_claim_batch` now returns a comment group's `project_id` from its track
  (`20261203060000_comment_email_project`, one line); the email links to `trackHref(project, track)`.
- **Left:** screen copy that says "song" or "mix" (epic #354 changes nothing users see); README, PROJECT and the stale
  "Song page" section of `docs/design-system.md` go to #408.

## #357 Delivery spike (Sprint 10, alongside, 2026-12-03)
- **Asked:** RG "start 357". Docs only, using the ADR 0024 names (track, version) while #352 runs in another thread.
- **Done:** write-up `docs/specs/357-delivery/README.md` and ADR 0025 (Proposed). Main finding: a release, payment or
  download lock is honour-system while clients stream the original (ADR 0021); the draft offers a per-project choice
  (Open, Listen only, Preview until release), a pinned delivery (approved version by default, SHA-256 per item), extra
  files, and room for the log (#360) and mark as paid (#94). Nine open questions for RG, each with a recommendation.
- **Decided (RG, 2026-12-03):** all nine questions answered (spike's last section); ADR 0025 Accepted. RG's
  challenges changed it: no DRM and no lossless copies (they hide the file, not the sound); Require payment allowed on
  Listen only; delivery renders marked at upload; resumable uploads (#21) needed for extras; Infrequent Access for
  archived projects later. Filed #451 (server worker, priced per studio for #143) and #453 (competitor research).
- **Missed (Claude):** agreed to a server encoder without weighing it, and left "no new service" in the doc; RG caught
  both. The second Claude review caught the project-delete cascade.
- **Checked on the web (2026-12-03):** R2 prices unchanged ($0.015/GB-month, 10 GB free); MDN says AAC encoding is
  missing in Firefox and on desktop Linux, hence the MP3 fallback option.

## #398 Design audit spike (Sprint 10, alongside, 2026-12-03)
- **Asked:** RG "do 398 before doing 399". Docs and screenshots only, no app code.
- **Done:** `docs/specs/398-design-audit/README.md`: every main screen captured as studio and client, desktop and
  phone, both themes, from a local stack seeded through the UI (a 5-track album with a client review); an inventory per
  screen (control, who, how often, proposal); five changes with variants, costs and recommendations; mockups made by
  rearranging the real pages in the browser (`scripts/mock.mjs`), so they use the app's own spacing and tokens.
- **Finding:** the clutter is on the studio's project page (about 80 controls, 2,500 px): settings and once-per-project
  actions sit open on the page. The client's pages are in good shape. Frequencies are estimates; there's no analytics.
- **Filed:** bug #460 (leftover "song" in delete, upload, loudness and email messages, after #352).
- **Decided (RG, 2026-12-03):** every recommendation accepted. Stories #462 (project ⋯ menu), #463 (Share button +
  dialog), #464 (quieter rows), #465 (client page tidy), #466 (small fixes, needs a mockup); #4 handed to #399 in a
  comment; the placement rule added to `docs/design-system.md`.
- **Missed (Claude):** PR #461 was opened as a draft and marked ready through the API, and GitHub started no CI or
  Claude review; the next push did.

## #408 Docs cleanup: README, PROJECT, AGENTS (Sprint 10, 2026-12-03)
- **Asked:** RG "it's in" (#352 merged), so #408 started. Docs only, one home per fact, ADR 0016 low from #414 folded in.
- **Done:** README status points to PROJECT.md, "What works today" rewritten for production now, ADR list replaced by
  a link, layout table matches the repo, tagline from `docs/positioning.md`. PROJECT.md "Current phase" cut to the
  current sprint; sprint history stays in `docs/plan.md`. AGENTS.md 142 → 99 lines: commands moved to
  `docs/development.md` (which already held most of them), design-system detail to PROJECT.md, duplicate Next.js and
  R2/proxy lines merged. ADR 0016 gets a Server Actions note and a changelog row.
- **Decided (RG, 2026-12-03):** story order = RG's milestone page, mirrored into the epic checklist at kickoff;
  sessions read the checklist (`docs/plan.md`).
- **Missed (Claude):** the "Supabase Free plan pauses after 7 days" gotcha was stale (`mixdown-dev` is on Pro);
  dropped rather than moved.

## #467 How we size and run stories (Sprint 10, unplanned, 2026-12-03)
- **Asked (RG):** after reading about estimating AI-written stories: capture the unclear work (spikes, mockup and spec
  reviews) with labels, no new process or ceremony, and write our implicit habits down for agents and humans (also as
  key learnings for interviews).
- **Done:** `docs/how-we-work.md` (11 habits, each with the miss that taught it, plus how work is counted); shape
  labels proposed in `docs/plan.md` (`type:spike`, `ryan:adr`, `ryan:design`, `ryan:checks`, `radius:migration`, `radius:wide`,
  `unplanned`); hour sizes (≈1–3 h) replaced by "one PR Ryan can review in one sitting"; one pointer line in AGENTS.md.
- **Decided:** no points, no velocity; the review counts what closed by label. Labels not created or applied until RG
  approves the set. RG: heavy work is ADRs, mockup reviews with visual options and long spikes;
  PR spot-checks and review fixes are light but many, so `ryan:decides` split into `ryan:adr` and `ryan:design`.
- **Decided (RG, 2026-12-03):** labels created and Sprint 10 backfilled; no points matrix, the labels plus judgment set
  each sprint's cut line; throughput tracked centrally (`docs/throughput.md`, one row per sprint review) with a short
  retro on misses that lowered it.

## #399 Spike: full-width layout (Sprint 10, 2026-12-04)
- **Asked:** RG said yes to #399; the audit (#398) left where the Comments card sits to this spike.
- **Done:** `docs/specs/399-full-width/`: today's 960 px column, A (two panes, 1280 px cap) and B (two panes, full
  width) side by side at 1280, 1440 and 1920 px in both themes, plus phone, on top of the audit's accepted changes.
  Recommended A: comments beside the player, pages about a third shorter, one layout from 1280 px up.
- **Decided (RG, 2026-12-04):** A with the recommended defaults; build story #471 (`later`, after #226);
  design-system "Size" rule amended. RG may revisit true full width after more features land.
- **Missed (Claude):** B was A without the cap, a filler option, not a real full-width design ("hairy arms"). Rule
  added to `docs/how-we-work.md` habit 3: present only materially different options.

## Sprint 10 review and Sprint 11 kickoff (2026-12-04)
- **Asked:** RG "yes" to running the Sprint 10 review and Sprint 11 kickoff with the new throughput row and shape
  labels (#467); proposal shown first as a Claude Doc, then RG "Looks great, go".
- **Shipped:** Sprint 10 met 2026-12-04, two days early: every kickoff item (#380, gate #393, #394-#397, #365, #351,
  #373, #374, #352 in two PRs), stretch #375, gate spike #393, spikes #357, #398, #399 alongside; unplanned #408, #413, #419, #467.
  20 issues closed, 22 PRs merged (#401-#470). First full row in `docs/throughput.md`; #399 got `ryan:design`.
- **Cut:** nothing from the kickoff.
- **Slowed us (retro):** #365's late mockup (fixed by #406); flaky E2E #421 and #438 hidden by retries (rule in
  `docs/plan.md` triage: flaky bugs are `p2`+ and go into the next sprint); slow CI runs (#440); PR #461 marked ready
  through the API started no CI (rule in `docs/how-we-work.md` habit 7). Six heavy items in Sprint 10, more than "a
  few"; it held because the spikes ran alongside.
- **Triage:** #421 p2 sev:low and #438 p2 into Sprint 11; #427, #428, #432 p2; #139, #141 p3 -> p2 (before the
  private beta, RG 2026-12-03); #429-#431, #433, #434, #437, #454 p3. Pulled into Sprint 11: #226, #190, #191, #405,
  #460, #462-#466, #471 (stretch). The oldest-touched backlog wasn't swept this time.
- **Kickoff:** Sprint 11 Listening, due Tue Dec 8, epic #472 (goal and order). Four heavy items: one mockup pass
  (#226 + #405, #242, #466), ADR 0010 amendment for #190, spikes #441 and #469. Road: Sprint 12 Delivery, Sprint 13
  review features (#428, #139, #141, #432), then the private beta.
- **Missed (Claude):** on this PR I read Actions runs that started about 5 minutes late as "session events don't
  start CI" and asked RG twice to toggle draft/ready; he never did, and the delayed runs came anyway. Habit 7 and
  AGENTS.md now say to wait about 10 minutes before calling a run missing.

## 2026-12-04: #460 leftover "song" wording (Sprint 11)
- **Asked:** start the first ready Sprint 11 story; #440 had its own thread, so this one took the project page track.
- **Done:** every message from #460 now says "track" (upload, delete, current version, loudness note, comment
  email, terms), with the unit and E2E assertions that matched the old text. Text only, no layout.

## Sprint 11 mockup pass: #226 + #405, #242, #466 (2026-12-04)
- **Asked:** RG "let's go" on Sprint 11; the kickoff's one mockup pass first: the player card (#226 with #405, room
  for #190 and #191), the theme switch (#242), a single's title and the record's note (#466). Mockups only.
- **Got:** `docs/specs/226-player-facelift/README.md`, side-by-side sheets in both themes, desktop and phone, drawn on
  the real pages with #462-#465 and #471 A already in. Player: A readout strip or B meter bridge (recommended B); #405
  fixed the same way in both. Theme: A header switch (recommended) or B Profile and footer. Record: A note on the first
  track or B a Reviews block (recommended). Single: one treatment, as the issue says.
- **Found:** most of #226 already shipped with #105 (the transport row), so what's left is the card around it.
- **Open:** whether clients see the meter and stats goes to the ADR 0010 amendment for #190.
