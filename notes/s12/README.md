# Sprint 12 review and Sprint 13 kickoff (2026-12-07)
- **Asked:** RG "yes" to the coordinator starting the Sprint 12 review and Sprint 13 kickoff; proposal shown first as
  a Claude Doc, then RG picked option A ("Ready to invite") on a card and made option B (the review features) the
  tentative plan for Sprint 14.
- **Shipped:** Sprint 12 met 2026-12-07, three days early, both stretches included: mockup pass #528, ADR 0003
  amendment #529 (single PUT kept), flaky #498, spike #556 (ADR 0026: encodes on a server worker in the app), #21
  automatic upload retry, #455 client previews from that worker, #103 release files, #359 the client's Files card,
  #427 share settings (Listen only by default), #358 extra delivery files, #94 mark paid (pulled in), stretch #492
  help page and #526 horizontal meter; #542 share icon (RG's ask) in PR #575. 14 issues closed, 15 PRs merged
  (#545-#575). Story notes worth reading: [556](556.md), [455](455.md), [529](529.md), [94](94.md).
- **Cut or moved:** nothing cut. #455 moved from the browser to the server (ADR 0026). Moved between stories: the
  Open-project payment refusal (#103 to #427), lossless released files on Preview (#359 to #427), Download all (#359
  to #384). #451 retitled to what's left for the worker (the AIFF copy, then the scan).
- **Slowed us (retro):** #455 built twice (rule: a measured spike decides where heavy work runs, and a browser-only
  feature is tried on an iPhone, `docs/how-we-work.md` habit 2); #529 drafted the how before the value (rule in
  `docs/adr/README.md`); Require payment shipped with no unlock (kickoff rule in `docs/plan.md`); #358 and #359
  reached their builds still `needs-design` (kickoff rule: the mockup pass's thread asks Ryan to ready them on one
  card); five "#94 adds" comments instead of one helper (habit 2). Heavy items: 12 labels against two planned
  sittings; it held because the design reviews came one or two at a time.
- **Triage:** labels fixed: `unplanned`, `ryan:adr`, `ryan:checks` on #556; `ryan:checks` on #21 and #455;
  `radius:wide` on #455 and #427. Priorities: p2 #542, #576, #577, #534, #535, #537-#541; p3 #570 (`later`), #543,
  #544, #548-#552, #566, #553, #555, #531, #532, #565. #421 stays `watching`, into Sprint 13. Oldest-touched
  backlog swept (35 issues, at RG's ask): closed #13 (leave-alone list), #63 (duplicate of #451), #67 (covered since
  #242), #61 (stale); #209 preview bucket and #134 orphan sweep to p2 (#209 added to #145), #403 to p2, `later` on #404.
- **Kickoff:** Sprint 13 Ready to invite, due Fri Dec 11, epic #580 (order = its sub-issues): flow review #541 as the
  one design pass, ADRs #578 (storage cap, for #573) and #579 (ADR 0014 amendment, for #456), then #573, #456, #360,
  #384 (its zip approach is already ADR 0025's), stretch #576, #421 `watching`. #577 waits for #541's findings.
  Road: Sprint 14 review features (#428, #139, #141, #432; tentative), then the private beta.
- **Missed (Claude):** the proposal first called for a spike on #384's zip; ADR 0025 had already decided it (in the
  browser from presigned GETs, streamed to disk). Caught while applying it, by reading #384; no spike filed.
