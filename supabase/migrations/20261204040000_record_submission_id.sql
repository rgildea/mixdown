-- #466: the approval record shows each review once, with its note, above the tracks (design B). The record's rows
-- now carry their review's id (review_actions.submission_id) so the page can group them; nothing else changes. The
-- return type changes, so the function is dropped and created again, with its grants and comment.
drop function public.project_approval_record(uuid);
CREATE OR REPLACE FUNCTION public.project_approval_record(p_project_id uuid)
 RETURNS TABLE(action_id uuid, track_id uuid, version_number integer, action text, created_at timestamp with time zone, display_name text, recorder text, note text, file_sha256 text, withdrawn_at timestamp with time zone, withdrawn_by text, submission_id uuid)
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
         else private.recorder_label(w.recorded_by, me.member) end,
    a.submission_id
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
comment on function public.project_approval_record(uuid) is 'API: the approval record of a project the caller can access (member, or guest with a live grant): every approval and change request oldest first, withdrawals folded into the approval they withdrew; display names and recorder labels only, never user ids; a guest sees only their own overall notes; each row''s review (submission_id), so the page shows a review and its note once (#466). #235, ADR 0020. See docs/database.md.';
