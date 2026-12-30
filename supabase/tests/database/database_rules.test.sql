-- The database's own logic, checked against its documentation (#276, docs/database.md). Run: npm run db:test
-- * The documented lists below must match the catalog: a migration that adds, renames or drops a trigger or function
--   fails here until docs/database.md and these lists are updated with it (AGENTS.md).
-- * Every function pins `search_path = ''` (#719): with the caller's path, a definer function could resolve an
--   unqualified name to an object the caller made. Its names are then fully qualified, or it fails when it runs.
-- * Every trigger and function carries a comment (20261128070000_document_triggers_functions.sql); create or replace
--   keeps it, drop and create loses it. This checks that a comment exists, not that it is still true.
-- * Rules of triggers that no feature file checks yet, each named after its rule.
begin;
create extension if not exists pgtap with schema extensions;
select plan(12);

-- Our functions: public and private, not owned by an extension.
create temp table our_functions as
  select p.oid, n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' as sig
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public', 'private')
    and not exists (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e');
-- Our triggers: user-defined (not FK internals), on a public or private table whatever schema its function is in (an
-- extension's moddatetime counts), or on any table firing one of our functions (auth.users has two).
create temp table our_triggers as
  select t.oid, c.relnamespace::regnamespace::text || '.' || c.relname as tbl, t.tgname::text as name
  from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_proc p on p.oid = t.tgfoid
  where not t.tgisinternal
    and (c.relnamespace::regnamespace::text in ('public', 'private')
         or p.pronamespace::regnamespace::text in ('public', 'private'));

-- ---------- The documentation matches the database ----------
create temp table documented_functions (sig text);
insert into documented_functions values
  ('private.after_versions_deleted()'),
  ('private.audio_key_ok(p_key text)'),
  ('private.audio_max_attempts()'),
  ('private.audio_work_tick()'),
  ('private.append_track_position()'),
  ('private.can_access_track(tid uuid)'),
  ('private.can_comment_on_track(tid uuid)'),
  ('private.can_review_project(pid uuid)'),
  ('private.check_comment_reply()'),
  ('private.check_comment_within_version()'),
  ('private.check_link_closing_date()'),
  ('private.claim_version_number()'),
  ('private.clear_password_set_at()'),
  ('private.clear_version_emails()'),
  ('private.create_project_studio_notes()'),
  ('private.create_studio(p_user_id uuid)'),
  ('private.email_drain_tick()'),
  ('private.email_key_ok(p_key text)'),
  ('private.email_review_payload(p_submission_id uuid, p_all boolean)'),
  ('private.check_client_confirmed()'),
  ('private.email_files_payload(p_delivery_id uuid, p_paid boolean, p_updated boolean)'),
  ('private.email_version_payload(p_ids uuid[])'),
  ('private.email_withdrawal_payload(p_ids uuid[])'),
  ('private.delivery_file_listed(p_file_id uuid)'),
  ('private.enqueue_audio_jobs()'),
  ('private.enqueue_comment_email()'),
  ('private.enqueue_files_email(p_delivery_id uuid, p_project_id uuid)'),
  ('private.enqueue_files_released()'),
  ('private.enqueue_review_email()'),
  ('private.enqueue_version_email()'),
  ('private.enqueue_withdrawal_email()'),
  ('private.guard_auth_users()'),
  ('private.guard_version_preview()'),
  ('private.handle_new_user()'),
  ('private.grant_is_live(a project_access, l share_links)'),
  ('private.has_project_grant(pid uuid)'),
  ('private.is_engineer()'),
  ('private.is_invited(addr text)'),
  ('private.is_member(ws uuid)'),
  ('private.is_project_member(pid uuid)'),
  ('private.is_track_member(tid uuid)'),
  ('private.make_new_version_current()'),
  ('private.mark_first_shared()'),
  ('private.client_audio(p_version_id uuid)'),
  ('private.preview_key_for(p_object_key text)'),
  ('private.may_moderate_comment(c_track_id uuid, c_author uuid)'),
  ('private.project_approved_versions(p_project_id uuid)'),
  ('private.recorder_label(p_recorded_by uuid, p_member boolean)'),
  ('private.refuse_delivered_delete()'),
  ('private.review_action_file_sha256()'),
  ('private.stamp_client_message()'),
  ('private.stamp_comment_author()'),
  ('private.start_version_counter()'),
  ('private.touch_updated_at()'),
  ('private.terms_version()'),
  ('private.trim_ws(t text)'),
  ('private.key_workspace(p_key text)'),
  ('private.pend_delete(p_key text, p_size bigint)'),
  ('private.pend_deleted_objects()'),
  ('private.release_uploads(p_prefix text)'),
  ('private.storage_used(p_workspace_id uuid)'),
  ('private.take_reservation(p_key text, p_size bigint)'),
  ('private.take_version_storage()'),
  ('private.write_review(p_project_id uuid, p_verdicts jsonb, p_note text, p_name text, p_actor uuid, p_recorder uuid, p_arrived_via text)'),
  ('public.add_delivery_file(p_project_id uuid, p_object_key text, p_file_name text, p_size bigint, p_sha256 text)'),
  ('public.audio_claim_job(p_key text)'),
  ('public.audio_claim_storage(p_key text, p_limit integer)'),
  ('public.audio_storage_gone(p_key text, p_object_key text, p_claim_id uuid)'),
  ('public.audio_fail_job(p_key text, p_claim_id uuid, p_job_id uuid, p_error text, p_final boolean, p_too_long boolean)'),
  ('public.audio_finish_preview(p_key text, p_claim_id uuid, p_job_id uuid, p_size bigint, p_sha256 text, p_input_bytes bigint)'),
  ('public.cancel_upload(p_keys text[])'),
  ('public.claim_delivery_paid(p_delivery_id uuid)'),
  ('public.clear_payment_claim(p_delivery_id uuid)'),
  ('public.client_delivery(p_project_id uuid)'),
  ('public.count_sign_in_email(p_key text, p_user_id uuid, p_email text)'),
  ('public.delete_client_account()'),
  ('public.delete_comment(comment_id uuid)'),
  ('public.delete_version(version_id uuid)'),
  ('public.delivery_item_for_version(p_version_id uuid)'),
  ('public.download_delivery_item(p_item_id uuid, p_zip_id uuid)'),
  ('public.edit_comment(comment_id uuid, new_body text)'),
  ('public.email_claim_batch(p_key text, p_limit integer)'),
  ('public.email_mark_failed(p_key text, p_claim_id uuid, p_ids uuid[], p_send_id uuid, p_error text)'),
  ('public.email_mark_sent(p_key text, p_claim_id uuid, p_ids uuid[])'),
  ('public.email_release(p_key text, p_claim_id uuid, p_ids uuid[], p_send_id uuid)'),
  ('public.finish_guest_handoff(p_secret text)'),
  ('public.invite_user(email text)'),
  ('public.mark_delivery_paid(p_delivery_id uuid, p_paid boolean)'),
  ('public.mark_delivery_render(p_version_id uuid, p_for_version_id uuid)'),
  ('public.project_approval_record(p_project_id uuid)'),
  ('public.project_progress(p_workspace_id uuid, p_archived boolean)'),
  ('public.project_review_status(p_project_id uuid)'),
  ('public.project_studio_name(p_project_id uuid)'),
  ('public.record_review_for_client(p_project_id uuid, p_verdicts jsonb, p_note text, p_client_name text, p_arrived_via text)'),
  ('public.redeem_share_link(link_token text, link_password text)'),
  ('public.release_delivery(p_project_id uuid, p_payment text, p_versions jsonb)'),
  ('public.reserve_storage(p_items jsonb)'),
  ('public.remove_version_email(p_project_id uuid, p_user_id uuid)'),
  ('public.remove_delivery_file(p_file_id uuid)'),
  ('public.reopen_comment(comment_id uuid)'),
  ('public.reorder_tracks(project_id uuid, track_ids uuid[])'),
  ('public.reorder_versions(track_id uuid, version_ids uuid[])'),
  ('public.resolve_comment(comment_id uuid)'),
  ('public.resolve_version_comments(p_version_id uuid)'),
  ('public.retry_preview(p_version_id uuid)'),
  ('public.review_link_settings(p_project_id uuid)'),
  ('public.set_client_access(p_project_id uuid, p_payment_required boolean, p_access text)'),
  ('public.set_link_password(p_link_id uuid, p_password text)'),
  ('public.set_version_email(p_project_id uuid, p_email text)'),
  ('public.my_link_state(p_project_id uuid)'),
  ('public.share_link_state(link_token text)'),
  ('public.share_link_granted_project(link_token text)'),
  ('public.share_link_studio_name(link_token text)'),
  ('public.share_link_project(link_token text)'),
  ('public.accept_terms(p_version text)'),
  ('public.record_link_open(p_project_id uuid)'),
  ('public.record_version_play(p_version_id uuid, p_heard_ms integer)'),
  ('public.project_plays(p_project_id uuid)'),
  ('public.start_guest_handoff()'),
  ('public.submit_review(p_project_id uuid, p_verdicts jsonb, p_note text, p_display_name text)'),
  ('public.take_removed_delivery_files(p_project_id uuid)'),
  ('public.unsubscribe_version_email(p_token uuid)'),
  ('public.version_email_by_token(p_token uuid)'),
  ('public.version_email_status(p_project_id uuid)'),
  ('public.version_audio(p_version_ids uuid[])'),
  ('public.version_preview_states(p_version_ids uuid[])'),
  ('public.withdraw_delivery(p_delivery_id uuid)'),
  ('public.workspace_storage(p_workspace_id uuid)'),
  ('public.withdraw_approval(p_action_id uuid)');
create temp table documented_triggers (tbl text, name text);
insert into documented_triggers values
  ('auth.users', 'client_account_confirmed'),
  ('auth.users', 'guard_auth_users'),
  ('auth.users', 'on_auth_user_created'),
  ('public.comments', 'comments_enqueue_email'),
  ('public.deliveries', 'deliveries_enqueue_email'),
  ('public.delivery_files', 'delivery_files_refuse_delivered_delete'),
  ('public.comments', 'comments_stamp_author'),
  ('public.comments', 'comments_within_version'),
  ('public.comments', 'comments_reply_to_top_level'),
  ('public.versions', 'versions_after_delete'),
  ('public.versions', 'versions_pend_storage_delete'),
  ('public.versions', 'versions_take_storage'),
  ('public.delivery_files', 'delivery_files_pend_storage_delete'),
  ('public.projects', 'projects_pend_storage_delete'),
  ('public.tracks', 'tracks_pend_storage_delete'),
  ('public.versions', 'versions_claim_number'),
  ('public.versions', 'versions_enqueue_audio_jobs'),
  ('public.versions', 'versions_enqueue_email'),
  ('public.versions', 'versions_guard_preview'),
  ('public.versions', 'versions_make_current'),
  ('public.versions', 'versions_refuse_delivered_delete'),
  ('public.profiles', 'profiles_touch_updated_at'),
  ('public.projects', 'projects_create_studio_notes'),
  ('public.projects', 'projects_refuse_delivered_delete'),
  ('public.review_actions', 'review_actions_enqueue_withdrawal'),
  ('public.review_actions', 'review_actions_file_sha256'),
  ('public.review_submissions', 'review_submissions_enqueue_email'),
  ('public.share_links', 'share_links_check_closing_date'),
  ('public.share_links', 'share_links_clear_password_set_at'),
  ('public.share_links', 'share_links_clear_version_emails'),
  ('public.share_links', 'share_links_mark_first_shared'),
  ('public.share_links', 'share_links_stamp_client_message'),
  ('public.tracks', 'tracks_append_position'),
  ('public.tracks', 'tracks_refuse_delivered_delete'),
  ('public.tracks', 'tracks_start_version_counter');

select set_eq('select sig from our_functions', 'select sig from documented_functions',
  'every function in public and private is listed in docs/database.md (and in this file), and every listed function exists');
select set_eq('select tbl, name from our_triggers', 'select tbl, name from documented_triggers',
  'every trigger on our tables or firing our functions is listed in docs/database.md (and in this file), and every listed trigger exists');
select is((select coalesce(array_agg(sig order by sig), '{}') from our_functions where obj_description(oid, 'pg_proc') is null),
  '{}'::text[], 'every function in public and private has a comment saying what it does');
select is((select coalesce(array_agg(sig order by sig), '{}') from our_functions f join pg_proc p on p.oid = f.oid
           where not coalesce('search_path=""' = any(p.proconfig), false)),
  '{}'::text[], 'every function in public and private pins search_path to empty (set search_path = '''')');
-- auth.users belongs to supabase_auth_admin, so its triggers can't take a comment from a migration (their functions do).
select is((select coalesce(array_agg(tbl || '.' || name order by 1), '{}') from our_triggers
           where tbl <> 'auth.users' and obj_description(oid, 'pg_trigger') is null),
  '{}'::text[], 'every trigger outside auth has a comment saying what it does');

-- ---------- One vocabulary (ADR 0024, #352) ----------
-- The screens say track and version, so the database does too: no table, view, index, sequence, column, constraint,
-- policy, trigger, function, parameter or output column in public or private says song or mix, and no function body
-- names songs, mix_versions, song_id(s) or song_title. (The review E2E proves the app sends track_id. An index keeps
-- the column names it was built with, which nothing reads, so index columns aren't checked.)
select is((select coalesce(array_agg(name order by name), '{}') from (
    select 'relation ' || n.nspname || '.' || c.relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname in ('public', 'private') and c.relname ~* '(song|mix)'
    union all
    select 'column ' || n.nspname || '.' || c.relname || '.' || a.attname from pg_attribute a
      join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace
      where n.nspname in ('public', 'private') and c.relkind <> 'i' and a.attnum > 0 and not a.attisdropped and a.attname ~* '(song|mix)'
    union all
    select 'constraint ' || conname from pg_constraint where connamespace::regnamespace::text in ('public', 'private')
      and conname ~* '(song|mix)'
    union all
    select 'policy ' || schemaname || '.' || tablename || ': ' || policyname from pg_policies
      where schemaname in ('public', 'private') and policyname ~* '(song|mix)'
    union all
    select 'trigger ' || tbl || '.' || name from our_triggers where name ~* '(song|mix)'
    union all
    select 'function ' || sig from our_functions f join pg_proc p on p.oid = f.oid
      where p.proname ~* '(song|mix)' or array_to_string(p.proargnames, ',') ~* '(song|mix)'
    union all
    -- A body is text: a leftover old table, column or JSON key there only fails when the function runs.
    select 'body ' || sig from our_functions f join pg_proc p on p.oid = f.oid
      where p.prosrc ~* '\m(songs|mix_versions|song_ids?|song_title)\M'
  ) found),
  '{}'::text[], 'no name in public or private says song or mix: tables, columns, constraints, policies, triggers and functions say track and version');

-- ---------- Rules no feature file checks yet ----------
select public.invite_user('alice@example.test');
insert into auth.users (id, email, aud, role, is_anonymous) values
  ('a1111111-1111-1111-1111-111111111111', 'alice@example.test', 'authenticated', 'authenticated', false),
  ('c3333333-3333-3333-3333-333333333333', null,                 'authenticated', 'authenticated', true);

-- on_auth_user_created (ADR 0004)
select is((select role from public.workspace_members where user_id = 'a1111111-1111-1111-1111-111111111111'), 'owner',
  'a new engineer gets a personal studio and owns it');
select is((select w.name from public.workspaces w join public.workspace_members m on m.workspace_id = w.id
           where m.user_id = 'a1111111-1111-1111-1111-111111111111'), null,
  'the personal studio starts unnamed, not named after the email (#80)');
select is((select count(*)::int from public.workspace_members where user_id = 'c3333333-3333-3333-3333-333333333333'), 0,
  'an anonymous share-link client gets no studio');

-- projects_create_studio_notes (ADR 0017)
insert into public.projects (id, workspace_id, created_by, title)
  select '70000000-0000-0000-0000-000000000001', workspace_id, user_id, 'Night drive'
  from public.workspace_members where user_id = 'a1111111-1111-1111-1111-111111111111';
select is((select n.workspace_id from public.project_studio_notes n where n.project_id = '70000000-0000-0000-0000-000000000001'),
  (select workspace_id from public.projects where id = '70000000-0000-0000-0000-000000000001'),
  'every new project gets its studio notes row, in its own workspace');

-- profiles_touch_updated_at (#70): updated_at is the database's clock. Postgres here, since nobody else may write it.
insert into public.profiles (user_id, display_name) values ('a1111111-1111-1111-1111-111111111111', 'A.L.');
update public.profiles set display_name = 'A.R.', updated_at = '2000-01-01'
  where user_id = 'a1111111-1111-1111-1111-111111111111';
select is((select updated_at from public.profiles where user_id = 'a1111111-1111-1111-1111-111111111111'), now(),
  'editing a profile sets updated_at to the database clock, whatever the update sends');
update public.profiles set updated_at = '2000-01-01' where user_id = 'a1111111-1111-1111-1111-111111111111';
select isnt((select updated_at from public.profiles where user_id = 'a1111111-1111-1111-1111-111111111111'),
  '2000-01-01'::timestamptz, 'updated_at cannot be backdated');

select * from finish();
rollback;
