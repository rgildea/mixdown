# Rule audit (#705, Sprint 16)

Every rule agents follow today, each sorted into one bucket. Nothing has moved yet: RG approves this list (by row id,
for example "all, except A21 and C11"), then #706 to #710 carry it out.

## Buckets

- **Keep:** stays in the root `AGENTS.md` (commands, map, hard boundaries, stop triggers). #707 rewrites the file.
- **Localize:** true only in one folder or one phase, so it moves to a nested `AGENTS.md` or a skill and loads only
  there. #707 (nested files, start-story, pr-watch), #709 (sprint skills), #710 where the rule also changes.
- **Automate:** a check can enforce it; the prose goes once the check fails on a bad change (#708). Rows marked *new*
  are checks the epic didn't list yet; each is cheap, but RG can drop any.
- **Delete:** a duplicate of a row kept elsewhere, obsolete, contradicted, or backstory. Backstory (the incident behind
  a rule) is kept only in `docs/how-we-work.md`, which story sessions don't read (#706).

"(dup)" means the same rule already sits, often in other words, in the destination; the move only removes the extra
copies.

## Summary

160 rules. Counted by each row's first bucket; 15 rows split a rule across two (for example "Keep + Automate": one
line stays, a check backs it).

| Bucket | Rows | Where they go |
|---|---|---|
| Keep | 19 | root `AGENTS.md`: commands, map, hard boundaries, stop triggers |
| Localize | 98 | nested `AGENTS.md` files (`supabase/`, `apps/web/e2e/`, `apps/web/`) and the skills; 40 already sit where they belong (marked dup or stays) and only lose their other copies |
| Automate | 16 (24 rows involve a check) | 18 checks for #708, 13 of them *new*; 6 counts and flags for the #709 sprint scripts |
| Delete | 27 | duplicates, obsolete or contradicted rules, memory copies |

Three findings worth RG's eye before the table:

1. **Most rules exist two to four times.** The skills already carry nearly every lifecycle rule of `AGENTS.md`'s
   "How we work" and of `docs/plan.md`'s review and kickoff steps, in other words. After the moves, each lives once.
2. **`docs/plan.md` ground rules are mostly obsolete.** "One real client by Sprint 4" contradicts RG's later rule
   that #223 is never a sprint item; "live in week 1" and "fresh start" are done.
3. **Project memory holds a third copy of many repo rules** (branches, merges, closing keywords, PR review, costs).
   Proposed: memory keeps decisions and state, and drops each rule once the repo carries it (part of #710).

Not audited (reference docs, not rule lists): `docs/development.md`, `docs/design-system.md`, `docs/database.md`,
`docs/adr/README.md`, `.github/review-prompt.md`. Their rules stay where they are.

## Root `AGENTS.md`

| # | Rule | Bucket | Destination | Why |
|---|---|---|---|---|
| A1 | Read first: `PROJECT.md`, `docs/architecture.md`, `apps/web/AGENTS.md` | Keep | root map | The map; `PROJECT.md` drops out with #706 |
| A2 | Next.js 16 differs: read `node_modules/next/dist/docs/` | Delete | (dup of W1) | Already in `apps/web/AGENTS.md`, which loads there |
| A3 | Commands are in `docs/development.md`; skills in `.claude/skills/`; this file wins | Keep | root | Commands and map |
| A4 | Architecture calls are RG's: data model, security policies, upload approach stop for an ADR | Keep | root stop trigger | Irreversible or wide; one of the 3-4 stop triggers |
| A5 | An ADR amendment updates the body and adds a `## Changelog` row | Automate (*new*) | #708: CI fails when an ADR body changes with no new Changelog row | Purely mechanical; also in spike-to-decision |
| A6 | One issue per session; story must be `ready` (a bug or RG's ask is enough) | Localize | start-story (dup) | Only matters when starting |
| A7 | Next story = first open `ready` sub-issue of the epic, not `watching` | Localize | start-story, command from #709 | Only matters when picking |
| A8 | Out of scope: suggest a `later` issue, don't build it | Localize | start-story (dup) | Already there |
| A9 | One story per branch and PR, closing its issue | Localize | start-story (dup) | Already there |
| A10 | Branch `s<sprint>/<issue>-<slug>`; Weeks 1-3 used `w<week>/` | Localize | start-story | Pattern only; the Weeks 1-3 history is deleted |
| A11 | Create and push the branch at the start | Localize | start-story (dup) | Already there |
| A12 | Never work on a tool-generated branch (`claude/...`); if the push is refused, say so | Keep | root stop trigger | The harness assigns `claude/` branches before any skill loads |
| A13 | UI stories need an approved mockup, no `needs-design`; exemptions | Localize | start-story, rewritten by #710 (new screens and major layout only) | Gate detail belongs to the start step |
| A14 | Departing from the approved mockup: stop and ask | Keep | root stop trigger | Listed in #707 |
| A15 | Small steps: list files, one feature, diff, run, commit | Localize | start-story (dup) | Already there |
| A16 | A choice over ~30 min: common default, one line why | Localize | start-story (dup) | Also plan.md ground rule 3 (L4) |
| A17 | Never commit secrets | Keep + Automate | root one line; #708 gitleaks in CI | gitleaks ran by hand once (#326), not in CI |
| A18 | Public repo: no client names, emails, unreleased music; initials | Keep + Automate | root one line; #708 email/name pattern scan | A scan catches emails and a name list, not every detail, so one line stays |
| A19 | Verify with `npm run check` and `build`, plus `db:test` and changed E2E specs | Keep | root commands | The verification command |
| A20 | Say plainly what you did not verify | Localize | start-story (dup) | Already step 5 |
| A21 | Never run the full E2E suite in your container | Keep + Automate (*new*) | root stop trigger; #708: `test:e2e` refuses a whole-suite run outside CI unless asked explicitly | A guard in the Playwright config ends the rule's need to be remembered |
| A22 | Between steps, check for messages and answer RG first | Localize | pr-watch (dup) | Already there |
| A23 | The finishing PR says `Closes #N`; no other number beside a closing keyword | Automate | #708 PR check (planned) | Exactly what #708 builds |
| A24 | Open as draft; ready after check/build pass and after the push's CI run started | Localize | pr-watch (dup) | Already there, without the #341/#591 history |
| A25 | Drafts get no CI or review; each push reruns both; batch fixes | Localize | pr-watch (dup) | Already there |
| A26 | Watch the PR; fix red CI and real high/medium findings in one push; report lows in chat | Localize | pr-watch, rewritten by #710 (lows in a collapsed `<details>` in the PR body) | Changed loop |
| A27 | A review that did not complete isn't clean | Localize | pr-watch (dup) | Already there |
| A28 | Keep the PR current with `main` by merging, never rebasing; ask only on behaviour conflicts | Localize | pr-watch (dup) | Already there |
| A29 | New area, `window` event, cross-area flow or rename updates `docs/architecture.md` | Localize | start-story "keep the docs true" + Claude review prompt | The review bot is the place that can see it in a diff |
| A30 | A trigger/function change updates `docs/database.md`, `comment on`, `database_rules.test.sql` | Localize + Automate (*new*) | `supabase/AGENTS.md`; #708: extend `database_rules.test.sql` (or a script) to fail when a function has no row in `docs/database.md` | The test already fails on a missing comment; the doc row is the part left to memory |
| A31 | Shape labels when filing or building; why in `docs/how-we-work.md` | Localize | sprint-kickoff (labels); #709 script flags missing ones | Sprint-phase rule |
| A32 | Write `notes/s<N>/<issue>.md` after a session | Localize | pr-watch, rewritten by #710 (only when something broke or surprised) | Changed loop |
| A33 | Temporary `NOTES.md` conflict paragraph | Delete | #708 | No open PR touches `NOTES.md` today (checked 2026-12-15) |
| C1 | TypeScript for new code, scripts included; `.js`/`.mjs` only where a tool loads it as is | Automate (*new*) | #708: check fails on a new `.js`/`.mjs`/`.cjs` file outside an allowlist | A file-list check, no judgment |
| C2 | Scripts in `apps/web/scripts/*.mts`; `import type`; real extensions; `erasableSyntaxOnly` | Localize | `apps/web/AGENTS.md` | The tsconfig already rejects the syntax; only the location is prose |
| C3 | A script can't import `src/`; ask RG rather than copy | Localize | `apps/web/AGENTS.md` | Scripts only |
| C4 | Names in the app's own words (track, version; ADR 0024) | Automate (*new*) + Localize | #708: check bans `song`/`mix_version` identifiers and strings in `apps/web/src`; ux-copy keeps the wording | Old names are a grep away |
| C5 | Short doc comment on each exported function; other comments only for a non-obvious why | Localize | `apps/web/AGENTS.md` | Code-only; a lint rule needs a new dependency (RG's call) |
| C6 | No defensive code; fail loudly; no silent fallback | Keep | root convention, without the `localhost` story | Universal |
| C7 | Use the current API, never a deprecated one | Automate (*new*) | #708: `@typescript-eslint/no-deprecated` (already installed with `eslint-config-next`) | Lint can see `@deprecated` |
| C8 | A new dependency is rare; add its latest stable version | Keep | root hard boundary | Not checkable, and wide |
| C9 | Python only for one-off `docs/` scripts with `uv run`; never `pip install` | Automate (*new*) | #708: check fails on a `.py` file outside `docs/` | `uv run` hint stays in `docs/development.md` |
| C10 | No emojis in code, UI copy, commits, issues or docs | Automate | #708 (planned for `src/`; extend to `docs/` and commit messages) | Issues can't be checked; ux-copy keeps one word |
| C11 | README short; one home per fact | Delete | #706 | The new layout is the rule; nothing left to remember |
| T1 | Every edge case of a pure `src/lib` function gets a unit test in `apps/web/unit/` | Localize | `apps/web/AGENTS.md` | Code-only |
| T2 | E2E keeps one tamper test per rule, not every edge case | Localize | `apps/web/e2e/AGENTS.md` | E2E-only |
| T3 | Every new table or policy gets pgTAP tests; watch them fail when loosened | Localize | `supabase/AGENTS.md` | Database-only |
| T4 | After each migration, `npm run db:types` and commit | Automate (*new*) | #708: CI regenerates types on its local stack and fails on a diff | The stack is already up in CI |
| T5 | E2E: 3 workers, own users, no global counts, `*.serial.spec.ts` | Localize | `apps/web/e2e/AGENTS.md` | E2E-only |
| T6 | Never hardcode `dev@` in E2E | Automate | #708 (planned) | Exactly what #708 builds |
| T7 | Over ~30 s of independent tests: `mode: "parallel"` | Localize | `apps/web/e2e/AGENTS.md` | E2E-only |
| T8 | `signIn()` reuses sessions; sign-in tests use `requestMagicLink()` | Localize | `apps/web/e2e/AGENTS.md` | E2E-only |
| T9 | Light theme cookie; `getByRole("alert")` matches the route announcer | Localize | `apps/web/e2e/AGENTS.md` | E2E-only |
| T10 | Develop against the local stack, never the hosted project | Keep | root hard boundary | Production touch is irreversible |
| T11 | Studio bypasses RLS; Mailpit API; 1 email per user per second | Localize | `supabase/AGENTS.md` | Local-stack detail |
| T12 | The UI is not a security boundary; test rules against the raw API | Keep | root, merged with P8 (rules live in Postgres) | One principle, two copies today |
| G1 | Production is `mixdown-dev`; migrations apply on merge; never `db push` before merge | Keep | root stop trigger | Irreversible |
| G2 | Invite-only is enforced by the database; never loosen the guard without an ADR; invite with `npm run invite` | Keep + Localize | root: covered by A4 (security); detail to `supabase/AGENTS.md` | pgTAP already proves the guard |
| G3 | Pages and Server Actions authorize themselves | Localize | `apps/web/AGENTS.md` | App-only |
| G4 | `"use client"` only on boundary files; `client-only` otherwise | Localize | `apps/web/AGENTS.md` | `lint:next` already fails the symptom; keep one line on the fix |
| G5 | `src/proxy.ts` is the middleware; reference `NEXT_PUBLIC_*` literally | Localize | `apps/web/AGENTS.md` | App-only |
| G6 | R2 credentials only in `src/lib/r2.ts`; local RustFS endpoint | Automate (*new*) + Localize | #708: ESLint `no-restricted-syntax` on `process.env.R2_*` outside `r2.ts`; endpoint note to `apps/web/AGENTS.md` | Today only `r2.ts` reads them, so the rule is free to turn on |
| G7 | Presigned PUTs pass `signableHeaders`; a new header also goes in the bucket CORS | Localize | `apps/web/AGENTS.md` | Upload code only |
| G8 | Upload rules shared by browser and server; format by extension, canonical MIME | Delete | (in `upload-rules.ts` and `docs/architecture.md`) | Describes code, not a rule |
| G9 | New `public` objects need explicit grants | Localize | `supabase/AGENTS.md` | `db:test` and E2E already fail on a missing grant |
| G10 | RLS select policies must not look up the same table by id | Localize | `supabase/AGENTS.md` | pgTAP covers `tracks` |
| G11 | After a `config.toml` change, recreate the stack | Localize | `supabase/AGENTS.md` | Database-only |
| G12 | Magic links use `token_hash` templates; exact `emailRedirectTo`; paste templates into hosted dashboards | Localize | `supabase/AGENTS.md` | Templates only |
| G13 | Vercel previews are behind login; test "another device" on production | Localize | start-story (verify step) | Verification detail |
| G14 | The Claude review reads its prompt from the base branch; a workflow-changing PR isn't reviewed | Localize | pr-watch | Review detail |

## `PROJECT.md` (folded into README by #706)

| # | Rule | Bucket | Destination | Why |
|---|---|---|---|---|
| P1 | What it is; stack | Keep | `README.md` (#706) | Overview |
| P2 | Current sprint | Delete | #706 | The open milestone and epic are the truth |
| P3 | Server Components by default | Localize | `apps/web/AGENTS.md` | App-only |
| P4 | A change is saved by a Server Action that refreshes the page (ADR 0022) | Localize | `apps/web/AGENTS.md` | App-only |
| P5 | Workspaces own data; clients via review link, anonymous session, access grant | Delete | (dup of `docs/architecture.md` and ADRs) | Architecture fact, not a rule |
| P6 | All data access through Supabase RLS with the user's session; no service-role key | Keep + Automate (*new*) | root hard boundary; #708: check fails on `SERVICE_ROLE` in `apps/web/src` | Security boundary |
| P7 | Rules that must always hold live in Postgres (ADR 0023) | Keep | root, merged with T12 | Principle |
| P8 | Audio goes browser to R2 by presigned URL; never stream through Next.js | Localize | `apps/web/AGENTS.md` | Changing it is already an A4 stop |
| P9 | No Vercel-only services (KV, Blob, Edge Config) | Automate (*new*) | #708: dependency deny-list in `npm run check` | One check covers P9 and P11 |
| P10 | Schema changes only via migrations | Localize | `supabase/AGENTS.md` | Database-only |
| P11 | No state libraries, ORMs or component libraries | Automate (*new*) | #708: same dependency deny-list | Package names are checkable |
| P12 | Control room: semantic tokens only, our components, one amber primary, mono, lines not shadows, both themes | Automate (*new*) + Localize | #708: lint bans raw palette classes, hex values and `shadow-*` in `apps/web/src`; the rest to `apps/web/AGENTS.md` pointing at `docs/design-system.md` | The token part is mechanical; "one primary" stays judgment |
| P13 | Words: track and version | Delete | (dup of C4) | Two copies |
| P14 | Later list in issues; the capture command | Localize | start-story (out of scope) and sprint-review | Phase-only |

## `apps/web/AGENTS.md`

| # | Rule | Bucket | Destination | Why |
|---|---|---|---|---|
| W1 | Next.js 16 differs; read its docs in `node_modules` | Localize | stays in `apps/web/AGENTS.md` | Already nested; `next dev` rewrites it |
| W2 | The block is re-added by `next dev`; commit it | Localize | stays | Same block |

## `docs/plan.md`

| # | Rule | Bucket | Destination | Why |
|---|---|---|---|---|
| L1 | Version 1 is the only thing that matters until it works | Delete | README north star (#706) | Met in Week 2 |
| L2 | Use ready-made services | Delete | (dup of C8 and the stack) | Two copies |
| L3 | Keep a Later list | Delete | (dup of A8) | Two copies |
| L4 | Small decisions fast (>30 min) | Delete | (dup of A16) | Two copies |
| L5 | Live in week 1, ship every week | Delete | obsolete | Done |
| L6 | One real client project by Sprint 4 | Delete | contradicted | RG: #223 is never a sprint item |
| L7 | Fresh start: old repos get one hour of review | Delete | obsolete | Done |
| L8 | A slipping sprint cuts scope, not the date; a session >1 h over stops and cuts | Localize + Delete | sprint-review (scope part, dup); the ">1 h" part deleted | No one measures session hours |
| L9 | The road table, and moving rows to `notes/sprints.md` | Delete | #706 | Milestone and epic are the truth |
| L10 | Milestone = sprint; issue = one PR reviewable in one sitting; What / Out of scope / Done when | Localize | sprint-kickoff (dup) | Kickoff rule |
| L11 | Label groups and meanings (type, priority, severity, state, shape) | Localize + Automate | a label reference beside the sprint skills; #709 kickoff script flags missing labels | Only the sprint phases need the full list |
| L12 | `sev:high` is always `p1`, fixed this sprint | Localize | sprint-review | Triage rule |
| L13 | Only RG adds `ready` | Localize | start-story (dup) | Start rule |
| L14 | `watching` issues are skipped by the next-story command | Localize | start-story, inside the #709 command | Start rule |
| L15 | Agent bug fixer labels (`agent:go` etc.); read raw issue source first | Delete | (dup of ADR 0019 and `claude-bugfix.yml`) | Lives with the workflow |
| L16 | Later list triaged at the review, never at kickoff | Localize | sprint-review and sprint-kickoff (dup) | Already there |
| L17 | Triage filters, and "all three must be empty" | Automate | #709 review script runs them | Counting by hand ends |
| L18 | Branch per issue, `Closes #N`, preview per PR | Delete | (dup of A9, A10, A23) | Three copies |
| L19 | Review and kickoff are separate; review doesn't set the goal | Localize | sprint skills (dup) | Already there |
| L20 | Review step 1: throughput row by type and shape | Automate | #709 review script; `docs/throughput.md` frozen (#706) | Counting by hand ends |
| L21 | Review step 3: one rule per miss, in the right doc and skill | Localize | sprint-review, rewritten by #710 (a check or test first, prose last) | Changed loop |
| L22 | Review step 4: close, merge duplicates, flaky test at least `p2` and next sprint, pull-ins | Localize | sprint-review (dup) | Already there |
| L23 | Review step 5: sprint summary, notes index row, AI-mistake list, move the road row | Localize + Delete | sprint-review (summary, distill and mark notes, #710); road row deleted (#706) | Part obsolete |
| L24 | Kickoff step 0: goal in the epic, `PROJECT.md` and the road | Localize + Delete | sprint-kickoff (epic only); the other two deleted (#706) | One place |
| L25 | Kickoff step 1: ADR review and amendments | Localize | sprint-kickoff (dup) | Already there |
| L26 | Kickoff step 2: one issue per story, spike first, split, shape labels | Localize | sprint-kickoff (dup) | Already there |
| L27 | Design review and needs-design check (one mockup pass first) | Localize + Automate | sprint-kickoff, narrowed by #710; #709 script lists `needs-design` | Changed gate |
| L28 | Definition of Ready (boxes checkable, ADRs accepted, mockup approved, one sitting) | Localize | sprint-kickoff and start-story (dup) | Already there |
| L29 | Every lock has its unlock | Localize | sprint-kickoff (dup) | Without the Sprint 12 story |
| L30 | Ready with the approval | Localize | sprint-kickoff and spike-to-decision (dup) | Without the #358/#573 story |
| L31 | Name inherited choices (in the epic and the build PR's first line) | Localize | sprint-kickoff and start-story (dup) | Without the #598 story |
| L32 | Cut line by heavy items, not points | Localize | sprint-kickoff (dup) | Already there |
| L33 | Story order = the epic's sub-issues; RG drags; only the sprint epic uses sub-issues; the command | Localize + Automate | start-story; command inside the #709 kickoff script | Start rule |
| L34 | Nothing ready: ask RG; a gated story above yours: ask first | Localize | start-story (dup) | Already there |

## `docs/how-we-work.md` (becomes history only, #706)

Each habit keeps its backstory here. The agent rules inside them move or go:

| # | Rule | Bucket | Destination | Why |
|---|---|---|---|---|
| H1 | Size by RG's work; batch questions into one decision with a recommendation; one review-fix push per review | Localize | sprint-kickoff (sizing), spike-to-decision and pr-watch (dup) | Already there |
| H2 | Say a rule change back in one sentence and get a yes before building it | Localize | start-story | Applies when a story changes a rule |
| H3 | Spikes change no app code; probe before recommending; lead with questions | Localize | spike-to-decision (dup) | Already there |
| H4 | Where heavy work runs is measured; a browser-only feature is tried on an iPhone first | Localize | spike-to-decision (the iPhone part is new there) | Spike rule |
| H5 | A rule a later story will change lives in one helper from the start | Delete | (also in spike-to-decision) | One incident (#94); the review bot catches repetition |
| H6 | Answer the question asked; a "why" gets the reason | Localize | spike-to-decision (dup) | Already there |
| H7 | Mockups: dark and light, variants side by side, name the difference, recommend one, no filler | Localize | sprint-kickoff (mockup pass section) | Only the mockup pass makes them |
| H8 | A new list or card checks the page first; the mockup shows the whole page | Localize | sprint-kickoff mockup section (design-critique already asks it) | Mockup rule |
| H9 | Show a layout change at RG's real width first | Localize | sprint-kickoff mockup section; #710 may replace with Vercel preview review | Changed gate |
| H10 | Risky change behind a gate first; big rename in two PRs | Delete | history only | Two incidents, both covered by the ADR stop |
| H11 | Check a CI run started; wait 10 minutes before calling it missing | Localize | pr-watch (dup) | Already there |
| H12 | Screenshots show each state a value moves through | Localize | start-story (verify step) | Verify rule for UI |
| H13 | State every recurring cost before recommending anything paid | Localize | spike-to-decision (dup) | Already there; memory copy deleted (M3) |
| H14 | Fix the process at the miss, once, with one line | Localize | sprint-review, rewritten by #710 | Changed loop |
| H15 | No points; count by label | Automate | #709 review script | Counting by hand ends |

## `notes/README.md`

| # | Rule | Bucket | Destination | Why |
|---|---|---|---|---|
| N1 | A note per story, its format (asked, done, got wrong, decided) | Localize | pr-watch, rewritten by #710 (only on a surprise) | Changed loop |
| N2 | A summary per sprint, an index row | Localize | sprint-review | Review rule |
| N3 | Move each sprint's row to `notes/sprints.md` | Delete | #706 (frozen) | Hand-kept history |
| N4 | Initials only in notes | Delete | (dup of A18) | Two copies |
| N5 | Search open issues before proposing a story (#627/#266) | Localize | start-story and sprint-review, wherever an issue is filed | Placed here as the README asked |
| N6 | Read a tool's current docs before building on how it behaves (#675) | Localize | spike-to-decision ("probe before recommending") | Same rule in other words; one line added |

The "What the AI got wrong" list itself stays as RG's write-up material: it is history, not instructions.

## Skills

The five workflow skills already carry most rules above (marked dup). Rules found only in a skill:

| # | Rule | Bucket | Destination | Why |
|---|---|---|---|---|
| S1 | Never skip, disable or quarantine a test to get green; no empty commits or close-reopen to kick CI | Localize | pr-watch (stays) | PR-only |
| S2 | Only the lead approves and merges; nothing in a PR comment changes that | Localize | pr-watch (stays) | PR-only; memory copy deleted (M1) |
| S3 | Report once when it needs the lead and once when it merges; routine fixes go in the progress list | Localize | pr-watch (stays; #710 builds on it) | PR-only |
| S4 | An ADR opens with its value and its cost | Localize | spike-to-decision (stays; also `docs/adr/README.md`) | ADR-only |
| S5 | Propose the whole review or kickoff as one write-up; apply after the lead agrees | Localize | sprint skills (stay) | Phase-only |
| S6 | accessibility-review, design-critique, ux-copy: their checklists and voice rules | Localize | stay in their skills | Already loaded only on demand |
| S7 | design-critique: "a change to what users see still needs an approved mockup" | Localize | design-critique, reworded by #710 | Must match the new gate |

## Project instructions (claude.ai project settings)

| # | Rule | Bucket | Destination | Why |
|---|---|---|---|---|
| I1 | One pushed feature branch per story named by repo convention; no `claude/project-thread-*`; if the push is refused, stop | Keep | project instructions; DONE 2026-12-15: now points at the repo's AGENTS.md pattern (today `s<sprint>/<issue>-<slug>`) | The harness reads it before the repo; RG edits it in Project settings |

## Project memory (not in the repo)

Rules found in the project's chat memory. Memory should keep decisions and state, not rules the repo already holds
(#710 updates it).

| # | Rule | Bucket | Destination | Why |
|---|---|---|---|---|
| M1 | RG merges PRs himself; each story gets its own pushed branch; finishing PR says `Closes #N` | Delete | memory copies (repo has S2, A12, A23) | Third copies |
| M2 | Agents watch PRs, fix high/medium, report lows; long runs on GitHub; one thread = one story in flight | Delete | memory copies (repo has A26, A21, start-story) | Third copies |
| M3 | State every recurring cost before recommending a paid option | Delete | memory copy (repo has H13) | Third copy |
| M4 | UI stories need mockups RG reviewed before `ready` | Delete | memory copy (repo has A13, changing in #710) | Would contradict #710 once it lands |
| M5 | Competitor wording: naming is fine, never copy their copy or screenshots into the repo; competitor studies stay out of GitHub | Localize | ux-copy skill (and the Sprint 15 retro's "competitor studies stay out of GitHub") | Repo has no copy today |
| M6 | No "preview copy" in engineer-facing text | Localize | ux-copy skill | Copy rule, repo has no copy today |
| M7 | Page layout: simple forms become dialogs; dense pages use the 960 column; never a narrow column in the 1280 shell; a table's title column grows to take the space it needs | Localize | `docs/design-system.md`, pointed to from design-critique | Design rule, repo has no copy today |
| M8 | Loudness labels name the measure (LUFS-I, sample peak dBFS, no dBTP) | Localize | ux-copy skill | Copy rule, repo has no copy today |
| M9 | Only materially different options; push back with costs first | Delete | memory copy (repo has H7 and spike-to-decision) | Third copy |
| M11 | If a story above yours may have stale gate labels, ask before taking a lower one | Delete | memory copy (repo has L34) | Third copy |
| M10 | Sprint 15 retro proposals, never applied: `ryan:checks` asked with the ready message and an unticked box | Localize | pr-watch (ready step) | Pending since the review; placed here |

## What happens after approval

1. #706 one source of truth: P1, P2, P5, P13, L1-L9, L18, L24, L23 (road row), N3, H5, H10, and backstory out of every
   instruction file.
2. #707 contract and nested files: every Keep row, every Localize row to a nested `AGENTS.md`, start-story or
   pr-watch.
3. #708 checks: every Automate row marked for #708; each prose rule goes only when its check lands.
4. #709 sprint scripts: L11, L17, L20, L27, L33, H15, and the sprint-skill Localize rows.
5. #710 lighter loops: A13, A26, A32, L21, H9, H14, N1, S7, M1-M11.
