# 0016. Songs: hard delete (database first, then R2), archive as a flag, rename by column grant

- Status: Accepted
- Date: 2026-11-23
- Decided by: Ryan, 2026-11-23 (in the project chat; drafted by AI for #133)

## Context
Engineers can't remove anything today: `songs` has no delete policy, and the only update grant is
`current_version_id` (#90). Ryan asked for a way to manage the song list (2026-11-22, [proposal doc](https://claude.ai/artifact/CG8gQrWWezwq14JoFcVBxD)).
Sprint 4 builds **delete** (#25); archive (#136), rename (#137) and deleting one version (#138) are `later`, but
this ADR settles all four so they share one model.

What a song owns today, and how it goes when the song row goes:

| Data | On song delete |
|---|---|
| `mix_versions` | cascade |
| `share_links`, `song_access` grants | cascade (the link then says "no longer active") |
| `comments` | cascade (through the song and the version) |
| `review_actions` log and `songs.approved_version_id` (ADR 0020, Sprint 5) | cascade; the log's version FK is NO ACTION, which a song cascade still satisfies |
| `email_outbox` (ADR 0014) | cascade (pending notifications for the song are dropped) |
| `email_sends` log (ADR 0014) | kept: no foreign key to songs, so the email caps aren't reset; cleared after 30 days |
| R2 objects `{workspace_id}/{song_id}/v{n}-{uuid}.{ext}` (ADR 0003) | nothing today |

## Decision
### Delete a song (#25)
- **Hard delete, no trash.** A `delete` policy on `songs` for members of the row's own workspace
  (`private.is_member(workspace_id)`, the row's column, never a lookup of `songs` by id), plus `grant delete on
  songs to authenticated`. Cascades remove everything in the table above. Archive is the reversible option.
- **Who:** decided in ADR 0012: every studio role (owner, admin, member), like upload and rename. Grantees (share-link
  listeners, approvers) and other workspaces can't. When #19 adds `has_studio_right`, this becomes a
  `'delete_songs'` right, so it can be narrowed to owner/admin without a new ADR.
- **Order: database first, then R2.** `DELETE /api/songs/[songId]` (Route Handler, #72) deletes the row through RLS
  with `returning workspace_id, id`, then deletes every object under `{workspace_id}/{song_id}/`, the prefix built
  from the **returned row's own columns**, never from the request. `deleteSongObjects(prefix)` in `src/lib/r2.ts`
  lists and deletes in batches (S3 `ListObjectsV2` + `DeleteObjects`). If R2 fails, the song stays deleted, the
  failure is logged and the engineer sees a plain message. Nothing signs a new URL for a key without a row, so the
  leftover objects stay unreachable except through URLs issued before the delete: a playback GET lasts up to 1 h
  (ADR 0003), and a presigned PUT issued earlier can still land a new object under the prefix. Both leave orphans for
  the sweep (#134), never a reachable song.
- **CSRF:** the handler applies the same-origin check (`src/lib/same-origin.ts`) like every cookie-authenticated
  Route Handler.
- **Confirm:** a dialog shows the counts of versions, comments and active links, and needs the song's title typed.
  Destructive button style, not the amber primary (#25 mockup).
- An upload in flight when its song is deleted fails at its finish step (the song row is gone); its object is an
  orphan like any abandoned upload.

### Delete a project (ADR 0017, #199)
- Deleting a project deletes all its songs through the same path: a delete policy on `projects` with the same check as
  deleting a song (moves to `'delete_songs'` with it at #19, since the cascade skips the songs policy), a typed
  title confirm with the counts of tracks, versions, comments and active links, database first, then each song's R2
  prefix (song ids read through RLS before the delete). Deleting a project's last song leaves the empty project.

### Archive (#136, later)
- `songs.archived_at timestamptz`, set and cleared by members through the existing update policy plus a column grant.
- Engineer-side only: archived songs leave the song list (with a "Show archived" filter); clients' links, comments
  and uploads keep working.
- **Possible future change:** Ryan may later want archive to also freeze a song (no new comments, uploads or
  edits). That would be an amendment to this ADR, with the freeze enforced by the database, not the UI.

### Rename (#137, later)
- `title` joins the same column grant. The update policy already checks the row's own `workspace_id`. (`client_name`
  moved to `project_studio_notes`, ADR 0017.)

### Delete one version (#138, later)
Each refusal is enforced by the database, not the handler, since a member can call PostgREST directly:
- **Has comments:** the comments → version FK changes from `on delete cascade` to NO ACTION, like the approvals log
  (ADR 0015). A song delete still removes comments through `comments.song_id`; a direct version delete with comments
  fails. Comments are never deleted with their version (#87).
- **In the approvals log:** already NO ACTION (ADR 0020, as in 0015).
- **The song's only version:** an `after delete` statement trigger on `mix_versions` (definer, `search_path = ''`,
  with a transition table) checks every song it touched: if the song row still exists and has no versions left, it
  raises. A song cascade passes because the song row is already gone (the definer reads `songs` past RLS, so "gone"
  can't be faked by a song the caller can't see). A bulk `delete … where song_id = X` of all versions is refused the
  same way. pgTAP covers both.
- Deleting the current version makes the latest remaining one current (`current_version_id` is `on delete set null`
  today; the same trigger repoints it).
- **Numbers are never reused.** Today's "highest + 1" (ADR 0003) would give a deleted top number to the next upload,
  so #138 adds `songs.next_version_number` (backfilled with highest + 1), with no column grant. A `before insert`
  trigger on `mix_versions` (definer, `search_path = ''`, execute revoked from `public`) **first checks authorization**:
  it loads the song's `workspace_id` and raises 42501 unless the song exists and `private.is_member(workspace_id)`
  (Postgres runs BEFORE ROW triggers ahead of the RLS `with check`, so without this a non-member or share-link client
  would get 23505, learn that a song exists and its counter, and lock another workspace's row). Only then it locks the song row, **refuses
  a `version_number` that isn't the counter's value**, and advances the counter. The presigned key keeps its `v{n}`
  (ADR 0003). The trigger raises with `errcode = 'unique_violation'` (23505), so today's `finishUpload` handling
  stays as it is: look the row up by `object_key`; if it's saved, a retried finish counts as success, otherwise the
  upload lost the race and "Try again" restarts it under the next number. **#138 changes the upload actions too:**
  `nextVersion()` (`upload-actions.ts`, `nextVersionNumber` in `version-rules.ts`) reads `songs.next_version_number`
  (members can already select `songs`) instead of highest + 1, for both the presign and `finishUpload`'s
  "no higher than next" check. Tests: pgTAP, a member deletes vN, then inserting vN directly is refused with 23505;
  a non-member and a share-link client inserting with a wrong number still get 42501 (fails without the membership
  check), and the existing 42501 tamper tests (`rls.test.sql`, `share_links.test.sql`, `versions.test.sql`) keep
  expecting 42501. The trigger also runs before CHECK constraints, so `waveform.test.sql`'s helpers that insert
  arbitrary numbers (10–19, 20–27, 30…) change to insert at the song's counter value, keeping their 23514 checks.
  Fixtures that insert versions as the test runner with no login (`comments.test.sql`, `studio_badge.test.sql`,
  `share_links.test.sql`) insert as a member via `login_as` at the counter's value instead; the trigger has no bypass
  for a missing `auth.uid()`, service role included. The E2E helper `adminAddVersion` (`e2e/tamper.ts`) therefore
  inserts through the member's own signed-in session at the counter's value, not the service-role key, so the
  concurrent-upload test keeps working. `current_version.test.sql`'s
  v4-before-v3 case can no longer happen (the loser of a race is refused and restarts), so it becomes "a second insert
  at the same number is refused with 23505"; `mix_versions_make_current`'s "newest number stays current" branch is
  then unreachable from an insert and is removed;
  E2E, after deleting the top version the next upload gets the next unused number, and a retried finish after a
  lost response still succeeds.
- Its R2 object is deleted after the row, by the returned `object_key`, **only if that key starts with the returned
  row's `{workspace_id}/{song_id}/`** (the database doesn't constrain `object_key` for rows inserted through the API,
  so the handler checks it, with `versionFromKey`).

### R2 deletes (amends ADR 0003)
The server may now delete R2 objects, only in `src/lib/r2.ts`, only for a prefix or key taken from a row the caller
just deleted through RLS. The bucket token already has Object Read & Write, so no credential changes.

### Tests
- pgTAP: a member deletes their song; a grantee, an approver, a non-member and anon can't: the song id is captured as
  the owner first, and afterwards the song, its versions and comments still exist, checked as the owner (a 0-row
  delete alone proves nothing); deleting removes
  versions, share links, grants and comments; deleting a song with an approval succeeds (ADR 0020); deleting a song with a pending
  outbox row and a sent `email_sends` entry succeeds, the outbox row is gone and the `email_sends` entry remains (ADR 0014). Each fails when
  the policy is loosened.
- E2E against RustFS: every object under the prefix is gone; the share link shows "This link is no longer active";
  `/listen/<id>` is not found; tamper tests: a client or another workspace calling the handler, and a cross-origin
  request, get an error and nothing is deleted.
- Unit: a pure function in `src/lib` maps the database result and the R2 result to the response and message
  (song deleted and R2 failed: deleted, plain message), with its edge cases in `apps/web/unit/`.

## Alternatives considered
- **Soft delete (`deleted_at`):** undo for free, but every policy and query must filter it, and a purge job must
  still delete rows and R2 objects later. Archive covers "hide it but keep it".
- **R2 first, then the database:** a failed DB delete would leave a song whose audio is gone. A DB-first failure only
  leaves unreachable bytes.
- **Delete R2 objects from the database** (trigger + pg_net): moves R2 credentials into Supabase; rejected, ADR 0003
  keeps them in one server-only module.
- **Owner/admin only:** today every studio has one person, so it changes nothing yet; the `'delete_songs'` right
  (above) allows it later.

## Consequences
- Deleting is permanent: a mistaken delete can't be undone, so the typed-title confirm is the only guard.
- Comments, approvals and share links go with the song; nothing outlives it except unreachable R2 bytes until #134.
- One more R2 operation and one more grant on `songs` to keep in mind when roles arrive (#19). ADR 0012's matrix gains
  a "Delete a song" row (amended in this PR).

## Changelog
| Date | Change | Why |
|---|---|---|
| 2026-11-23 | Created (Proposed). Numbered 0016: #133 named 0015, which became the approver ADR. | Sprint 4 kickoff (#12): blocks #25; settles #136, #137, #138 too. |
| 2026-11-23 | Version-delete refusals enforced in the database (comments FK to NO ACTION, only-version trigger, trigger-only counter, key prefix check); pre-issued URLs and CSRF stated; pgTAP checks rows survive; ADR 0012 and 0015 amended. | Claude review on PR #183. |
| 2026-11-23 | Version counter enforced at insert (definer trigger refuses a reused number); only-version check is a definer statement trigger that handles cascades and bulk deletes. | Second Claude review on PR #183. |
| 2026-11-23 | Counter trigger raises 23505 so `finishUpload`'s retry and race handling still works; #138 must switch `nextVersion()` to the counter; tests named; ADR 0003's numbering rule amended. | Third Claude review on PR #183. |
| 2026-11-23 | Counter trigger checks membership (42501) before reading or locking the counter; existing tamper tests keep 42501; `waveform.test.sql` helpers insert at the counter. | Fourth Claude review on PR #183: BEFORE ROW triggers run ahead of RLS `with check` and CHECK constraints. |
| 2026-11-23 | Test-runner fixtures insert via `login_as` (no bypass); out-of-order current-version test replaced, its unreachable branch removed. | Fifth Claude review on PR #183. |
| 2026-11-23 | `share_links.test.sql` fixture and `adminAddVersion` named under the no-bypass counter; R2-failure outcome tested through a pure function. | Claude review on PR #183 after merging main. |
| 2026-11-23 | ADR 0014's email tables added to what a song owns (outbox cascades, send log kept) with a pgTAP case; ADR 0014 amended. | Claude review on PR #183 after ADR 0014 merged. |
| 2026-11-23 | Accepted. Ryan confirmed: (1) permanent delete with a typed-title confirm is enough, since archive is the reversible option; (2) who may delete follows ADR 0012; (3) archive hides the song from the engineer only, for now; archive freezing edits is recorded as a possible future change. | Ryan's review in the project chat; PR #195. |
| 2026-11-25 | Delete table and approval notes point at ADR 0020's `review_actions` instead of ADR 0015's tables; behaviour unchanged (cascade with the song, version FK NO ACTION). | ADR 0020 superseded ADR 0015. |
| 2026-11-25 | Project delete added: cascades to its songs, same confirm and database-then-R2 order; the last song's delete keeps the empty project. | ADR 0017 (#89, Ryan). |
| 2026-11-25 | Rename grant is `title` only: `client_name` moved to the project's studio notes (ADR 0017). | Claude review on PR #236 (low). |
