# 2026-12-03: Why #365 reached Sprint 10 without its mockups (Claude Code)
- **Asked (RG):** why wasn't #365 caught as `needs-design` up front?
- **Found:** it was. #365 has had `needs-design` since it was filed (Dec 1), and the kickoff proposal noted "needs
  small mockup". But the Sprint 10 kickoff planned no mockup pass, and its goal promised "nothing users see changing".
  The kickoff's design review (`docs/plan.md`, step 2) only covered new stories made from the epic, not issues pulled
  in at the review. #351 (`ready`) builds on #365, so it waits too.
- **Decided (RG):** mockups for #365 now (`docs/specs/365-uploads-elsewhere/`, A recommended), and a needs-design
  check in kickoff step 2: list every `needs-design` issue in the milestone and plan one mockup pass first.
