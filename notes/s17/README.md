# Sprint 17 review and Sprint 18 kickoff (2026-12-18)
- **Asked:** RG "do it". Proposal shown first as a Claude Doc; RG picked option A and added spike #770, with the six
  flaky tests fixed on one branch in one PR.
- **Shipped:** Sprint 17 "Build the review fixes" met its goal on Fri Dec 18, two days before its Sun Dec 20 due date,
  stretch included. Counts from `sprint-counts.mts`:
  - Closed: 30 issues, all done. By type: feature 12, bug 14, chore 4 (#753 typed at the review).
  - By shape: ryan:design 2 (#702, #624), radius:migration 1 (#701, labelled at the review), unplanned 14; no
    ryan:adr, ryan:checks or radius:wide. Heavy work for RG: 2.
  - PRs merged: 30 (#739 to #796). Still open: #777 (flaky), moved to Sprint 18.
  - What changed: pages named for screen readers (#686); focus kept through comment actions, sign-in, the password
    field and saving fields (#687, #690, #691, #752); comments announced (#688); emails declare English (#692); Move
    up and Move down (#699); Projects list with real status and phone rows (#694, #697); one Share dialog (#619);
    project header status tag (#696); one add-files dialog (#534); the client reviews where they listen (#624);
    readable contrast (#698); one page width (#702); studio and client small fixes (#700, #701); RG's review-flow
    bugs (#772, #773, #774). Process: fewer Vercel builds (#742), no merging `main` into waiting PRs (#747), reasoned
    review lows (#753), the flake-once rule (#778), a CHECK-vs-`*-rules.ts` parity check (#780), the Perplexity
    trailer allowed (#795).
  - Trend: 30 closed, the most since Sprint 11 (32); Sprint 15 closed 14 and Sprint 16 closed 11. Unplanned was 14 of
    30 (Sprint 16: 3 of 11). Story note worth reading: [687](687.md).
- **Cut or parked:** nothing cut. #683 and #533 closed as already fixed by #696, #534 and #702.
- **Slowed us (retro):**
  - CI over 10 minutes on about 1 run in 5: slower runner regions, not more tests (median job 8.4 min). Spike #766.
  - Existing E2E specs not updated for the behaviour a story changed (#688, #619) turned two PRs red. #766's "run
    the touched specs before push" would make it a check. Until it is decided
    nothing covers it: `AGENTS.md` asks only for the specs a story edits, not older specs that assert what it changed.
  - Six flaky tests surfaced once the flake-once rule (#778) made them visible; filed with run links.
  - A review low logged as "leave it" without checking (#749): fixed in the sprint by #753.
  - Merging `main` into every waiting PR restarted CI on all of them: fixed in the sprint by #747.
  - A promised re-run not followed up during the GitHub outage (#774): one-off.
  - No new rule or check: the other repeated misses are fixed (#747, #753, #778); the stale-spec miss waits for
    #766.
- **Triage:** the three "needs" filters are empty. Pulled into Sprint 18: flaky #777, #787, #789, #790, #793, #798
  (p2, never parked); #781 (500 MB cap as a CHECK, option A) and #785 (one "trimmed" rule), p2, because tightening a
  CHECK is cheaper before the wipe makes production data real; spike #770 (moving feedback for heavy work, RG). #782
  and #784 stay later at p3; #766 stays p2 for the Sprint 18 review; #155 stays later.
- **Kickoff:** Sprint 18 "Open the door", due Wed Dec 23, epic #799 (order = its sub-issues): flaky tests (one PR),
  spikes #732 and #770 and flow review #537 alongside, then #39, #209, #781, #785, #266, #734, #733, #378, #735,
  #736, #737, and the production wipe #738 last. Heavy items: ADRs for #732, #734 and #266, one mockup pass (#537
  with #733, #734, #378, #266), and spike #770. #537 moved from #536 to the sprint epic. Cut line: #785 then #781
  move to Sprint 19. Then the first invites, then Sprint 19 "Review features, part 2".
- **Decided (RG):** 2026-12-18: option A; #770 pulled in; the six flaky tests on one branch and one PR.
