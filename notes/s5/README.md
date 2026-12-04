# Sprint 5 check-in (Projects and approvals), 2026-11-27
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
