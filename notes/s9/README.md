# Sprint 9 check-in (What clients expect from a review tool), 2026-12-02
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
