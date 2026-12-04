# Feature comparison against the competition (2026-12-03)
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
