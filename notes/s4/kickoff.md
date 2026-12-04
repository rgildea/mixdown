# 2026-11-23: Sprint 4 kickoff (#12)
- **Asked (Ryan):** run the Sprint 4 kickoff.
- **Proposed:** the milestone held 16 issues (~30 session-hours) for a ~2-day sprint; first cut kept approval and moved
  the comment changes to Sprint 5.
- **Decided (Ryan):** "get comments working fully before inviting a real client", so the comment scope stays. Goal:
  comments work fully on production (edit, delete, resolve, email when a client comments) and test songs can be
  deleted, so a real client can be invited. Approval (#169, #93, #171) and #79 moved to Sprint 5; #170 is stretch.
  Only one hosted Supabase project exists (`mixdown-dev`), so #11 creates `mixdown-prod`. #167: fix the loop, keep
  global sign-out.
- **Done:** #12 goal + order; #11 lost "disable signups" (contradicts ADR 0004/0005) and gained auth/SMTP/CORS steps;
  #93 and #171 reworded for guest approver links; `needs-design` on #25, #121, #122, #115, #116; #133 targets ADR 0016.
- **AI got wrong:** #133 and #25 named ADR 0015 for songs, but 0015 had become the approver ADR; songs is 0016.
