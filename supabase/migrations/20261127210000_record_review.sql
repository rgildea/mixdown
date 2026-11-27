-- Record a review on the client's behalf (ADR 0020, #178, mockup A). A studio member records what their client said
-- outside Mixdown (by email, a text, a call): the same verdicts as the client's own review, under the client's name,
-- with `recorded_by` = the member and, optionally, how it arrived. Members withdraw approvals with withdraw_approval
-- (already allowed, #93). Guests see that a review was recorded ("recorded by the studio"), never who recorded it.

-- How a recorded review arrived. Only a recorded review has one.
alter table public.review_submissions
  add column arrived_via text check (arrived_via in ('email', 'text', 'call', 'in_person')),
  add constraint review_submissions_arrived_via_recorded check (arrived_via is null or recorded_by is not null);

-- ---------------------------------------------------------------------------------------------------------------------
-- Record a review for the client. Same verdicts and checks as submit_review, but the caller must be a studio member of
-- the project (no grant needed), the client's name is required, and every row stores recorded_by = the caller.
-- Refused whole (nothing written) when: no session or not a member (42501); a verdict names a song outside the project
-- (42501); an unknown verdict, a repeated song, a bad name or arrived_via, an empty review or a change request without
-- its note (22023); a version that is no longer current ('MX409'). Approving again a track already approved for the
-- same client name (recorded, still live) adds nothing; a review left with nothing is refused (22023).
create function public.record_review_for_client(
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
  if exists (select 1 from jsonb_array_elements(vs) e
             where e ->> 'verdict' = 'request_changes'
               and (jsonb_typeof(e -> 'note') is distinct from 'string'
                    or char_length(private.trim_ws(e ->> 'note')) not between 1 and 2000)) then
    raise exception 'Say what should change on each track you request changes on' using errcode = '22023';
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

  insert into public.review_actions (submission_id, song_id, version_id, action, actor_id, display_name, recorded_by, note)
  select sub, (e ->> 'song_id')::uuid, (e ->> 'version_id')::uuid, e ->> 'verdict', uid, nm, uid,
    case when e ->> 'verdict' = 'request_changes' then private.trim_ws(e ->> 'note') end
  from jsonb_array_elements(vs) e;

  for v in select distinct (e ->> 'song_id')::uuid as song_id from jsonb_array_elements(vs) e where e ->> 'verdict' = 'approve'
  loop
    perform private.recompute_approved_version(v.song_id);
  end loop;

  return sub;
end;
$$;
revoke all on function public.record_review_for_client(uuid, jsonb, text, text, text) from public, anon;
grant execute on function public.record_review_for_client(uuid, jsonb, text, text, text) to authenticated;

-- ---------------------------------------------------------------------------------------------------------------------
-- Who recorded an action, as the caller may see it: a studio member sees the recorder's display name (their profile,
-- else "Studio"); a guest sees only "the studio" (never recorded_by, ADR 0020). Null when the client acted themselves.
create function private.recorder_label(p_recorded_by uuid, p_member boolean)
returns text language sql stable security definer set search_path = ''
as $$
  select case
    when p_recorded_by is null then null
    when not p_member then 'the studio'
    else coalesce(nullif(private.trim_ws((select p.display_name from public.profiles p where p.user_id = p_recorded_by)), ''), 'Studio')
  end
$$;
revoke all on function private.recorder_label(uuid, boolean) from public, anon, authenticated;

-- project_review_status gains who recorded the counting approval and each change request, and, for members only, the
-- live approvals of the current version (to withdraw one at the client's request). Same rows and access as before.
drop function public.project_review_status(uuid);
create function public.project_review_status(p_project_id uuid)
returns table (
  song_id                 uuid,
  current_version_id      uuid,
  current_version_number  int,
  approved_version_number int,    -- newest approved version (the cache), for "Approved v3 · v4 in review"
  approved_by             text,    -- the counting approval of the CURRENT version, if any
  approved_recorder    text,    -- who recorded that approval (recorder_label), or null
  also_approved           text[],  -- later live approvals of the current version
  requested_by            text[],  -- open change requests: on the current version
  requests                jsonb,   -- the same requests: [{"name", "note", "recorder"}], oldest first
  my_approval_id          uuid,    -- the caller's own live approval of the current version (to withdraw)
  live_approvals          jsonb    -- members only: [{"id", "name"}] live approvals of the current version; else null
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
    coalesce((select jsonb_agg(jsonb_build_object('name', r.display_name, 'note', r.note,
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
revoke all on function public.project_review_status(uuid) from public, anon;
grant execute on function public.project_review_status(uuid) to authenticated;
