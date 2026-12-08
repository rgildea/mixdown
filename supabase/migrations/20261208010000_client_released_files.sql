-- #583 the client's side of the delivery flow (flow review #541, option A).
--
-- 1. project_review_status gains my_verdict / my_verdict_at: the caller's own latest verdict on each track's current
--    version (a live approval, or a change request) and when they gave it. The review card folds to one line once
--    files are released ("You approved 4 tracks and asked for changes on Coda, Dec 7"), which needs the client's own
--    change requests and a date; guests can't read review_actions. Only the caller's own actions, never one a member
--    recorded for them (recorded_by), as my_approval_id. A new return column, so drop and create.
-- 2. share_link_granted_project(link_token): the project behind a share link, only for a caller whose session already
--    holds a live grant on that project. The /s/ landing reads the project's title and delivery through RLS with it,
--    so a returning client sees "Your files for … are ready". Not for anon: a cookie-less visitor, a link preview or
--    anyone without a grant gets null and the generic landing (#20, #80); nothing new is readable by token alone.

drop function public.project_review_status(uuid);
create function public.project_review_status(p_project_id uuid)
returns table (
  track_id uuid, current_version_id uuid, current_version_number integer, approved_version_number integer,
  approved_by text, approved_recorder text, also_approved text[], requested_by text[], requests jsonb,
  my_approval_id uuid, live_approvals jsonb, withdrawn jsonb, my_verdict text, my_verdict_at timestamptz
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
    mine.created_at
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
  where s.project_id = p_project_id
    and private.can_access_track(s.id);
$$;
revoke all on function public.project_review_status(uuid) from public, anon, authenticated, service_role;
grant execute on function public.project_review_status(uuid) to authenticated, service_role;
comment on function public.project_review_status(uuid) is
  'API: review status of every track of a project the caller can access, with display names only; change requests carry no note (#292); the latest withdrawn approval of the current version (#235); the newest version with a live approval, computed (#374); the caller''s own latest verdict on the current version and when (#583). ADR 0020, #93, #178. See docs/database.md.';

create function public.share_link_granted_project(link_token text)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select l.project_id
  from public.share_links l
  where l.token = link_token
    and (select auth.uid()) is not null
    and private.has_project_grant(l.project_id);
$$;
revoke all on function public.share_link_granted_project(text) from public, anon, authenticated, service_role;
grant execute on function public.share_link_granted_project(text) to authenticated;
comment on function public.share_link_granted_project(text) is
  'API: the project behind a share link, only when the caller''s own session already holds a live grant on it; null for anyone else (never anon). The /s/ landing then reads the title and delivery through RLS (#583, flow review #541). See docs/database.md.';
