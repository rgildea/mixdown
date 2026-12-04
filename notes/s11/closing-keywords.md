# Let PRs close their stories again (Sprint 11, 2026-12-04)
- **Asked (RG):** why #441 was still open after its spike (PR #497) merged.
- **Done:** AGENTS.md now says the PR that finishes an issue (story, spike, bug or chore) writes `Closes #N` for it;
  other issue numbers never sit next to a closing keyword. #441 closed and the merged Sprint 11 stories checked off
  in epic #472.
- **Got wrong (Claude):** after PR #477 auto-closed #226, #405 and #242, the agents' working rule overcorrected to
  "never write close #N", so finished stories (#441) stayed open and looked like the next story.
- **Decided (RG, 2026-12-04):** the narrower rule above.
