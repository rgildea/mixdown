# 0016. Projects and tracks: hard delete (database first, then R2), archive, rename, version names, reorder

- Status: Accepted (Sprint 6 amendment accepted 2026-11-28)
- Date: 2026-11-23
- Decided by: Ryan, 2026-11-23 (in the project chat; drafted by AI for #133)

## Context
Engineers can't remove anything today: `songs` has no delete policy, and the only update grant is
`current_version_id` (#90). Ryan asked for a way to manage the song list (2026-11-22).
Sprint 4 builds **delete** (#25); archive (#136), rename (#137) and deleting one version (#138) are `later`, but
this ADR settles all four so they share one model.

**Sprint 6 amendment (2026-11-28, epic #263).** ADR 0017 then put every song (now a *track*) in a project. Sprint 6's
goal is an engineer keeping a project tidy before a client sees it, so this ADR now covers projects and tracks:
archive moves to the project, rename covers tracks (projects already rename, #199), and three new decisions join:
version names (#131), reordering tracks (#261) and reordering versions (#248). Delete a version (#138) keeps its rules,
with who may do it and how stated.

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
- **Order: database first, then R2.** The `deleteTrack` Server Action (first built as the Route Handler `DELETE /api/songs/[songId]`, #72) deletes the row through RLS
  with `returning workspace_id, id`, then deletes every object under `{workspace_id}/{song_id}/`, the prefix built
  from the **returned row's own columns**, never from the request. `deleteTrackObjects(prefix)` in `src/lib/r2.ts`
  lists and deletes in batches (S3 `ListObjectsV2` + `DeleteObjects`). If R2 fails, the song stays deleted, the
  failure is logged and the engineer sees a plain message. Nothing signs a new URL for a key without a row, so the
  leftover objects stay unreachable except through URLs issued before the delete: a playback GET lasts up to 1 h
  (ADR 0003), and a presigned PUT issued earlier can still land a new object under the prefix. Both leave orphans for
  the sweep (#134), never a reachable song.
- **CSRF:** the handler applies the same-origin check (`src/lib/same-origin.ts`) like every cookie-authenticated
  Route Handler. *Since ADR 0022 (#397, #413) the track and project deletes, renames and reorders are Server Actions
  (`src/app/project-actions.ts`), and the version delete is too (#395, `src/app/version-actions.ts`). Next.js checks a
  Server Action's Origin itself, so `same-origin.ts` was deleted (#414). The database rules and the order (database
  first, then R2) above are unchanged.* *Since ADR 0027 (#573) the action no longer deletes from R2: the row delete
  writes delete rows (`tracks/projects/versions/delivery_files_pend_storage_delete`) and the audio worker deletes the
  folder or objects, so a delete through the raw API is cleaned up too, and the bytes count against the studio until
  they're gone. The order (database first, then R2) still holds.*
- **Confirm:** a dialog shows the counts of versions, comments and active links, and needs the song's title typed.
  Destructive button style, not the amber primary (#25 mockup).
- An upload in flight when its song is deleted fails at its finish step (the song row is gone); its object is an
  orphan like any abandoned upload.

### Delete a project (ADR 0017, #199)
- Deleting a project deletes all its songs through the same path: a delete policy on `projects` with the same check as
  deleting a song (moves to `'delete_songs'` with it at #19, since the cascade skips the songs policy), a typed
  title confirm with the counts of tracks, versions, comments and active links, database first, then each song's R2
  prefix (song ids read through RLS before the delete). Deleting a project's last song leaves the empty project.

### Deletes while a delivery is active (ADR 0025, #103)
- A version, track or project that the project's **active delivery** lists can't be deleted: a `before delete` trigger
  on each table (`*_refuse_delivered_delete`) refuses with MX423, "Withdraw or replace the delivery first". The
  project's own trigger fires before any cascade, so the order of the cascades can't matter, and it holds against the
  raw API (projects and tracks are deleted by plain RLS deletes). The delete actions turn MX423 into that message.
- Once the delivery is withdrawn or replaced, deletes go ahead as above. The delivery's items keep the file's name, size
  and SHA-256 with their reference set null; deleting the project deletes its deliveries with it.

### Archive a project (#136)
Archive is on the **project**, not the track: the Projects page is the list an engineer tidies, and a project is what
a client gets a link to.
- `projects.archived_at timestamptz null`, set and cleared by members through the existing projects update policy
  (`is_member(workspace_id)`, the row's own column) and a column grant: `grant update (title, artist, archived_at)`.
  Guests and `anon` can't write it (no update policy for them, as today).
- **Engineer-side only:** archived projects leave the Projects page, which links to "Archived (n)", where they can
  be opened and unarchived. An archived project's page still works in full (upload, rename, share, record a review),
  and its review link, comments, reviews and studio emails keep working for the client. Guests can read the column
  through the raw API (RLS hides rows, not columns); it says only that the studio filed the project away.
- **No track archive.** A track archived for the engineer but still shown to the client would mean nothing on the
  project page, where both see the same track list. Hiding a track from the client is a different feature (an access
  change, ADR 0017's "hiding a draft track"), and deleting covers mistakes.
- `songs.archived_at`, planned here before ADR 0017, is not added.
- **Possible future change:** Ryan may later want archive to also freeze a project (no new comments, uploads or
  reviews). That would be an amendment to this ADR, with the freeze enforced by the database, not the UI.

### Rename (#137)
- **Projects:** title and artist are already renamed by Edit details (ADR 0017, #199); the engineer-side client name
  through `project_studio_notes`. Nothing changes.
- **Tracks:** `grant update (title) on songs` joins `current_version_id` under the existing songs update policy, which
  checks the row's own `workspace_id`. The title keeps its check (1–200 characters after trimming); the rule is a pure
  function shared by the form and the handler.

### Version names (#131)
A version is shown by its name instead of its file name (`final_FINAL_v3.wav` says nothing to a client).
- `mix_versions.name text not null`, 1 to 200 characters with no whitespace at either end (the CHECK lists
  JavaScript's `trim()` whitespace, so the database and the app agree), backfilled from
  `original_filename`: the last extension stripped, trimmed, cut to 200 characters, and `v{n}` if nothing is left.
  `original_filename` stays as uploaded.
- **At upload** the name is pre-filled by the same rule (a pure function in `src/lib/version-rules.ts`, every edge in
  `apps/web/unit/`), and the engineer renames it afterwards (Manage versions). Until then, existing and new versions
  show their file-derived name to the client too: a name is only as private as the engineer makes it. Asking for a
  name at upload can come later (#189's upload-first flow). Every insert sends a name: one without is refused by the
  CHECK (the `before insert` trigger that filled a blank name was dropped in #375, ADR 0023).
- **Rename:** `mix_versions` gets its first update policy, for members of the song's workspace
  (`exists (select 1 from songs s where s.id = song_id and private.is_member(s.workspace_id))`, as the insert policy;
  a lookup of `songs`, not of `mix_versions` itself), and the update privilege narrowed to the name:
  `revoke update on public.mix_versions from authenticated; grant update (name) on public.mix_versions to authenticated;`.
  The revoke is required: the explicit-grants migration (`20261124180000`) gave `authenticated` a table-wide update on
  `mix_versions`, and a column grant doesn't narrow a table grant, so with only the new policy a member could PATCH
  `sha256` (the file hash the review record relies on, #170), `object_key`, `song_id`, `version_number`, `position` and
  the rest. pgTAP: a member updating each of those gets 42501, and the test fails without the revoke.
- **Who sees what:** everyone sees the name, with `v{n}` beside it as today. The studio also sees the file name, small
  and in mono; the client view shows the name only. Guests can still read `original_filename` through the raw API, as
  they always could (the listen page showed it until now); download (#92, #103) gives the file under its own name anyway.

### Reorder tracks (#261)
- One function, not a column grant: `public.reorder_tracks(project_id uuid, song_ids uuid[])`, `security definer`,
  `set search_path = ''`, execute revoked from `public` and `anon`, granted to `authenticated`. It
  1. raises 42501 unless the project exists and `private.is_member(workspace_id)`, the same error either way, so a
     non-member learns nothing; only then reads the project `for no key update` (so a non-member never holds the
     lock), so reorders and inserts run one after the other (the songs position trigger,
     `private.append_song_position`, now also locks the project row before computing max + 1; it is now
     definer so the lock doesn't depend on the member's update rights on `projects`, and locks only for a member or a
     caller with no user, such as the service role);
  2. refuses (22023) unless `song_ids` is exactly the project's tracks, each once: a page loaded before a track was
     added or deleted gets "The track list changed. Reload and try again." instead of silently dropping a track;
  3. sets `position` to 1…n in the given order in one statement.
- **Lock mode.** Every parent-row lock here (both reorder functions, both position triggers, the #138 counter trigger
  and the version delete) is `for no key update`, as in `private.make_new_version_current` (PR #158): it conflicts with
  itself and with `for update`, so inserts and reorders still queue, but not with the `key share` lock every foreign-key
  check takes, so comments, grants and other child inserts aren't blocked.
- Why a function: supabase-js has no transactions, so n row updates could stop halfway; a column grant would let the
  raw API write any position; and only a function can refuse a stale list.
- `position` gets no column grant. New tracks still append (max + 1, ADR 0017), and deletes leave gaps, which sort fine.
- Called from a Route Handler (#72) with the user's session and the same-origin check (now a Server Action, see
  CSRF above). The moving rules (up, down,
  first, last, to an index) are pure functions in `src/lib/project-rules.ts`.
- Clients see the same order on the review link; track numbers are the order (1…n), never stored.

### Reorder versions (#248)
Names (#131) say what a version is; the order says where it sits (an alternate mix next to the mix it's compared
with). Version numbers stay as uploaded.
- `mix_versions.position int not null`, backfilled with `version_number`. The `before insert` trigger that already
  claims the version number (`private.claim_version_number`, definer, members only, song row `for no key update`) also
  sets it to the song's highest + 1, whatever the insert names, so a new upload lands on top and can't slip past a
  reorder in progress. The picker
  lists **highest position first**, which is today's newest-first until someone reorders.
- `public.reorder_versions(song_id uuid, version_ids uuid[])`: the same shape as `reorder_tracks` (definer, song row
  `for no key update`, 42501 unless a member of the song's workspace, 22023 unless exactly the song's versions), writing
  positions n…1 in the given order, top first. No column grant on `position`.
- "Latest" still means the highest `version_number`, not the top of the list: a new upload becomes current (#90), and
  deleting the current version falls back to the latest (below). The client sees the same order as the studio.

### Delete one version (#138)
A typical mistake: the wrong file uploaded as v3. The rules below refuse every case where the version is already part
of the record, and point to deleting the track instead.
- **Who and how:** a `delete` policy on `mix_versions` for members of the song's workspace (the same `exists … songs`
  check as the insert policy; `grant delete` is already in place), the same studio right as deleting a song
  (`'delete_songs'` at #19). `DELETE /api/mixes/[versionId]` (Route Handler, same-origin check; now the `deleteVersion` Server Action, see CSRF above) calls
  `public.delete_version(version_id)` by RPC, then deletes from R2 (below). The function is `security invoker` (so RLS
  and the delete policy still decide), `set search_path = ''`, execute revoked from `public` and `anon` and granted to
  `authenticated`: in one transaction it locks the version's song row `for no key update`, raising 42501 if that finds
  no row (a guest, a non-member, a version already gone, or a member whose songs update grant or policy was narrowed,
  so the delete never runs without the lock), then deletes the version `returning` its `workspace_id`, `song_id` and
  `object_key`, raising 42501 if the delete matched no row. The route answers an error and never calls R2 without a
  returned key. The lock relies on the songs update grant (`current_version_id`) and policy; #19 must keep them for
  anyone who may delete versions. pgTAP: a grantee, a non-member and `anon` calling it with a version id captured as
  the owner get 42501, and the version still exists afterwards, checked as the owner. The app can't hold a lock across two supabase-js calls, and a
  row trigger runs only after the version row is already locked, so the lock order needs the function. The confirm is a plain dialog naming the version; no typed title, since the refusals
  below keep anything a client has touched. Track and project deletes (above) are unchanged.

Each refusal is enforced by the database, not the handler, since a member can call PostgREST directly:
- **Has comments:** the comments → version FK changes from `on delete cascade` to NO ACTION, like the approvals log
  (ADR 0015). A song delete still removes comments through `comments.song_id`; a direct version delete with comments
  fails. Comments are never deleted with their version (#87).
- **In the review log:** already NO ACTION (ADR 0020, as in 0015). Any review action on the version blocks it,
  request changes as well as approve: the record of what the client reviewed must keep its file.
- **The song's only version:** an `after delete` statement trigger on `mix_versions` (definer, `search_path = ''`,
  with a transition table) checks every song it touched: if the song row still exists and has no versions left, it
  raises. A song cascade passes because the song row is already gone (the definer reads `songs` past RLS, so "gone"
  can't be faked by a song the caller can't see). A bulk `delete … where song_id = X` of all versions is refused the
  same way. pgTAP covers both.
- **Lock order:** `delete_version` locks the song row before deleting the version, the same order as
  `reorder_versions` (song, then versions), so a reorder and a delete of the current version queue instead of
  deadlocking (40P01).
- Deleting the current version makes the latest remaining one current (`current_version_id` is `on delete set null`
  today; the same trigger repoints it).
- **Numbers are never reused.** Today's "highest + 1" (ADR 0003) would give a deleted top number to the next upload,
  so #138 adds `songs.next_version_number` (backfilled with highest + 1), with no update grant; a `before insert` trigger on `songs` forces it to 1, since
  songs has a table-wide insert grant. A `before insert`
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
- **Archive a track too:** see Archive above; a hidden-from-the-client track is a separate, later access change.
- **Column grants on `position`** instead of the reorder functions: n updates without a transaction can stop halfway,
  and nothing would refuse a stale list or a made-up position.
- **Version order by names only (#248's open point):** names say what a version is but not where it sits; a manual
  order is one column and the same function as tracks.
- **Owner/admin only:** today every studio has one person, so it changes nothing yet; the `'delete_songs'` right
  (above) allows it later.

## Consequences
- Deleting is permanent: a mistaken delete can't be undone, so the typed-title confirm is the only guard.
- Comments, approvals and share links go with the song; nothing outlives it except unreachable R2 bytes until #134.
- `mix_versions` loses its table-wide update grant (kept only for `name`), which the explicit-grants migration had
  given it; any later column that members may edit needs its own column grant.
- Organising never changes what a client can reach: archive is engineer-side, and names and order are display. Only
  deleting a version removes something a client could see, and only while no comment or review points at it.
- Two definer functions (`reorder_tracks`, `reorder_versions`) join ADR 0013's comment functions as the places that
  write past a column grant; each checks membership itself and is covered by pgTAP (a non-member, a guest and `anon`
  get 42501, and a stale list is refused), each test failing when its check is removed.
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
| 2026-11-28 | Sprint 6 amendment (Proposed): archive moves to projects (no track archive); rename covers tracks; new sections for version names (#131), reorder tracks (#261) and reorder versions (#248) via definer functions; delete a version gets its policy, route and confirm, and any review action blocks it. ADR 0012 matrix amended. | Sprint 6 kickoff (epic #263): ADR 0016 predates projects (ADR 0017). |
| 2026-11-28 | Version rename revokes the table-wide update on `mix_versions` before granting `name`; both position triggers lock the parent row so a reorder can't miss a concurrent insert; version names stated as file-derived until renamed. | Claude review on PR #265 (1 medium, 2 low). |
| 2026-11-28 | Sprint 6 amendment Accepted (Ryan: "Decisions: all yes", PR #265). Parent-row locks are `for no key update`; the version delete locks the song first, like `reorder_versions`. | Claude review on PR #265 (2 low), carried into the next docs PR. |
| 2026-11-28 | Version delete goes through a `security invoker` `delete_version` function (song lock and delete in one transaction); the lock-mode note moved out of `reorder_tracks` step 1, and the reorder functions use `for no key update` too. | Claude review on PR #267 (1 medium, 2 low). |
| 2026-11-28 | `delete_version` granted to `authenticated`; raises 42501 when the song lock or the delete matches no row (no R2 call); its pgTAP cases named; lock's dependence on the songs update grant noted for #19. | Claude review on PR #267 (2 low). |
| 2026-11-28 | A new song's `next_version_number` is forced to 1 by a `songs` insert trigger (the table-wide insert grant let a member set it); the only-version trigger locks each song before counting, so two direct deletes can't remove its last two versions. | Claude review on PR #272 (2 low). |
| 2026-11-28 | `reorder_tracks` checks membership before taking the project lock, so a non-member can't hold a stranger's project row. | Built in #261 (PR #274). |
| 2026-11-28 | The insert trigger is now definer and takes the project lock itself (members, or no user), so it holds even if #19 narrows who may update a project. | Claude review on PR #274 (low). |
| 2026-11-28 | The version position is set by the existing number-claiming insert trigger (definer, members only, song row locked) instead of a new invoker trigger; Manage versions holds reorder and make-current until Save, which calls `reorder_versions`, then the existing current-version route. | Built in #248: one trigger and one lock instead of two, and no dependence on the member's update rights (the #261 review). |
| 2026-11-28 | Version names: a `before insert` trigger fills a blank name from the file name (same rule as the upload), so inserts that name no version still pass the CHECK; the client page stops selecting `original_filename`. | Built in #131: admin test setups and any insert from an older deploy name no version. |
| 2026-11-28 | The name CHECK refuses a name with whitespace at either end (JavaScript's `trim()` set, Unicode spaces included) instead of limiting `btrim(name)`; the backfill and insert trigger trim with the same set. | Claude review on PR #278 (low): the raw API could store a blank-looking or padded name. |
| 2026-12-03 | The insert trigger that named a version sent without a name is dropped: every insert sends one, and the CHECK refuses one without (a raw-API insert is refused, not named). | #375, ADR 0023 S2: the app already names every version, so the trigger only repeated `trim()` in SQL. |
| 2026-12-03 | Note added: deletes, renames and reorders are Server Actions now (ADR 0022), Next checks the Origin, and `src/lib/same-origin.ts` is gone. Rules unchanged. | Low finding from the Claude review of PR #414, folded into #408. |
| 2026-12-05 | Deletes of a version, track or project the active delivery lists are refused by `before delete` triggers (MX423) until the delivery is withdrawn or replaced. | ADR 0025, built in #103. PR #560 |
| 2026-12-08 | R2 deletes move from the Server Actions to the audio worker, driven by delete rows the database writes on every row delete. | ADR 0027, built in #573: a row delete through the raw API used to leave its objects behind, uncounted. |
| 2026-12-21 | Link to a private proposal page removed from the Context. No decision changed. | #843: public docs carry no private links. |
