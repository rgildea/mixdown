-- Drop the approval cache (#374, ADR 0023 S3). songs.approved_version_id was a stored copy of "the newest version with
-- a live approval" that every review writer had to remember to recompute; only project_review_status read it. That
-- function now works it out from review_actions itself, so the column, private.recompute_approved_version and its two
-- remaining calls (write_review, withdraw_approval) go. Nothing users see changes: same rows, same columns, same values.
-- Prod data is test data, so nothing is backfilled. Re-runnable (or replace, if exists): a PR's preview database may
-- have run an earlier copy of this file.

-- ---------------------------------------------------------------------------------------------------------------------
-- project_review_status: as before (#235), but approved_version_number is computed: the highest version number of the
-- track with a live (not withdrawn) approval, or null. Same return type, so create or replace keeps its grant.
create or replace function public.project_review_status(p_project_id uuid)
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
    (select max(v.version_number) from live l join public.mix_versions v on v.id = l.version_id
      where l.song_id = s.id),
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
  left join lateral (
    select l.display_name, l.recorded_by from live l where l.song_id = s.id and l.version_id = s.current_version_id
    order by l.created_at, l.id limit 1
  ) first on true
  where s.project_id = p_project_id
    and private.can_access_song(s.id);
$$;
comment on function public.project_review_status(uuid) is
  'API: review status of every track of a project the caller can access, with display names only; change requests carry no note (#292); the latest withdrawn approval of the current version (#235); the newest version with a live approval, computed (#374). ADR 0020, #93, #178. See docs/database.md.';

-- ---------------------------------------------------------------------------------------------------------------------
-- write_review: as in #373, without recomputing the cache.
create or replace function private.write_review(
  p_project_id uuid, p_verdicts jsonb, p_note text, p_name text, p_actor uuid, p_recorder uuid, p_arrived_via text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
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
                or coalesce(e ->> 'song_id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                or coalesce(e ->> 'version_id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') then
    raise exception 'Unknown verdict' using errcode = '22023';
  end if;
  if (select count(*) from jsonb_array_elements(vs)) <> (select count(distinct (e ->> 'song_id')::uuid) from jsonb_array_elements(vs) e) then
    raise exception 'One verdict per track' using errcode = '22023';
  end if;
  if jsonb_array_length(vs) = 0 and nt is null then
    raise exception 'The review is empty' using errcode = '22023';
  end if;

  -- Lock every named song (in id order, so two reviews never deadlock), then check it's the project's and current.
  for v in
    select (e ->> 'song_id')::uuid as song_id, (e ->> 'version_id')::uuid as version_id
    from jsonb_array_elements(vs) e order by 1
  loop
    select s.current_version_id, s.project_id into cur, pid from public.songs s where s.id = v.song_id for update;
    if not found or pid is distinct from p_project_id then
      raise exception 'That track is not in this project' using errcode = '42501';
    end if;
    if cur is distinct from v.version_id then
      raise exception 'stale_version' using errcode = 'MX409', detail = v.song_id::text;
    end if;
  end loop;

  -- Request changes says why (#292): the caller's comment on that version (the recording member's, when recording),
  -- or the overall note.
  if nt is null then
    select string_agg(e ->> 'song_id', ',' order by e ->> 'song_id') into miss from jsonb_array_elements(vs) e
    where e ->> 'verdict' = 'request_changes'
      and not exists (select 1 from public.comments c
                      where c.song_id = (e ->> 'song_id')::uuid and c.version_id = (e ->> 'version_id')::uuid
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
    where a.song_id = (e ->> 'song_id')::uuid and a.version_id = (e ->> 'version_id')::uuid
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

  insert into public.review_actions (submission_id, song_id, version_id, action, actor_id, display_name, recorded_by)
  select sub, (e ->> 'song_id')::uuid, (e ->> 'version_id')::uuid, e ->> 'verdict', p_actor, p_name, p_recorder
  from jsonb_array_elements(vs) e;

  return sub;
end;
$$;
revoke all on function private.write_review(uuid, jsonb, text, text, uuid, uuid, text) from public, anon, authenticated;
comment on function private.write_review(uuid, jsonb, text, text, uuid, uuid, text) is
  'Helper: the steps submit_review and record_review_for_client share (verdict checks, song locks in id order, stale version MX409, Request changes needs p_actor''s comment or the note, skip approvals already held and write the submission and its actions). p_recorder null = the client submits. ADR 0023 S1, #373. See docs/database.md.';

comment on function public.submit_review(uuid, jsonb, text, text) is
  'API: a guest with a live grant submits a review (verdict per track, optional overall note); checks who may call and the name, then private.write_review does the rest (Request changes needs the caller''s comment on that version or the note; refuses stale versions MX409). ADR 0020, ADR 0023, #93, #292, #373. See docs/database.md.';

-- ---------------------------------------------------------------------------------------------------------------------
-- withdraw_approval: as before, without recomputing the cache.
create or replace function public.withdraw_approval(p_action_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid    uuid := (select auth.uid());
  a      public.review_actions%rowtype;
  s      public.songs%rowtype;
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
  select * into s from public.songs where id = a.song_id for update;
  member := private.is_member(s.workspace_id);
  if not (member or (a.actor_id = uid and a.recorded_by is null and private.has_project_grant(s.project_id))) then
    raise exception 'Only the person who approved, or the studio, can withdraw it' using errcode = '42501';
  end if;
  if a.action <> 'approve' or exists (select 1 from public.review_actions w where w.withdraws_action_id = a.id) then
    raise exception 'That approval is already withdrawn' using errcode = '22023';
  end if;

  insert into public.review_actions (song_id, version_id, action, withdraws_action_id, actor_id, display_name, recorded_by)
  values (a.song_id, a.version_id, 'withdraw', a.id, uid,
          -- profiles.display_name only trims spaces (its own check); trim it here so this table's check holds.
          case when member then coalesce(nullif(private.trim_ws((select p.display_name from public.profiles p
                                                                 where p.user_id = uid)), ''), 'Studio')
               else a.display_name end,
          case when member then uid end)
  returning id into wid;

  return wid;
end;
$$;
comment on function public.withdraw_approval(uuid) is
  'API: the guest who approved, or a studio member, withdraws a live approval (appends a withdraw row). ADR 0020, #93. See docs/database.md.';

-- ---------------------------------------------------------------------------------------------------------------------
-- The cache itself.
drop function if exists private.recompute_approved_version(uuid);
alter table public.songs drop column if exists approved_version_id;  -- drops songs_approved_version_fkey with it
