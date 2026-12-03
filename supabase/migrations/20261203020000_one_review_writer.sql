-- One review writer (#373, ADR 0023 S1). submit_review and record_review_for_client were ~80% the same text; the shared
-- steps move to private.write_review, and each public function keeps only its own checks: who may call, the verdict
-- list, the name rule and (record only) the way the review arrived. Behaviour is unchanged: same checks in the same
-- order, same error codes and messages, word for word (the app maps them).
-- Re-runnable (or replace): a PR's preview database may have run an earlier copy of this file.

-- ---------------------------------------------------------------------------------------------------------------------
-- write_review: the steps both review paths share. p_recorder null = the client (a guest) submits; not null = that
-- studio member records the client's review. Called only after the caller's own checks; p_name is already trimmed.
-- Refused whole (nothing written) when: an unknown verdict, a repeated song or an empty review (22023); a verdict names
-- a song outside the project (42501); a version that is no longer the song's current one ('MX409', detail = the song
-- id); a change request with neither p_actor's comment on that version nor the note (22023, detail = the song ids); or
-- every approval is already held and there's no note (22023).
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

  for v in select distinct (e ->> 'song_id')::uuid as song_id from jsonb_array_elements(vs) e where e ->> 'verdict' = 'approve'
  loop
    perform private.recompute_approved_version(v.song_id);
  end loop;

  return sub;
end;
$$;
revoke all on function private.write_review(uuid, jsonb, text, text, uuid, uuid, text) from public, anon, authenticated;
comment on function private.write_review(uuid, jsonb, text, text, uuid, uuid, text) is
  'Helper: the steps submit_review and record_review_for_client share (verdict checks, song locks in id order, stale version MX409, Request changes needs p_actor''s comment or the note, skip approvals already held, write the submission and its actions, recompute the approval cache). p_recorder null = the client submits. ADR 0023 S1, #373. See docs/database.md.';

-- ---------------------------------------------------------------------------------------------------------------------
-- submit_review: a guest with a live grant (never a studio member) submits; their name is the reviewer's name.
-- Refused (42501) with no session, for a studio member, or without a live grant; 22023 for a verdict list that isn't
-- a list or a bad name; then everything write_review refuses.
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
  'API: a guest with a live grant submits a review (verdict per track, optional overall note); checks who may call and the name, then private.write_review does the rest (Request changes needs the caller''s comment on that version or the note; refuses stale versions MX409; recomputes the approval cache). ADR 0020, ADR 0023, #93, #292, #373. See docs/database.md.';

-- ---------------------------------------------------------------------------------------------------------------------
-- record_review_for_client: a studio member records what a client said elsewhere; rows carry recorded_by and
-- arrived_via. Refused (42501) for anyone but a member of the project's workspace; 22023 for a verdict list that isn't
-- a list, a bad client name or an unknown way it arrived; then everything write_review refuses.
create or replace function public.record_review_for_client(
  p_project_id uuid, p_verdicts jsonb, p_note text, p_client_name text, p_arrived_via text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  nm  text := private.trim_ws(coalesce(p_client_name, ''));
  via text := nullif(p_arrived_via, '');
  vs  jsonb := coalesce(p_verdicts, '[]'::jsonb);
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
  return private.write_review(p_project_id, vs, p_note, nm, uid, uid, via);
end;
$$;
comment on function public.record_review_for_client(uuid, jsonb, text, text, text) is
  'API: a studio member records a client''s review given outside Mixdown; checks who may call, the client''s name and how it arrived, then private.write_review does the rest as for submit_review (Request changes needs the member''s comment on that version or the note); rows carry recorded_by. ADR 0020, ADR 0023, #178, #292, #373. See docs/database.md.';
