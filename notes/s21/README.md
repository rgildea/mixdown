# Sprint 21 review (2026-12-28)
- **Asked:** RG said yes to the sprint review. The proposal was shown first as a Claude Doc; RG applied all of it.
- **Shipped:** Sprint 21 "Both sides see what's next" met its goal on Mon Dec 28, a day before its due date: a returning
  client sees what's waiting for them, and the studio sees what each client played and when an approval is taken back.
  Counts from `sprint-counts.mts`:
  - Closed: 9 issues, all done. By type: feature 4, bug 2, chore 2, spike 1.
  - By shape: ryan:adr 2, ryan:design 1, ryan:checks 3, radius:migration 4, radius:wide 0, unplanned 0. Heavy work for
    RG: 3 (#957, #757, #349), the three planned.
  - PRs merged: 10 (955 to 970), one of them the Sprint 20 notes. Still open: none.
  - What changed: a returning client sees which track has a new mix (#927, mockups #957). The studio sees who played
    each version (#454), a caution on a verdict with no play recorded (#956) and an email when an approval is withdrawn
    (#349). A dropped round of mixes is matched to its tracks (#336). Escape no longer cuts off a dialog's save in Safari
    (#924), and 20 dialog and focus tests run in WebKit (#916). Previews are signed in to with no script (#757).
  - Trend: nothing joined after the kickoff, against 7 in Sprint 20 and 10 in Sprint 19. Story notes: [757](757.md),
    [916](916.md), [924](924.md), [956](956.md).
- **Cut or parked:** the cut line wasn't used. The guided change requests spike (#553) moved to Sprint 22 on Dec 28: the
  client notes it needs hadn't arrived.
- **Slowed us (retro):**
  - A flaky test went unreported. "Delete a version" failed and then passed on PR 965 on Dec 25, and nobody filed it. The
    counts script caught it here (now #971), as #841 meant it to, so no new rule.
  - Real devices are still the gap. PRs 965, 966 and 968 weren't tried on an iPhone, nor 964 in Safari. #916 covers
    dialogs and focus, not playback or phones. No test replaces those checks; the review lists them for RG.
  - Preview sign-in took more than one try: Vercel shows two addresses for a preview, and the setup didn't say which to
    use. The email now always links to the branch's address (#757).
  - #553 was planned before its input existed. It was never `ready`, so it cost no build time.
- **CI:** full runs, median of the green ones.

  | Sprint | Median green run | Green runs over 10 min | Failed runs | Green runs that needed a flaky retry |
  |---|---|---|---|---|
  | 18 | 10.8 min | 25 of 42 | 1 of 43 | 8 of 42 |
  | 19 | 7.6 min | 7 of 40 | 1 of 41 | 5 of 40 |
  | 20 | 8.2 min | 0 of 30 | 1 of 31 | 0 of 30 |
  | 21 | 8.1 min | 0 of 16 | 0 of 16 | 2 of 16 |

  E2E part 2 ran over its 5-minute budget in 8 of 16 green runs (357 s at most). The leaner-E2E spike (#767) stays on
  Later unless the median passes 9 minutes.
- **Flaky tests:** two, once each: `what-played.spec.ts` (#967) and `delete-version.spec.ts` in WebKit (#971).
- **Triage:** the three "needs" filters are empty and no open bug is above `sev:low`. The open issues were read as a list;
  the last full read was on Dec 23. Into Sprint 22: #967 and #971 (flaky tests always go next), #961 (RG named it on Dec
  24), #946 and #929 (so the sprint also ships something users see), beside #553. Labels: #963 got `p3`, #454 got
  `ryan:checks`.
- **Production:** the last merge's deploy and Supabase check passed. No withdrawal has been tried there (#349).
- **Sentry:** no unresolved issues in 14 days.
- **Agent tools:** nothing newer. `modern-web-guidance` 1.0.5 and its plugin v1.0.5, Chrome DevTools MCP 1.17.0.
- **Open for RG:** Escape during a save in Safari on a Mac (#924), and a play with the screen locked on an iPhone (#454).
- **Next:** the Sprint 22 kickoff. The three-sprint plan had Sprint 22 building what #553 recommends; #553 still waits
  for its notes, so the kickoff looks at that plan again.
- **Decided (RG):** 2026-12-28: the review applied as proposed.
