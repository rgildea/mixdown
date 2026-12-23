# 0019. Agent bug fixer: label-triggered GitHub workflow, model job without write access, draft PRs only

- Status: Accepted
- Date: 2026-11-23
- Issue: #214
- Decided by: Ryan, 2026-11-24 (drafted by AI from Ryan's direct ask)

## Context
Ryan asked how to have Claude pick up bugs that are filed, verified and prioritized, fix them and open a PR, and
later do the same for features, deploys, monitoring and rollbacks, escalating to a human when it should.

What we already have, and what constrains this:
- `claude-code-review.yml` (research: `docs/research/2026-11-claude-code-review.md`) set the pattern: the model
  runs in a job with **read-only** GitHub permissions and `--permission-mode default` (a strict tool list; the
  action's default auto mode lets a classifier approve tools outside it), returns `--json-schema` structured output,
  and a separate deterministic job posts the result. The model never holds a write token.
- `claude.yml` (`@claude` mentions) exists with the action's defaults. It is not changed here.
- The repo is **public**: anyone can open an issue, so issue text is untrusted input; Actions logs and artifacts
  are public too.
- Rules an agent must keep (root `AGENTS.md` and the start-story skill): work only on a `ready` story (a bug, or Ryan's ask, is enough); branch
  `s<sprint>/<issue>-<slug>`; stop and propose an ADR for data model, security policy or upload changes; no client
  details; `npm run check` and `npm run build` before saying done; a red CI means not done.
- Pushes and PRs made with the workflow's `GITHUB_TOKEN` **do not trigger other workflows** (GitHub's rule against
  loops), so a PR the bot opens gets no CI run until a human acts on it.
- `issues` events always run the workflow file on the default branch, so it can't be tried from a PR; it runs
  only once merged.

## Decision
**One workflow, `.github/workflows/claude-bugfix.yml`, for bugs only.** Ryan starts it by adding the label
`agent:go`; it ends with a **draft** PR or an `agent:blocked` comment. Nothing is merged or deployed by the agent.

### Trigger (the human gate)
The `issues: labeled` event with label `agent:go`, accepted only when **all** hold (checked in the workflow, not
by the model):
- the label was added by the repository owner (`github.event.sender.login == github.repository_owner`);
- the issue has `type:bug`, a priority (`p1`/`p2`/`p3`) and a `Sprint N` milestone (that is "verified and
  prioritized", and the milestone gives the branch its `s<N>/` prefix);
- it has none of `needs-adr`, `needs-design`, `blocked`, `radius:migration`, `agent:working`, `agent:needs-review` (an
  earlier draft PR is waiting: close it and remove the label to retry).

Otherwise the workflow comments why and stops. Adding `agent:go` means Ryan has read the issue: it is the only
defence against an injected instruction in a stranger's issue text (see Consequences).

### Jobs
1. **claim** (deterministic; `issues: write`): reads the issue's labels live, swaps `agent:go` for
   `agent:working` (and removes an earlier run's `agent:blocked`), comments with the run link. Concurrency is per job (claim, and fix), per issue: at workflow level
   any later label event would replace a pending `agent:go` run. A second `agent:go` waits and then sees
   `agent:working`. Removing `agent:go` means re-adding it retries.
2. **fix** (the model; `contents: read`, `issues: read`; `persist-credentials: false`; **no `id-token: write`**,
   and the action gets the job's own read-only `github_token`, so no Claude GitHub App write token can be minted in
   this job; no npm cache, so the job's own steps save no cache; runner-level cache writes by code it runs are an accepted
   residual risk, see Consequences): checks out `main` with its full history and records the commit,
   `npm ci`, writes the issue **as Ryan saw it when he added `agent:go`** into the prompt as data (title and body
   from the event payload, and only comments created and last edited before the label; each body is
   stripped on its own, best effort, of what the rendered issue hides: HTML comments, default-ignorable characters
   (zero-width, bidi, tags, variation selectors, blank letters) and the first line of anything that looks like a
   link reference definition, each leaving a visible marker. Markdown hides too much to sanitise completely (link URLs, alt text,
   odd fence and definition forms), so **for any issue or comment Ryan didn't write, he reads the raw source (Edit
   view) before adding `agent:go`**; over 40,000 characters it stops with that reason rather than cut), and runs `claude-code-action@v1` with the instructions in
   `.github/agent-bugfix-prompt.md` and:
   - `--permission-mode default`, `--model claude-opus-5-5 --effort high`, `--max-turns 120`,
     `--max-budget-usd 10` (runaway guards; hitting one is "blocked: did not finish", never a silent pass);
   - allowed: `Read, Grep, Glob, Edit, Write`, `npm run check|lint|typecheck|test:unit|build`,
     `git diff|status|log|show`, `npx -y modern-web-guidance@1.0.5` (the UI guidance lookup `apps/web/AGENTS.md` asks for;
     pinned, so a new release runs only after a deliberate bump); disallowed: web tools, `Agent`, `git add|commit|push`;
   - structured output: `{outcome: "fixed"|"blocked", summary, root_cause, test_added, verification,
     not_verified, escalation_reason, slug}`.
   The working tree diff is saved as a patch artifact. The model needs a failing test first, then the fix
   (prompt rules); E2E and pgTAP are left to CI because they need the Docker stack.
3. **guard** (deterministic, inside **publish**): before anything is pushed, the patch is refused (→ blocked) if:
   - it touches a **protected path**: `supabase/**` (migrations, RLS, config, email templates), `.github/**`,
     `.claude/**`, `scripts/**`, `apps/web/scripts/**`, `apps/web/src/proxy.ts`, `apps/web/src/lib/r2.ts`, `apps/web/src/lib/supabase/**`,
     any `package.json` or `package-lock.json`, `.env*`, `.npmrc`, `.gitleaks*`, `next.config.*`, `playwright*.config.*`,
     `vercel.json`, `docs/adr/**`, `README.md`, any `AGENTS.md` or `CLAUDE.md` (paths read NUL-separated with
     `git apply --numstat -z`, so quoting can't hide one);
   - a file name has characters outside `[A-Za-z0-9._/@+-]`, or it adds or changes a symlink;
   - it changes more than **15 files or 400 lines**;
   - it is empty while the model said "fixed".
   These are the "stop and propose an ADR" areas of `AGENTS.md`, plus the workflow's own rules.
4. **publish** (deterministic; `contents: write`, `pull-requests: write`, `issues: write`): applies the patch on
   `s<N>/<issue>-<slug>` from the commit the fix job tested (not a newer `main`), commits as `github-actions[bot]`, pushes, and opens a **draft** PR in the
   template's shape (`Closes #N`, what changed, root cause, how verified, not verified). Label `agent:working` →
   `agent:needs-review`. **Vercel doesn't build it:** `scripts/vercel-ignore-build.sh` (a protected path) skips any
   branch whose HEAD commit is the bot's, because previews hold the Preview env's secrets (since #209 an R2 token for
   `mixdown-preview` only, not production's bucket; ADR 0018).
   A preview appears once a human pushes a commit to the branch. Production always builds (Ryan's merge is the
   review, and a squash merge may keep the bot as author).
5. **escalate** (deterministic; runs whenever no draft PR came out: "blocked", a guard refusal, or any job
   failing; a PR that exists is never reported as blocked): comments the reason and
   what was tried, label `agent:working` → `agent:blocked`. The agent never guesses past a blocker.

### How the PR gets CI
Ryan reads the draft and clicks **Ready for review**. That is a human event, so it triggers CI and the Claude
review; `ci.yml` gains `ready_for_review` in its `pull_request` types for this. A red CI is fixed by a normal session
or an `@claude` comment, not by this workflow (v1).

### Escalate, don't guess (prompt rules, enforced by the guard where possible)
Blocked when: the bug can't be reproduced from the issue; the fix needs a protected path, a new dependency or a
schema/RLS change; it changes what a user sees beyond restoring the intended behaviour (`needs-design`); the issue is
ambiguous; `npm run check` or `npm run build` still fails; or a limit was hit.

### Not decided here (later ADRs or amendments)
- **Feature agents.** A second workflow on `ready` + `agent:go` that stops at a plan comment (and mockup for UI),
  then waits for Ryan's approval comment before writing code. After v1 has a track record.
- **Closing the CI loop automatically.** Needs a dedicated GitHub App token (`actions/create-github-app-token`) so
  the bot's pushes trigger CI, plus a job that feeds a red run back to the agent with an attempt limit.
- **Deploys, monitoring, rollbacks.** Production stays deterministic: merge to `main` → Vercel; rollback by Vercel's
  instant rollback, by a person. An agent's future role is triage only (read alerts and logs, file an issue with a
  likely cause, open a revert PR), never holding production credentials.

## Alternatives considered
- **Give the model job write access (the action's tag mode: its own `git push` and PR tools).** Simplest, but the
  job that reads untrusted issue text would hold a write token, and the protected-path and size rules would be
  advice to the model rather than checks. The split costs one more job.
- **Claude Code on the web / Managed Agents with a scheduled poll of an issue filter.** Better for long work and
  for watching PRs, but a second place to configure, secrets outside GitHub, and polling instead of an event.
  Worth revisiting for the CI-loop and triage phases.
- **Agent SDK orchestrator on our own server.** Most control, but a service to host and pay for; not justified for
  one person and a handful of bugs a sprint.
- **Open a normal (non-draft) PR with a GitHub App token so CI runs at once.** Planned for later; first we want
  Ryan to look at each diff before spending CI and review runs on it.
- **Self-assign the issue.** The Claude App and `github-actions[bot]` can't be assignees; labels do the job, are
  visible in triage filters, and work as a lock.

## Consequences
- **Prompt injection is the main risk.** The model reads a stranger's issue text and runs `npm` scripts it can
  edit, so it can run code on the runner. Its job has only a read-only `GITHUB_TOKEN`, no `id-token: write` (so
  neither the action nor the model's code can mint the Claude App's write token) and no deploy or database secrets
  (CI has none; Vercel's preview env does, which is why agent commits never get a Vercel build). It does hold
  `CLAUDE_CODE_OAUTH_TOKEN` (abuse = our Claude quota; revoke and rotate) and the
  runner has open egress. Mitigations: only Ryan's `agent:go` starts a run, after reading the issue, and the model
  sees only the issue text from before the label; issue text is passed as data, with what the rendered issue hides stripped out on a best-effort basis, and
  Ryan reads a stranger's raw source before `agent:go`; everything it produces is
  a draft PR a human reads before CI or a Vercel build runs; protected paths are refused outside the model. Revisit before the repo gets outside contributors at scale.
- Ryan's work per bug shrinks to: triage, add `agent:go`, read a draft, click Ready, merge. Blocked runs leave a
  comment that says why, which is the point.
- New labels (`agent:go`, `agent:working`, `agent:needs-review`, `agent:blocked`) go into
  `scripts/bootstrap-github.sh` and `docs/plan.md` when this is accepted.
- Repo setting needed: Settings → Actions → General → "Allow GitHub Actions to create and approve pull requests".
- The workflow can't run from its own PR (`issues` events use the default branch's file); the first real test is
  after merge, on a small `p3` bug. If `claude-code-action` refuses to run with only a read-only `github_token`,
  the run is reported as blocked and the fix is a workflow change, not `id-token: write` in the model job.
- Cost: each run is bounded by `--max-budget-usd` and `--max-turns`; quota is shared with the PR review.
- Residual risk: code the model runs is on a GitHub-hosted runner (passwordless sudo), and could write Actions cache
  entries in `main`'s scope directly with the runner's token ("Cacheract"). CI holds no secrets and a read-only
  token, so the worst case is CI integrity (e.g. a faked green run); accepted for now, revisit with outside contributors.
  The Rules job (#708) runs rule scripts taken from the base commit, never the PR's own code, and
  `apps/web/scripts/**` is a protected path, so an agent PR can't loosen the rules that judge it.
- Each draft PR also gets a Supabase preview branch (ADR 0018, every PR; no Vercel build until a human commit), so an open agent PR
  costs about $0.013/hour of branch compute (~$0.32/day) until it's merged or closed. Close a bad draft quickly.
- Actions minutes are free (public repo). Runs use `CLAUDE_CODE_OAUTH_TOKEN`, so they count against the Claude plan's
  usage like the PR review, not an API bill; `--max-budget-usd 10` caps one run's share.
- The model writes commits as `github-actions[bot]`; the PR body says it was generated, so the history stays honest.

## Changelog
| Date | Change | Why |
|---|---|---|
| 2026-11-23 | Created (Proposed). | Ryan asked how to run semi-autonomous bug-fixing agents on this repo. |
| 2026-11-24 | Renumbered 0017 → 0019; preview-branch and plan-usage costs added; limits and `sev:high` (no extra rule) confirmed by Ryan. | 0017 is Projects (#89), 0018 preview databases; ADR 0018 gave every PR a branch. |
| 2026-11-24 | Accepted. | Ryan accepted it in the project thread (PR #215). |
| 2026-11-24 | Model job: no `id-token: write`, read-only `github_token`, no npm cache; issue snapshot at label time; guard reads paths with `-z`, refuses odd names, symlinks and more config paths; per-job concurrency, live label check; publish uses the tested commit; escalate keyed on the PR URL. | Claude review of PR #215 (1 high, 3 medium, 2 low): the model job could reach the App's write token, which broke this ADR's main safety claim. |
| 2026-11-24 | Strip HTML comments, link reference definitions and Unicode Cf from issue text; no Vercel build for agent commits (`vercel-ignore-build.sh`); over-40k refusal explained on the issue; npm-cache claim softened to an accepted residual risk. | Second Claude review of PR #215 (1 high, 1 medium, 2 low): previews hold production's R2 read-write token (#209), and the raw markdown holds text the rendered issue hides. |
| 2026-11-24 | Strip also variation selectors and blank letters; link definitions only outside code fences; link URLs and alt text named as a residual risk; the Vercel skip never applies to production. | Third Claude review of PR #215 (2 medium, 1 low). |
| 2026-11-24 | Strip each body on its own (no state across comments), with visible markers; all possible link definitions (no fence tracking); Perl's Default_Ignorable_Code_Point class; sanitising called best effort, and Ryan reads the raw source of any text he didn't write before `agent:go`. | Fourth Claude review of PR #215 (2 medium, 1 low): fence tracking could be fooled, and an unclosed comment hid later comments. |
| 2026-11-24 | A failed comments fetch fails the run; Cf added back next to Default_Ignorable; link-definition stripping described as first line only. | Fifth Claude review of PR #215 (1 medium, 2 low). |
| 2026-12-15 | Protected paths: `PROJECT.md` (deleted) replaced by `README.md`; every `AGENTS.md` and `CLAUDE.md`, not only the root ones. Rules line repointed to `AGENTS.md` and the start-story skill. | #707 added nested `AGENTS.md` and `CLAUDE.md` files in `apps/web/`, `apps/web/e2e/` and `supabase/`; #706 folded `PROJECT.md` into `README.md` (PR #717 follow-up). |
| 2026-12-15 | Protected paths add `apps/web/scripts/**`; Consequences: the Rules job holds a secret, only for base-commit rule scripts. | Claude review of PR #720 (#708): the new Rules job holds `PRIVATE_NAMES`, and agent code must not edit the rules or run beside it. |
| 2026-12-15 | Protected paths add `.gitleaks*` (the secret scan's config and ignore list). | Second Claude review of PR #720 (low). |
| 2026-12-16 | Consequences: the Rules job holds no secret after all (its private-name check was dropped). | Ryan, PR #720: no client names to protect yet. |
| 2026-12-19 | The gate refuses `radius:migration` and `agent:needs-review`; a retry removes `agent:blocked`; the model job gets the full git history. | #816: the agent can't write migrations, so those runs always end blocked (#380, the first run); a retry over an open draft would open a second PR for the same issue (Claude review of PR #817). |
| 2026-12-20 | The preview build skip's reason: previews hold the Preview env's secrets; their R2 token now reaches only `mixdown-preview`. The skip itself is unchanged. | #209 gave previews their own bucket and token (ADR 0018). PR #823 |
| 2026-12-21 | Allowed tools add `npx -y modern-web-guidance@1.0.5`, pinned. | #860: `apps/web/AGENTS.md` asks for a Modern Web Guidance lookup before UI work, and the bug fixer couldn't run it (Claude review of PR #861; Ryan's call). |
