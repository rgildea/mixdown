-- Comments on every trigger and function (#276). Documentation only: no logic, grant or policy changes.
-- The full reference, data flows and "where does this rule live?" are in docs/database.md. A migration that adds or
-- changes a trigger or function also comments it here-style, updates docs/database.md and the lists in
-- supabase/tests/database/database_rules.test.sql, which fails on any trigger or function without a comment.
-- (create or replace keeps a function's comment; drop and create loses it.)

-- ---------- Functions ----------
comment on function private.after_versions_deleted() is
  'Trigger function for mix_versions_after_delete: refuses deleting a track''s last version (MX422) unless the song is gone, and makes the latest remaining version current if the current one was deleted. ADR 0016, #138. See docs/database.md.';
comment on function private.append_song_position() is
  'Trigger function for songs_append_position: for a member (or a caller with no user) locks the project row, then puts a new track at the end (max position + 1), whatever the insert sent. ADR 0017, #199, #261. See docs/database.md.';
comment on function private.can_access_song(uuid) is
  'Policy helper: the caller is a member of the song''s workspace or holds a live grant on its project. ADR 0005, #20. See docs/database.md.';
comment on function private.claim_version_number() is
  'Trigger function for mix_versions_claim_number: refuses non-members (42501), locks the song, refuses any number but songs.next_version_number (23505), bumps the counter and puts the upload on top (position). ADR 0016, #138, #248. See docs/database.md.';
comment on function private.create_project_studio_notes() is
  'Trigger function for projects_create_studio_notes: inserts the project''s empty project_studio_notes row. ADR 0017, #199. See docs/database.md.';
comment on function private.email_drain_tick() is
  'Run every minute by pg_cron (job email-drain): POSTs to the drain route through pg_net with the worker key, only where Vault holds email_drain_url (production). ADR 0014, #116. See docs/database.md.';
comment on function private.email_key_ok(text) is
  'Does the key match the Vault secret email_worker_key? Gates every email_* worker function. ADR 0014, #116. See docs/database.md.';
comment on function private.email_review_payload(uuid, boolean) is
  'The review an email is about, as JSON for the sender: verdicts and, for project_approved, every track''s approver. Used by email_claim_batch. #171. See docs/database.md.';
comment on function private.enqueue_comment_email() is
  'Trigger function for comments_enqueue_email: a client''s comment adds one client_commented outbox row per studio member; studio comments add none. ADR 0014, #116. See docs/database.md.';
comment on function private.enqueue_review_email() is
  'Trigger function for review_submissions_enqueue_email (deferred to commit): one project_approved row per member when this review completed approval, else one review_submitted row per member except the recorder. ADR 0014, ADR 0020, #171. See docs/database.md.';
comment on function private.forget_project_approval() is
  'Trigger function for review_actions_forget_approval: a withdrawal that leaves the project not fully approved deletes its project_approval_mail row, so the next all-approved email goes again. #171. See docs/database.md.';
comment on function private.guard_auth_users() is
  'Trigger function for guard_auth_users: invite-only. Refuses (42501) uninvited new accounts, anonymous users becoming permanent or getting an email, and moves to an uninvited email. ADR 0004. See docs/database.md.';
comment on function private.handle_new_user() is
  'Trigger function for on_auth_user_created: a new non-anonymous user gets a personal workspace and owns it. ADR 0004. See docs/database.md.';
comment on function private.has_project_grant(uuid) is
  'Policy helper: the caller holds a grant on the project whose share link is not revoked or expired. ADR 0017, #20. See docs/database.md.';
comment on function private.is_engineer() is
  'Policy helper: the caller is a real (non-anonymous) account, read from auth.users. ADR 0011, #70. See docs/database.md.';
comment on function private.is_invited(text) is
  'Is this email on private.invites? Used by guard_auth_users. ADR 0004. See docs/database.md.';
comment on function private.is_member(uuid) is
  'Policy helper: the caller is a member of this workspace. Definer so policies avoid recursion. ADR 0004. See docs/database.md.';
comment on function private.is_project_member(uuid) is
  'Policy helper: the caller is a member of the project''s workspace. ADR 0017, #20. See docs/database.md.';
comment on function private.is_song_member(uuid) is
  'Policy helper: the caller is a member of the song''s workspace. ADR 0005. See docs/database.md.';
comment on function private.make_new_version_current() is
  'Trigger function for mix_versions_make_current: a new upload becomes the song''s current version. #90, #138. See docs/database.md.';
comment on function private.may_moderate_comment(uuid, uuid) is
  'The caller may delete, resolve or reopen a comment: its author with access, or a studio member. Never null. ADR 0013. See docs/database.md.';
comment on function private.project_approved_versions(uuid) is
  'The project''s current version ids when every track with a mix has a live approval on it, else null. #171. See docs/database.md.';
comment on function private.recompute_approved_version(uuid) is
  'Rewrites songs.approved_version_id, the display cache of the newest version with a live approval. Caller holds the song''s lock. ADR 0020, #93. See docs/database.md.';
comment on function private.recorder_label(uuid, boolean) is
  'Who recorded a review action, as the caller may see it: the member''s name for members, ''the studio'' for guests, null when the client acted. ADR 0020, #178. See docs/database.md.';
comment on function private.review_action_file_sha256() is
  'Trigger function for review_actions_file_sha256: copies the version''s storage-checked SHA-256 into file_sha256, overwriting any value sent. ADR 0020, #250. See docs/database.md.';
comment on function private.stamp_comment_author() is
  'Trigger function for comments_stamp_author: sets author_is_studio from workspace membership and, for a studio author with a profile, the profile name. ADR 0011, #69. See docs/database.md.';
comment on function private.start_version_counter() is
  'Trigger function for songs_start_version_counter: a new song''s next_version_number is always 1. ADR 0016, #138. See docs/database.md.';
comment on function private.touch_updated_at() is
  'Trigger function for profiles_touch_updated_at: sets updated_at to now() on every update. ADR 0011, #70. See docs/database.md.';
comment on function private.trim_ws(text) is
  'Trims every kind of whitespace (newlines, tabs), not only spaces. Used in check constraints and review functions. ADR 0020, #93. See docs/database.md.';
comment on function public.delete_comment(uuid) is
  'API: the author (with access) or a studio member hard-deletes a comment. 42501 for not found or not allowed. ADR 0013, #122. See docs/database.md.';
comment on function public.delete_version(uuid) is
  'API (invoker): locks the song, deletes one version through RLS and the after-delete trigger, and returns {workspace_id, song_id, object_key} for the R2 delete. ADR 0016, #138. See docs/database.md.';
comment on function public.edit_comment(uuid, text) is
  'API: the author (with access) changes a comment''s body and edited_at. ADR 0013, #121. See docs/database.md.';
comment on function public.email_claim_batch(text, integer) is
  'Email worker: hands out due emails as JSON groups under the window, gap and caps (20 per recipient, 50 in total a day), with a 5-minute lease. Nothing without the worker key. ADR 0014, #116, #171. See docs/database.md.';
comment on function public.email_mark_failed(text, uuid, uuid[], uuid, text) is
  'Email worker: frees a claimed group for a retry after 2^attempts minutes and un-counts its send. ADR 0014, #116. See docs/database.md.';
comment on function public.email_mark_sent(text, uuid, uuid[]) is
  'Email worker: marks a claimed group''s rows sent. ADR 0014, #116. See docs/database.md.';
comment on function public.email_release(text, uuid, uuid[], uuid) is
  'Email worker: gives a claimed group back unsent, without using an attempt or the caps. ADR 0014, #116. See docs/database.md.';
comment on function public.invite_user(text) is
  'Service role only: allowlists an email (scripts/invite.mjs then creates the account). ADR 0004. See docs/database.md.';
comment on function public.project_review_status(uuid) is
  'API: review status of every track of a project the caller can access, with display names only. ADR 0020, #93, #178. See docs/database.md.';
comment on function public.record_review_for_client(uuid, jsonb, text, text, text) is
  'API: a studio member records a client''s review given outside Mixdown; same checks as submit_review, rows carry recorded_by. ADR 0020, #178. See docs/database.md.';
comment on function public.redeem_share_link(text) is
  'API: the only way a client grant (project_access) is created. Returns the project id, or null for a bad, revoked or expired link. ADR 0005, ADR 0017, #20. See docs/database.md.';
comment on function public.reopen_comment(uuid) is
  'API: the author (with access) or a studio member reopens a resolved comment. ADR 0013, #115. See docs/database.md.';
comment on function public.reorder_tracks(uuid, uuid[]) is
  'API: a member sets the order of every track of a project at once; refuses a stale list (22023). ADR 0016, #261. See docs/database.md.';
comment on function public.reorder_versions(uuid, uuid[]) is
  'API: a member sets the order of every version of a track at once, top first; refuses a stale list (22023). ADR 0016, #248. See docs/database.md.';
comment on function public.resolve_comment(uuid) is
  'API: the author (with access) or a studio member resolves a comment; the first resolver is kept. ADR 0013, #115. See docs/database.md.';
comment on function public.submit_review(uuid, jsonb, text, text) is
  'API: a guest with a live grant submits a review (verdict per track, notes); refuses stale versions (MX409) and recomputes the approval cache. ADR 0020, #93. See docs/database.md.';
comment on function public.withdraw_approval(uuid) is
  'API: the guest who approved, or a studio member, withdraws a live approval (appends a withdraw row). ADR 0020, #93. See docs/database.md.';

-- ---------- Triggers ----------
-- The two triggers on auth.users (guard_auth_users, on_auth_user_created) can't take a comment: that table belongs to
-- supabase_auth_admin and migrations run as postgres ("must be owner of relation users"). Their functions'
-- comments above describe them.
comment on trigger comments_enqueue_email on public.comments is
  'After insert: a client comment queues studio emails (private.enqueue_comment_email). ADR 0014, #116. See docs/database.md.';
comment on trigger comments_stamp_author on public.comments is
  'Before insert: sets author_is_studio and the studio author''s profile name (private.stamp_comment_author). ADR 0011, #69. See docs/database.md.';
comment on trigger mix_versions_after_delete on public.mix_versions is
  'After delete, per statement: a track keeps one version; the current one falls back (private.after_versions_deleted). ADR 0016, #138. See docs/database.md.';
comment on trigger mix_versions_claim_number on public.mix_versions is
  'Before insert: members only, the song''s next number, on top of the picker (private.claim_version_number). ADR 0016, #138, #248. See docs/database.md.';
comment on trigger mix_versions_make_current on public.mix_versions is
  'After insert: a new upload becomes current (private.make_new_version_current). #90. See docs/database.md.';
comment on trigger profiles_touch_updated_at on public.profiles is
  'Before update: updated_at = now() (private.touch_updated_at). #70. See docs/database.md.';
comment on trigger projects_create_studio_notes on public.projects is
  'After insert: the project''s studio notes row (private.create_project_studio_notes). ADR 0017, #199. See docs/database.md.';
comment on trigger review_actions_file_sha256 on public.review_actions is
  'Before insert: copies the version''s SHA-256 (private.review_action_file_sha256). ADR 0020, #250. See docs/database.md.';
comment on trigger review_actions_forget_approval on public.review_actions is
  'After insert of a withdraw: forgets the all-approved email (private.forget_project_approval). #171. See docs/database.md.';
comment on trigger review_submissions_enqueue_email on public.review_submissions is
  'After insert, deferred to commit: queues the review or all-approved emails (private.enqueue_review_email). #171. See docs/database.md.';
comment on trigger songs_append_position on public.songs is
  'Before insert: a new track goes to the end (private.append_song_position). ADR 0017, #199, #261. See docs/database.md.';
comment on trigger songs_start_version_counter on public.songs is
  'Before insert: next_version_number = 1 (private.start_version_counter). ADR 0016, #138. See docs/database.md.';
