-- A returning client is told which track has a new mix (#927, ADR 0020).
-- project_review_status gains my_last_verdict / my_last_version_number / my_last_verdict_at: the caller's own latest verdict
-- on the newest version they reviewed, up to the track's current one. my_verdict only covers the current version, and a
-- guest reads no review_actions rows, so nothing told the page that a client had reviewed an earlier version. Only the
-- caller's own: never another reviewer's, never one a member recorded for them. A new return type needs a drop.

drop function public.project_review_status(uuid);
create function public.project_review_status(p_project_id uuid)
returns table (
  track_id uuid, current_version_id uuid, current_version_number integer, approved_version_number integer,
  approved_by text, approved_recorder text, also_approved text[], requested_by text[], requests jsonb,
  my_approval_id uuid, live_approvals jsonb, withdrawn jsonb, my_verdict text, my_verdict_at timestamptz,
  my_last_verdict text, my_last_version_number integer, my_last_verdict_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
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
      order by w.created_at desc, w.id desc limit 1),
    mine.action,
    mine.created_at,
    last.verdict,
    last.version_number,
    last.created_at
  from public.tracks s
  cross join me
  left join public.versions cv on cv.track_id = s.id and cv.id = s.current_version_id
  left join lateral (
    select l.display_name, l.recorded_by from live l where l.track_id = s.id and l.version_id = s.current_version_id
    order by l.created_at, l.id limit 1
  ) first on true
  -- The caller's own latest verdict on the current version: a live approval or a change request (a withdrawn approval
  -- doesn't count; an earlier request then shows again).
  left join lateral (
    select a.action, a.created_at from public.review_actions a
    where a.track_id = s.id and a.version_id = s.current_version_id and a.actor_id = me.id and a.recorded_by is null
      and (a.action = 'request_changes'
           or (a.action = 'approve' and not exists (select 1 from public.review_actions w where w.withdraws_action_id = a.id)))
    order by a.created_at desc, a.id desc limit 1
  ) mine on true
  -- The caller's own latest verdict on the newest version they reviewed, up to the current one (#927). A withdrawn approval
  -- still says they reviewed that version.
  left join lateral (
    select case when exists (select 1 from public.review_actions w where w.withdraws_action_id = a.id)
             then 'withdrawn' else a.action end as verdict,
           v.version_number, a.created_at
    from public.review_actions a
    join public.versions v on v.id = a.version_id
    where a.track_id = s.id and a.actor_id = me.id and a.recorded_by is null
      and a.action in ('approve', 'request_changes') and v.version_number <= cv.version_number
    order by v.version_number desc, a.created_at desc, a.id desc limit 1
  ) last on true
  where s.project_id = p_project_id
    and private.can_access_track(s.id);
$$;
revoke all on function public.project_review_status(uuid) from public, anon, authenticated, service_role;
grant execute on function public.project_review_status(uuid) to authenticated, service_role;
comment on function public.project_review_status(uuid) is
  'API: review status of every track of a project the caller can access, with display names only; change requests carry no note (#292); the latest withdrawn approval of the current version (#235); the newest version with a live approval, computed (#374); the caller''s own latest verdict on the current version and when (#583), and on the newest version they reviewed (#927). ADR 0020, #93, #178. See docs/database.md.';
