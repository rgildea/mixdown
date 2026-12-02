# Sprint 9 new-version emails: mockups pass 2 (#286, #262)

Control room mockups for the second Sprint 9 mockup pass (epic #362), after the ADR 0014 version emails amendment
(points 9 to 11) was accepted (RG, 2026-12-02). The amendment is in PR #385 until it merges; merge it first. `mock.html` renders every frame (`?theme=dark|light`); each PNG is one
frame, named `<story>-<option>-<view>-<theme>.png`. Emails are drawn with the app's tokens so both themes show; the real
emails use inline light values plus a dark media query, as #116 and #171 do. Status: **approved (RG, 2026-12-02): both #262 placements, A always and B after a review only when that client hasn't opted in; recommendations for questions 2 and 3.**

## #286 Email the studio when a track gets a new version
- **The email** (`286-email`): one per member and project, to every member except the uploader, sent once uploads to
  that project stop for 10 minutes (or an hour after the first). "3 new versions in Night drive", "Uploaded by K.L." (no
  time: we don't know the reader's time zone, and the mail app shows when it arrived; RG, 2026-12-02), then one row per track in project order: number, title, version number and name. A track's first version
  says **New track**. Only the newest version of a track is listed. "Open Night drive" opens the project page (sign-in
  needed). Subject: "{project}: N new versions from {names}".
- **One version** (`286-one`): "K.L. uploaded v4 of Headlights"; the button opens that track.
- **Plain text** (`286-plain`): the same content.

## #262 Tell the client a new version is ready
- **The email** (`262-email`, `262-plain`): "New mixes of Night drive are ready", from the studio (#80), or from "your
  engineer" when no studio name is set. No uploader name. "Listen and review" is the live review link; a line says that
  anyone with the email can open it. Footer: why they got it, and Unsubscribe.
- **A (approved, always shown)** (`262-a-optin`, `262-a-on`, `262-phone`): a card under the review sheet on every track, "Get an
  email when there's a new version": one address field and a secondary "Email me". Once set, one line with the address,
  Change and Turn off. Hidden at 5 addresses per project.
- **B (approved, alongside A)** (`262-b-sent`): after a review is sent, next to "Want to add something?", only when this
  browser hasn't opted in yet and the project is under the 5-address cap (as A). A is always there for a client who only listens, so there is no footer link.
- **Studio side** (`262-share`): a "New-version emails" list in the share card, under the link: each address, when it
  was added, Remove. Revoking the link removes them.
- **Unsubscribe page** (`262-unsub`): opening the email's link only shows a page with an Unsubscribe button. The mail
  app's own one-click Unsubscribe posts to `/api/unsubscribe/{token}`.

## Open questions for RG
1. **DECIDED (RG, 2026-12-02): A and B.** **#262 placement:** A, the card under the review, is always there; B's prompt is shown after a review is sent, only to a client who hasn't opted in yet (then A's card shows the on state).
2. **DECIDED: as recommended.** **Version names in the client email:** shown ("v4 · Vocal up"), as on the review page. Engineers sometimes name
   versions for themselves ("louder for the drummer"), and the email puts that name in the client's inbox. Recommendation:
   keep them, since the client already sees them on the page.
3. **DECIDED: as recommended.** **First version** says "New track" in both emails. Recommendation: yes.
