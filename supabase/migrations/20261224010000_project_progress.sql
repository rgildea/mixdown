-- How far each of a studio's projects is, in one call (ADR 0020 "derived, not stored", #229). The Projects list asked
-- project_review_status() once per project; this asks it for them all, so "approved" and "changes requested" keep one
-- definition, and adds when anything last happened. The stage and whose turn it is are lib/stage-rules.ts.
-- Security definer for speed only: with 300 projects and 3,000 tracks, RLS on every subquery takes it from about 0.8 s
-- to 1.9 s. So the is_member() check is what keeps other studios out.

create function public.project_progress(p_workspace_id uuid, p_archived boolean)
returns table (project_id uuid, reviewable integer, approved integer, changes integer, updated_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select p.id, r.reviewable, r.approved, r.changes,
    -- greatest() skips nulls: a project with no review or delivery keeps its other times.
    greatest(
      p.created_at,
      (select max(t.created_at) from public.tracks t where t.project_id = p.id),
      (select max(v.created_at) from public.versions v join public.tracks t on t.id = v.track_id where t.project_id = p.id),
      (select max(c.created_at) from public.comments c join public.tracks t on t.id = c.track_id where t.project_id = p.id),
      (select max(a.created_at) from public.review_actions a join public.tracks t on t.id = a.track_id where t.project_id = p.id),
      (select max(s.created_at) from public.review_submissions s where s.project_id = p.id),
      (select max(l.created_at) from public.share_links l where l.project_id = p.id),
      (select max(greatest(d.released_at, d.payment_claimed_at, d.paid_at, d.withdrawn_at)) from public.deliveries d where d.project_id = p.id)
    )
  from public.projects p
  cross join lateral (
    select count(s.current_version_id)::int as reviewable,
           count(s.approved_by)::int as approved,
           (count(*) filter (where s.approved_by is null and cardinality(s.requested_by) > 0))::int as changes
    from public.project_review_status(p.id) s
  ) r
  where p.workspace_id = p_workspace_id
    and (p.archived_at is not null) = p_archived
    and private.is_member(p_workspace_id);
$$;
revoke all on function public.project_progress(uuid, boolean) from public, anon, authenticated, service_role;
grant execute on function public.project_progress(uuid, boolean) to authenticated;
comment on function public.project_progress(uuid, boolean) is
  'API: for a studio member, each active (or archived) project''s tracks with something to review (a current version), how many are approved, how many have an open change request and no approval (from project_review_status), and when anything last happened in it: a track, version, comment, review, link or delivery. No rows for anyone else. ADR 0020, #229. See docs/database.md.';
