# 2026-11-22: Week 3 scope cut (#10)
- **Asked (Ryan):** add comment edit and delete before resolve; then punt all comment, resolution and notification work
  to Week 4, behind ADRs.
- **Decided (Ryan):** Week 3 = #71, #113, #87, #90, #65, #114, #91. Moved to Week 4: #115 resolve, #116 client-comment
  email, #79 settings, new #121 edit and #122 delete. New ADR issues #119 (comment changes: who may edit, delete,
  resolve; trigger vs definer functions) and #120 (sending email), drafted for the Week 4 kickoff.
- **Found:** column grants apply to every `authenticated` user, so author-only edits and member-or-author resolves
  need a trigger or definer functions; #115's original Done when assumed grants alone.
