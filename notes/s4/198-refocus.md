# 2026-11-23: Sprint 5 refocus (#198)
- **Asked (Ryan):** "Amend the focus of Sprint 5 to be Projects and Approvals". Projects comes from Soneam's model
  (everything is a project: a single or an album, optional artist; uploading a file starts one).
- **Proposed:** both in full don't fit a ~2-day sprint with Thanksgiving in it: approvals are ready to build (ADR 0015),
  but Projects needs an ADR and mockups first. Split: build approvals, decide and design Projects and build its first slice.
- **Decided (Ryan, decision card):** that split. Goal: a song's point of contact can approve a version from a no-login
  link, and every song lives in a project. New epic #198; #89 is the ADR 0017 decision issue (Sprint 5, p1); new story
  #199 (every song belongs to a project, `needs-adr` + `needs-design`); #13 AI notes and #79 (folded into #186) to Later;
  #189, #187, #20 to Sprint 6, ahead of "Make it hireable".
- **AI got wrong:** the first edit to `docs/positioning.md` (which said we wouldn't use a projects model) presented
  ADR 0017's projects model as decided before the ADR existed; the PR review caught it, and it now says "planned". The
  GitHub tools can't remove a milestone, so Ryan clears Sprint 5 from #13 and #79 by hand.
