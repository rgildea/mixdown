# The database's own logic: triggers and functions

Mixdown keeps many of its rules in Postgres, not in Next.js: who may exist (invite-only), how versions are numbered,
when a track counts as approved, who gets an email. They run as **triggers** and **functions** defined in
`supabase/migrations/`. This page lists every one, shows where the app hands off to the database, and says where each
rule lives, so nobody has to read 25 migrations to find out what happens on an insert.

Why so much is in the database: RLS is the security boundary (ADR 0004), anyone can call the API with the public anon
key (AGENTS.md), and supabase-js has no transactions. A rule that must hold against the raw API, or that writes more
than one row at once, lives in the database. Shapes and messages that only the UI needs live in `src/lib/*-rules.ts`. ADR 0023
(assessment #353) keeps this split and lists which rules could get simpler in place.

**Keep this page current.** A migration that adds, changes or drops a trigger or function also updates this page, its
`comment on function` / `comment on trigger` (as in `20261128070000_document_triggers_functions.sql`), and the lists in
`supabase/tests/database/database_rules.test.sql`. That test fails when the catalog and the lists disagree, or when a
trigger or function has no comment (AGENTS.md).

**Names** follow ADR 0024 (#352, `20261203050000_rename_tracks_versions`): the tables are `tracks` and `versions`,
formerly `songs` and `mix_versions`, and every `song_id` is now `track_id`. Migrations before that one keep the old names;
a pgTAP guard in `database_rules.test.sql` fails if a `song` or `mix` name comes back.

Contents: [Triggers](#triggers) · [Functions the app calls](#functions-the-app-calls) ·
[Helpers](#helpers-private-schema) · [Scheduled job](#scheduled-job) · [Data flows](#data-flows) ·
[Where does this rule live?](#where-does-this-rule-live)

Conventions used by every function below: `set search_path = ''` and fully qualified names (no search_path
hijacking); `security definer` only where the function must read or write past RLS, and then it checks the caller
itself. Error codes the app relies on: `42501` not allowed (also "not found", so ids can't be probed), `22023` bad
input, `23505` lost a race or a taken number, `MX409` a stale version, `MX422` the last version of a track, `MX402` waiting for payment, `MX424` a preview not made yet, `MX413` an extra delivery file over its cap, `MX507` no room left in the studio's storage, `MX508` too many uploads cancelled in the last 2 hours, `MX410` a storage reservation that's gone or doesn't match (ADR 0027).

## Triggers

In the order they fire on each table. "Definer" = `security definer`; "invoker" runs with the caller's rights and RLS.

| Trigger | Table · when | Function | What it changes | Added by |
|---|---|---|---|---|
| `guard_auth_users` | `auth.users` · before insert or update, each row | `private.guard_auth_users()` (definer) | Changes nothing. Refuses (42501) a new non-anonymous user whose email isn't in `private.invites`, an anonymous user becoming permanent or getting an email, and a permanent user moving to an uninvited email. | ADR 0004 (amended), `20261120193748_invite_allowlist` |
| `on_auth_user_created` | `auth.users` · after insert, each row | `private.handle_new_user()` (definer) | A new non-anonymous user gets a workspace, unnamed until the owner sets a studio name (#80), and an `owner` row in `workspace_members`. Anonymous users get nothing. | ADR 0004, `20261120002507_init_schema`; unnamed from #80, `20261201010000_studio_name` |
| `profiles_touch_updated_at` | `profiles` · before update, each row | `private.touch_updated_at()` (invoker) | Sets `updated_at = now()`. | ADR 0011, #70, `20261121202000_profiles` |
| `comments_stamp_author` | `comments` · before insert, each row | `private.stamp_comment_author()` (definer) | Sets `author_is_studio` (is the author a member of the track's workspace?) and, for a studio author with a profile, replaces `author_name` with the profile name. Nobody can write either value themselves. | ADR 0011, #69, `20261121202100_studio_badge` |
| `comments_within_version` | `comments` · before insert, each row (after `comments_stamp_author`) | `private.check_comment_within_version()` (invoker) | Changes nothing. Refuses (23514) a comment whose `at_ms` or `end_ms` (a range's end, #139) is past its version's `duration_ms`, points too; no check when the version has no stored duration. Invoker on purpose: it reads the version through the caller's RLS, so a caller who can't see it passes here and the insert policy refuses them (42501) without learning the version's length. | ADR 0013 range comments, #139, `20261211030000_range_comments` |
| `comments_enqueue_email` | `comments` · after insert, each row | `private.enqueue_comment_email()` (definer) | A client's comment adds one `client_commented` row per studio member to `private.email_outbox`. Studio comments add none. Runs after `comments_stamp_author`, so `author_is_studio` is set. | ADR 0014, #116, `20261124010000_comment_email` |
| `delivery_files_refuse_delivered_delete` | `delivery_files` · before delete, each row | `private.refuse_delivered_delete()` (definer) | Changes nothing. Refuses (MX423) deleting an extra file the active delivery lists; `remove_delivery_file` sets `removed_at` instead, and `take_removed_delivery_files` deletes it once no active delivery lists it. | ADR 0025, #358, `20261206060000_delivery_files` |
| `delivery_files_pend_storage_delete` | `delivery_files` · after delete, each row | `private.pend_deleted_objects()` (definer) | Adds a delete row to `private.storage_pending` for the file's object (only a key under its own project's `files/`), counted against the studio until the audio worker deletes it. | ADR 0027, #573, `20261208030000_storage_cap` |
| `projects_create_studio_notes` | `projects` · after insert, each row | `private.create_project_studio_notes()` (definer) | Inserts the project's empty `project_studio_notes` row (client name), in the same statement. | ADR 0017, #199, `20261126010000_projects` |
| `projects_refuse_delivered_delete` | `projects` · before delete, each row | `private.refuse_delivered_delete()` (definer, shared with the tracks, versions and delivery_files triggers) | Changes nothing. Refuses (MX423, "Withdraw or replace the delivery first") deleting a project with an active delivery. Fires before any cascade, so the order of the project's cascades can't matter. | ADR 0025, #103, `20261205030000_deliveries` |
| `projects_pend_storage_delete` | `projects` · after delete, each row | `private.pend_deleted_objects()` (definer) | Adds a size-0 folder row for `{workspace}/{project}/` (its extra files), so the worker clears the whole folder, and cancels the extra-file uploads in flight there (`release_uploads`). | ADR 0027, #573, `20261208030000_storage_cap` |
| `tracks_append_position` | `tracks` · before insert, each row | `private.append_track_position()` (definer) | Sets `position` to the project's highest + 1, whatever the insert sent. Locks the project row first (for a member, or a caller with no user) so it can't interleave with `reorder_tracks`. | ADR 0017, #199; lock and definer from #261, `20261128050000_reorder_tracks` |
| `tracks_start_version_counter` | `tracks` · before insert, each row | `private.start_version_counter()` (invoker) | Sets `next_version_number = 1`, whatever the insert sent. | ADR 0016, #138, `20261128030000_delete_version` |
| `tracks_refuse_delivered_delete` | `tracks` · before delete, each row | `private.refuse_delivered_delete()` (definer) | Changes nothing. Refuses (MX423) deleting a track the active delivery lists. | ADR 0025, #103, `20261205030000_deliveries` |
| `tracks_pend_storage_delete` | `tracks` · after delete, each row | `private.pend_deleted_objects()` (definer) | Adds a size-0 folder row for `{workspace}/{track}/`, so the worker clears every object a cascade's versions left, and cancels the uploads in flight there (`release_uploads`): Cancel all frees their room at once. | ADR 0027, #573, `20261208030000_storage_cap` |
| `versions_claim_number` | `versions` · before insert, each row | `private.claim_version_number()` (definer) | Refuses a non-member (42501) before anything else; locks the track; refuses any `version_number` but the track's counter (23505); refuses an AIFF playback copy key outside the version's own folder, `{workspace}/{track}/v{n}-{uuid}.play.flac`, or a new AIFF without its `source_sample_format` (23514); bumps `tracks.next_version_number`; sets `position` to the track's highest + 1 (new uploads go on top of the picker). | ADR 0016, #138; position from #248, `20261128060000_reorder_versions`; copy key from ADR 0021, #305, `20261130010000_aiff_playback_copies`; source format from #227, `20261130020000_aiff_source_format` |
| `versions_guard_preview` | `versions` · before insert or update of the three `preview_*` columns, each row | `private.guard_version_preview()` (definer) | Changes nothing. Refuses (42501) a new version that carries any preview column, so only the worker writes one (members hold the insert grant on `versions`). Refuses (23514) a client preview key that isn't the version's own file with `.preview.m4a` for its extension, in its track's folder under its number; refuses (MX409) changing or clearing a preview once saved (writing the same values again passes). Members have no update grant on these columns: only `audio_finish_preview` writes them. | ADR 0025, ADR 0026, #455, `20261206040000_preview_copies` |
| `versions_take_storage` | `versions` · before insert, each row | `private.take_version_storage()` (definer) | Changes nothing. For a signed-in caller (not seeds or admin): the file must be `{workspace}/{track}/v{number}-{uuid}.ext` (23514), and the upload rows `reserve_storage` made for the file and its AIFF copy are taken at exactly the stored sizes (MX410), so a version can't skip the cap. | ADR 0027, #573, `20261208030000_storage_cap` |
| `versions_make_current` | `versions` · after insert, each row | `private.make_new_version_current()` (invoker) | Sets `tracks.current_version_id` to the new version, unless it is saved as a delivery render (`delivers_for_version_id` set at insert): Upload asks first on an approved track (#585), and a render never becomes current. | #90, `20261122190000_current_version`; simplified by #138; renders skipped since #585, `20261208070000_render_never_current` |
| `versions_enqueue_email` | `versions` · after insert, each row | `private.enqueue_version_email()` (definer) | A new version adds one `version_uploaded` row per member of the project's studio to `private.email_outbox`, except the uploader (`created_by`), and one per client grant with an address (`notify_email`) on a live link (`recipient_access_user_id`). None for an archived project. | ADR 0014 point 9, #286, `20261202010000_version_email`; clients from ADR 0014 point 10, #262, `20261202020000_client_version_email` |
| `deliveries_enqueue_email` | `deliveries` · after insert, each row | `private.enqueue_files_released()` (definer) | A release (in `release_delivery`'s transaction) adds one `files_released` row per client grant with an address on a live link to `private.email_outbox`, naming the delivery (`enqueue_files_email`). None for members. | ADR 0014 point 12, #456, `20261208040000_files_ready_email` |
| `versions_enqueue_audio_jobs` | `versions` · after insert, each row | `private.enqueue_audio_jobs()` (definer) | Adds the version's `preview` job to `private.audio_jobs`, in the version's own transaction, so a version never exists without one. | ADR 0026, #455, `20261206040000_preview_copies` |
| `versions_after_delete` | `versions` · after delete, each **statement** (transition table `old_versions`) | `private.after_versions_deleted()` (definer) | Refuses (MX422) deleting a track's last version, unless the track itself is gone (a cascade). If the current version was deleted, makes the highest-numbered remaining version current. | ADR 0016, #138, `20261128030000_delete_version` |
| `versions_refuse_delivered_delete` | `versions` · before delete, each row | `private.refuse_delivered_delete()` (definer) | Changes nothing. Refuses (MX423) deleting a version the active delivery lists. After a withdraw or a newer release the delete goes ahead and the delivery's item keeps the copied name, size and hash with `version_id` set null. | ADR 0025, #103, `20261205030000_deliveries` |
| `versions_pend_storage_delete` | `versions` · after delete, each row | `private.pend_deleted_objects()` (definer) | Adds a delete row per object the version held (file, AIFF copy, client preview; with no saved preview, its key anyway at size 0, since a worker run may have stored it unrecorded; only keys in its own track folder), counted until the worker deletes it. Replaces the R2 deletes the Server Actions made (ADR 0016 amended). | ADR 0027, #573, `20261208030000_storage_cap` |
| `review_actions_file_sha256` | `review_actions` · before insert, each row | `private.review_action_file_sha256()` (invoker) | Copies the version's `versions.sha256` into `file_sha256`, overwriting anything the writer sent. | ADR 0020, #250, `20261127010000_review_file_hash` |
| `review_actions_forget_approval` | `review_actions` · after insert, each row, `when (new.action = 'withdraw')` | `private.forget_project_approval()` (definer) | If the withdrawal leaves the project not fully approved, deletes its `private.project_approval_mail` row, so the next "all approved" sends a new email. | ADR 0014/0020, #171, `20261128000000_review_email` |
| `review_submissions_enqueue_email` | `review_submissions` · after insert, each row, **constraint trigger, deferred to commit** | `private.enqueue_review_email()` (definer) | At commit (after every action of the review is written): if this review left every track approved on its current version for the first time since the last change, one `project_approved` outbox row per member; otherwise one `review_submitted` row per member except the one who recorded it. | ADR 0014/0020, #171, `20261128000000_review_email` |
| `share_links_check_closing_date` | `share_links` · before insert or update, each row | `private.check_link_closing_date()` (invoker) | Refuses (22023) a closing date (`expires_at`) that isn't in the future, checked only when it is set or changed, so revoking or editing a link whose date has passed still works. Clearing is always allowed; no upper limit. The raw API can't use the date as a backdated revoke. | ADR 0028 point 2, #608, `20261210170000_link_closing_date` |
| `share_links_clear_password_set_at` | `share_links` · before insert, each row | `private.clear_password_set_at()` (invoker) | A new link never says it has a password: `password_set_at` is nulled whatever the insert sent (insert is table-wide for members); only `set_link_password` sets it. | ADR 0028 point 8, #428, `20261211020000_link_password` |
| `share_links_clear_version_emails` | `share_links` · after update of `revoked_at`, each row, `when (old.revoked_at is null and new.revoked_at is not null)` | `private.clear_version_emails()` (definer) | Revoking a link clears the new-version email address, its time and its unsubscribe token (`notify_*`) on every grant through it. An expired link keeps them, unsent. | ADR 0014 point 10, #262, `20261202020000_client_version_email` |
| `share_links_mark_first_shared` | `share_links` · after insert, each row | `private.mark_first_shared()` (definer) | Sets `projects.first_shared_at = now()` when it is null: the project's first link, by any path (the raw API included). Never cleared, so revoking every link doesn't make the project a draft again. Definer: members have no update grant on the column. | ADR 0025, #427, `20261206050000_client_access` |
| `share_links_stamp_client_message` | `share_links` · before insert or update, each row | `private.stamp_client_message()` (definer) | Sets `client_message_from` to the caller's profile name when `client_message` changes (null with no message, or a member without a profile); an update that keeps the message keeps its author. Overwrites whatever the caller sent. | #230, `20261201020000_review_link_settings`; #608 adds `expires_at`, `20261210170000_link_closing_date` |

Cascades and foreign keys also do work that looks like a trigger but isn't one: deleting a track or project cascades
to its versions, links, grants, comments and reviews; `tracks.current_version_id` is set to
null when its version goes; `comments → versions` and `review_actions → versions` are NO ACTION, which is
what refuses deleting a version that has comments or reviews (#138).

## Functions the app calls

`public` functions are reachable through the Data API (`supabase.rpc(...)`). Each one revokes `execute` from
`public` and `anon` and grants it back only to the roles listed.

| Function | Who may call · rights | What it does | Called from | Added by |
|---|---|---|---|---|
| `invite_user(email)` | `service_role` only · definer | Adds the email to `private.invites`. The invite script then creates the account in the same step, so no invited email is ever unclaimed. | `scripts/invite.mjs` | ADR 0004, `20261120193748_invite_allowlist` |
| `redeem_share_link(link_token, link_password)` | `authenticated` (incl. anonymous) · definer | The only way a client grant is created. Returns `{project_id}` or `{refused}`, null for an unknown, revoked or closed link. A studio member gets `{project_id}` and no grant, never asked for a password. A read-only call (PostgREST `GET /rpc`) is refused first (25006), so it can't skip the guess count or tell a right password from a wrong one. A link with a password (#428) needs it, unless the caller's grant on this link already holds the current one: an empty one is `{refused: password}` with nothing logged; then, under an advisory lock per link, 10 wrong guesses in the last 15 minutes refuse every try with `{refused: wait, retry_after}` before any hashing; then `crypt()`: a wrong one logs a row in `private.share_link_guesses` (committed, since it returns rather than raises). A right one, or a link without a password, inserts or moves the caller's `project_access` row with `password_ok_at` = the link's `password_set_at`. Moving a grant to another link clears its new-version email (#262). The one-argument version is dropped. | `app/s/[token]/actions.ts` | ADR 0005, `20261120212234_share_links`; per project since #20, `20261126030000_project_links`; clears the address from #262; password and status, ADR 0028 points 11 and 12, #428, `20261211020000_link_password` |
| `edit_comment(comment_id, new_body)` | `authenticated` · definer | The author (while they may comment on the track: `can_comment_on_track`, #230) changes the body; sets `edited_at`. Same text is a no-op. | `app/comment-actions.ts` (`changeComment`) | ADR 0013, #121, `20261123230000_comment_changes` |
| `delete_comment(comment_id)` | `authenticated` · definer | The author (while they may comment: `can_comment_on_track`, #230) or a studio member hard-deletes a comment. Its pending email goes with it (FK cascade). | `app/comment-actions.ts` (`deleteComment`) | ADR 0013, #122 |
| `resolve_comment(comment_id)` | `authenticated` · definer | The author (while they may comment, #230) or a studio member sets `resolved_at/by/by_name`; keeps the first resolver. | `app/comment-actions.ts` (`changeComment`) | ADR 0013, #115 |
| `reopen_comment(comment_id)` | `authenticated` · definer | The author (while they may comment, #230) or a studio member clears the resolution. | `app/comment-actions.ts` (`changeComment`) | ADR 0013, #115 |
| `submit_review(p_project_id, p_verdicts, p_note, p_display_name)` | `authenticated` · definer | A guest with a live grant whose link has comments and reviews on (`can_review_project`, #639; never a studio member) submits verdicts. Checks who may call and the reviewer's name, then `write_review` validates the verdicts, locks the named tracks in id order, refuses a stale version (MX409), refuses a Request changes without the caller's own comment on that version (the overall note never counts, #637, #639; 22023, detail = the track ids; checked at submit only, #292), skips approvals the caller already holds, and writes one `review_submissions` row and its `review_actions`. | `app/review-actions.ts` (`submitReview`) | ADR 0020, #93, #292; `20261203020000_one_review_writer` (#373); note no longer a reason, `20261210020000_change_request_needs_comment` (#637); one switch, `20261213010000_one_switch_comments_reviews` (#639) |
| `record_review_for_client(p_project_id, p_verdicts, p_note, p_client_name, p_arrived_via)` | `authenticated` · definer | The same as `submit_review`, for a studio member recording what a client said elsewhere: checks membership, the client's name and how it arrived, then the same `write_review`; rows carry `recorded_by` and `arrived_via`. A Request changes needs the recording member's own comment on that version; the client's note doesn't count (#637). | `app/review-actions.ts` (`recordReview`) | ADR 0020, #178, #292; `20261203020000_one_review_writer` (#373) |
| `withdraw_approval(p_action_id)` | `authenticated` · definer | The guest who approved (with a live grant whose link has comments and reviews on: `can_review_project`, #639) or a studio member appends a `withdraw` row for a live approval. | `app/review-actions.ts` (`withdrawApproval`) | ADR 0020, #93; `20261203030000_drop_approval_cache` (#374); `20261213010000_one_switch_comments_reviews` (#639) |
| `project_studio_name(p_project_id)` | `authenticated` · definer, stable | The project's studio name (`workspaces.name`) for a member of its studio or a guest with a live grant; null for anyone else, or when the studio has no name. Nothing else from the workspace. | `lib/workspace.ts` (review page and its tab title) | ADR 0004 amended, #80, `20261201010000_studio_name` |
| `review_link_settings(p_project_id)` | `authenticated` · definer, stable | The review link's message, who wrote it, the Comments switch and the closing date ("Open until", #608): the caller's own live grant's link, or the active link for a studio member. No row for anyone else. Never the token. | `app/review/[projectId]/page.tsx`, `app/comment-actions.ts` (`postComment`) | #230, `20261201020000_review_link_settings` |
| `set_link_password(p_link_id, p_password)` | `authenticated` · definer | A studio member sets, changes or clears (null or empty) the password of their project's link that isn't revoked (42501 for anyone else, 22023 revoked). 6 to 64 characters, at most 72 bytes, no whitespace at either end, case-sensitive (22023). Stores a bcrypt hash (`extensions.crypt`, cost 10) in `private.share_link_passwords` (no grants) and a new `share_links.password_set_at` (`clock_timestamp()`), so every client already in types it again; returns it, null when cleared. | `share-actions.ts` (`setLinkPassword`) | ADR 0028 points 8 and 9, #428, `20261211020000_link_password` |
| `share_link_state(link_token)` | `anon`, `authenticated` · definer, stable | The link's state for its landing page before redeeming: `live`, `password` (open, with a password, #428) or `closed` (its date has passed), with the date; no row for an unknown or revoked token (alike). Nothing else about the link. The landing shows Listen, "This link closed on {date}" or "no longer active", with a password field for `password`. | `app/s/[token]/page.tsx` | ADR 0028 point 4, #608 (was `share_link_active`, ADR 0004 amended, #380), `20261210170000_link_closing_date` |
| `my_link_state(p_project_id)` | `authenticated` · definer, stable | For the review page when the caller can't see the project: the token of the caller's own grant's link on it when that link isn't revoked but the grant isn't live (`grant_is_live`: closed, or a password they haven't typed, #428), so the page redirects to `/s/{token}` and its closed page or password field. Null for a revoked link, a live one, or anyone without a grant (the page stays a 404). | `app/review/[projectId]/page.tsx` | ADR 0028 point 4, #608, `20261210170000_link_closing_date` |
| `share_link_studio_name(link_token)` | `anon`, `authenticated` · definer, stable | The studio name behind an active link, for its landing page before redeeming; never the project. Null for an unknown, revoked or expired link, or an unnamed studio. | `app/s/[token]/page.tsx` | ADR 0004 amended, #80, `20261201010000_studio_name` |
| `share_link_granted_project(link_token)` | `authenticated` · definer, stable | The project behind a share link, only when the caller's own session already holds a live grant on it (`has_project_grant`); null for anyone else, and not callable by anon. The landing then reads the project's title and delivery through RLS, so a returning client sees "Your files for … are ready" while a cookie-less visitor or link preview keeps the generic landing. | `app/s/[token]/page.tsx` | #583 (flow review #541), `20261208010000_client_released_files` |
| `project_review_status(p_project_id)` | `authenticated` · definer, stable | One row per track the caller can access: current and approved version numbers, who approved, who requested changes (name and recorder; no note since #292: comments say what), the caller's own approval, (members only) every live approval, and `withdrawn` (the latest withdrawn approval of the current version: name, approved and withdrawn times, #235), and `my_verdict` / `my_verdict_at` (the caller's own latest verdict on the current version, a live approval or a change request, never one recorded for them, and when: the client's folded review line once files are released, #583). Display names only, never user ids. | `lib/reviews.ts` | ADR 0020, #93; recorder columns from #178; no note from #292; `withdrawn` from #235, `20261201030000_approval_record`; newest approved version computed, not cached, since #374; `my_verdict` from #583, `20261208010000_client_released_files` |
| `project_approval_record(p_project_id)` | `authenticated` · definer, stable | The approval record (#235): every approval and change request on the tracks the caller can access (member, or guest with a live grant), oldest first, with version number, name, recorder (`recorder_label`), the review's overall note (every note for members; a guest sees only their own, since it was written to the studio), the file's SHA-256, and the review it came in (`submission_id`, #466: the page shows each review and its note once). A withdrawal isn't a row of its own: it's folded into the approval it withdrew (when, and by whom: the reviewer's name, or the member as `recorder_label` names them). Display names only, never user ids. | `lib/reviews.ts` (`/projects/[id]/record`, `/review/[projectId]/record`) | #235, `20261201030000_approval_record`; #466, `20261204040000_record_submission_id` |
| `set_version_email(p_project_id, p_email)` | `authenticated` · definer | A client sets, changes or clears their own new-version email address on their grant. Clearing (null or empty) always works and clears the caller's address on every grant of the project with it (their other devices, case-insensitive, #389); another address is never touched. Setting needs a live grant (42501) and a valid address (22023), and refuses (MX429) when other grants on the project already hold 5 different addresses (case-insensitive; the same address again takes no new place; advisory lock per project). Each set writes a new unsubscribe token and `notify_since`, so older emails' links stop working. Returns the address. | `app/review-actions.ts` (`setVersionEmail`) | ADR 0014 point 10, #262, `20261202020000_client_version_email`, #389 `20261202030000_turn_off_every_device` |
| `version_email_status(p_project_id)` | `authenticated` · definer, stable | The caller's own address and whether the project is at its cap. No row without a live grant (studio members get none). | `app/review/[projectId]/page.tsx` | #262 |
| `remove_version_email(p_project_id, p_user_id)` | `authenticated` · definer | A studio member clears one client's address on the project, on every grant that has it. False for anyone else, or no such grant. | `app/projects/[id]/share-actions.ts` | #262 |
| `unsubscribe_version_email(p_token)` | `anon`, `authenticated` · definer | Clears the address whose unsubscribe token this is, on every grant of that project with it. True if it cleared one. No session needed: the mail app's one-click POST has none. | `api/unsubscribe/[token]`, `app/unsubscribe/[token]/actions.ts` | ADR 0014 point 10, #262 |
| `version_email_by_token(p_token)` | `anon`, `authenticated` · definer, stable | The project title and address an unsubscribe token belongs to, for the page that asks before unsubscribing. No row for an unknown or used token. | `app/unsubscribe/[token]/page.tsx` | #262 |
| `delete_version(version_id)` | `authenticated` · **invoker** | Locks the track (needs the tracks update right, so non-members find nothing: 42501), deletes the version (through the delete policy and the after-delete trigger; its preview job cascades) and returns `{workspace_id, track_id, object_key, playback_object_key, preview_object_key}` for the action's message. Its objects are deleted by the audio worker from the delete rows `versions_pend_storage_delete` writes (#573; before, the action deleted them from R2). Its preview job goes with it (`on delete cascade`). | `app/version-actions.ts` (`deleteVersion`) | ADR 0016, #138, `20261128030000_delete_version`; copy key from #305, `20261130010000_aiff_playback_copies`; preview key from #455, `20261206040000_preview_copies` |
| `reorder_tracks(project_id, track_ids)` | `authenticated` · definer | A member sends the project's full track order. Checks membership before locking the project; refuses a list that isn't exactly the project's tracks (22023); writes `tracks.position` 1…n. | `app/project-actions.ts` (`reorderTracks`) | ADR 0016, #261, `20261128050000_reorder_tracks` |
| `reorder_versions(track_id, version_ids)` | `authenticated` · definer | The same for a track's versions, top first: writes `versions.position`. | `saveVersions` (`app/version-actions.ts`) | ADR 0016, #248, `20261128060000_reorder_versions` |
| `release_delivery(p_project_id, p_payment, p_versions)` | `authenticated` · definer | A member releases the project's files: `p_payment` `free` or `required` (no default, 22023 without), `p_versions` exactly the project's tracks that have a version, each once with one of its own versions (22023 otherwise: "The tracks changed"). Locks the project row (as `set_client_access` does), refuses Require payment on an `open` project (MX402, #427), marks the active delivery `replaced_by` the new one, inserts the delivery (paid already when it requires payment and the one it replaces was paid, #94) and one `delivery_items` row per track (numbered 1, 2… in track order: `tracks.position` can tie), copying the delivered file's name, size and SHA-256 and the newest approved version's number, file name and SHA-256, then one `file` item per extra file in the list (not removed), numbered after the tracks (#358). Returns the delivery id. | `app/delivery-actions.ts` (`releaseDelivery`) | ADR 0025, #103, `20261205030000_deliveries`, #427 `20261206050000_client_access`, #358 `20261206060000_delivery_files`, #94 `20261207010000_mark_delivery_paid` |
| `withdraw_delivery(p_delivery_id)` | `authenticated` · definer | A member withdraws the project's active delivery (`withdrawn_at/by`); a withdrawn or replaced one is refused (22023). Never undone. | `app/delivery-actions.ts` (`withdrawDelivery`) | ADR 0025, #103 |
| `mark_delivery_paid(p_delivery_id, p_paid)` | `authenticated` · definer | A member marks the active Require payment delivery paid (`paid_at`, `paid_marked_by`), which unlocks the client's downloads, or unpaid, which locks them again; each change writes a `delivery_payments` row (who, when, paid or not). Marking paid also emails the clients who asked (`enqueue_files_email`, #456); unmarking emails nobody. 42501 for anyone else, MX410 for a withdrawn or replaced delivery, 22023 for a free one, MX402 for unpaid while the project is `open` (Require payment never pairs with downloads before release); marking it as it already is changes nothing. | `app/delivery-actions.ts` (`markDeliveryPaid`) | ADR 0025, #94, `20261207010000_mark_delivery_paid`; email from #456, `20261208040000_files_ready_email` |
| `mark_delivery_render(p_version_id, p_for_version_id)` | `authenticated` · definer | A member marks a version as the delivery render of another version of the same track (`versions.delivers_for_version_id`; null clears it; 22023 for another track's version or itself). If the marked version was current, the version it stands for becomes current again: a render isn't what clients review. | API only since #585 (Upload marks a render at insert, `finishUpload`) | ADR 0025, #103 |
| `add_delivery_file(p_project_id, p_object_key, p_file_name, p_size, p_sha256)` | `authenticated` · definer | A member adds an uploaded extra file after the server checked the stored object (size, type, storage's SHA-256). The key must be under the project's `{workspace_id}/{project_id}/files/` with a uuid (22023). Locks the project row; refuses a file over 2 GB or a list (files not removed) over 20 GB (MX413), then takes the key's storage reservation at exactly `p_size` (MX410, #573). A file of the same name is replaced: deleted, or set `removed_at` while the active delivery lists it. A retried finish with the same key returns the same id. Returns the new id and the replaced object's key (its delete row is written by the trigger). The size must match the reservation, so a member calling it directly can't count less than they signed for. | `app/delivery-file-actions.ts` (`finishDeliveryFile`) | ADR 0025, #358, `20261206060000_delivery_files` |
| `reserve_storage(p_items)` | `authenticated` · definer | Before the server signs any PUT: `p_items` is `[{key, size}]` in one of the caller's workspaces (42501). Locks the workspace, then refuses MX507 if the sum (`storage_used`) plus these sizes passes `storage_limit_bytes`, (detail = bytes left, hint = the limit), or MX508 if that plus uploads cancelled in the last 2 hours (`released_bytes`) passes twice the limit; MX410 for a key that's already stored, being deleted or due to the worker; 22023 for a bad item. Writes or grows (never shrinks) an upload row per key, due for its abandoned check 2 hours after the last call. | `lib/storage.ts` (`reserveStorage`): `createUploadUrl`, `resignUpload`, `createDeliveryFileUpload` | ADR 0027, #573, `20261208030000_storage_cap` |
| `remove_delivery_file(p_file_id)` | `authenticated` · definer | A member removes an extra file from the list: deleted, returning its key for the server to delete from storage; or, while the active delivery lists it, set `removed_at` (left out of the next release, still downloadable in the current one), returning null. RG, 2026-12-06. | `app/delivery-file-actions.ts` (`removeDeliveryFile`) | ADR 0025, #358 |
| `take_removed_delivery_files(p_project_id)` | `authenticated` · definer | Deletes the project's removed extra files that no active delivery lists any more and returns their keys; the server deletes the objects. Called after a release, a withdraw, an add and a remove (so a failed cleanup is retried). Members only. | `lib/delivery-files.ts` (`sweepRemovedFiles`, from `delivery-actions.ts` and `delivery-file-actions.ts`) | ADR 0025, #358 |
| `client_delivery(p_project_id)` | `authenticated` · definer, stable | The review page's Files card. For a studio member or a guest with a live grant, the project's newest delivery (the active one, else the last withdrawn): one row per item (position, kind, track title or an extra file's name (#358), file name, size, whether it is the approved file, so its SHA-256 is on the approval record, and a track item's delivered `version_id`, so the player hides its own Download on those, #583) with `state` `released` (Free download, or paid, #94) or `locked` (Require payment unpaid), or one row with no item when `withdrawn`. No rows before the first release or for anyone else. Never an object key. | `app/review/[projectId]/page.tsx`, `app/s/[token]/page.tsx` | ADR 0025, #359, `20261205060000_client_delivery`; `version_id` from #583, `20261208020000_client_delivery_versions` |
| `cancel_upload(p_keys)` | `authenticated` · definer | The engineer cancelled an upload: for keys in one of the caller's workspaces (else 22023), each live upload row stops counting at once and becomes a size-0 delete row due 2 hours later, after every PUT URL has expired, so the worker deletes what landed. A finish or re-sign of those keys is then refused (MX410). | `cancelUpload` in `upload-actions.ts`, from the upload's Cancel (`version-upload.tsx`, `delivery-file-upload.ts`) | ADR 0027, #573, `20261208030000_storage_cap`; RG 2026-12-08 |
| `workspace_storage(p_workspace_id)` | `authenticated` · definer, stable | For a member (else 42501): `used_bytes` (the sum the cap checks), `limit_bytes`, `pending_delete_bytes` (deletes due within the hour, cleared in minutes) and `held_bytes` (the rest of the ledger: uploads in progress or left unfinished, until the worker's 2-hour check). | `lib/storage.ts` (`workspaceStorage`, `earlyStorageRefusal`): `checkStorageRoom` before hashing | ADR 0027, #573, `20261208030000_storage_cap` |
| `download_delivery_item(p_item_id, p_zip_id)` | `authenticated` · definer | One delivered file: 42501 unless the caller is a member or holds a live grant; MX410 unless its delivery is the active one (withdrawn or replaced); MX402 for a guest while Require payment is unpaid (not yet marked paid, #94; a member's own files never lock). Then logs a `delivery_downloads` row with the caller's name (profile name, or the name a guest typed) and, for a file of a Download all zip, the zip's id (`p_zip_id`, made by the browser, #384), at most one per user, file and zip per minute and 3 per user and file per minute whatever the zip id (under an advisory lock per user and file, so calls sent at once can't all pass), and returns the object key (the version's original, or the extra file's, #358) and the released file name for the route to sign as an attachment. | `api/deliveries/items/[itemId]/download`, `api/versions/[versionId]/download` | ADR 0025, #359, #384, `20261208060000_download_zip_id` |
| `delivery_item_for_version(p_version_id)` | `authenticated` · definer, stable | The active delivery's item listing this version, for a member or live grantee, else null: the player's Download (#92's route) then goes through `download_delivery_item`, so the lock and the log hold there too. | `api/versions/[versionId]/download` | ADR 0025, #359 |
| `set_client_access(p_project_id, p_payment_required, p_access)` | `authenticated` · definer | A member writes "Get paid before files go out?" (`payment_required`) and what clients get before release (`client_access`: `listen`, `open`, `preview`) together, so the `projects_payment_not_open` check (23514) never sees half a change. Locks the project row. Refuses `open` while the active delivery is Require payment and not marked paid (MX402, #94), and `preview` while any track's current version (the one it names, else its highest-numbered) has no preview yet (MX424), so Preview never falls back to the original. Members have no update grant on these columns. | `app/projects/[id]/share-actions.ts` (`saveClientAccess`, `createShareLink`) | ADR 0025, #427, `20261206050000_client_access` |
| `version_audio(p_version_ids)` | `authenticated` · definer, stable | For each of these versions a member or live grantee can reach: `source` from `client_audio` (`original`, `preview`, `none`) and the `object_key` to sign for it (an AIFF's FLAC copy for `original`, the `.preview.m4a` for `preview`, null for `none`); `download_key`, the original for #92's Download of a version no active delivery lists (members, and clients on `open`, else null); and `can_download`, whether the player offers Download (a delivered version: free or paid, or a member). Nothing for anyone else. The routes and pages sign only these keys. | `review/[projectId]/page.tsx`, `api/versions/[versionId]/playback`, `api/versions/[versionId]/download` | ADR 0025, #427, `20261206050000_client_access` |
| `email_claim_batch(p_key, p_limit)` | `anon`, `authenticated` · definer; does nothing without the Vault `email_worker_key` | One claim at a time (advisory lock): drops rows whose recipient left the studio, then hands out due emails as JSON groups (comments: one per recipient and track after a 10-minute window and gap; reviews: one per row, at once; new versions: one per recipient and project once no version has arrived for 10 minutes, or an hour after the first, with a 10-minute gap, after dropping rows of an archived project or of a version a newer upload of the same track replaced; clients (#262) the same way per grant, after dropping rows whose grant lost its address or live link, with the address read at send time, one email per address and project (a grant's rows for versions that another grant's sent email to the same address already listed are dropped; while that email is in flight the gap holds them), at most 20 client emails a day in total, and only a SHA-256 of the lower-case address in `email_sends`; a group goes whole, waiting for the next claim if the rows left in this one can't hold it), within 20 a day per recipient and 50 a day in total, each with a 5-minute lease. Files emails (#456): one per address and project once its oldest row is 10 minutes old, after dropping rows whose delivery is no longer active (withdrawn or replaced) or whose project was archived (#593); it describes the active delivery as it is at send time (ready to download when free or marked paid, else ready once paid) and is dropped whole when a sent email to that address already covered that delivery in that state (`email_sends.delivery_id`, `paid`); `updated` when an earlier delivery's files email went to that address. Version and files emails share the 10-minute gap per address and project and the client sub-budget. A delivery render (`delivers_for_version_id`) drops a client's version row for it and replaces no earlier version's row. Every group carries its `project_id` (a comment group's read from its track, so the email can link to the track on its project page, #417). | `lib/email.ts` (drain route) | ADR 0014, #116; review kinds from #171, `20261128000000_review_email`; versions from #286, `20261202010000_version_email`; clients from #262, `20261202020000_client_version_email`; comment groups' project from #352, `20261203060000_comment_email_project`; files and renders from #456, `20261208040000_files_ready_email`; archived files rows from #593, `20261208050000_files_email_archived`; each comment's `end_ms` from #139, `20261211030000_range_comments` |
| `email_mark_sent(p_key, p_claim_id, p_ids)` | as above | Marks the claim's rows sent. | `lib/email.ts` | ADR 0014, #116 |
| `email_mark_failed(p_key, p_claim_id, p_ids, p_send_id, p_error)` | as above | Frees the rows for a retry after 2^attempts minutes and un-counts the send. | `lib/email.ts` | ADR 0014, #116 |
| `email_release(p_key, p_claim_id, p_ids, p_send_id)` | as above | Gives a claimed group back unsent and uncounted (deadline reached, or nothing left to say). | `lib/email.ts` | ADR 0014, #116 |
| `audio_claim_job(p_key)` | `anon`, `authenticated` · definer; does nothing without the Vault `audio_worker_key` | One claim at a time (advisory lock), and none while two leases are live, so at most two encodes run at once: the oldest due job (not done, under 5 attempts, its retry time passed, no live lease; an expired lease counts as a failed attempt) gets a 15-minute lease and comes back as `{job_id, claim_id, kind, version_id, object_key, mime_type, preview_key, attempt}`, the preview key built here beside the original and `attempt` this one's number (the worker gives a time limit or full disk one retry). Null when nothing is due. | `lib/audio-worker.ts` | ADR 0026, #455, `20261206040000_preview_copies` |
| `audio_finish_preview(p_key, p_claim_id, p_job_id, p_size, p_sha256, p_input_bytes)` | as above | The only writer of a version's preview columns: with the claim still live, saves the preview (set once) and marks the job done with its time and input size, answering `saved`; `lost` if the claim isn't live (the stored object stays for the next run), `gone` if the job no longer exists because its version was deleted (the worker then deletes the object it stored). | `lib/audio-worker.ts` | ADR 0026, #455, `20261206040000_preview_copies` |
| `audio_fail_job(p_key, p_claim_id, p_job_id, p_error, p_final, p_too_long)` | as above | Ends the claim with its error; the job is due again after 2, 4, 8, 16 minutes and gives up after 5 attempts. `p_final` gives up at once (the worker sets it for ffmpeg's time limit or a full disk on the second attempt); `p_too_long` too, and marks the job `too_long` (the version is over the 3-hour preview limit: no retry). | `lib/audio-worker.ts` | ADR 0026, #455, `20261206040000_preview_copies` |
| `audio_claim_storage(p_key, p_limit)` | as above | Leases up to `p_limit` due ledger rows for 5 minutes (a claim id per run) and returns key, reason and size. | `lib/audio-worker.ts` (`runStorage`) | ADR 0027, #573, `20261208030000_storage_cap` |
| `audio_storage_gone(p_key, p_object_key, p_claim_id)` | as above | After the worker deleted a claimed key (a folder: every object under it): a delete row goes; an upload row nobody finished becomes a size-0 delete row (it stops counting) due 24 hours later, in case a slow PUT lands after the delete. | `lib/audio-worker.ts` | ADR 0027, #573, `20261208030000_storage_cap` |
| `version_preview_states(p_version_ids)` | `authenticated` · definer | For the caller's own versions among these that have no preview: `making` (a job due or running), `retrying` (waiting out its backoff), `gave_up`, or `too_long` (over 3 hours: never gets one). The page refreshes itself every 5 s while one is `making` and every 60 s while one is `retrying`; it stops 20 minutes after it starts or its pace last changes. | `app/projects/[id]/page.tsx` | ADR 0026, #455, `20261206040000_preview_copies` |
| `retry_preview(p_version_id)` | `authenticated` · definer | A member starts a version's preview again: a job that gave up gets its attempts back and is due now (a version without a job gets one). Refuses (42501) anyone else; does nothing for a version with a preview, a job still trying, or a `too_long` job. Try again then pokes the worker route. | `app/version-actions.ts` (`retryPreview`) | ADR 0026, #455, `20261206040000_preview_copies` |

Plain table writes the app makes (no function), each governed by RLS, column grants and the triggers above: create a
project and its first track (`app/projects/actions.ts`), insert a version (`finishUpload`), post a comment
(`postComment` in `app/comment-actions.ts`), set the current version and rename a
version (`makeCurrent` and `saveVersions` in `app/version-actions.ts`; the `name` column only, #131), rename a track or project, archive
a project, create or revoke a share link, delete a track or project, save a profile, name the studio (`workspaces.name`
only, the owner only, #80).

## Helpers (private schema)

`private` isn't exposed through the Data API, so clients can't call these directly; policies and the functions above
do. Policy helpers are definer so they can read across RLS without recursion.

| Function | Used by | What it answers or does | Added by |
|---|---|---|---|
| `is_member(ws)` | almost every policy | Is the caller a member of workspace `ws`? | ADR 0004, `init_schema` |
| `is_invited(addr)` | `guard_auth_users` | Is this email in `private.invites`? | ADR 0004, `invite_allowlist` |
| `is_track_member(tid)` | comment functions, policies | Is the caller a member of the track's workspace? | ADR 0005, `share_links` |
| `can_access_track(tid)` | `versions` policy, `comments` read policy, `project_review_status`, `project_approval_record` | Member of the track's workspace, or a live grant on its project. | ADR 0005; per project since #20 |
| `can_comment_on_track(tid)` | `comments` insert policy, `edit_comment`, `may_moderate_comment` | Member of the track's workspace, or a grant on its project whose link is live and has `share_links.clients_can_comment` on (#230: comments off leaves a client's earlier comments read only). | #230, `review_link_settings` |
| `can_review_project(pid)` | `submit_review`, `withdraw_approval` (guests) | The caller holds a live grant on the project whose link has `share_links.clients_can_comment` on: the one switch covers reviews too (#639). | #639, `20261213010000_one_switch_comments_reviews` |
| `is_project_member(pid)` | `share_links`, `project_access`, `review_submissions` policies; review functions | Is the caller a member of the project's workspace? | ADR 0017, #20, `project_links` |
| `has_project_grant(pid)` | `tracks`, `projects` policies; review functions; `share_link_granted_project` | Does the caller hold a grant on the project that is live (`grant_is_live`)? | ADR 0017, #20 |
| `grant_is_live(a, l)` | `has_project_grant`, `can_comment_on_track`, `review_link_settings`, `my_link_state`, `set_version_email`, `version_email_status`, both email queues, `email_claim_batch` | The one definition of a live client grant: its own link, not revoked, not past its closing date, and no password or `password_ok_at` equal to the link's `password_set_at` (#428: a new or changed password locks every client out until they type it). Every check of a client's grant asks it (ADR 0028 point 10). Not callable by users. | ADR 0028, #428, `20261211010000_grant_is_live`; password, `20261211020000_link_password` |
| `delivery_file_listed(p_file_id)` | `add_delivery_file`, `remove_delivery_file`, `take_removed_delivery_files` | Does the active delivery of the file's project list this extra file? | ADR 0025, #358 |
| `is_engineer()` | `profiles` policies | Is the caller a real (non-anonymous) account, read from `auth.users`, not the token? | ADR 0011, #70, `profiles` |
| `client_audio(p_version_id)` | `version_audio` | Which file the caller may hear: `original` for members always, and for clients on `listen` and `open` projects or for a version in the active free or paid delivery (released files stream lossless even on a Preview project, #94); `preview` for clients on a `preview` project once the version has one; `none` without access or without a preview, never the original. Not callable by users. | ADR 0025, #427 |
| `may_moderate_comment(c_track_id, c_author)` | `delete_comment`, `resolve_comment`, `reopen_comment` | The comment's author while they may comment (`can_comment_on_track`), or a studio member. Never null. | ADR 0013, `comment_changes` |
| `trim_ws(t)` | check constraints, review functions | Trims every kind of whitespace (newlines, tabs), not only spaces. | ADR 0020, #93, `reviews` |
| `write_review(p_project_id, p_verdicts, p_note, p_name, p_actor, p_recorder, p_arrived_via)` | `submit_review`, `record_review_for_client` | The steps both review paths share, after each has checked who may call and the name: verdict checks, track locks in id order, stale version (MX409), Request changes needs `p_actor`'s own comment on that version (never the note, #637, #639), skip approvals already held, write the submission and its actions. `p_recorder` null = the client submits; set = that member records it (wording of two messages and the duplicate rule differ). | ADR 0023 S1, #373; #637 (`20261210020000_change_request_needs_comment`); #639 (`20261213010000_one_switch_comments_reviews`) |
| `recorder_label(p_recorded_by, p_member)` | `project_review_status`, `project_approval_record`, `email_review_payload` | Who recorded an action, as the caller may see it: the member's name for members, "the studio" for guests, null when the client acted. | ADR 0020, #178, `record_review` |
| `project_approved_versions(p_project_id)` | `enqueue_review_email`, `forget_project_approval` | The current version ids when every track with a version has a live approval, else null. | #171, `review_email` |
| `email_review_payload(p_submission_id, p_all)` | `email_claim_batch` | The review as the email renders it: verdicts (each with its track id and the reviewed version's open comment count, #292), and for "all approved" every track's approver. | #171, #292; `review_email`, `comments_carry_feedback` |
| `email_version_payload(p_ids)` | `email_claim_batch` | The versions a version email is about: the newest per track, in project order (numbered as on the project page), with the uploader's display name. | ADR 0014 point 9, #286, `version_email` |
| `email_files_payload(p_delivery_id, p_paid, p_updated)` | `email_claim_batch` | The delivery a files email is about: its items in release order (track title and delivered file name, then extra files), total size, ready or ready once paid, and whether it's an update. | ADR 0014 point 12, #456, `files_ready_email` |
| `enqueue_files_email(p_delivery_id, p_project_id)` | `enqueue_files_released`, `mark_delivery_paid` | One `files_released` outbox row per client grant with an address on a live link. | ADR 0014 point 12, #456, `files_ready_email` |
| `email_key_ok(p_key)` | every `email_*` worker function | Does the key match the Vault secret `email_worker_key`? | ADR 0014, #116, `comment_email` |
| `email_drain_tick()` | pg_cron | See [Scheduled job](#scheduled-job). | ADR 0014, #116 |
| `audio_key_ok(p_key)` | every `audio_*` worker function | Does the key match the Vault secret `audio_worker_key`? (Not the email worker's key.) | ADR 0026, #455, `20261206040000_preview_copies` |
| `audio_max_attempts()` | `audio_claim_job`, `version_preview_states`, `retry_preview`, `audio_work_tick` | 5: a job gives up after this many attempts. | ADR 0026, #455 |
| `preview_key_for(p_object_key)` | `guard_version_preview`, `audio_claim_job`, `audio_finish_preview` | The client preview's key: the original's with `.preview.m4a` for its extension (the app's `previewKeyFor`). | ADR 0026, #455 |
| `key_workspace(p_key)` | `reserve_storage`, `pend_delete`, `pend_deleted_objects` | The workspace id at the start of an object key, or null: a delete row's workspace comes from the key, since a cascade's parent row is gone. | ADR 0027, #573, `20261208030000_storage_cap` |
| `storage_used(p_workspace_id)` | `reserve_storage`, `workspace_storage` | Bytes the studio stores: every version's original, AIFF copy and preview, every extra delivery file (removed or not) and its ledger rows. Summed when asked, no counter. | ADR 0027, #573, `20261208030000_storage_cap` |
| `take_reservation(p_key, p_size)` | `take_version_storage`, `add_delivery_file` | Takes a key's live upload row (not due, not leased) at exactly that size, else MX410. | ADR 0027, #573, `20261208030000_storage_cap` |
| `release_uploads(p_prefix)` | `cancel_upload`, `pend_deleted_objects` (track and project deletes) | Turns the live upload rows under a key or folder into size-0 delete rows due 2 hours later, keeping their reserved size in `released_bytes` (the bound on cancel-then-PUT). | ADR 0027, #573, `20261208030000_storage_cap`; RG 2026-12-08 |
| `pend_delete(p_key, p_size)` | `pend_deleted_objects` | Writes a delete row due now for a key, or turns its upload row into one. | ADR 0027, #573, `20261208030000_storage_cap` |
| `audio_work_tick()` | pg_cron | See [Scheduled job](#scheduled-job). | ADR 0026, #455; storage rows ADR 0027, #573 |
| Trigger functions | the triggers above | See [Triggers](#triggers). | |

## Scheduled job

| Job | Schedule | What it does | Added by |
|---|---|---|---|
| `email-drain` (pg_cron) | every minute | Runs `private.email_drain_tick()`: if Vault holds `email_drain_url` and `email_worker_key` (production only), POSTs to `/api/email/drain` through pg_net with the key in a header. Local stacks and preview branches have no URL, so nothing goes out. | ADR 0014, #116, `20261124010000_comment_email` |
| `audio-work` (pg_cron) | every minute | Runs `private.audio_work_tick()`: if a job or a storage ledger row is due (#573) and Vault holds `audio_work_url` and `audio_worker_key` (production only), POSTs to `/api/audio/work` through pg_net with the key in a header. Uploads and Try again poke the route themselves (`pokeAudioWorker` in `after()`); this picks up retries and jobs whose run died. Off production only a job's first attempt starts by itself, and deletes run when the action that made them pokes the route. | ADR 0026, #455, `20261206040000_preview_copies`; ADR 0027, #573, `20261208030000_storage_cap` |

## Data flows

Where app code hands off to the database. Solid arrows are calls; notes on the database side are triggers.

### Uploading a version

```mermaid
sequenceDiagram
    autonumber
    participant B as Browser (engineer)
    participant A as Next.js (upload-actions.ts)
    participant DB as Postgres (RLS + triggers)
    participant R2 as R2 / RustFS
    B->>B: checkUpload, content matches extension (audio-content.ts), hash SHA-256, measure peaks and loudness
    Note over B: AIFF only (ADR 0021): a Worker makes the FLAC copy, checks its PCM MD5 twice, hashes it
    B->>A: createUploadUrl(trackId, filename, size, sha256 [, copy size + sha256])
    A->>DB: select track (RLS) and next_version_number
    A->>A: key = {workspace}/{track}/v{n}-{uuid}.ext (copy: same, .play.flac)
    A->>DB: reserve_storage([{key, size}, …]) (ADR 0027)
    Note over DB: lock studio; used + sizes > limit? MX507 (room left in detail)<br/>plus recently cancelled > 2x limit? MX508<br/>else an upload row per key in private.storage_pending
    A->>A: sign PUT(s) with size, type, checksum
    A-->>B: presigned URL(s), version number
    B->>R2: PUT file [and copy, in parallel] (storage refuses bytes that don't match the signed checksum)
    B->>A: finishUpload(trackId, key, waveform, sha256 [, copy key, size, sha256, pcm_md5, kind, clipped] [, deliversFor])
    A->>R2: HEAD object(s): size, type, checksum must match
    A->>DB: insert versions (as the engineer)
    Note over DB: BEFORE versions_claim_number: member? lock track,<br/>number = counter (else 23505), copy key in own folder (else 23514),<br/>bump counter, position = top
    Note over DB: BEFORE versions_take_storage: key in own folder (23514),<br/>take the upload rows at the stored sizes (else MX410)
    Note over DB: RLS insert policy: member, created_by = caller
    Note over DB: AFTER versions_make_current: tracks.current_version_id = new<br/>(not for a delivery render, delivers_for_version_id set, #585)
    Note over DB: AFTER versions_enqueue_email: outbox row per other studio member (not if archived)
    DB-->>A: ok, or 23505 (retry already saved, or lost the race)
    A-->>B: ok / try again (the version plays now)
    Note over DB: AFTER versions_enqueue_audio_jobs: the version's preview job (private.audio_jobs)
    Note over A: after the response: runAudioWork() (see Client previews)
```

Before any of this, the browser asks `checkStorageRoom(size)` (`workspace_storage`) so a file that can't fit is refused
before it's hashed; `reserve_storage` is the check that holds. A cancelled upload (Cancel, a new file in its place, or
its track deleted) stops counting at once: `cancel_upload` or the track trigger makes its rows size-0 delete rows the
worker clears 2 hours later, after every PUT URL has expired. An upload nobody finishes or cancels (the tab closed)
counts until the worker's check 2 hours after the last sign, which deletes what reached storage and stops it counting
(a size-0 row stays 24 hours for a slow PUT).

### Deleting files

```mermaid
sequenceDiagram
    autonumber
    participant A as Next.js (Server Action)
    participant DB as Postgres
    participant W as Audio worker (/api/audio/work)
    participant R2 as R2 / RustFS
    A->>DB: delete version / track / project / extra file (RLS, or delete_version)
    Note over DB: AFTER *_pend_storage_delete: a delete row per object<br/>(a folder row for a track or project), still counted
    A-->>A: after(): poke the worker
    W->>DB: audio_claim_storage(key) (pg_cron pokes too)
    W->>R2: delete the object, or every object under the folder
    W->>DB: audio_storage_gone(key, object_key, claim)
    Note over DB: the row goes: the bytes stop counting
```

A row delete through the raw API writes the same rows, so storage is never left holding files the studio can't see or
be charged for (ADR 0027 point 3; amends ADR 0016, where the action deleted from R2).

### Client previews

The audio worker makes every version's client preview on the server (ADR 0026, #455), as the email worker sends email.

```mermaid
sequenceDiagram
    autonumber
    participant A as Next.js /api/audio/work (poked by finishUpload or Try again in after(), or by pg_cron)
    participant DB as Postgres
    participant R2 as R2
    participant F as ffmpeg (child process)
    loop until nothing is due, starting jobs for 180 s
        A->>DB: rpc audio_claim_job(key) as anon
        Note over DB: lock; none while two leases are live;<br/>oldest due job, 15-min lease, attempts + 1
        DB-->>A: job, original key and format, preview key (or null: stop)
        A->>R2: HEAD original (input size), sign GET
        A->>F: forced demuxer, HTTPS only, AAC 192 kbit/s MP4 to /tmp, stops 10 s past 3 hours, killed after 480 s
        F->>R2: GET original (range requests)
        A->>A: SHA-256 of the preview
        A->>R2: PUT preview, checksum checked, If-None-Match: * (412: an earlier run stored it; use storage's)
        A->>DB: rpc audio_finish_preview(key, claim, job, size, sha256, input size): saved, lost, or gone (version deleted: delete the object)
        Note over DB: BEFORE versions_guard_preview: key beside the original, set once
        A--xDB: or rpc audio_fail_job(key, claim, job, error, final, too_long): retry in 2, 4, 8, 16 min; gives up after 5,<br/>at once if over 3 hours, on the 2nd time limit or full disk
    end
```

The project page asks `version_preview_states` for versions without a preview and shows "Making a 192 kbps preview for
clients…" (refreshing itself every 5 s while a job is due or running, every 60 s while one waits to retry, stopping after 20 minutes), "No client preview yet" with Try again (`retry_preview`, then a poke), or "No client preview: longer than 3 hours" with no Try again.

### Submitting a review

```mermaid
sequenceDiagram
    autonumber
    participant B as Browser (client on the review link)
    participant A as Next.js (submitReview action)
    participant DB as Postgres
    B->>A: POST verdicts, note, name
    A->>A: Origin (Next), session, parseReview (review-rules.ts)
    A->>DB: rpc submit_review(...)
    Note over DB: definer: not a member, live grant, link's switch on, name, then write_review:<br/>validate, lock tracks in id order, current version (else MX409),<br/>each Request changes has the caller's comment (else 22023)
    DB->>DB: insert review_submissions
    Note over DB: review_submissions_enqueue_email queued for COMMIT
    DB->>DB: insert review_actions
    Note over DB: BEFORE review_actions_file_sha256: copy the version's hash
    Note over DB: COMMIT: enqueue_review_email adds outbox rows
    DB-->>A: submission id, or 42501 / 22023 / MX409
    A-->>B: { ok } and the re-rendered page (refresh(), fresh status)
```

Recording a review for the client (`record_review_for_client`) follows the same path, from the studio's project page:
it makes its own checks (a member, the client's name, how it arrived) and then calls the same `write_review` (#373).
Withdrawing an approval (`withdraw_approval`) inserts a `withdraw` action: `review_actions_file_sha256` and
`review_actions_forget_approval` fire. It sends no email.

### Review, comment, version and files emails

```mermaid
sequenceDiagram
    autonumber
    participant DB as Postgres
    participant Cron as pg_cron + pg_net
    participant A as Next.js (drain route, lib/email.ts)
    participant M as SMTP (Resend)
    Note over DB: comment insert → comments_enqueue_email<br/>review commit → review_submissions_enqueue_email<br/>new version → versions_enqueue_email<br/>release → deliveries_enqueue_email; mark paid → mark_delivery_paid<br/>(rows in private.email_outbox)
    Cron->>Cron: every minute: email_drain_tick()
    Cron->>A: POST /api/email/drain + x-email-worker-key (production only)
    A->>A: key matches EMAIL_WORKER_KEY? else 401
    A-->>Cron: 202 at once, work continues in after()
    A->>DB: rpc email_claim_batch(key) as anon
    Note over DB: lock, drop ex-members (and stale version and files rows), window, quiet or 10-min files hold, gap,<br/>caps 20/recipient and 50 total per day, 5-min lease
    DB-->>A: groups with recipient, project, review, versions or files payload
    loop each group (until 4 minutes after the claim)
        A->>A: render (email-templates.ts)
        A->>M: send
        A->>DB: email_mark_sent, or email_mark_failed (retry later), or email_release
    end
```

The database decides who gets what and when; the app only renders and sends (ADR 0014).

## Where does this rule live?

"DB" means a rule that holds against the raw API. "App" means a check that only shapes the UI or gives a better
message; the database still enforces the rule where one is listed.

| Rule | Database | App |
|---|---|---|
| Only invited emails get an account; anonymous clients never become accounts | `guard_auth_users` trigger, `private.invites` | `scripts/invite.mjs` (allowlist + create) |
| A new engineer gets a personal studio | `on_auth_user_created` trigger | |
| Only the owner names the studio; clients read only its name, and only for a project they can see or an active link | update policy + `update (name)` grant, `workspaces_name_check`, `project_studio_name`, `share_link_studio_name` | `profile-rules.ts` (`checkStudioName`) |
| Who can see a project, track, version or comment | RLS + `can_access_track`, `has_project_grant`, `is_member` | Pages call `getCurrentUser()` / `getCurrentWorkspace()` |
| Only links the studio made let clients in; revoking cuts everyone off | `redeem_share_link`, `has_project_grant` (checked live) | `app/s/[token]` |
| A link's closing date (#608): members set, move or clear it on a link that isn't revoked; a new date must be in the future; once it passes the link closes for everyone, files included, until it is moved or cleared | `update (expires_at)` grant + the active-links update policy, `share_links_check_closing_date`, every live check (`has_project_grant`, `share_link_state`, the email queues…) | `link-rules.ts` (`checkClosingDate`, end of the picked day in the browser's time zone) |
| A link's password (#428): only members set it, only a hash is kept and nobody reads it; a client types it once per browser; adding or changing it locks out everyone already in until they type the new one (no reads, comments or emails), removing it lets them back; 10 wrong guesses per 15 minutes per link | `set_link_password`, `private.share_link_passwords` (no grants), `share_links_clear_password_set_at`, `redeem_share_link` (lock, `private.share_link_guesses`), `grant_is_live` (every live check) | `link-rules.ts` (`checkLinkPassword`) words the refusals first |
| Upload type and size | `versions` check constraints | `upload-rules.ts` (browser and server), presigned PUT signs type and length |
| A file's content matches its extension, and an M4A holds AAC, not Apple Lossless | (none: the bytes go straight to storage) | `audio-content.ts`, in the browser when the file is picked (#24) |
| The stored file is the one that was hashed | R2 checksum on the signed PUT | `finishUpload` compares storage's hash and saves it |
| Version numbers are never reused, and a new upload is v(next) | `tracks.next_version_number` + `versions_claim_number` | `nextVersion()` reads the counter for the key |
| A new upload becomes current and goes on top of the picker; one saved as a delivery render never becomes current (#585) | `versions_make_current`, `versions_claim_number` | Upload asks first on an approved track (`render-ask.tsx`) |
| A client preview sits beside its version's file, is written only by the audio worker, and once saved never changes | `versions_guard_preview`, the `preview_*` CHECKs, no member update grant, `audio_finish_preview` (key-gated, live claim) | the worker PUTs with storage checking the SHA-256 and `If-None-Match: *` |
| Every version gets a preview job; at most two encodes run at once; a failing job backs off and gives up after 5 attempts | `versions_enqueue_audio_jobs`, `audio_claim_job`, `audio_fail_job` | `lib/audio-worker.ts` runs one job at a time per run |
| A version has a name: 1 to 200 characters, no whitespace at either end; members rename only the name | `versions_name_length` CHECK (an insert must send one), update policy + `update (name)` grant | `version-rules.ts` (`versionNameFromFile`, `parseVersionName`) |
| A studio stores at most its limit (20 GB, the free tier), and at most twice it counting uploads cancelled in the last 2 hours: every upload is reserved before it's signed and taken at its exact size; a delete still counts until the worker has removed the object; a cancelled upload stops counting at once | `storage_limit_bytes`, `reserve_storage` (MX507, MX508 with `released_bytes`), `cancel_upload`, `release_uploads`, `versions_take_storage`, `add_delivery_file`, `*_pend_storage_delete`, `audio_claim_storage`, `audio_storage_gone` | `storage-rules.ts` words the refusal; `checkStorageRoom` refuses before hashing; Cancel calls `cancel_upload` |
| A track keeps at least one version; deleting the current one falls back | `versions_after_delete` | the audio worker deletes the objects from `versions_pend_storage_delete`'s rows (`lib/audio-worker.ts`) |
| An AIFF always plays from its FLAC copy, nothing else has one, and the copy sits in its version's own folder | `versions_playback_*` CHECKs, `versions_claim_number` | the Worker's two MD5 checks (`playback-copy.ts`), `finishUpload` HEADs both objects, the playback route signs `playbackObjectKey` |
| A version with comments or reviews can't be deleted | NO ACTION foreign keys | Route maps the error to a message |
| A new track goes to the end; reordering is all-or-nothing | `tracks_append_position`, `reorder_tracks` | `project-rules.ts` parses the order |
| Every project has its studio notes row | `projects_create_studio_notes` | |
| The "Studio" badge can't be faked | `comments_stamp_author` | UI reads only `author_is_studio` |
| A comment's time (#139): a range is at least 1 s and fixed once posted; no point or range end past its version's stored duration | `comments_end_ms_range` CHECK, `insert (end_ms)` grant only, `comments_within_version` | `comment-rules.ts` (`checkComment`; `rangeFromDrag`, `postedTimes` clamp to the duration first) |
| Who may edit, delete, resolve or reopen a comment | `edit_comment` and friends, `may_moderate_comment` | `comment-rules.ts` (shape, length) |
| Comments and reviews off for a link (#230, #639): its clients can't add, edit, delete, resolve or reopen comments, submit a review or withdraw an approval; members still can, and still record a review for the client | `share_links.clients_can_comment`, `can_comment_on_track` (comments insert policy, comment functions), `can_review_project` (`submit_review`, `withdraw_approval`) | `commentActions` hides the buttons; the composer becomes a line; the review page shows no review card or Withdraw |
| The message to the client belongs to one link (a new link starts empty, comments on): members write it on an active link, 1 to 500 characters, its author can't be faked; clients read only their own link's settings | `share_links_client_message_check`, `update (client_message, clients_can_comment)` grant + active-link update policy, `share_links_stamp_client_message`, `review_link_settings` | `link-rules.ts` (`checkClientMessage`) trims and validates first |
| Who may submit, record or withdraw a review; one verdict per track; Request changes needs the caller's comment on that version (#292, #637; never the overall note, #639); stale versions refused | `submit_review`, `record_review_for_client`, `withdraw_approval` | `review-rules.ts` (`parseReview`, `requestsWithoutReason`) gives early messages |
| A track is approved when its current version has a live approval; "approved wins" | `project_review_status` data (computed on read, no stored copy since #374) | `review-rules.ts` derives the status shown |
| An approval quotes the file's hash | `review_actions_file_sha256` | |
| The approval record (#235) shows guests display names only, "the studio" for a member, only their own overall notes, and nothing after a revoke | `project_approval_record` (`can_access_track`, `recorder_label`) | `review-rules.ts` (`recordTracks`, `recordSummary`, `recordReviews`) groups and words it |
| Who is emailed, when, and how often (window, gap, caps) | `enqueue_*` triggers, `email_claim_batch` | `lib/email.ts` sends; `email-templates.ts` renders |
| A release (or marking it paid) emails each opted-in client address once per delivery and state, 10 minutes later, never about a withdrawn or replaced delivery; members get none (#456) | `deliveries_enqueue_email`, `mark_delivery_paid`, `enqueue_files_email`, `email_claim_batch` (hold, drops, dedupe by `email_sends.delivery_id`/`paid`) | `email-templates.ts` words the three subjects and the unpaid line |
| A client's new-version email (#262): only their own grant on a live link, at most 5 different addresses per project, one email per address, gone on revoke, link move, turning it off, Remove or unsubscribe (every grant with that address); only the client and the studio see it | `project_access` checks (`notify_email` shape, `project_access_notify_check`), `set_version_email`, `remove_version_email`, `unsubscribe_version_email`, `share_links_clear_version_emails`, `redeem_share_link`, `project_access` select policy (no write grant) | `version-email-rules.ts` (`checkVersionEmail`) trims and validates first |
| "All approved" is emailed once per transition | `project_approval_mail`, `enqueue_review_email`, `forget_project_approval` | |
| A release names one version per track with a mix, chooses Free download or Require payment explicitly, and copies names and hashes; one active delivery per project | `release_delivery`, `deliveries_one_active` index, no write grant on `deliveries`/`delivery_items` | `delivery-rules.ts` (`parseRelease`, `defaultDeliveryVersion`) picks the defaults and words the reasons |
| A delivery render stands for a version of its own track | composite FK `versions_delivers_for_fkey` (set at insert by `finishUpload`; afterwards only `mark_delivery_render`: no update grant on the column) | `delivery-rules.ts` (`renderAsk`) decides when Upload asks first (#585) |
| What the active delivery lists can't be deleted | `*_refuse_delivered_delete` triggers (MX423) | the delete actions map MX423 to "Withdraw or replace the delivery first" |
| Extra delivery files: any type, up to 2 GB each and 20 GB for the list, replaced by name, written only through definer functions; Remove keeps a file the active delivery lists until that delivery ends | `delivery_files` checks, `add_delivery_file` (MX413), `remove_delivery_file`, `take_removed_delivery_files`, no write grant | `delivery-file-rules.ts` (`checkDeliveryFile`) refuses early with the same caps and words the errors |
| Only a studio member marks a Require payment delivery paid or unpaid, every change is logged, and a re-release that requires payment keeps a paid delivery paid | `mark_delivery_paid` (42501, MX410, 22023, MX402 unpaid on `open`), `delivery_payments` (members read, no write grant), `deliveries_paid_marked`/`deliveries_paid_required` checks, `release_delivery` (carries `paid_at` over), no member update grant on `deliveries` | `delivery-actions.ts` (`markDeliveryPaid`) maps the codes to messages |
| A client sees the active delivery (locked while Require payment is unpaid) or that it was withdrawn, nothing before release; each download is checked (live grant, active, free or paid) and logged before the URL is signed | `client_delivery`, `download_delivery_item` (MX410, MX402), `delivery_item_for_version` (the player's Download), `delivery_downloads` (members read, no write grant) | both download routes map the codes to messages; `delivery-rules.ts` (`clientFiles`) words the card; the link's landing says the files are out only to a session with a grant (`share_link_granted_project`, #583) |
| What clients hear and may download before release (Listen only, Open, Preview), never the original on Preview without a release; Require payment never with downloads before release | `client_access`/`payment_required` (check `projects_payment_not_open`, no member update grant), `set_client_access` (MX402, MX424), `client_audio`, `version_audio`, `release_delivery` (MX402) | the playback and download routes and the review page sign only `version_audio`'s keys; `access-rules.ts` maps the two answers to `client_access` and words the dialog |
| Display names and lengths | check constraints, `trim_ws` | `*-rules.ts` trim and validate first |
| Archive hides a project from the studio's list only | `projects.archived_at` (column grant) | The Projects list filters it |

Tests: `supabase/tests/database/` has a pgTAP file per feature (`npm run db:test`), named after the migration it
covers; each assertion is named after the rule it checks. `database_rules.test.sql` checks the lists on this page
against the catalog.
