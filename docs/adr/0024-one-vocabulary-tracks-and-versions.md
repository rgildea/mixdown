# 0024. One vocabulary: `songs` becomes `tracks`, `mix_versions` becomes `versions`, in the database, code and URLs

- Status: Accepted
- Decided by: Ryan (2026-12-01): `versions`, no redirects, two PRs
- Date: 2026-12-01
- Issue: #352 (epic #354, Simplify before private beta). Drafted in Sprint 9; built in Sprint 10.

## Context
The screens say **project**, **track** and **version**. The database says `projects`, `songs` and `mix_versions`, and
code and URLs mix all four words: `/api/songs`, `/api/mixes`, `/listen/{songId}`, `?song=<id>`, `songId` props (about
270 uses), `MixReview`, `MixCard`. The glossary in `docs/architecture.md` needs three columns to explain one concept,
and its "Known hotspots" list calls the split out. It is the biggest obstacle to reading and explaining the code (#346).

Today's footprint, roughly: 2 tables; the `song_id` columns on `comments`, `mix_versions`, `review_actions`, `private.email_outbox` and
`private.email_sends`, and the foreign keys and embeds that name them; about 30 constraints, 8 indexes (with
`email_outbox_pending_idx`) and about a dozen policies named after them; 3 functions (`is_song_member`, `can_access_song`,
`append_song_position`) and 6 triggers (`songs_*`, `mix_versions_*`) named after them, plus parameters (`song_ids`,
`sid`, `c_song_id`) and output columns (`project_review_status.song_id`, `delete_version`'s `song_id`); about 72 app
files and 73 test files.

Production data is test data until the private beta, and only Ryan uses it (2026-11-26). A rename now costs a
migration and a mechanical code change. After the beta it would need a zero-downtime plan, compatibility views and
redirects for links clients hold.

Things a rename must respect:
- **Postgres renames follow objects, not text.** `alter table … rename` keeps data, grants, RLS policies, foreign keys
  and triggers attached (they point at the table, not its name). PL/pgSQL and plain SQL function bodies are stored
  as text, so every function that names `songs` or `mix_versions` breaks until it is re-created.
- **A parameter can't be renamed with `create or replace`.** Renaming `song_ids` means drop and create, which loses the
  function's grants and `comment on function`; both must be re-applied (`supabase/AGENTS.md` rule for triggers and functions).
- **Applied migrations are history** (ADR 0006): old migration files keep the old names.
- **Merge order** (ADR 0018): the migration runs on production when the PR merges; the app deploys a few minutes later.

## Decision
**Rename the concepts to match the screens everywhere we own the name: `song` → `track` and `mix_version`/`mix`
(meaning one uploaded file) → `version`. Do it in Sprint 10, after the other Simplify stories, in two PRs: the
database first, then code and URLs. No compatibility views and no redirects.**

### The rule
| Concept | Before | After |
|---|---|---|
| Track table | `songs` | `tracks` |
| Version table | `mix_versions` | `versions` |
| Foreign key columns (also on `private.email_outbox` and `private.email_sends`), output columns, JSON keys in function inputs and outputs (`p_verdicts` of `submit_review` / `record_review_for_client`, `email_review_payload`, `email_claim_batch`, `delete_version`) | `song_id`, `song_ids`, `song_title` | `track_id`, `track_ids`, `track_title` |
| Constraint, index, policy, trigger names | `songs_*`, `mix_versions_*`, `comments_song_*`, "song members …" | `tracks_*`, `versions_*`, `comments_track_*`, "track members …" |
| Functions and parameters | `is_song_member(sid)`, `can_access_song(sid)`, `append_song_position()`, `may_moderate_comment(c_song_id, …)` | `is_track_member(tid)`, `can_access_track(tid)`, `append_track_position()`, `may_moderate_comment(c_track_id, …)` |
| Route Handlers left after #350 | `/api/songs/…`, `/api/mixes/{id}/playback` | `/api/tracks/…`, `/api/versions/{id}/playback` |
| Old pages | `/songs/*`, `/listen/{songId}` (redirects only) | deleted |
| Query parameter | `?song=<id>` | `?track=<id>` |
| Code | `songId`, `Song`, `MixCard`, `useMixUpload`, `song-delete-rules.ts`, … | `trackId`, `Track`, `VersionCard`, … (file names follow their main export; the PR lists each) |

Names that already say `version` stay: `version_id`, `version_number`, `current_version_id`,
`next_version_number`, `delete_version`, `reorder_versions`, `claim_version_number`. (`songs.approved_version_id` is dropped by #374 before the rename.)

What does **not** change:
- **The product and its prefixes**: Mixdown, `mixdown:*`, `__mixdownGain`, and "mix" or "mixing" where it means audio,
  not a version.
- **What users see.** Epic #354 changes no UI; any copy that says "song" or "mix" is left for a design pass.
- **R2 object keys** (`{workspace}/{song}/v{n}-{uuid}…`): they hold ids, not words, so existing objects stay where they
  are. Comments and docs describe the folder as `{track}`.
- **History**: applied migrations, older ADRs, `NOTES.md` and closed issues keep the names of their time. The
  architecture glossary keeps one "formerly" column so old text stays readable.

### How it ships
1. **PR 1, database.** One migration: `alter … rename` the tables, columns, constraints, indexes, policies and
   triggers; drop and create the functions whose names or parameters change (re-granting `execute` and re-running
   `comment on`); `create or replace` every other function whose body names the old tables. The email tables' `song_id`
   columns are renamed like the others and need no data update (their check constraints follow the rename); the JSON keys
   in function inputs and outputs change with their app side in the same PR: `p_verdicts` (sent by the two review
   routes), the email payloads (read in `lib/email.ts` and `lib/email-templates.ts`) and `delete_version`'s result. The
   name guard can't see keys inside JSON, so the review E2E (a verdict sent with `track_id`) is what proves this. Then regenerate `database.types.ts`, update every `.from(…)`, `select(…)`, embed
   hint (`versions!tracks_current_version_fkey`) and `rpc(…)` argument, and update `docs/database.md`,
   `database_rules.test.sql` and the pgTAP files. New pgTAP guard: no table, column, constraint, index, policy, trigger
   or function in `public` or `private` has `song` or `mix` in its name, so the rename can't quietly come back.
2. **PR 2, code and URLs.** Identifiers, file names, routes and `?track=`; delete `app/songs/` and `app/listen/`; email
   links point at the current routes; `docs/architecture.md` glossary and areas. Done when
   `git grep -iwE "songs?|songId|mix(es)?|mix_versions?"` finds only the history and product names listed above.

Both PRs keep every existing test asserting the same thing (epic #354 rule); only names in them change.

**Timing: last in Sprint 10**, after #350 (most `/api/*` routes become Server Actions), #351 (`upload-actions.ts` leaves
`app/songs/`), #373, #374 (drops `songs.approved_version_id` and `recompute_approved_version`) and #375 (drops the
`mix_versions_default_name` trigger). Those delete code and SQL that would otherwise be renamed and then deleted, and a
repo-wide rename on an open branch conflicts with everything. Start it with no other story branch open. If Sprint 10
runs out, it still goes before the private beta (#145) and the production wipe.

**Deploy window.** Between the migration applying on merge and the new app going live (a few minutes), the old app
reads tables that no longer exist and pages error. Accepted while Ryan is the only user; merge PR 1 when no client is
listening. Undo is a reverse rename migration, as mechanical as the forward one.

## Alternatives considered
- **`track_versions` instead of `versions`.** More explicit, but the screens say "Version", the foreign keys already say
  `version_id`, and nothing else in the schema has versions. Shorter reads better in every query.
- **Rename code and URLs only; map names at the data layer.** The generated types come from the database, so the old
  names would leak back into every query, and the split would only move. No.
- **Change the screens back to "song".** "Track" is what a release is made of, and the screens moved to it on purpose
  (#199, ADR 0017). The code should follow the product, not the other way round.
- **Compatibility views** (`create view songs as select * from tracks`) for a zero-downtime switch. Adds objects that
  need grants, RLS reasoning and later removal, to save a few minutes of errors on test data.
- **Redirects for `/songs/{id}`, `/listen/{id}` and `?song=`.** Only Ryan has links to them (studio emails), all to test
  data that's wiped before the beta. Client links (`/s/{token}`, `/review/{project}`) don't change. An old `?song=`
  link still opens its project, on the first track.
- **One PR for everything.** Smaller to merge, but a diff of 150-odd files is hard to review; splitting at the database
  keeps each PR green and reviewable.
- **Squash the 31 migrations into one new baseline with the new names.** Cleaner to read, but production's migration
  history and the preview-branch setup (ADR 0018) would need repairing. Possibly worth doing with the pre-beta wipe;
  not part of this decision.

## Consequences
- One word per concept in screens, schema, code and URLs; the glossary shrinks to one column plus "formerly".
- Every open branch conflicts with PR 2, hence the timing above.
- Old migrations, ADRs and notes still say `songs`; anyone reading history needs the glossary's "formerly" column.
- The pgTAP name guard and the `git grep` check keep the old names from coming back.
- About a day of agent work across the two PRs; no recurring cost, $0.

## Changelog
| Date | Change | Why | PR |
|---|---|---|---|
| 2026-12-01 | Created (Proposed). | #352, Sprint 9 kickoff: draft the ADR now, build in Sprint 10. | #376 |
| 2026-12-01 | Accepted as proposed (`versions`, no redirects, two PRs). | Ryan accepted the recommendations in the project thread. | #376 |
| 2026-12-01 | Footprint: added the email tables' `song_id` columns and index; `approved_version_id` no longer listed as staying (#374 drops it). | Claude review of #376 (two lows). | #376 |
| 2026-12-01 | Rename table names every JSON key again (`p_verdicts`, email payloads, `delete_version`) and their readers. | Claude review of #376: the previous fix narrowed it to the email keys. | #376 |
| 2026-12-15 | Pointer: the rule now lives in `supabase/AGENTS.md`. | #708: rules moved to nested AGENTS.md files (#707). | #708 |
