# Assessment #353: where should Mixdown's rules live, TypeScript or Postgres?

- Date: 2026-12-01 (Sprint 9, epic #354). Assessment only: no code or schema change.
- Question: for each rule in the "Where does this rule live?" table (`docs/database.md`), must it stay in the database,
  or could it move to the app, and what would moving cost and buy?
- Recommendation: **keep every rule where it is; no rule moves to the app before the private beta.** Make the SQL easier
  to follow in place instead, with three small Simplify stories (below). Accepted by Ryan (2026-12-01) as
  [ADR 0023](../../adr/0023-rules-that-must-hold-stay-in-postgres.md).

## The short version

A rule lives in the database today for one of four reasons. None of them changed with ADR 0022 (Server Actions):

1. **Anyone can write through the Data API.** The browser holds the public anon key and the user's session, so a client
   can skip our pages and call Supabase directly (AGENTS.md, ADR 0004). A rule that limits what a user may write only
   holds if Postgres enforces it. Server Actions don't change this: they still call Supabase with the user's session, and
   the browser still could too.
2. **No transactions from the app.** supabase-js sends one statement per request. Anything that writes several rows that
   must all land or none (a review and its verdicts, a new track order) has to be one database function.
3. **Races.** Two uploads at once must not both get v3; two reviews of the same track must not both see it as current.
   Only a lock inside the database serialises them.
4. **The app can't reach private data.** The app never holds the service-role key (PROJECT.md), so it can't read the
   invite list or the email outbox; only functions the database exposes can.

So "move a rule to the app" isn't a per-rule choice. It needs one architecture change first: the Next.js server gets
its own Postgres connection (with transactions), and the browser loses direct write access to the Data API. That
reverses part of ADR 0004 and 0005, doubles the places a security rule can be checked, and needs a new way to test
authorization. It buys TypeScript instead of PL/pgSQL for a handful of functions. Not worth it before a beta with one
studio.

What *is* worth doing: three pieces of SQL are harder than they need to be, and each can get simpler without moving.

## Rule by rule

Columns: **Keep** = must stay in the database (the reason number from above); **Could move** = nothing stops it, with
what it would cost and buy; **Simplify** = stays in the database, but a smaller version is possible.

| Rule (from `docs/database.md`) | Verdict | Why | If moved or simplified |
|---|---|---|---|
| Only invited emails get an account; anonymous never becomes an account (`guard_auth_users`) | Keep (1, 4) | Signup is on (anonymous links need it), so only this trigger stops a stranger signing up through the Auth API. The invite list is private. | Can't move: the Auth API never calls our app. |
| A new engineer gets a personal studio (`on_auth_user_created`) | Keep | Could move to the invite script, but an invited person who signs in before the script finishes would have no studio. About 20 lines, untouched since Week 1. | Cost: a sign-in edge case to handle. Buys: little. |
| Who can see a project, track, version or comment (RLS + helpers) | Keep (1) | The security boundary (ADR 0004/0005). | Can't move without the architecture change above. |
| Only live links let clients in (`redeem_share_link`, `has_project_grant`) | Keep (1, 2) | Creating a grant must be impossible except through a live link. | Can't move. |
| Upload type and size (CHECKs; `upload-rules.ts`) | Keep both | The CHECK holds against the raw API; the TS copy gives the message before upload. Already the right split. | — |
| File content matches its extension (`audio-content.ts`) | App only, correct | The bytes go straight to storage; the database never sees them. | — |
| The stored file is the one that was hashed (R2 checksum; `finishUpload`) | App + storage, correct | — | — |
| Version numbers never reused; new upload is v(next) (`mix_versions_claim_number`) | Keep (1, 3) | A lock on the song is the only thing that stops two uploads both claiming v3. | Can't move: needs a lock. |
| A new upload becomes current and goes on top (`make_current`, `claim_number`) | Keep (2) | Same statement as the insert; the app can't do both atomically. | Cost: a crash between two requests leaves a non-current upload. |
| A version has a name, 1 to 200 characters (`mix_versions_default_name` trigger + CHECK; `versionNameFromFile`) | **Simplify: drop the trigger** | The app is the only writer and already sends a name by the same rule. The trigger re-implements JavaScript's `trim()` in SQL just to fill a blank. The CHECK still refuses a blank name. | Cost: a raw-API insert with no name is refused instead of being named (only members can insert). Buys: one rule in one language. Story S2. |
| A track keeps at least one version; deleting the current one falls back (`after_versions_deleted`) | Keep (1, 3) | A statement-level trigger is the only place that sees "the last version just went". | — |
| AIFF plays from its FLAC copy, in its own folder (CHECKs, `claim_number`) | Keep (1) | Stops a member pointing a version at another workspace's object. | — |
| A version with comments or reviews can't be deleted (NO ACTION FKs) | Keep | Free: it's a foreign key, not code. | — |
| New track goes last; reordering is all-or-nothing (`songs_append_position`, `reorder_tracks`) | Keep (2, 3) | Writes n rows at once, under a lock. | — |
| Every project has its studio notes row (`projects_create_studio_notes`) | Keep | Could become "upsert when saved" in the app, but the trigger is 5 lines and every reader can count on the row. | Cost: every reader must handle a missing row. Buys: one trigger fewer. Not worth it. |
| The Studio badge can't be faked (`comments_stamp_author`) | Keep (1) | A client could otherwise post with `author_is_studio = true` through the API. | Can't move. |
| Who may edit, delete, resolve or reopen a comment (`edit_comment` and friends) | Keep (1) | ADR 0013: no update/delete grants, so these functions are the only door. | — |
| Who may submit, record or withdraw a review; stale versions refused (`submit_review`, `record_review_for_client`, `withdraw_approval`) | Keep (1, 2, 3); **Simplify** | Writes a submission and its verdicts at once, locks the songs. But the two submit functions are ~100 lines each and about 80% the same text (validation, locking, stale check, "say what should change", insert, recompute). | Story S1: one private helper both call; each keeps only its own checks (who may call, the name rule, the duplicate-approval rule). A fix then happens once. |
| A track is approved when its current version has a live approval (`recompute_approved_version` cache; `review-rules.ts`) | **Simplify: drop the cache** | `songs.approved_version_id` is a stored copy that three functions must remember to recompute. Only `project_review_status` reads it; the app never does. | Story S3: compute "newest version with a live approval" inside `project_review_status` and drop the column and helper. Cost: one subquery per track on read (a project has a handful). Buys: one fewer thing to keep in step. |
| An approval quotes the file's hash (`review_actions_file_sha256`) | Keep | Only the review functions insert actions, so it could be inlined in them, but then three functions must remember it. The trigger is the simpler place. | — |
| Who is emailed, when and how often (`enqueue_*` triggers, `email_claim_batch`) | Keep (2, 3, 4) | The outbox is private; claims must not double-send when two drains overlap (advisory lock, leases, `skip locked`); "all approved" must be decided at commit, after every verdict is written. | Moving the window/gap/cap logic to `lib/email.ts` needs the service-role key or a direct connection (reason 4), and the lease still has to live in SQL. Cost: high. Buys: the 130-line `email_claim_batch` in TypeScript. Not worth it now; see "Not proposed" below. |
| "All approved" is emailed once per transition (`project_approval_mail`, `enqueue_review_email`, `forget_project_approval`) | Keep (3) | Decided at commit by a deferred trigger; two reviews finishing together must not both send it. | — |
| Display names and lengths (CHECKs, `trim_ws`; `*-rules.ts`) | Keep both | Same split as upload type and size. | — |
| Archive hides a project from the studio's list only (`archived_at`) | App filter, correct | A display choice, not a rule anyone could abuse. | — |

**Tally:** 24 rules. 18 must stay where they are (in the database, or already correctly in the app or storage), 3 could
move but moving costs more than it buys, 3 can be simplified in place. None should move.

## Proposed Simplify stories (for Sprint 10, epic #354)

Each is a migration plus updates to `docs/database.md`, the function comments and `database_rules.test.sql` (AGENTS.md).
S1 keeps behaviour, so its tests pass unchanged. S2 and S3 change tests on purpose, as each says.

- **S1. One review writer (#373).** A `private.write_review(...)` helper holds the shared steps; `submit_review` and
  `record_review_for_client` keep their own permission, name and duplicate-approval checks and call it. Roughly 80 fewer
  lines of PL/pgSQL. The error messages stay word for word (the app maps them).
- **S2. Drop `mix_versions_default_name` (#375).** The app names every version; the CHECK refuses a blank one. Removes the SQL
  copy of JavaScript's `trim()` for version names (`trim_ws` stays for the other CHECKs). Changes behaviour on purpose:
  a raw-API insert without a name is refused instead of named. Bigger than it looks: `mix_versions.name` defaults to
  `''`, and 32 of the 33 pgTAP fixture inserts into `mix_versions` (in 20 files) send no name, so each needs one, and
  `version_names.test.sql` changes to test the refusal. **The lowest value of the three** (about 15 lines of SQL for
  ~20 test files touched): do it only if Sprint 10 has room.
- **S3. Drop the approval cache (#374).** `project_review_status` computes the approved version itself; drop
  `songs.approved_version_id`, `recompute_approved_version` and the three calls to it. Prod data is test data, so the
  column can go without a backfill plan. The approval assertions in `reviews.test.sql` and `record_review.test.sql`
  read the column today: move them onto `project_review_status` output first (proving the same rules), and drop the
  "members can't set approved_version_id" test with the column.

Not proposed: splitting `email_claim_batch` into smaller SQL functions. It's long but reads top to bottom with a comment
per step, and the email paths are well tested; a split would add four functions to the docs and test lists for little
gain. Worth revisiting only if email rules change (#262, #286 add new kinds this sprint: if adding them is painful,
that's the signal).

## What would change this answer

- The Next.js server gets its own Postgres connection (for example to run several statements in one transaction). Then
  multi-row writes could move to TypeScript, if the Data API is also closed to the browser for writes. That's an ADR of
  its own, and it reopens ADR 0004/0005.
- A second kind of client (a mobile app, a public API). That makes the database the *more* important place for rules,
  not less.

## How this was checked

Read every trigger and function in the latest migration that defines it, the "Where does this rule live?" table, ADRs
0004, 0005, 0013, 0014, 0020 and 0022, and searched the app for readers of each column a simplification would drop
(`approved_version_id`: no reader in `apps/web/src` outside the generated types). Not checked: query timings for S3
(a project has a handful of tracks, so not expected to matter).
