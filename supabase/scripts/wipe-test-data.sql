-- Wipe production's test data before the first invite (#738). Run once, by RG, in the Supabase dashboard
-- (mixdown-dev → SQL Editor), one step at a time: docs/runbook.md, "Wipe test data". Steps 1 and 3 can't be undone.
--
-- Goes: every project and everything in it (tracks, versions, comments, reviews, deliveries, extra files, share links,
-- download log, payments, pending and sent emails), every account but RG's (client guests included), every workspace
-- left with no member, every invite left with no account, and, through the audio worker, every stored file.
-- Stays: RG's account, profile, Terms acceptance, invite and workspace (name, members, storage limit).
-- An invite with no account would let anyone sign up as that address (ADR 0004, supabase/AGENTS.md), so those go:
-- `npm run invite` makes the account and the invite together again.
--
-- Put RG's sign-in email in place of you@example.com in steps 1 and 3 (not committed: the repo is public).

-- Step 0, read only: what goes. Read it before step 1.
select
  (select count(*) from public.projects) as projects,
  (select count(*) from public.tracks) as tracks,
  (select count(*) from public.versions) as versions,
  (select count(*) from public.comments) as comments,
  (select count(*) from public.review_actions) as review_actions,
  (select count(*) from public.deliveries) as deliveries,
  (select count(*) from public.delivery_files) as extra_files,
  (select count(*) from public.share_links) as share_links,
  (select count(*) from auth.users where is_anonymous) as guest_accounts,
  (select count(*) from auth.users where not is_anonymous) as accounts,
  (select count(*) from public.workspaces) as workspaces,
  (select count(*) from private.invites) as invites,
  (select pg_size_pretty(sum(private.storage_used(id))) from public.workspaces) as stored;
-- The accounts that go besides the guests (RG's is the one to keep):
-- select email, created_at, last_sign_in_at from auth.users where not is_anonymous order by created_at;

-- Step 1: delete every project. Active deliveries are withdrawn first, because a project with one can't be deleted
-- (MX423). The delete triggers queue every stored file for the audio worker (ADR 0027), so R2 is emptied by the
-- worker, as for a delete in the app.
do $$
declare
  keep constant text := 'you@example.com';
  keeper uuid;
  n bigint;
begin
  -- strict: fails unless exactly one account has this email, so a typo stops here.
  select id into strict keeper from auth.users where email = lower(btrim(keep)) and not is_anonymous;
  update public.deliveries set withdrawn_at = now(), withdrawn_by = released_by
  where withdrawn_at is null and replaced_by is null;
  delete from public.projects;
  get diagnostics n = row_count;
  -- No foreign keys on these two: unsent mail about deleted tracks, and the log of sent mail.
  delete from private.email_outbox;
  delete from private.email_sends;
  raise notice 'Deleted % projects', n;
end $$;

-- Step 2, read only: run every minute or so until delete_rows reads 0 (the audio worker deletes the files, usually
-- within minutes). stored_bytes then equals upload_bytes: uploads nobody finished, which the worker clears within 24
-- hours, so stored_bytes reads 0 by the next day. Step 3 needs only delete_rows at 0.
select
  (select count(*) from private.storage_pending where reason = 'delete') as delete_rows,
  (select coalesce(sum(size_bytes), 0) from private.storage_pending where reason = 'delete') as deleting_bytes,
  (select count(*) from private.storage_pending where reason = 'upload') as upload_rows,
  (select coalesce(sum(size_bytes), 0) from private.storage_pending where reason = 'upload') as upload_bytes,
  (select coalesce(sum(private.storage_used(id)), 0) from public.workspaces) as stored_bytes;

-- Step 3: delete every account but RG's, then every workspace with no member and every invite with no account.
-- Run only after step 2's delete_rows reads 0.
do $$
declare
  keep constant text := 'you@example.com';
  keeper uuid;
  users bigint;
  spaces bigint;
  invites bigint;
begin
  select id into strict keeper from auth.users where email = lower(btrim(keep)) and not is_anonymous;
  if exists (select 1 from private.storage_pending where reason = 'delete') then
    raise exception 'The audio worker is still deleting files: run step 2 until it reads 0';
  end if;
  delete from auth.users where id <> keeper;
  get diagnostics users = row_count;
  delete from public.workspaces w
  where not exists (select 1 from public.workspace_members m where m.workspace_id = w.id);
  get diagnostics spaces = row_count;
  delete from private.invites i
  where not exists (select 1 from auth.users u where u.email = i.email and not u.is_anonymous);
  get diagnostics invites = row_count;
  raise notice 'Deleted % accounts, % workspaces and % invites', users, spaces, invites;
end $$;
