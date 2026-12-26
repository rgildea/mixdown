-- A verdict keeps its own copy of how much of the version its client had heard (#956, ADR 0033 points 9 and 10), so the
-- studio can be told to check an approval or a change request on a mix they never played. Read from version_plays as the
-- review is written, never from what the browser sends with it. It never blocks a review.

alter table public.review_actions add column heard_ms bigint;
-- Only a client's own verdict has one: null when the studio recorded it, on a withdrawal, and before this migration.
alter table public.review_actions add constraint review_actions_heard_ms_check
  check (heard_ms is null or (heard_ms >= 0 and recorded_by is null and action <> 'withdraw'));
comment on column public.review_actions.heard_ms is
  'Milliseconds of this version the client had heard, in all, when they sent this verdict (their version_plays total then; 0 = no play recorded). Never changes later. Null = not known: recorded by the studio, a withdrawal, or sent before #956. ADR 0033.';

-- write_review: as before, plus heard_ms on each verdict a client submits.
create or replace function private.write_review(p_project_id uuid, p_verdicts jsonb, p_note text, p_name text, p_actor uuid, p_recorder uuid, p_arrived_via text)
  returns uuid language plpgsql security definer set search_path = ''
as $function$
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

  -- Request changes says why (#292, #637): the caller's own comment on that version (the recording member's, when
  -- recording). The overall note never counts (#639).
  select string_agg(e ->> 'track_id', ',' order by e ->> 'track_id') into miss from jsonb_array_elements(vs) e
  where e ->> 'verdict' = 'request_changes'
    and not exists (select 1 from public.comments c
                    where c.track_id = (e ->> 'track_id')::uuid and c.version_id = (e ->> 'version_id')::uuid
                      and c.author_user_id = p_actor);
  if miss is not null then
    if p_recorder is not null then
      raise exception 'Say what should change: comment on each track marked Request changes' using errcode = '22023', detail = miss;
    end if;
    raise exception 'Say what should change: comment on each track you request changes on' using errcode = '22023', detail = miss;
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

  insert into public.review_actions (submission_id, track_id, version_id, action, actor_id, display_name, recorded_by, heard_ms)
  select sub, (e ->> 'track_id')::uuid, (e ->> 'version_id')::uuid, e ->> 'verdict', p_actor, p_name, p_recorder,
         -- The client's own total so far (#956); no row = nothing played.
         case when p_recorder is null then
           coalesce((select p.heard_ms from public.version_plays p
                     where p.version_id = (e ->> 'version_id')::uuid and p.user_id = p_actor), 0)
         end
  from jsonb_array_elements(vs) e;

  return sub;
end;
$function$;

comment on function private.write_review(uuid, jsonb, text, text, uuid, uuid, text) is
  'Helper: the steps submit_review and record_review_for_client share (verdict checks, track locks in id order, stale version MX409, Request changes needs p_actor''s own comment on that version, never the note (#637, #639), skip approvals already held and write the submission and its actions). A client''s verdict also keeps how much of the version they had heard, from version_plays (heard_ms, #956). p_recorder null = the client submits. ADR 0023 S1, ADR 0033, #373. See docs/database.md.';

-- project_review_status: as before, plus "unplayed" on each live approval and change request, for members only.
create or replace function public.project_review_status(p_project_id uuid)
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
                               -- Their latest request on this version speaks for them: they may have listened since.
                               || case when me.member then jsonb_build_object('unplayed', r.heard_ms is not distinct from 0
                                    and not exists (select 1 from public.review_actions n
                                      where n.version_id = r.version_id and n.actor_id = r.actor_id and n.recorded_by is null
                                        and n.action = 'request_changes' and (n.created_at, n.id) > (r.created_at, r.id)))
                                  else '{}'::jsonb end
                               order by r.created_at, r.id)
      from public.review_actions r
      where r.track_id = s.id and r.version_id = s.current_version_id and r.action = 'request_changes'), '[]'::jsonb),
    (select l.id from live l where l.track_id = s.id and l.version_id = s.current_version_id
       and l.actor_id = me.id and l.recorded_by is null order by l.created_at limit 1),
    case when me.member then coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'name', l.display_name,
        'unplayed', l.heard_ms is not distinct from 0) order by l.created_at, l.id)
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
comment on function public.project_review_status(uuid) is
  'API: review status of every track of a project the caller can access, with display names only; change requests carry no note (#292); the latest withdrawn approval of the current version (#235); the newest version with a live approval, computed (#374); the caller''s own latest verdict on the current version and when (#583), and on the newest version they reviewed (#927); for members only, which verdicts came with no play recorded (unplayed, #956). ADR 0020, ADR 0033, #93, #178. See docs/database.md.';

-- project_approval_record: as before, plus unplayed, for members only. A new return type needs a drop.
drop function public.project_approval_record(uuid);
create function public.project_approval_record(p_project_id uuid)
 RETURNS TABLE(action_id uuid, track_id uuid, version_number integer, action text, created_at timestamp with time zone, display_name text, recorder text, note text, file_sha256 text, withdrawn_at timestamp with time zone, withdrawn_by text, submission_id uuid, unplayed boolean)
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
    a.submission_id,
    me.member and a.heard_ms is not distinct from 0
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
comment on function public.project_approval_record(uuid) is
  'API: the approval record of a project the caller can access (member, or guest with a live grant): every approval and change request oldest first, withdrawals folded into the approval they withdrew; display names and recorder labels only, never user ids; a guest sees only their own overall notes; each row''s review (submission_id), so the page shows a review and its note once (#466); for members only, whether the client had no play of that version recorded (unplayed, #956). #235, ADR 0020, ADR 0033. See docs/database.md.';
