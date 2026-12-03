-- One vocabulary (#352, ADR 0024, PR 1 of 2): the database says what the screens say. songs becomes tracks,
-- mix_versions becomes versions, and every song_id column, constraint, index, policy, trigger and function name, parameter,
-- output column and JSON key follows (song -> track). Names that already say version stay. Nothing users see changes.
--
-- Postgres renames follow objects, not text: data, grants, RLS policies, foreign keys and triggers stay attached.
-- Function bodies are text, so every function that names the old tables or columns is re-created here. Generated from
-- the catalog (every object whose name or body says song or mix_versions), then read by hand; a pgTAP guard
-- (database_rules.test.sql) fails if a song or mix name comes back. Prod data is test data (ADR 0024), so the app errors
-- for the few minutes between this migration and the new deploy. Undo is the same renames the other way.

-- 1. Tables. Data, grants (column grants too), RLS policies, foreign keys and triggers follow the table.
alter table public.songs rename to tracks;
alter table public.mix_versions rename to versions;

-- 2. Columns: song_id becomes track_id everywhere (also on the private email tables).
alter table private.email_outbox rename column song_id to track_id;
alter table private.email_sends rename column song_id to track_id;
alter table public.comments rename column song_id to track_id;
alter table public.versions rename column song_id to track_id;
alter table public.review_actions rename column song_id to track_id;

-- 3. Constraints (a primary key or unique constraint renames its index too).
alter table private.email_outbox rename constraint email_outbox_song_id_fkey to email_outbox_track_id_fkey;
alter table public.comments rename constraint comments_song_id_fkey to comments_track_id_fkey;
alter table public.comments rename constraint comments_song_id_version_id_fkey to comments_track_id_version_id_fkey;
alter table public.versions rename constraint mix_versions_created_by_fkey to versions_created_by_fkey;
alter table public.versions rename constraint mix_versions_duration_ms_range to versions_duration_ms_range;
alter table public.versions rename constraint mix_versions_integrated_lufs_needs_peak to versions_integrated_lufs_needs_peak;
alter table public.versions rename constraint mix_versions_integrated_lufs_range to versions_integrated_lufs_range;
alter table public.versions rename constraint mix_versions_loudness_shape to versions_loudness_shape;
alter table public.versions rename constraint mix_versions_mime_type_check to versions_mime_type_check;
alter table public.versions rename constraint mix_versions_name_length to versions_name_length;
alter table public.versions rename constraint mix_versions_object_key_key to versions_object_key_key;
alter table public.versions rename constraint mix_versions_original_filename_check to versions_original_filename_check;
alter table public.versions rename constraint mix_versions_pcm_md5_format to versions_pcm_md5_format;
alter table public.versions rename constraint mix_versions_peaks_shape to versions_peaks_shape;
alter table public.versions rename constraint mix_versions_pkey to versions_pkey;
alter table public.versions rename constraint mix_versions_playback_all_or_none to versions_playback_all_or_none;
alter table public.versions rename constraint mix_versions_playback_clipped_check to versions_playback_clipped_check;
alter table public.versions rename constraint mix_versions_playback_kind_check to versions_playback_kind_check;
alter table public.versions rename constraint mix_versions_playback_lossless_unclipped to versions_playback_lossless_unclipped;
alter table public.versions rename constraint mix_versions_playback_object_key_key to versions_playback_object_key_key;
alter table public.versions rename constraint mix_versions_playback_only_aiff to versions_playback_only_aiff;
alter table public.versions rename constraint mix_versions_playback_sha256_format to versions_playback_sha256_format;
alter table public.versions rename constraint mix_versions_playback_size_check to versions_playback_size_check;
alter table public.versions rename constraint mix_versions_sample_peak_dbfs_range to versions_sample_peak_dbfs_range;
alter table public.versions rename constraint mix_versions_sha256_format to versions_sha256_format;
alter table public.versions rename constraint mix_versions_size_bytes_check to versions_size_bytes_check;
alter table public.versions rename constraint mix_versions_song_id_fkey to versions_track_id_fkey;
alter table public.versions rename constraint mix_versions_song_id_id_key to versions_track_id_id_key;
alter table public.versions rename constraint mix_versions_song_id_version_number_key to versions_track_id_version_number_key;
alter table public.versions rename constraint mix_versions_source_bits_check to versions_source_bits_check;
alter table public.versions rename constraint mix_versions_source_format_bits to versions_source_format_bits;
alter table public.versions rename constraint mix_versions_source_format_kind to versions_source_format_kind;
alter table public.versions rename constraint mix_versions_source_format_only_copy to versions_source_format_only_copy;
alter table public.versions rename constraint mix_versions_source_format_pair to versions_source_format_pair;
alter table public.versions rename constraint mix_versions_source_sample_format_check to versions_source_sample_format_check;
alter table public.versions rename constraint mix_versions_version_number_check to versions_version_number_check;
alter table public.review_actions rename constraint review_actions_song_id_fkey to review_actions_track_id_fkey;
alter table public.review_actions rename constraint review_actions_song_id_version_id_fkey to review_actions_track_id_version_id_fkey;
alter table public.tracks rename constraint songs_created_by_fkey to tracks_created_by_fkey;
alter table public.tracks rename constraint songs_current_version_fkey to tracks_current_version_fkey;
alter table public.tracks rename constraint songs_next_version_number_check to tracks_next_version_number_check;
alter table public.tracks rename constraint songs_pkey to tracks_pkey;
alter table public.tracks rename constraint songs_project_fkey to tracks_project_fkey;
alter table public.tracks rename constraint songs_title_check to tracks_title_check;
alter table public.tracks rename constraint songs_workspace_id_fkey to tracks_workspace_id_fkey;

-- 4. Indexes that don't back a constraint.
alter index public.comments_song_idx rename to comments_track_idx;
alter index public.review_actions_song_idx rename to review_actions_track_idx;
alter index public.songs_project_position_idx rename to tracks_project_position_idx;
alter index public.songs_workspace_created_idx rename to tracks_workspace_created_idx;

-- 5. Triggers. They fire in name order; every renamed trigger keeps its place (all on one table share the prefix).
alter trigger mix_versions_after_delete on public.versions rename to versions_after_delete;
alter trigger mix_versions_claim_number on public.versions rename to versions_claim_number;
alter trigger mix_versions_enqueue_email on public.versions rename to versions_enqueue_email;
alter trigger mix_versions_make_current on public.versions rename to versions_make_current;
alter trigger songs_append_position on public.tracks rename to tracks_append_position;
alter trigger songs_start_version_counter on public.tracks rename to tracks_start_version_counter;

-- 6. Policy names.
alter policy "song members and active grantees read comments" on public.comments rename to "track members and active grantees read comments";
alter policy "song members and guests with comments on comment as themselves" on public.comments rename to "track members and guests with comments on comment as themselves";
alter policy "members and active grantees can read mix versions" on public.versions rename to "members and active grantees can read versions";
alter policy "members can add mix versions as themselves" on public.versions rename to "members can add versions as themselves";
alter policy "members can delete mix versions" on public.versions rename to "members can delete versions";
alter policy "members can rename mix versions" on public.versions rename to "members can rename versions";
alter policy "members read their songs' review actions" on public.review_actions rename to "members read their tracks' review actions";
alter policy "members and project guests can read songs" on public.tracks rename to "members and project guests can read tracks";
alter policy "members can create songs as themselves" on public.tracks rename to "members can create tracks as themselves";
alter policy "members can delete their workspace's songs" on public.tracks rename to "members can delete their workspace's tracks";
alter policy "members can update a song" on public.tracks rename to "members can update a track";

-- 7. Functions. Bodies are stored as text, so every function that names songs, mix_versions or song_id is
-- re-created. Bodies aren't checked until the end of the migration (they call each other by their new names).
set check_function_bodies = off;

-- 7a. Renamed trigger function: the trigger keeps pointing at it, so rename in place and replace the body.
alter function private.append_song_position() rename to append_track_position;
CREATE OR REPLACE FUNCTION private.append_track_position()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if (select auth.uid()) is null
     or private.is_member((select p.workspace_id from public.projects p where p.id = new.project_id)) then
    perform 1 from public.projects p where p.id = new.project_id for no key update;
  end if;
  select coalesce(max(s.position), 0) + 1 into new.position from public.tracks s where s.project_id = new.project_id;
  return new;
end;
$function$;
comment on function private.append_track_position() is 'Trigger function for tracks_append_position: for a member (or a caller with no user) locks the project row, then puts a new track at the end (max position + 1), whatever the insert sent. ADR 0017, #199, #261. See docs/database.md.';

-- 7b. Renamed helpers (new names and parameters): create them, repoint the policies that call the old ones, then
-- drop the old ones. Grants and comments are re-applied, since a new function starts without them.
CREATE OR REPLACE FUNCTION private.is_track_member(tid uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (select 1 from public.tracks s where s.id = tid and private.is_member(s.workspace_id));
$function$;
revoke all on function private.is_track_member(uuid) from public, anon, authenticated, service_role;
grant execute on function private.is_track_member(uuid) to authenticated;
comment on function private.is_track_member(uuid) is 'Policy helper: the caller is a member of the track''s workspace. ADR 0005. See docs/database.md.';

CREATE OR REPLACE FUNCTION private.can_access_track(tid uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (
    select 1 from public.tracks s
    where s.id = tid and (private.is_member(s.workspace_id) or private.has_project_grant(s.project_id))
  );
$function$;
revoke all on function private.can_access_track(uuid) from public, anon, authenticated, service_role;
grant execute on function private.can_access_track(uuid) to authenticated;
comment on function private.can_access_track(uuid) is 'Policy helper: the caller is a member of the track''s workspace or holds a live grant on its project. ADR 0005, #20. See docs/database.md.';

CREATE OR REPLACE FUNCTION private.can_comment_on_track(tid uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (
    select 1 from public.tracks s
    where s.id = tid
      and (private.is_member(s.workspace_id)
           or exists (select 1
                      from public.project_access a
                      join public.share_links l on l.id = a.share_link_id and l.project_id = a.project_id
                      where a.project_id = s.project_id
                        and a.user_id = (select auth.uid())
                        and l.revoked_at is null
                        and (l.expires_at is null or l.expires_at > now())
                        and l.clients_can_comment))
  );
$function$;
revoke all on function private.can_comment_on_track(uuid) from public, anon, authenticated, service_role;
grant execute on function private.can_comment_on_track(uuid) to authenticated;
comment on function private.can_comment_on_track(uuid) is 'Policy helper: the caller is a member of the track''s workspace, or holds a grant on its project whose link is live and has clients_can_comment on. #230. See docs/database.md.';

alter policy "track members and active grantees read comments" on public.comments using (private.can_access_track(track_id));
alter policy "track members and guests with comments on comment as themselves" on public.comments with check ((private.can_comment_on_track(track_id) AND (author_user_id = ( SELECT auth.uid() AS uid))));
alter policy "members and active grantees can read versions" on public.versions using (private.can_access_track(track_id));
drop function private.is_song_member(uuid);
drop function private.can_access_song(uuid);
drop function private.can_comment_on_song(uuid);

-- 7c. Same name, renamed parameters or output columns: drop and create, then re-apply grants and comments.
drop function private.may_moderate_comment(uuid, uuid);
CREATE OR REPLACE FUNCTION private.may_moderate_comment(c_track_id uuid, c_author uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(c_author = (select auth.uid()) and private.can_comment_on_track(c_track_id), false)
      or private.is_track_member(c_track_id);
$function$;
revoke all on function private.may_moderate_comment(uuid, uuid) from public, anon, authenticated, service_role;
comment on function private.may_moderate_comment(uuid, uuid) is 'The caller may delete, resolve or reopen a comment: its author while they may comment on the track (a live grant and comments on, #230), or a studio member. Never null. ADR 0013. See docs/database.md.';

drop function public.reorder_tracks(uuid, uuid[]);
CREATE OR REPLACE FUNCTION public.reorder_tracks(project_id uuid, track_ids uuid[])
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  pid uuid := reorder_tracks.project_id;
  ws uuid;
begin
  -- Authorization before the lock, so a non-member can't hold a stranger's project row even briefly. The same error
  -- for a project that doesn't exist and one the caller isn't a member of: a non-member learns nothing.
  select p.workspace_id into ws from public.projects p where p.id = pid;
  if ws is null or not private.is_member(ws) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  perform 1 from public.projects p where p.id = pid for no key update;

  -- Exactly the project's tracks, each once. A page loaded before a track was added or deleted is refused rather than
  -- silently dropping or keeping a track out of order.
  if track_ids is null
     or array_position(track_ids, null) is not null
     or cardinality(track_ids) <> (select count(distinct x) from unnest(track_ids) x)
     or cardinality(track_ids) <> (select count(*) from public.tracks s where s.project_id = pid)
     or exists (select 1 from unnest(track_ids) x
                where not exists (select 1 from public.tracks s where s.id = x and s.project_id = pid)) then
    raise exception 'The track list changed. Reload and try again.' using errcode = '22023';
  end if;

  update public.tracks s set position = o.n
  from unnest(track_ids) with ordinality as o(id, n)
  where s.id = o.id and s.project_id = pid and s.position is distinct from o.n;
end;
$function$;
revoke all on function public.reorder_tracks(uuid, uuid[]) from public, anon, authenticated, service_role;
grant execute on function public.reorder_tracks(uuid, uuid[]) to authenticated;
grant execute on function public.reorder_tracks(uuid, uuid[]) to service_role;
comment on function public.reorder_tracks(uuid, uuid[]) is 'API: a member sets the order of every track of a project at once; refuses a stale list (22023). ADR 0016, #261. See docs/database.md.';

drop function public.reorder_versions(uuid, uuid[]);
CREATE OR REPLACE FUNCTION public.reorder_versions(track_id uuid, version_ids uuid[])
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  sid uuid := reorder_versions.track_id;
  ws uuid;
begin
  -- Authorization before the lock, so a non-member can't hold a stranger's track row even briefly. The same error for
  -- a track that doesn't exist and one the caller isn't a member of: a non-member learns nothing.
  select s.workspace_id into ws from public.tracks s where s.id = sid;
  if ws is null or not private.is_member(ws) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  perform 1 from public.tracks s where s.id = sid for no key update;

  -- Exactly the track's versions, each once: a dialog opened before an upload or a delete is refused.
  if version_ids is null
     or array_position(version_ids, null) is not null
     or cardinality(version_ids) <> (select count(distinct x) from unnest(version_ids) x)
     or cardinality(version_ids) <> (select count(*) from public.versions v where v.track_id = sid)
     or exists (select 1 from unnest(version_ids) x
                where not exists (select 1 from public.versions v where v.id = x and v.track_id = sid)) then
    raise exception 'The version list changed. Reload and try again.' using errcode = '22023';
  end if;

  -- Top first: the first id gets n, the last 1.
  update public.versions v set position = cardinality(version_ids) + 1 - o.n
  from unnest(version_ids) with ordinality as o(id, n)
  where v.id = o.id and v.track_id = sid and v.position is distinct from cardinality(version_ids) + 1 - o.n;
end;
$function$;
revoke all on function public.reorder_versions(uuid, uuid[]) from public, anon, authenticated, service_role;
grant execute on function public.reorder_versions(uuid, uuid[]) to authenticated;
grant execute on function public.reorder_versions(uuid, uuid[]) to service_role;
comment on function public.reorder_versions(uuid, uuid[]) is 'API: a member sets the order of every version of a track at once, top first; refuses a stale list (22023). ADR 0016, #248. See docs/database.md.';

drop function public.project_approval_record(uuid);
CREATE OR REPLACE FUNCTION public.project_approval_record(p_project_id uuid)
 RETURNS TABLE(action_id uuid, track_id uuid, version_number integer, action text, created_at timestamp with time zone, display_name text, recorder text, note text, file_sha256 text, withdrawn_at timestamp with time zone, withdrawn_by text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with me as (select (select auth.uid()) as id, private.is_project_member(p_project_id) as member)
  select
    a.id,
    a.track_id,
    v.version_number,
    a.action,
    a.created_at,
    a.display_name,
    private.recorder_label(a.recorded_by, me.member),
    case when me.member or (sub.actor_id = me.id and sub.recorded_by is null) then sub.note end,
    a.file_sha256,
    w.created_at,
    case when w.id is null then null
         when w.recorded_by is null then w.display_name
         else private.recorder_label(w.recorded_by, me.member) end
  from public.review_actions a
  join public.tracks s on s.id = a.track_id
  join public.versions v on v.track_id = a.track_id and v.id = a.version_id
  left join public.review_submissions sub on sub.id = a.submission_id
  left join public.review_actions w on w.withdraws_action_id = a.id
  cross join me
  where s.project_id = p_project_id
    and a.action <> 'withdraw'
    and private.can_access_track(s.id)
  order by a.created_at, a.id;
$function$;
revoke all on function public.project_approval_record(uuid) from public, anon, authenticated, service_role;
grant execute on function public.project_approval_record(uuid) to authenticated;
grant execute on function public.project_approval_record(uuid) to service_role;
comment on function public.project_approval_record(uuid) is 'API: the approval record of a project the caller can access (member, or guest with a live grant): every approval and change request oldest first, withdrawals folded into the approval they withdrew; display names and recorder labels only, never user ids; a guest sees only their own overall notes. #235, ADR 0020. See docs/database.md.';

drop function public.project_review_status(uuid);
CREATE OR REPLACE FUNCTION public.project_review_status(p_project_id uuid)
 RETURNS TABLE(track_id uuid, current_version_id uuid, current_version_number integer, approved_version_number integer, approved_by text, approved_recorder text, also_approved text[], requested_by text[], requests jsonb, my_approval_id uuid, live_approvals jsonb, withdrawn jsonb)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with me as (select (select auth.uid()) as id, private.is_project_member(p_project_id) as member),
  live as (
    select a.* from public.review_actions a
    join public.tracks s on s.id = a.track_id
    where s.project_id = p_project_id and a.action = 'approve'
      and not exists (select 1 from public.review_actions w where w.withdraws_action_id = a.id)
  )
  select
    s.id,
    s.current_version_id,
    cv.version_number,
    (select max(v.version_number) from live l join public.versions v on v.id = l.version_id
      where l.track_id = s.id),
    first.display_name,
    private.recorder_label(first.recorded_by, me.member),
    coalesce((select array_agg(l.display_name order by l.created_at, l.id) from (
      select l.* from live l where l.track_id = s.id and l.version_id = s.current_version_id
      order by l.created_at, l.id offset 1) l), '{}'),
    coalesce((select array_agg(r.display_name order by r.created_at, r.id) from public.review_actions r
      where r.track_id = s.id and r.version_id = s.current_version_id and r.action = 'request_changes'), '{}'),
    coalesce((select jsonb_agg(jsonb_build_object('name', r.display_name,
                                                  'recorder', private.recorder_label(r.recorded_by, me.member))
                               order by r.created_at, r.id)
      from public.review_actions r
      where r.track_id = s.id and r.version_id = s.current_version_id and r.action = 'request_changes'), '[]'::jsonb),
    (select l.id from live l where l.track_id = s.id and l.version_id = s.current_version_id
       and l.actor_id = me.id and l.recorded_by is null order by l.created_at limit 1),
    case when me.member then coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'name', l.display_name) order by l.created_at, l.id)
      from live l where l.track_id = s.id and l.version_id = s.current_version_id), '[]'::jsonb) end,
    (select jsonb_build_object('name', a.display_name, 'approved_at', a.created_at, 'withdrawn_at', w.created_at)
       from public.review_actions w
       join public.review_actions a on a.id = w.withdraws_action_id
      where w.track_id = s.id and w.version_id = s.current_version_id and w.action = 'withdraw'
      order by w.created_at desc, w.id desc limit 1)
  from public.tracks s
  cross join me
  left join public.versions cv on cv.track_id = s.id and cv.id = s.current_version_id
  left join lateral (
    select l.display_name, l.recorded_by from live l where l.track_id = s.id and l.version_id = s.current_version_id
    order by l.created_at, l.id limit 1
  ) first on true
  where s.project_id = p_project_id
    and private.can_access_track(s.id);
$function$;
revoke all on function public.project_review_status(uuid) from public, anon, authenticated, service_role;
grant execute on function public.project_review_status(uuid) to authenticated;
grant execute on function public.project_review_status(uuid) to service_role;
comment on function public.project_review_status(uuid) is 'API: review status of every track of a project the caller can access, with display names only; change requests carry no note (#292); the latest withdrawn approval of the current version (#235); the newest version with a live approval, computed (#374). ADR 0020, #93, #178. See docs/database.md.';

-- 7d. Every other function whose body names the old tables or columns: same signature, new body.
CREATE OR REPLACE FUNCTION private.stamp_comment_author()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  profile_name text;
begin
  new.author_is_studio := new.author_user_id is not null and exists (
    select 1
    from public.tracks s
    join public.workspace_members m on m.workspace_id = s.workspace_id
    where s.id = new.track_id and m.user_id = new.author_user_id
  );
  if new.author_is_studio then
    select p.display_name into profile_name from public.profiles p where p.user_id = new.author_user_id;
    if profile_name is not null then
      new.author_name := profile_name;
    end if;
  end if;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION private.make_new_version_current()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  update public.tracks s set current_version_id = new.id where s.id = new.track_id;
  return null;
end;
$function$;
comment on function private.make_new_version_current() is 'Trigger function for versions_make_current: a new upload becomes the track''s current version. #90, #138. See docs/database.md.';

CREATE OR REPLACE FUNCTION public.edit_comment(comment_id uuid, new_body text)
 RETURNS comments
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  c public.comments%rowtype;
  trimmed text := btrim(coalesce(new_body, ''));
begin
  select * into c from public.comments where id = comment_id for update;
  if not found or c.author_user_id is null or c.author_user_id is distinct from (select auth.uid())
     or not private.can_comment_on_track(c.track_id) then
    raise exception 'Comment not found or not allowed' using errcode = '42501';
  end if;
  if char_length(trimmed) not between 1 and 2000 then
    raise exception 'A comment is 1 to 2000 characters' using errcode = '23514';
  end if;
  -- Saving the same text isn't an edit.
  if trimmed = c.body then
    return c;
  end if;
  update public.comments set body = trimmed, edited_at = now() where id = comment_id returning * into c;
  return c;
end;
$function$;
comment on function public.edit_comment(uuid, text) is 'API: the author changes a comment''s body and edited_at, while they may comment on the track (a studio member, or a live grant with comments on, #230). ADR 0013, #121. See docs/database.md.';

CREATE OR REPLACE FUNCTION public.delete_comment(comment_id uuid)
 RETURNS comments
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  c public.comments%rowtype;
begin
  select * into c from public.comments where id = comment_id for update;
  if not found or not private.may_moderate_comment(c.track_id, c.author_user_id) then
    raise exception 'Comment not found or not allowed' using errcode = '42501';
  end if;
  delete from public.comments where id = comment_id;
  return c;
end;
$function$;

CREATE OR REPLACE FUNCTION public.resolve_comment(comment_id uuid)
 RETURNS comments
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  uid uuid := (select auth.uid());
  c public.comments%rowtype;
  name text;
begin
  select * into c from public.comments where id = comment_id for update;
  if not found or not private.may_moderate_comment(c.track_id, c.author_user_id) then
    raise exception 'Comment not found or not allowed' using errcode = '42501';
  end if;
  -- Already resolved: keep who resolved it first.
  if c.resolved_at is not null then
    return c;
  end if;
  -- A studio member resolves under their profile name (as they comment, ADR 0011); the author under the name on
  -- the comment. A member without a profile yet shows as "Studio".
  if private.is_track_member(c.track_id) then
    select p.display_name into name from public.profiles p where p.user_id = uid;
    name := coalesce(name, case when c.author_user_id = uid then c.author_name end, 'Studio');
  else
    name := c.author_name;
  end if;
  update public.comments set resolved_at = now(), resolved_by = uid, resolved_by_name = name
  where id = comment_id returning * into c;
  return c;
end;
$function$;

CREATE OR REPLACE FUNCTION public.reopen_comment(comment_id uuid)
 RETURNS comments
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  c public.comments%rowtype;
begin
  select * into c from public.comments where id = comment_id for update;
  if not found or not private.may_moderate_comment(c.track_id, c.author_user_id) then
    raise exception 'Comment not found or not allowed' using errcode = '42501';
  end if;
  update public.comments set resolved_at = null, resolved_by = null, resolved_by_name = null
  where id = comment_id returning * into c;
  return c;
end;
$function$;

CREATE OR REPLACE FUNCTION private.enqueue_comment_email()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if new.author_is_studio then
    return null;
  end if;
  insert into private.email_outbox (kind, recipient_user_id, track_id, comment_id)
  select 'client_commented', m.user_id, new.track_id, new.id
  from public.tracks s
  join public.workspace_members m on m.workspace_id = s.workspace_id
  where s.id = new.track_id;
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION public.email_claim_batch(p_key text, p_limit integer DEFAULT 50)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  c_window   constant interval := interval '10 minutes'; -- comments: batching window; comments and versions: the gap
  c_quiet    constant interval := interval '10 minutes'; -- versions: no new version for this long
  c_longest  constant interval := interval '1 hour';     -- versions: or this long after the first
  c_daily    constant int := 20;  -- emails per recipient per rolling 24 hours
  c_total    constant int := 50;  -- emails in total per rolling 24 hours
  c_clients  constant int := 20;  -- of which to clients' addresses (#262), so the studio's own emails always fit
  c_attempts constant int := 5;
  c_lease    constant interval := interval '5 minutes';
  v_claim    uuid := gen_random_uuid();
  v_total_left int;
  v_client_left int;
  v_to       text;  -- a client's address, read now (#262)
  v_key      text;  -- what email_sends keeps for it: sha256 of the lower-case address, never the address
  v_unsub    uuid;
  v_review   text;  -- the live link's token
  v_rows_left  int := greatest(coalesce(p_limit, 0), 0);
  g record;
  v_ids uuid[];
  v_send uuid;
  v_recipient_left int;
  v_result jsonb := '[]'::jsonb;
begin
  if not private.email_key_ok(p_key) then
    return '[]'::jsonb;
  end if;
  -- One claim at a time, so each sees the leases and email_sends entries the previous one committed.
  perform pg_advisory_xact_lock(hashtext('mixdown.email_claim_batch'));

  delete from private.email_sends where sent_at < now() - interval '30 days';

  -- Drop (mark sent without sending) rows whose recipient is no longer a member of the track's or project's studio.
  update private.email_outbox o set sent_at = now(), last_error = 'recipient is no longer a member'
  where o.sent_at is null and o.recipient_user_id is not null
    and not exists (
      select 1 from public.workspace_members m
      where m.user_id = o.recipient_user_id
        and m.workspace_id = coalesce(
          (select s.workspace_id from public.tracks s where s.id = o.track_id),
          (select p.workspace_id from public.projects p where p.id = o.project_id))
    );
  -- Version rows: drop those of a project archived since, and those whose version a newer upload of the same track
  -- replaced (that upload has its own row, unless the recipient uploaded it). Making an older version current (#90)
  -- isn't a replacement: the row stays.
  update private.email_outbox o set sent_at = now(), last_error = 'project archived'
  where o.sent_at is null and o.kind = 'version_uploaded'
    and exists (select 1 from public.projects p where p.id = o.project_id and p.archived_at is not null);
  update private.email_outbox o set sent_at = now(), last_error = 'replaced by a newer version'
  where o.sent_at is null and o.kind = 'version_uploaded'
    and exists (
      select 1 from public.versions v join public.versions newer
        on newer.track_id = v.track_id and newer.version_number > v.version_number
      where v.id = o.version_id);
  -- Client rows (#262): drop those whose grant lost its address or its live link (revoked, expired).
  update private.email_outbox o set sent_at = now(), last_error = 'client has no address or live link'
  where o.sent_at is null and o.recipient_access_user_id is not null
    and not exists (
      select 1 from public.project_access a
      join public.share_links l on l.id = a.share_link_id and l.project_id = a.project_id
      where a.project_id = o.project_id and a.user_id = o.recipient_access_user_id and a.notify_email is not null
        and l.revoked_at is null and (l.expires_at is null or l.expires_at > now()));

  v_total_left := c_total - (select count(*) from private.email_sends where sent_at > now() - interval '24 hours');
  v_client_left := c_clients - (select count(*) from private.email_sends
                                where sent_at > now() - interval '24 hours' and kind = 'version_uploaded'
                                  and recipient_email is not null);

  -- Groups ready to go, oldest first. "Sendable": unsent, under the attempt limit, no active lease, past its backoff.
  -- Comment groups wait for their window to close; version groups for 10 quiet minutes or an hour; review groups (one
  -- row each) go at once.
  for g in
    select o.kind, o.recipient_user_id, o.recipient_email, o.recipient_access_user_id, o.track_id, o.project_id,
           o.submission_id, min(o.created_at) as oldest, count(*) as n_rows
    from private.email_outbox o
    where o.sent_at is null and o.attempts < c_attempts
      and (o.claimed_until is null or o.claimed_until < now())
      and (o.next_attempt_at is null or o.next_attempt_at <= now())
    group by o.kind, o.recipient_user_id, o.recipient_email, o.recipient_access_user_id, o.track_id, o.project_id,
             o.submission_id
    having case o.kind
      when 'client_commented' then min(o.created_at) <= now() - c_window
      when 'version_uploaded' then max(o.created_at) <= now() - c_quiet or min(o.created_at) <= now() - c_longest
      else true end
    order by min(o.created_at)
  loop
    exit when v_total_left <= 0 or v_rows_left <= 0;
    -- A version email lists every track at once: a group the rows left can't hold waits for the next claim (unless
    -- it's bigger than a whole claim, when it goes in parts).
    continue when g.kind = 'version_uploaded' and g.n_rows > v_rows_left
      and v_rows_left < greatest(coalesce(p_limit, 0), 0);

    -- A client's address and links, read now (#262); dropped above if gone. Client emails share a sub-budget.
    v_to := g.recipient_email;
    v_key := g.recipient_email;
    v_unsub := null;
    v_review := null;
    if g.recipient_access_user_id is not null then
      continue when v_client_left <= 0;
      select a.notify_email, a.notify_token, l.token into v_to, v_unsub, v_review
      from public.project_access a
      join public.share_links l on l.id = a.share_link_id and l.project_id = a.project_id
      where a.project_id = g.project_id and a.user_id = g.recipient_access_user_id and a.notify_email is not null
        and l.revoked_at is null and (l.expires_at is null or l.expires_at > now());
      continue when v_to is null;
      v_key := 'sha256:' || encode(sha256(convert_to(lower(v_to), 'UTF8')), 'hex');
      -- One email per address and project: this grant's rows for versions that another grant's email to the same
      -- address (the client's other device) already listed, and that was sent, are dropped. While that email is in
      -- flight, the gap below (by address) holds this group; if it fails, its rows aren't sent and nothing is dropped.
      update private.email_outbox o set sent_at = now(), last_error = 'sent to the same address from another grant'
      where o.sent_at is null and o.kind = 'version_uploaded' and o.project_id = g.project_id
        and o.recipient_access_user_id = g.recipient_access_user_id
        and (o.claimed_until is null or o.claimed_until < now())
        and exists (
          select 1 from private.email_outbox o2
          where o2.version_id = o.version_id and o2.kind = 'version_uploaded'
            and o2.recipient_access_user_id <> g.recipient_access_user_id
            and o2.sent_at is not null and o2.last_error is null
            -- …and that email went to this address (the hash logged at send time, not the grant's address now).
            and exists (select 1 from private.email_sends e
                        where e.id = o2.send_id and e.recipient_email = v_key));
      continue when found;  -- any rows left wait for the next claim (the gap holds them meanwhile)
    end if;

    -- The gap: this recipient and track (comments) or project (versions) was mailed, or is being mailed, less than
    -- 10 minutes ago.
    continue when g.kind = 'client_commented' and exists (
      select 1 from private.email_sends e
      where e.track_id = g.track_id and e.sent_at > now() - c_window
        and e.recipient_user_id is not distinct from g.recipient_user_id
        and e.recipient_email is not distinct from v_key
    );
    continue when g.kind = 'version_uploaded' and exists (
      select 1 from private.email_sends e
      where e.kind = 'version_uploaded' and e.project_id = g.project_id and e.sent_at > now() - c_window
        and e.recipient_user_id is not distinct from g.recipient_user_id
        and e.recipient_email is not distinct from v_key
    );
    -- This recipient's daily budget.
    v_recipient_left := c_daily - (
      select count(*) from private.email_sends e
      where e.sent_at > now() - interval '24 hours'
        and e.recipient_user_id is not distinct from g.recipient_user_id
        and e.recipient_email is not distinct from v_key
    );
    continue when v_recipient_left <= 0;

    -- Lock this group's sendable rows (skip any another claim holds), up to the rows left in p_limit.
    v_send := gen_random_uuid();
    with picked as (
      select o.id from private.email_outbox o
      where o.kind = g.kind
        and o.track_id is not distinct from g.track_id
        and o.project_id is not distinct from g.project_id
        and o.submission_id is not distinct from g.submission_id
        and o.recipient_user_id is not distinct from g.recipient_user_id
        and o.recipient_email is not distinct from g.recipient_email
        and o.recipient_access_user_id is not distinct from g.recipient_access_user_id
        and o.sent_at is null and o.attempts < c_attempts
        and (o.claimed_until is null or o.claimed_until < now())
        and (o.next_attempt_at is null or o.next_attempt_at <= now())
      order by o.created_at
      limit v_rows_left
      for update skip locked
    ), claimed as (
      update private.email_outbox o
      set claimed_until = now() + c_lease, claim_id = v_claim, send_id = v_send, attempts = o.attempts + 1
      from picked where o.id = picked.id
      returning o.id
    )
    select array_agg(id) into v_ids from claimed;
    continue when v_ids is null;

    insert into private.email_sends (id, kind, recipient_user_id, recipient_email, track_id, project_id, claim_id)
    values (v_send, g.kind, g.recipient_user_id, v_key, g.track_id, g.project_id, v_claim);
    v_total_left := v_total_left - 1;
    if g.recipient_access_user_id is not null then
      v_client_left := v_client_left - 1;
    end if;
    v_rows_left := v_rows_left - cardinality(v_ids);

    v_result := v_result || jsonb_build_array(jsonb_build_object(
      'send_id', v_send,
      'claim_id', v_claim,
      'kind', g.kind,
      'recipient_user_id', g.recipient_user_id,
      'to', coalesce(v_to, (select u.email from auth.users u where u.id = g.recipient_user_id)),
      -- A client's email (#262): the live review link's token and the unsubscribe token.
      'client', g.recipient_access_user_id is not null,
      'review_token', v_review,
      'unsubscribe_token', v_unsub,
      'track_id', g.track_id,
      'track_title', (select s.title from public.tracks s where s.id = g.track_id),
      'project_id', g.project_id,
      'project_title', (select p.title from public.projects p where p.id = g.project_id),
      'studio', (select w.name from public.workspaces w where w.id = coalesce(
        (select s.workspace_id from public.tracks s where s.id = g.track_id),
        (select p.workspace_id from public.projects p where p.id = g.project_id))),
      'outbox_ids', to_jsonb(v_ids),
      -- Each comment's current text (an edit shows; a deleted comment took its row with it).
      'comments', coalesce((
        select jsonb_agg(jsonb_build_object(
          'version_number', v.version_number, 'at_ms', c.at_ms, 'body', c.body,
          'author_name', c.author_name, 'created_at', c.created_at)
          order by c.created_at)
        from private.email_outbox o
        join public.comments c on c.id = o.comment_id
        join public.versions v on v.id = c.version_id
        where o.id = any(v_ids)
      ), '[]'::jsonb),
      'review', case when g.submission_id is not null
        then private.email_review_payload(g.submission_id, g.kind = 'project_approved') end,
      'versions', case when g.kind = 'version_uploaded' then private.email_version_payload(v_ids) end
    ));
  end loop;
  return v_result;
end;
$function$;

CREATE OR REPLACE FUNCTION public.withdraw_approval(p_action_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  uid    uuid := (select auth.uid());
  a      public.review_actions%rowtype;
  s      public.tracks%rowtype;
  member boolean;
  wid    uuid;
begin
  if uid is null then
    raise exception 'Sign in required' using errcode = '42501';
  end if;
  select * into a from public.review_actions where id = p_action_id;
  if not found then
    raise exception 'No such approval' using errcode = '42501';
  end if;
  select * into s from public.tracks where id = a.track_id for update;
  member := private.is_member(s.workspace_id);
  if not (member or (a.actor_id = uid and a.recorded_by is null and private.has_project_grant(s.project_id))) then
    raise exception 'Only the person who approved, or the studio, can withdraw it' using errcode = '42501';
  end if;
  if a.action <> 'approve' or exists (select 1 from public.review_actions w where w.withdraws_action_id = a.id) then
    raise exception 'That approval is already withdrawn' using errcode = '22023';
  end if;

  insert into public.review_actions (track_id, version_id, action, withdraws_action_id, actor_id, display_name, recorded_by)
  values (a.track_id, a.version_id, 'withdraw', a.id, uid,
          -- profiles.display_name only trims spaces (its own check); trim it here so this table's check holds.
          case when member then coalesce(nullif(private.trim_ws((select p.display_name from public.profiles p
                                                                 where p.user_id = uid)), ''), 'Studio')
               else a.display_name end,
          case when member then uid end)
  returning id into wid;

  return wid;
end;
$function$;

CREATE OR REPLACE FUNCTION private.review_action_file_sha256()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  new.file_sha256 := (select v.sha256 from public.versions v where v.id = new.version_id);
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION private.project_approved_versions(p_project_id uuid)
 RETURNS uuid[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case when count(*) > 0 and bool_and(exists (
      select 1 from public.review_actions a
      where a.track_id = s.id and a.version_id = s.current_version_id and a.action = 'approve'
        and not exists (select 1 from public.review_actions w where w.withdraws_action_id = a.id)))
    then array_agg(s.current_version_id order by s.id) end
  from public.tracks s
  where s.project_id = p_project_id and s.current_version_id is not null;
$function$;

CREATE OR REPLACE FUNCTION private.forget_project_approval()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  pid uuid := (select s.project_id from public.tracks s where s.id = new.track_id);
begin
  if private.project_approved_versions(pid) is null then
    delete from private.project_approval_mail m where m.project_id = pid;
  end if;
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION private.email_review_payload(p_submission_id uuid, p_all boolean)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with r as (select * from public.review_submissions where id = p_submission_id),
  t as (
    select s.*, row_number() over (order by s.position nulls last, s.created_at, s.id) as n
    from public.tracks s where s.project_id = (select project_id from r)
  )
  select jsonb_build_object(
    'display_name', r.display_name,
    'note', r.note,
    'created_at', r.created_at,
    'recorder', private.recorder_label(r.recorded_by, true),
    'arrived_via', r.arrived_via,
    'track_count', (select count(*) from t where t.current_version_id is not null),  -- tracks with a mix
    -- This review's verdicts.
    'verdicts', coalesce((
      select jsonb_agg(jsonb_build_object('n', t.n, 'track_id', t.id, 'title', t.title, 'version_number', v.version_number,
                                          'verdict', a.action,
                                          'open_comments', (select count(*) from public.comments c
                                                            where c.track_id = a.track_id and c.version_id = a.version_id
                                                              and c.resolved_at is null)) order by t.n)
      from public.review_actions a
      join t on t.id = a.track_id
      join public.versions v on v.id = a.version_id
      where a.submission_id = r.id), '[]'::jsonb),
    -- For "all approved": every track, its current version and its counting approval.
    'tracks', case when p_all then coalesce((
      select jsonb_agg(jsonb_build_object('n', t.n, 'title', t.title, 'version_number', v.version_number,
                                          'approved_by', f.display_name,
                                          'recorder', private.recorder_label(f.recorded_by, true)) order by t.n)
      from t
      join public.versions v on v.id = t.current_version_id
      left join lateral (
        select a.display_name, a.recorded_by from public.review_actions a
        where a.track_id = t.id and a.version_id = t.current_version_id and a.action = 'approve'
          and not exists (select 1 from public.review_actions w where w.withdraws_action_id = a.id)
        order by a.created_at, a.id limit 1
      ) f on true), '[]'::jsonb) end
  )
  from r;
$function$;

CREATE OR REPLACE FUNCTION private.after_versions_deleted()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  sid uuid;
begin
  for sid in select distinct o.track_id from old_versions o order by 1 loop
    -- Lock the track first (delete_version already holds it; re-locking is a no-op), so two direct deletes racing on
    -- the last two versions serialize: the second counts after the first commits. Read past RLS (definer): a track
    -- the caller can't see still counts as existing.
    perform 1 from public.tracks s where s.id = sid for no key update;
    continue when not found;
    if not exists (select 1 from public.versions v where v.track_id = sid) then
      raise exception 'a track keeps at least one version; delete the track instead'
        using errcode = 'MX422', detail = sid::text;
    end if;
    update public.tracks s set current_version_id = (
      select v.id from public.versions v where v.track_id = sid order by v.version_number desc limit 1
    )
    where s.id = sid
      and (s.current_version_id is null
           or not exists (select 1 from public.versions v where v.id = s.current_version_id));
  end loop;
  return null;
end;
$function$;
comment on function private.after_versions_deleted() is 'Trigger function for versions_after_delete: refuses deleting a track''s last version (MX422) unless the track is gone, and makes the latest remaining version current if the current one was deleted. ADR 0016, #138. See docs/database.md.';

CREATE OR REPLACE FUNCTION public.delete_version(version_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  vid uuid := delete_version.version_id;
  deleted record;
begin
  -- Track row first (the order reorder_versions uses). FOR NO KEY UPDATE needs the tracks update grant and policy, so a
  -- guest, a non-member, a version already gone, or anyone whose tracks update right was narrowed finds no row.
  perform 1 from public.tracks s
  where s.id = (select v.track_id from public.versions v where v.id = vid)
  for no key update;
  if not found then
    raise exception 'version not found or not allowed' using errcode = '42501';
  end if;

  delete from public.versions v where v.id = vid
  returning v.track_id, v.object_key, v.playback_object_key into deleted;
  if not found then
    raise exception 'version not found or not allowed' using errcode = '42501';
  end if;

  return jsonb_build_object(
    'workspace_id', (select s.workspace_id from public.tracks s where s.id = deleted.track_id),
    'track_id', deleted.track_id,
    'object_key', deleted.object_key,
    'playback_object_key', deleted.playback_object_key
  );
end;
$function$;
comment on function public.delete_version(uuid) is 'API (invoker): locks the track, deletes one version through RLS and the after-delete trigger, and returns {workspace_id, track_id, object_key, playback_object_key} for the R2 deletes. ADR 0016, #138, ADR 0021, #305. See docs/database.md.';

CREATE OR REPLACE FUNCTION private.claim_version_number()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  ws uuid;
  nxt int;
begin
  -- Authorization first: BEFORE ROW triggers run ahead of the insert policy's WITH CHECK, so without this a
  -- non-member or a share-link client would learn that a track exists and its counter, and lock its row.
  select s.workspace_id into ws from public.tracks s where s.id = new.track_id;
  if ws is null or not private.is_member(ws) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  -- NO KEY UPDATE, as make_new_version_current: the FK check on track_id holds KEY SHARE on this row.
  select s.next_version_number into nxt from public.tracks s where s.id = new.track_id for no key update;
  if new.version_number is distinct from nxt then
    raise exception 'version % is taken; the next is %', new.version_number, nxt using errcode = 'unique_violation';
  end if;
  -- An AIFF's playback copy (#305): only a key this upload could have been issued, so the playback route never signs
  -- another track's or workspace's object for this version.
  if new.playback_object_key is not null and new.playback_object_key !~ (
       '^' || ws::text || '/' || new.track_id::text || '/v' || new.version_number::text
       || '-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.play\.flac$') then
    raise exception 'the playback copy must be in this version''s folder' using errcode = '23514';
  end if;
  -- A new AIFF states its own format (#227), so the player can name it. Only on insert: older AIFFs have none.
  if new.playback_object_key is not null and new.source_sample_format is null then
    raise exception 'an AIFF version needs its sample format' using errcode = '23514';
  end if;
  update public.tracks s set next_version_number = nxt + 1 where s.id = new.track_id;
  -- On top of the list (#248), under the same lock as reorder_versions.
  select coalesce(max(v.position), 0) + 1 into new.position from public.versions v where v.track_id = new.track_id;
  return new;
end;
$function$;
comment on function private.claim_version_number() is 'Trigger function for versions_claim_number: refuses non-members (42501), locks the track, refuses any number but tracks.next_version_number (23505), refuses a playback copy key outside the version''s own folder, or an AIFF without its sample format (23514), bumps the counter and puts the upload on top (position). ADR 0016, #138, #248, ADR 0021, #305, #227. See docs/database.md.';

CREATE OR REPLACE FUNCTION private.enqueue_version_email()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  pid uuid;
  ws  uuid;
begin
  select p.id, p.workspace_id into pid, ws
  from public.tracks s join public.projects p on p.id = s.project_id
  where s.id = new.track_id and p.archived_at is null;
  if pid is null then
    return null;  -- archived project (or no project): no email
  end if;
  insert into private.email_outbox (kind, recipient_user_id, project_id, version_id)
  select 'version_uploaded', m.user_id, pid, new.id
  from public.workspace_members m
  where m.workspace_id = ws and m.user_id is distinct from new.created_by;
  insert into private.email_outbox (kind, recipient_access_user_id, project_id, version_id)
  select 'version_uploaded', a.user_id, pid, new.id
  from public.project_access a
  join public.share_links l on l.id = a.share_link_id and l.project_id = a.project_id
  where a.project_id = pid and a.notify_email is not null
    and l.revoked_at is null and (l.expires_at is null or l.expires_at > now());
  return null;
end;
$function$;
comment on function private.enqueue_version_email() is 'Trigger (versions after insert): one version_uploaded outbox row per member of the project''s studio except the uploader, and one per client grant with an address on a live link (#262); none for an archived project. ADR 0014 points 9 and 10, #286. See docs/database.md.';

CREATE OR REPLACE FUNCTION private.email_version_payload(p_ids uuid[])
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with v as (
    select distinct on (mv.track_id) mv.track_id, mv.version_number, mv.name, mv.created_by, mv.created_at
    from private.email_outbox o join public.versions mv on mv.id = o.version_id
    where o.id = any(p_ids)
    order by mv.track_id, mv.version_number desc
  ),
  t as (
    select s.id, s.title, row_number() over (order by s.position nulls last, s.created_at, s.id) as n
    from public.tracks s
    where s.project_id = (select o.project_id from private.email_outbox o where o.id = p_ids[1])
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'n', t.n, 'track_id', t.id, 'title', t.title, 'version_number', v.version_number, 'name', v.name,
      'uploader', coalesce(nullif(private.trim_ws((select p.display_name from public.profiles p where p.user_id = v.created_by)), ''), 'A studio member'),
      'created_at', v.created_at)
    order by t.n), '[]'::jsonb)
  from v join t on t.id = v.track_id;
$function$;

CREATE OR REPLACE FUNCTION private.write_review(p_project_id uuid, p_verdicts jsonb, p_note text, p_name text, p_actor uuid, p_recorder uuid, p_arrived_via text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  nt   text := nullif(private.trim_ws(coalesce(p_note, '')), '');
  vs   jsonb := p_verdicts;
  sub  uuid;
  v    record;
  cur  uuid;
  pid  uuid;
  miss text;  -- change requests with no reason (#292)
begin
  if exists (select 1 from jsonb_array_elements(vs) e
             where jsonb_typeof(e) <> 'object'
                or coalesce(e ->> 'verdict', '') not in ('approve', 'request_changes')
                or coalesce(e ->> 'track_id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                or coalesce(e ->> 'version_id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') then
    raise exception 'Unknown verdict' using errcode = '22023';
  end if;
  if (select count(*) from jsonb_array_elements(vs)) <> (select count(distinct (e ->> 'track_id')::uuid) from jsonb_array_elements(vs) e) then
    raise exception 'One verdict per track' using errcode = '22023';
  end if;
  if jsonb_array_length(vs) = 0 and nt is null then
    raise exception 'The review is empty' using errcode = '22023';
  end if;

  -- Lock every named track (in id order, so two reviews never deadlock), then check it's the project's and current.
  for v in
    select (e ->> 'track_id')::uuid as track_id, (e ->> 'version_id')::uuid as version_id
    from jsonb_array_elements(vs) e order by 1
  loop
    select s.current_version_id, s.project_id into cur, pid from public.tracks s where s.id = v.track_id for update;
    if not found or pid is distinct from p_project_id then
      raise exception 'That track is not in this project' using errcode = '42501';
    end if;
    if cur is distinct from v.version_id then
      raise exception 'stale_version' using errcode = 'MX409', detail = v.track_id::text;
    end if;
  end loop;

  -- Request changes says why (#292): the caller's comment on that version (the recording member's, when recording),
  -- or the overall note.
  if nt is null then
    select string_agg(e ->> 'track_id', ',' order by e ->> 'track_id') into miss from jsonb_array_elements(vs) e
    where e ->> 'verdict' = 'request_changes'
      and not exists (select 1 from public.comments c
                      where c.track_id = (e ->> 'track_id')::uuid and c.version_id = (e ->> 'version_id')::uuid
                        and c.author_user_id = p_actor);
    if miss is not null then
      if p_recorder is null then
        raise exception 'Say what should change: comment on each track you request changes on, or write a note to the studio' using errcode = '22023', detail = miss;
      end if;
      raise exception 'Say what should change: comment on each track marked Request changes, or write it in the note' using errcode = '22023', detail = miss;
    end if;
  end if;

  -- An approval already held and live on that version isn't added again: for a guest, their own ("also approved" is
  -- for other reviewers); when recording, the same client's recorded one (matched by name). If that leaves nothing
  -- (no new verdict, no note), nothing is written.
  select coalesce(jsonb_agg(e), '[]'::jsonb) into vs
  from jsonb_array_elements(vs) e
  where not (e ->> 'verdict' = 'approve' and exists (
    select 1 from public.review_actions a
    where a.track_id = (e ->> 'track_id')::uuid and a.version_id = (e ->> 'version_id')::uuid
      and a.action = 'approve'
      and case when p_recorder is null then a.actor_id = p_actor and a.recorded_by is null
               else a.recorded_by is not null and a.display_name = p_name end
      and not exists (select 1 from public.review_actions w where w.withdraws_action_id = a.id)));
  if jsonb_array_length(vs) = 0 and nt is null then
    if p_recorder is null then
      raise exception 'You already approved those tracks' using errcode = '22023';
    end if;
    raise exception 'Those approvals are already recorded' using errcode = '22023';
  end if;

  insert into public.review_submissions (project_id, note, actor_id, display_name, recorded_by, arrived_via)
  values (p_project_id, nt, p_actor, p_name, p_recorder, p_arrived_via)
  returning id into sub;

  insert into public.review_actions (submission_id, track_id, version_id, action, actor_id, display_name, recorded_by)
  select sub, (e ->> 'track_id')::uuid, (e ->> 'version_id')::uuid, e ->> 'verdict', p_actor, p_name, p_recorder
  from jsonb_array_elements(vs) e;

  return sub;
end;
$function$;
comment on function private.write_review(uuid, jsonb, text, text, uuid, uuid, text) is 'Helper: the steps submit_review and record_review_for_client share (verdict checks, track locks in id order, stale version MX409, Request changes needs p_actor''s comment or the note, skip approvals already held and write the submission and its actions). p_recorder null = the client submits. ADR 0023 S1, #373. See docs/database.md.';

reset check_function_bodies;

-- 8. Comments on tables, columns and triggers that use the old words.
comment on column public.comments.author_is_studio is 'Set by the database: the author was a member of the track''s workspace when they posted (ADR 0011, #69).';
comment on column public.versions.playback_object_key is 'An AIFF version''s FLAC playback copy, {workspace}/{track}/v{n}-{uuid}.play.flac; null for every other format. ADR 0021, #305.';
comment on column public.review_actions.file_sha256 is 'The version''s storage-checked SHA-256 (versions.sha256, #170) when the action was written; null for versions uploaded before #170.';
comment on column public.tracks.next_version_number is 'The number the next upload gets (#138). Claimed by the versions insert trigger; never reused after a delete.';
comment on trigger versions_claim_number on public.versions is 'Before insert: members only, the track''s next number, on top of the picker (private.claim_version_number). ADR 0016, #138, #248. See docs/database.md.';
comment on trigger tracks_append_position on public.tracks is 'Before insert: a new track goes to the end (private.append_track_position). ADR 0017, #199, #261. See docs/database.md.';
comment on function private.start_version_counter() is 'Trigger function for tracks_start_version_counter: a new track''s next_version_number is always 1. ADR 0016, #138. See docs/database.md.';
