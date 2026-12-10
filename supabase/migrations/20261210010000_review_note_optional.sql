-- #631: the overall note is optional whenever a review has a verdict (RG, 2026-12-10). A Request changes verdict no
-- longer needs the caller's comment on that version or the note (#292's check is dropped); a review with no verdicts
-- and no note is still refused ('The review is empty'). Comments post live and are never part of a review, so a
-- comment alone never makes one. Both review paths (submit_review, record_review_for_client) share write_review, so
-- the studio's recorded reviews follow the same rule. ADR 0020 changelog 2026-12-10.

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

comment on function private.write_review(uuid, jsonb, text, text, uuid, uuid, text) is
  'Helper: the steps submit_review and record_review_for_client share (verdict checks, empty review refused, track locks in id order, stale version MX409, skip approvals already held and write the submission and its actions). The note is optional whenever there''s a verdict (#631). p_recorder null = the client submits. ADR 0023 S1, #373. See docs/database.md.';
comment on function public.submit_review(uuid, jsonb, text, text) is
  'API: a guest with a live grant submits a review (verdict per track, overall note optional when there''s a verdict, #631); checks who may call and the name, then private.write_review does the rest (refuses an empty review and stale versions MX409). ADR 0020, ADR 0023, #93, #373, #631. See docs/database.md.';
comment on function public.record_review_for_client(uuid, jsonb, text, text, text) is
  'API: a studio member records a client''s review given outside Mixdown; checks who may call, the client''s name and how it arrived, then private.write_review does the rest as for submit_review; rows carry recorded_by. ADR 0020, ADR 0023, #178, #373, #631. See docs/database.md.';
