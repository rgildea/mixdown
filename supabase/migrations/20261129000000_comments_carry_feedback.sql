-- Comments carry the feedback; a review is the decision (ADR 0020 amendment, #292). Track notes go: what should change
-- is said in comments (timed or whole-mix, resolvable), and a review is a verdict per track plus an optional overall
-- note. A Request changes verdict needs a comment by the caller on that track's current version, or the overall note,
-- checked when the review is submitted (a comment deleted later leaves the request open; accepted in the ADR).
--
-- No data migration: production holds test data (Ryan, 2026-11-28), so old track notes are dropped with the column.
-- Re-runnable (if exists / or replace): a PR's preview database may have run an earlier copy of this file.

alter table public.review_actions drop column if exists note;  -- its checks (non-empty, request_changes <=> note) go too

-- ---------------------------------------------------------------------------------------------------------------------
-- submit_review: as before (#93), without track notes. Refused whole (nothing written) when: no session (42501); the
-- caller is a studio member (42501); no live grant (42501); a verdict names a song outside the project (42501); an
-- unknown verdict, a repeated song, a bad name or an empty review (22023); any version that is no longer the song's
-- current one ('MX409'); a change request with neither the caller's comment on that version nor the overall note
-- (22023, detail = the song ids, comma-separated).
create or replace function public.submit_review(p_project_id uuid, p_verdicts jsonb, p_note text, p_display_name text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid  uuid := (select auth.uid());
  nm   text := private.trim_ws(coalesce(p_display_name, ''));
  nt   text := nullif(private.trim_ws(coalesce(p_note, '')), '');
  vs   jsonb := coalesce(p_verdicts, '[]'::jsonb);
  sub  uuid;
  v    record;
  cur  uuid;
  pid  uuid;
  miss text;  -- change requests with no reason (#292)
begin
  if uid is null then
    raise exception 'Sign in required' using errcode = '42501';
  end if;
  if private.is_project_member(p_project_id) then
    raise exception 'Studio members record reviews for the client' using errcode = '42501';
  end if;
  if not private.has_project_grant(p_project_id) then
    raise exception 'No access to this project' using errcode = '42501';
  end if;
  if jsonb_typeof(vs) <> 'array' then
    raise exception 'Verdicts must be a list' using errcode = '22023';
  end if;
  if char_length(nm) not between 1 and 80 then
    raise exception 'Enter your name' using errcode = '22023';
  end if;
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

  -- Request changes says why (#292): the caller's comment on that version, or the overall note.
  if nt is null then
    select string_agg(e ->> 'song_id', ',' order by e ->> 'song_id') into miss from jsonb_array_elements(vs) e
    where e ->> 'verdict' = 'request_changes'
      and not exists (select 1 from public.comments c
                      where c.song_id = (e ->> 'song_id')::uuid and c.version_id = (e ->> 'version_id')::uuid
                        and c.author_user_id = uid);
    if miss is not null then
      raise exception 'Say what should change: comment on each track you request changes on, or write a note to the studio' using errcode = '22023', detail = miss;
    end if;
  end if;

  -- An approval the caller already holds on that version (live, their own) isn't added again: "also approved" is
  -- for other reviewers. If that leaves nothing (no new verdict, no note), nothing is written.
  select coalesce(jsonb_agg(e), '[]'::jsonb) into vs
  from jsonb_array_elements(vs) e
  where not (e ->> 'verdict' = 'approve' and exists (
    select 1 from public.review_actions a
    where a.song_id = (e ->> 'song_id')::uuid and a.version_id = (e ->> 'version_id')::uuid
      and a.action = 'approve' and a.actor_id = uid and a.recorded_by is null
      and not exists (select 1 from public.review_actions w where w.withdraws_action_id = a.id)));
  if jsonb_array_length(vs) = 0 and nt is null then
    raise exception 'You already approved those tracks' using errcode = '22023';
  end if;

  insert into public.review_submissions (project_id, note, actor_id, display_name)
  values (p_project_id, nt, uid, nm)
  returning id into sub;

  insert into public.review_actions (submission_id, song_id, version_id, action, actor_id, display_name)
  select sub, (e ->> 'song_id')::uuid, (e ->> 'version_id')::uuid, e ->> 'verdict', uid, nm
  from jsonb_array_elements(vs) e;

  for v in select distinct (e ->> 'song_id')::uuid as song_id from jsonb_array_elements(vs) e where e ->> 'verdict' = 'approve'
  loop
    perform private.recompute_approved_version(v.song_id);
  end loop;

  return sub;
end;
$$;
comment on function public.submit_review(uuid, jsonb, text, text) is
  'API: a guest with a live grant submits a review (verdict per track, optional overall note); Request changes needs the caller''s comment on that version or the note; refuses stale versions (MX409) and recomputes the approval cache. ADR 0020, #93, #292. See docs/database.md.';

-- ---------------------------------------------------------------------------------------------------------------------
-- record_review_for_client: as before (#178), without track notes. A change request needs the recording member's own
-- comment on that version, or the client's note (22023, detail = the song ids).
create or replace function public.record_review_for_client(
  p_project_id uuid, p_verdicts jsonb, p_note text, p_client_name text, p_arrived_via text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid  uuid := (select auth.uid());
  nm   text := private.trim_ws(coalesce(p_client_name, ''));
  nt   text := nullif(private.trim_ws(coalesce(p_note, '')), '');
  via  text := nullif(p_arrived_via, '');
  vs   jsonb := coalesce(p_verdicts, '[]'::jsonb);
  sub  uuid;
  v    record;
  cur  uuid;
  pid  uuid;
  miss text;  -- change requests with no reason (#292)
begin
  if uid is null or not private.is_project_member(p_project_id) then
    raise exception 'Only the studio can record a review for its client' using errcode = '42501';
  end if;
  if jsonb_typeof(vs) <> 'array' then
    raise exception 'Verdicts must be a list' using errcode = '22023';
  end if;
  if char_length(nm) not between 1 and 80 then
    raise exception 'Enter your client''s name' using errcode = '22023';
  end if;
  if via is not null and via not in ('email', 'text', 'call', 'in_person') then
    raise exception 'Unknown way the review arrived' using errcode = '22023';
  end if;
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

  -- Lock every named song in id order (as submit_review), then check it's the project's and current.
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

  -- Request changes says why (#292): the recording member's comment on that version, or the client's note.
  if nt is null then
    select string_agg(e ->> 'song_id', ',' order by e ->> 'song_id') into miss from jsonb_array_elements(vs) e
    where e ->> 'verdict' = 'request_changes'
      and not exists (select 1 from public.comments c
                      where c.song_id = (e ->> 'song_id')::uuid and c.version_id = (e ->> 'version_id')::uuid
                        and c.author_user_id = uid);
    if miss is not null then
      raise exception 'Say what should change: comment on each track marked Request changes, or write it in the note' using errcode = '22023', detail = miss;
    end if;
  end if;

  -- The same client's approval, already recorded and live on that version, isn't added twice.
  select coalesce(jsonb_agg(e), '[]'::jsonb) into vs
  from jsonb_array_elements(vs) e
  where not (e ->> 'verdict' = 'approve' and exists (
    select 1 from public.review_actions a
    where a.song_id = (e ->> 'song_id')::uuid and a.version_id = (e ->> 'version_id')::uuid
      and a.action = 'approve' and a.recorded_by is not null and a.display_name = nm
      and not exists (select 1 from public.review_actions w where w.withdraws_action_id = a.id)));
  if jsonb_array_length(vs) = 0 and nt is null then
    raise exception 'Those approvals are already recorded' using errcode = '22023';
  end if;

  insert into public.review_submissions (project_id, note, actor_id, display_name, recorded_by, arrived_via)
  values (p_project_id, nt, uid, nm, uid, via)
  returning id into sub;

  insert into public.review_actions (submission_id, song_id, version_id, action, actor_id, display_name, recorded_by)
  select sub, (e ->> 'song_id')::uuid, (e ->> 'version_id')::uuid, e ->> 'verdict', uid, nm, uid
  from jsonb_array_elements(vs) e;

  for v in select distinct (e ->> 'song_id')::uuid as song_id from jsonb_array_elements(vs) e where e ->> 'verdict' = 'approve'
  loop
    perform private.recompute_approved_version(v.song_id);
  end loop;

  return sub;
end;
$$;
comment on function public.record_review_for_client(uuid, jsonb, text, text, text) is
  'API: a studio member records a client''s review given outside Mixdown; same checks as submit_review (Request changes needs the member''s comment on that version or the note), rows carry recorded_by. ADR 0020, #178, #292. See docs/database.md.';

-- ---------------------------------------------------------------------------------------------------------------------
-- project_review_status: requests are [{"name", "recorder"}] (no note since #292). Same columns, rows and access.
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
  live_approvals          jsonb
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
      from live l where l.song_id = s.id and l.version_id = s.current_version_id), '[]'::jsonb) end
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
comment on function public.project_review_status(uuid) is
  'API: review status of every track of a project the caller can access, with display names only; change requests carry no note (#292). ADR 0020, #93, #178. See docs/database.md.';

-- ---------------------------------------------------------------------------------------------------------------------
-- email_review_payload: each verdict carries its song id and, instead of a track note, the open (unresolved, by anyone)
-- comment count on the reviewed version (#292).
create or replace function private.email_review_payload(p_submission_id uuid, p_all boolean)
returns jsonb language sql stable security definer set search_path = ''
as $$
  with r as (select * from public.review_submissions where id = p_submission_id),
  t as (
    select s.*, row_number() over (order by s.position nulls last, s.created_at, s.id) as n
    from public.songs s where s.project_id = (select project_id from r)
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
      select jsonb_agg(jsonb_build_object('n', t.n, 'song_id', t.id, 'title', t.title, 'version_number', v.version_number,
                                          'verdict', a.action,
                                          'open_comments', (select count(*) from public.comments c
                                                            where c.song_id = a.song_id and c.version_id = a.version_id
                                                              and c.resolved_at is null)) order by t.n)
      from public.review_actions a
      join t on t.id = a.song_id
      join public.mix_versions v on v.id = a.version_id
      where a.submission_id = r.id), '[]'::jsonb),
    -- For "all approved": every track, its current version and its counting approval.
    'tracks', case when p_all then coalesce((
      select jsonb_agg(jsonb_build_object('n', t.n, 'title', t.title, 'version_number', v.version_number,
                                          'approved_by', f.display_name,
                                          'recorder', private.recorder_label(f.recorded_by, true)) order by t.n)
      from t
      join public.mix_versions v on v.id = t.current_version_id
      left join lateral (
        select a.display_name, a.recorded_by from public.review_actions a
        where a.song_id = t.id and a.version_id = t.current_version_id and a.action = 'approve'
          and not exists (select 1 from public.review_actions w where w.withdraws_action_id = a.id)
        order by a.created_at, a.id limit 1
      ) f on true), '[]'::jsonb) end
  )
  from r;
$$;
comment on function private.email_review_payload(uuid, boolean) is
  'The review an email is about, as JSON for the sender: verdicts with each track''s open comment count (#292) and, for project_approved, every track''s approver. Used by email_claim_batch. #171. See docs/database.md.';
