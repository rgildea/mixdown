-- #639 (RG, 2026-12-10): a review link's one switch covers comments AND reviews. Off = the client can listen (and
-- download, if the share settings allow) but can't comment, submit a review or withdraw an approval. Until now the
-- switch (#230, share_links.clients_can_comment) only took comments away, so #637 had to let the overall note stand in
-- for a comment on a Request changes track; with reviews gone too, that exception goes. Studio members are unchanged:
-- they still record a review for a client (record_review_for_client). Existing links with comments off become
-- listen-only (prod data is test data). The column keeps its name. ADR 0020 changelog 2026-12-13.

-- Can the caller send reviews on this project as a client: a live grant whose link has the switch on.
create function private.can_review_project(pid uuid)
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (
    select 1
    from public.project_access a
    join public.share_links l on l.id = a.share_link_id and l.project_id = a.project_id
    where a.project_id = pid
      and a.user_id = (select auth.uid())
      and private.grant_is_live(a, l)
      and l.clients_can_comment
  );
$$;
revoke all on function private.can_review_project(uuid) from public, anon, authenticated, service_role;
comment on function private.can_review_project(uuid) is
  'Helper: the caller holds a live grant on the project (grant_is_live) whose link has its comments-and-reviews switch on (share_links.clients_can_comment, #639). Used by submit_review and withdraw_approval for guests; members never need it. ADR 0020, #230, #639. See docs/database.md.';

-- submit_review: as before, plus the switch. A guest whose live link has it off is refused (42501) after the grant
-- check, so a guest with no grant still hears "No access to this project".
create or replace function public.submit_review(p_project_id uuid, p_verdicts jsonb, p_note text, p_display_name text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  nm  text := private.trim_ws(coalesce(p_display_name, ''));
  vs  jsonb := coalesce(p_verdicts, '[]'::jsonb);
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
  if not private.can_review_project(p_project_id) then
    raise exception 'Comments and reviews are off for this link' using errcode = '42501';
  end if;
  if jsonb_typeof(vs) <> 'array' then
    raise exception 'Verdicts must be a list' using errcode = '22023';
  end if;
  if char_length(nm) not between 1 and 80 then
    raise exception 'Enter your name' using errcode = '22023';
  end if;
  return private.write_review(p_project_id, vs, p_note, nm, uid, null, null);
end;
$$;
comment on function public.submit_review(uuid, jsonb, text, text) is
  'API: a guest with a live grant whose link has comments and reviews on (can_review_project, #639) submits a review (verdict per track, optional overall note); checks who may call and the name, then private.write_review does the rest (Request changes needs the caller''s own comment on that version, #637; refuses stale versions MX409). ADR 0020, ADR 0023, #93, #292, #373, #637, #639. See docs/database.md.';

-- withdraw_approval: a guest withdraws their own approval only while their link has the switch on (#639); a member
-- still withdraws any. Unchanged otherwise.
create or replace function public.withdraw_approval(p_action_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  uid    uuid := (select auth.uid());
  a      public.review_actions%rowtype;
  s      public.tracks%rowtype;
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
  select * into s from public.tracks where id = a.track_id for update;
  member := private.is_member(s.workspace_id);
  if not (member or (a.actor_id = uid and a.recorded_by is null and private.has_project_grant(s.project_id))) then
    raise exception 'Only the person who approved, or the studio, can withdraw it' using errcode = '42501';
  end if;
  if not member and not private.can_review_project(s.project_id) then
    raise exception 'Comments and reviews are off for this link' using errcode = '42501';
  end if;
  if a.action <> 'approve' or exists (select 1 from public.review_actions w where w.withdraws_action_id = a.id) then
    raise exception 'That approval is already withdrawn' using errcode = '22023';
  end if;

  insert into public.review_actions (track_id, version_id, action, withdraws_action_id, actor_id, display_name, recorded_by)
  values (a.track_id, a.version_id, 'withdraw', a.id, uid,
          -- profiles.display_name only trims spaces (its own check); trim it here so this table's check holds.
          case when member then coalesce(nullif(private.trim_ws((select p.display_name from public.profiles p
                                                                 where p.user_id = uid)), ''), 'Studio')
               else a.display_name end,
          case when member then uid end)
  returning id into wid;

  return wid;
end;
$function$;

-- write_review: Request changes always needs the caller's own comment on that version (#637); the comments-off
-- exception for the note is gone, since a guest with the switch off can't reach here any more (#639).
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

  insert into public.review_actions (submission_id, track_id, version_id, action, actor_id, display_name, recorded_by)
  select sub, (e ->> 'track_id')::uuid, (e ->> 'version_id')::uuid, e ->> 'verdict', p_actor, p_name, p_recorder
  from jsonb_array_elements(vs) e;

  return sub;
end;
$function$;

comment on function private.write_review(uuid, jsonb, text, text, uuid, uuid, text) is
  'Helper: the steps submit_review and record_review_for_client share (verdict checks, track locks in id order, stale version MX409, Request changes needs p_actor''s own comment on that version, never the note (#637, #639), skip approvals already held and write the submission and its actions). p_recorder null = the client submits. ADR 0023 S1, #373. See docs/database.md.';
comment on function public.withdraw_approval(uuid) is
  'API: the guest who approved (live grant, link with comments and reviews on: can_review_project, #639) or a studio member appends a withdraw row for a live approval. ADR 0020, #93, #639. See docs/database.md.';
