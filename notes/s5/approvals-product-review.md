# 2026-11-25: approvals product review (#198, ADR 0020)
- **Asked (Ryan, 2026-11-24):** step back with a product lens before Sprint 5; worried the narrow approver design (ADR 0015)
  was the wrong thing. After trying a competing tool hands-on: one link type (listen, comment, approve, request
  changes, no sign-in), project-level links, a note on approval, and an engineer view that makes "all approved" and the
  next step obvious. Mixdown is a portfolio piece: it should make sense and show product judgement, not beat anyone.
- **Decided (Ryan, 2026-11-25):** supersede ADR 0015 with ADR 0020 (Proposed): anyone with the review link approves
  over a track checklist or requests changes; recorded per song version; studio records approvals for the client
  (was #178). #93 is committed for Sprint 5, not stretch, even if hours run over. Positioning rewritten ("send a mix,
  get a clear answer, and always know what's next"). Open: whether to test bet 2 (messy notes into one revision list).
- **AI got wrong:** called the loudness waveform "ours" (Ryan: competitors render it better and show more stats);
  repeated a competitor help-page claim (engineer-recorded approval) as fact before checking it in the product (it
  turned out true, but the docs gave no location); guessed a zero amount was the free-delivery path (it's an empty
  line item). Competitor help docs read as AI-assisted SEO content, so they're a design reference, not evidence.
- Product direction doc (Claude Doc, not in the repo) holds the bets and the whose-turn model.
- **Then (Ryan, 2026-11-25, after reading ADR 0020):** several approvers per track leak band politics, so one approval
  counts per track version and later ones are kept as "also approved". A track is approved only when its current version
  is. Ryan proposed review sessions and revision rounds; a competitor already sells rounds as its core feature (per song,
  counted against the contract), so we compared three models in a Claude Doc and Ryan chose **Submit review**: one review
  per person over the whole project, a verdict per track (with Approve all), one note, comments still live, one email per
  review, no rounds now. Project approval record filed as #235 (guests can see it).
- **AI got wrong:** the first draft let "latest approval counts" decide status, which made "is the project approved?" a
  puzzle with several approvers.
