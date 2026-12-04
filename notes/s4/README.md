# Sprint 4 check-in (Comments, then first real client), 2026-11-24
**Goal (kickoff, 2026-11-23):** comments work fully on production (edit, delete, resolve, email when a client
comments) and test songs can be deleted, so a real client can be invited. **Met on production** (Ryan checked comment
edit, delete and resolve, the client-comment email and song delete on 2026-11-23). No real client has been invited yet.

**1. What did I ship?** 20 PRs merged on Nov 23–24.
- **Decisions:** ADR 0013 comment edit/delete/resolve (#119), ADR 0014 notification email (#120: outbox, 10-minute
  batching, 20 per recipient and 50 in total a day), ADR 0016 archive and delete songs (#133). PRs #181–#183, #195, #196.
- **Comments:** edit your own, delete, resolve and reopen (#121, #122, #115, PR #197).
- **Songs:** delete a song with a typed-title confirm (#25, PR #200).
- **Email:** the studio is emailed when a client comments, drained by pg_cron + pg_net (#116, PR #202); pg_net's grants
  to anon/authenticated accepted, since only supabase_admin can revoke them on hosted (PR #204).
- **Bugs:** sign-out redirect loop on the other device (#167, PR #184); playhead over the version menu (#168, PR #185).
- **Environments (#11):** every PR gets its own Supabase preview database (Branching), migrations apply to production on
  merge (ADR 0018), explicit table grants for new projects, branch email via Supabase's built-in sender; Supabase Pro and
  Vercel Pro. PRs #206, #208, #211, #213.
- **Unplanned:** positioning doc (#193, PR #194); Sprint 5 refocus on projects and approvals (#198, PR #201); README
  (#205, PR #207); agent bug fixer workflow, ADR 0019 (#214, PR #215; first run waits for a bug).
- Tests: pgTAP 189 → 376 plans, E2E ~91 → 100, unit 87 → 112. Four migrations.

**2. What did I cut or move to Later?**
- At kickoff: approval (#169, #93, #171) and #79 to Sprint 5. At the refocus: #79 to Later (folded into #186), #13 to Later.
- Not done: the #170 SHA-256 stretch (to Sprint 5), and the real client run-through (no client yet; #223, Sprint 5).
- Dropped: the Vercel Preview Deployment Suffix add-on (~$100/mo). Filed for later: #203 (cross-session lock test),
  #209 (preview R2 bucket).

**3. What slowed me down?**
- **Ryan:** about 8 hours (Week 3: ~10).
- Preview databases took four PRs and two throwaway test PRs. Two surprises only a real branch showed: branches copy
  production's SMTP settings but not the password (sign-in failed), and new Supabase projects no longer grant table
  privileges by default (songs page failed). Both fixed in #211.
- A paid add-on was recommended before its price was stated. Rule now: every recurring cost up front.
- pg_net's grants can't be revoked on hosted. One round went into a hand revoke that did nothing, then the state was
  accepted in ADR 0014.
- The three feature migrations still needed a hand `db push`; from #211 on, migrations apply on merge.
- AI mistakes caught: a redirect glob on `vercel.app` that anyone could claim (bot review); ADR 0018 assumed branches use
  the built-in sender; the agent bug fixer took ADR number 0017, already reserved for projects; the coordinator's notes
  said #168 was still open after it had shipped; `bootstrap-github.sh` was described as safe to re-run, but matching
  issues by title re-opened a shipped Week 1 story (#216, deleted); the script no longer creates issues.

**4. Triage** (proposed in the review doc, applied 2026-11-24)
- **Priorities:** #186 and #192 p2; #188, #190, #191, #203, #209 p3; all stay Later. All three "needs" filters are
  empty; no open bugs. #214 keeps only `type:chore`.
- **Into Sprint 5:** #170 (carried), #223 first real client run-through (Ryan's task), and #222, a basic Terms and
  privacy page, because Ryan chose a Terms page over dropping the terms line on the approver link page (#169). Nothing
  pulled from Later: Sprint 5 is already ~14–18 session-hours.
- Epic #12 ticked and closed. Sprint 4 milestone: 0 open issues; Ryan closes it by hand.

**Sprint 5 kickoff** (same day): goal unchanged from the refocus (epic #198). Due date stays Fri Nov 27 despite
Thanksgiving; #171 is stretch and #199 moves to Sprint 6 if it hasn't started by Thursday. #171 unblocked (ADR 0014
covers approval emails). #169 and #93 note that new tables need explicit grants (ADR 0018).
