# 0023. Rules that must hold against the API stay in Postgres; simplify the SQL in place

- Status: Accepted
- Decided by: Ryan (2026-12-01)
- Date: 2026-12-01
- Assessment: #353, [write-up](../spikes/2026-12-01-where-rules-live/README.md)

## Context
Mixdown's rules live in two places: TypeScript (`src/lib/*-rules.ts`: shapes, wording, early messages) and Postgres
(RLS, triggers, functions, CHECKs; listed in `docs/database.md`). A bug can mean reading both, and some SQL
(`submit_review`, `email_claim_batch`, `mix_versions_claim_number`) is the hardest code in the repo for someone who isn't
a Postgres specialist. #353 asked, rule by rule, whether each could move to the app.

Four things keep a rule in the database, and ADR 0022 (Server Actions) changed none of them:
1. The browser holds the anon key and the user's session, so anyone can write through the Data API directly
   (ADR 0004). A rule that limits a write only holds if Postgres enforces it.
2. supabase-js has no transactions: a write of several rows that must all land is one database function.
3. Races (two uploads claiming the same number, two reviews of one track) need a lock inside the database.
4. The app never holds the service-role key, so it can't read private tables (invites, the email outbox).

## Decision
**Keep the current split: a rule that must hold against the raw API, writes several rows at once or must survive a race
lives in Postgres; shapes and messages only the UI needs live in `src/lib/*-rules.ts`. No rule moves to the app before
the private beta.**

Make the SQL smaller where it can be, without moving it (Simplify stories for Sprint 10, epic #354):
- **S1 (#373).** `submit_review` and `record_review_for_client` share one private helper for the steps they have in common.
- **S2 (#375).** Drop the `mix_versions_default_name` trigger: the app names every version and the CHECK refuses a blank one. Lowest value; only if
  Sprint 10 has room.
- **S3 (#374).** Drop the `songs.approved_version_id` cache and `recompute_approved_version`: `project_review_status` computes
  the approved version itself.

## Alternatives considered
- **Move multi-row writes and email batching to TypeScript.** Needs the Next.js server to hold its own Postgres
  connection (or the service-role key) and the browser to lose write access to the Data API. That reopens ADR 0004 and
  0005, splits authorization between RLS and app code, and needs a new way to test it. It buys TypeScript instead of
  PL/pgSQL for a handful of functions. Too much risk for too little before the beta.
- **Move individual small rules** (new-user studio, studio notes row, email window and caps). Each is possible only
  with a new failure mode (a crash between two requests, a missing row) or the service-role key; see the write-up.
- **Split `email_claim_batch` into smaller SQL functions.** It reads top to bottom with a comment per step; a split adds
  functions to document and test. Revisit if adding the new-version email kinds (#262, #286) is painful.

## Consequences
- Contributors still need to read some PL/pgSQL. `docs/database.md` stays the map, and every trigger or function change
  keeps updating it (`supabase/AGENTS.md`).
- S1 keeps behaviour, and its existing pgTAP and tamper E2E tests pin it. S2 changes a raw-API edge case on purpose (a
  version inserted without a name is refused) and touches about 32 pgTAP fixtures, so it's the lowest-value of the
  three. S3 first moves the approval assertions from `songs.approved_version_id` onto `project_review_status` output.
- Revisit if the app ever gets its own Postgres connection, or a second kind of client (mobile app, public API) appears;
  the second makes the database more important, not less.

## Changelog
| Date | Change | Why | PR |
|---|---|---|---|
| 2026-12-01 | Created (Proposed). | Assessment #353. | #372 |
| 2026-12-01 | Accepted. | Ryan accepted it in the project thread. | #372 |
| 2026-12-15 | Pointer: the rule now lives in `supabase/AGENTS.md`. | #708: rules moved to nested AGENTS.md files (#707). | #708 |
