# Week 2 check-in (Core loop), 2026-11-21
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
