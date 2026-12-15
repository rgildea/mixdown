# Sprint 15 review and Sprint 16 kickoff (2026-12-15)
- **Asked:** RG "Start the review". Proposal shown first as a Claude Doc, recommending Sprint 16 build #627's accepted
  changes. RG then replaced Sprint 16 with a cleanup sprint: process and agent instructions have become bloated and
  slow development down ("clean house"). The #627 and #677 fix tickets wait until later.
- **Shipped:** Sprint 15 met its goal on Tue Dec 15, two days before its Thu Dec 17 due date. Flaky ⋯ menu test #656,
  A/B button #651, gapless part 1 #432 (one deck per page, plays on) and part 2 #658 (joins on the sample), UI and UX
  review #627 (35 findings, all accepted but one). Joined mid-sprint: accessibility audit #677, details lag after a
  join #684, and seven process and tooling chores (#662, #666, #668, #671, #673, #675, #681). 14 issues closed, 15 PRs
  merged (#661-#695). No migration and no ADR sitting. Story notes worth reading: [658](658.md), [684](684.md),
  [681](681.md), [627](627.md).
- **Cut or left open:** nothing cut. Left open: RG's iPhone checks for gapless (#432, #658) and the WebKit join check;
  RG's accessibility checks from #677 (VoiceOver, a password manager, emails); the private reference-app comparison
  from #627 (in a thread, never in GitHub).
- **Slowed us (retro):** #658 was checked in a bundled harness, not the real page, so RG found the details lag (#684)
  on production; #432 and #658 closed on merge without their `ryan:checks` being asked for; the workflow-skills
  plumbing took three stories (#673, #675, #681); #627 wrote the reference-app comparison into the public repo and
  removed it at RG's ask; new flaky E2E #678 and #703. No new prose rules: each miss is an input to the Sprint 16
  rule audit (#705), to become a check where it can.
- **Triage:** the three "needs" filters were already empty. #662 into the Sprint 15 milestone. Flaky #678 stays in
  Sprint 16 and #703 (`cant-play` signing test, seen once) filed there as `watching`. #145: the before-beta features
  ticked; the #627 line notes the review and audit are done and their builds come later. Epic #660 and the Sprint 15
  milestone closed. The #627 and #677 fix tickets were left as filed (RG: later).
- **Kickoff:** Sprint 16 "Clean house", due Sat Dec 19, epic #711 (order = its sub-issues): workflow skills back in
  the repo #704, rule audit #705 (RG approves the sorted list before anything moves), one source of truth #706,
  AGENTS.md as a contract #707, checks instead of rules #708, sprint scripts in the skills #709, lighter loops #710.
  No features. Road: Sprint 17 "Open the door" (beta prep plus the #627 and #677 builds), then the first invites.
- **Decided (RG):** 2026-12-15: bring the workflow skills back from `rgildea/agent-skills` into the repo while the
  process settles; copy them back only after a few stable sprints.
