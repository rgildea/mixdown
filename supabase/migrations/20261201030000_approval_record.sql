-- The approval record (#235, mockup A): every review action on every track of a project, for studio members and for
-- guests with a live grant, and the withdrawn-approval line on the project page and the review sheet.
--
-- * project_approval_record(project): one row per approval or change request (oldest first), with its version, the
--   name as typed, who recorded it (recorder_label: a member's name for members, "the studio" for guests), the
--   review's overall note (members see every note; a guest only their own, since it was written as a "Note to the
--   studio"), the file's SHA-256 and, for a withdrawn approval, when and by whom. Withdraw rows aren't
--   rows of their own: they're folded into the approval they withdrew. Never actor_id or recorded_by (ADR 0020).
-- * project_review_status gains `withdrawn`: the latest withdrawn approval of each track's current version, for the
--   quiet "Approved by D.K. Nov 30 · withdrawn Dec 1" line. Its return type changes, so it is dropped and created again
--   (with its grant and comment).
-- No table or data change: reads only.

-- ---------------------------------------------------------------------------------------------------------------------
create function public.project_approval_record(p_project_id uuid)
returns table (
  action_id      uuid,
  song_id        uuid,
  version_number int,
  action         text,         -- 'approve' | 'request_changes'
  created_at     timestamptz,
  display_name   text,         -- the reviewer's name as typed, or the client's name a member recorded it under
  recorder       text,         -- recorder_label: null when the reviewer acted themselves (a "guest", unverified)
  note           text,         -- the review's overall note, on each action it was sent with: members see all, a guest their own
  file_sha256    text,         -- the reviewed file's hash (#170); null for versions uploaded before it
  withdrawn_at   timestamptz,  -- set when the approval was withdrawn
  withdrawn_by   text          -- the reviewer's own name, or the withdrawing member as recorder_label names them
)
language sql
stable
security definer
set search_path = ''
as $$
  with me as (select (select auth.uid()) as id, private.is_project_member(p_project_id) as member)
  select
    a.id,
    a.song_id,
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
  join public.songs s on s.id = a.song_id
  join public.mix_versions v on v.song_id = a.song_id and v.id = a.version_id
  left join public.review_submissions sub on sub.id = a.submission_id
  left join public.review_actions w on w.withdraws_action_id = a.id
  cross join me
  where s.project_id = p_project_id
    and a.action <> 'withdraw'
    and private.can_access_song(s.id)
  order by a.created_at, a.id;
$$;
revoke all on function public.project_approval_record(uuid) from public, anon;
grant execute on function public.project_approval_record(uuid) to authenticated;
comment on function public.project_approval_record(uuid) is
  'API: the approval record of a project the caller can access (member, or guest with a live grant): every approval and change request oldest first, withdrawals folded into the approval they withdrew; display names and recorder labels only, never user ids; a guest sees only their own overall notes. #235, ADR 0020. See docs/database.md.';

-- ---------------------------------------------------------------------------------------------------------------------
-- project_review_status: as before (#178, #292), plus `withdrawn` = {"name", "approved_at", "withdrawn_at"} of the
-- latest withdrawn approval of the current version (null when there is none). Same rows and access.
drop function public.project_review_status(uuid);
create function public.project_review_status(p_project_id uuid)
returns table (
  song_id                 uuid,
  current_version_id      uuid,
  current_version_number  int,
  approved_version_number int,
  approved_by             text,
  approved_recorder       text,
  also_approved           text[],
  requested_by            text[],
  requests                jsonb,   -- open change requests on the current version: [{"name", "recorder"}], oldest first
  my_approval_id          uuid,
  live_approvals          jsonb,
  withdrawn               jsonb    -- latest withdrawn approval of the current version: {"name", "approved_at", "withdrawn_at"}
)
language sql
stable
security definer
set search_path = ''
as $$
  with me as (select (select auth.uid()) as id, private.is_project_member(p_project_id) as member),
  live as (
    select a.* from public.review_actions a
    join public.songs s on s.id = a.song_id
    where s.project_id = p_project_id and a.action = 'approve'
      and not exists (select 1 from public.review_actions w where w.withdraws_action_id = a.id)
  )
  select
    s.id,
    s.current_version_id,
    cv.version_number,
    av.version_number,
    first.display_name,
    private.recorder_label(first.recorded_by, me.member),
    coalesce((select array_agg(l.display_name order by l.created_at, l.id) from (
      select l.* from live l where l.song_id = s.id and l.version_id = s.current_version_id
      order by l.created_at, l.id offset 1) l), '{}'),
    coalesce((select array_agg(r.display_name order by r.created_at, r.id) from public.review_actions r
      where r.song_id = s.id and r.version_id = s.current_version_id and r.action = 'request_changes'), '{}'),
    coalesce((select jsonb_agg(jsonb_build_object('name', r.display_name,
                                                  'recorder', private.recorder_label(r.recorded_by, me.member))
                               order by r.created_at, r.id)
      from public.review_actions r
      where r.song_id = s.id and r.version_id = s.current_version_id and r.action = 'request_changes'), '[]'::jsonb),
    (select l.id from live l where l.song_id = s.id and l.version_id = s.current_version_id
       and l.actor_id = me.id and l.recorded_by is null order by l.created_at limit 1),
    case when me.member then coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'name', l.display_name) order by l.created_at, l.id)
      from live l where l.song_id = s.id and l.version_id = s.current_version_id), '[]'::jsonb) end,
    (select jsonb_build_object('name', a.display_name, 'approved_at', a.created_at, 'withdrawn_at', w.created_at)
       from public.review_actions w
       join public.review_actions a on a.id = w.withdraws_action_id
      where w.song_id = s.id and w.version_id = s.current_version_id and w.action = 'withdraw'
      order by w.created_at desc, w.id desc limit 1)
  from public.songs s
  cross join me
  left join public.mix_versions cv on cv.song_id = s.id and cv.id = s.current_version_id
  left join public.mix_versions av on av.song_id = s.id and av.id = s.approved_version_id
  left join lateral (
    select l.display_name, l.recorded_by from live l where l.song_id = s.id and l.version_id = s.current_version_id
    order by l.created_at, l.id limit 1
  ) first on true
  where s.project_id = p_project_id
    and private.can_access_song(s.id);
$$;
revoke all on function public.project_review_status(uuid) from public, anon;
grant execute on function public.project_review_status(uuid) to authenticated;
comment on function public.project_review_status(uuid) is
  'API: review status of every track of a project the caller can access, with display names only; change requests carry no note (#292); the latest withdrawn approval of the current version (#235). ADR 0020, #93, #178. See docs/database.md.';
