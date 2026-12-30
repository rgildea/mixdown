# Sprint 22 review (2026-12-29)
- **Asked:** RG said yes to the sprint review. The proposal was shown first as a Claude Doc; RG applied all of it, after
  moving #553 to Later.
- **Shipped:** Sprint 22 "Less work around the mix" met its goal on Tue Dec 29, four days before its due date: a review
  arrives as one email, client notes export as DAW markers, files show their details before they go up or out, and
  projects are managed from the list. Counts from `sprint-counts.mts`:
  - Closed: 14 issues, all done. By type: feature 6, bug 7, spike 1.
  - By shape: ryan:adr 2, ryan:design 1, ryan:checks 2, radius:migration 1, radius:wide 0, unplanned 6. Heavy work for
    RG: 2 by the script (#961, #931), 3 with the captcha decision (#23, ADR 0035), whose issue is still open.
  - PRs merged: 16 (972 to 1002), one of them the Sprint 21 notes. Still open: none.
  - What changed for the studio: one email for a review and its comments (#931), marker export as MIDI, text or CSV
    (#430), file details before upload (#566), on the release form and on the delivery (#946), who played each track on
    the release form (#988), and a ⋯ menu on each project row (#615).
  - What changed for clients: a link password typed early is no longer lost (#998), and the phone Files card links to the
    downloads (#929).
  - Decided: client accounts (#961, ADR 0034) and the captcha (#23, ADR 0035).
  - Trend: five stories joined after the kickoff (#986, #988, #991, #998, #1001), against none in Sprint 21. #967 also
    carries `unplanned`, but the kickoff planned it. Story notes: [566](566.md), [967](967.md), [971](971.md),
    [986](986.md), [991](991.md), [998](998.md), [1001](1001.md).
- **Cut or parked:** the cut line wasn't used. The guided change requests spike (#553) left the sprint and is on Later: the
  client notes it needs haven't arrived.
- **Slowed us (retro):**
  - A flaky test went unfiled again. Two tests failed and then passed on PR 981 and nobody filed it, as in Sprint 21: the
    warning sits on a green run. Check, to build in Sprint 23: CI comments on the PR (#1004).
  - A new check broke another test's setup. #946 checked data the shared E2E seed didn't save, so a test failed on two
    later PRs (#986). #992 would stop the next one; it stays on Later.
  - A Claude review was lost: GitHub withheld it because it quoted something that looked like a password (#1001). The
    comment now says so when it happens.
  - The CI port clash came back (#991): the fix for #233 missed closed connections that still hold a port.
  - Real devices are still the gap: five PRs weren't tried in real Safari or on an iPhone.
- **CI:** full runs, median of the green ones.

  | Sprint | Median green run | Green runs over 10 min | Failed runs | Green runs that needed a flaky retry |
  |---|---|---|---|---|
  | 19 | 7.6 min | 7 of 40 | 1 of 41 | 5 of 40 |
  | 20 | 8.2 min | 0 of 30 | 1 of 31 | 0 of 30 |
  | 21 | 8.1 min | 0 of 16 | 0 of 16 | 2 of 16 |
  | 22 | 8.3 min | 0 of 16 | 0 of 16 | 4 of 16 |

  E2E part 2 ran over its 5-minute budget in 13 of the 17 runs read (372 s at most). The leaner-E2E spike (#767) stays on
  Later unless the median passes 9 minutes.
- **Flaky tests:** five. Fixed: `client-files.spec.ts` (#986, two runs) and `link-settings.spec.ts` (#998). Open:
  `drop-round.spec.ts` (#989), and `archive-project.spec.ts` with `projects.spec.ts`, which hit the same WebKit error in one
  run (#1003). One paid off: #998 looked like test noise and was a real bug in every browser.
- **Triage:** the three "needs" filters are empty. The open issues were read as a list, not each in full. Into Sprint 23:
  #989, #979 and #1003 (flaky tests always go next), #1004, #982 (before the next two), #976 (the most severe open bug)
  and #23 (live before client accounts). Labels: #989 got `p2` and `sev:low`, #995 got `p3`, #23 got `ryan:adr`.
- **Production:** the last merge's deploy and Supabase check passed. The one-email change hasn't been tried there with a
  real review (#931).
- **RG's checks:** ticked off in the proposal on Dec 29: a marker file imported in the DAW (#430), a play with the screen
  locked (#454) and the Files card (#929) on an iPhone, and Escape during a save in Safari (#924).
- **Sentry:** no unresolved issues in 14 days.
- **Agent tools:** nothing newer. `modern-web-guidance` 1.0.5 and its plugin v1.0.5, Chrome DevTools MCP 1.17.0.
- **Next:** the Sprint 23 kickoff. It looks at the studio email switches (#186), client accounts (#434) and View as client
  (#650), and adds something engineers or clients will see: what's in Sprint 23 so far is mostly groundwork.
- **Decided (RG):** 2026-12-29: #553 goes to Later; the rest of the review applied as proposed.
