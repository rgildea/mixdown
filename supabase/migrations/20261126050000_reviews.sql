-- Submitted reviews (ADR 0020, #93). Anyone with the project's link submits a review: a verdict per track (approve,
-- request changes, or none), a note for each track they request changes on (what should change), and an optional note
-- on the project as a whole, recorded per song version.
--
-- * review_submissions (one row per submitted review) and review_actions (one row per verdict, plus withdraw rows) are
--   append-only and written ONLY by the security definer functions below. No insert, update or delete grant for anyone.
-- * Reads: RLS lets studio members read both tables. Guests get no rows from the tables (a guest policy would expose
--   actor_id and recorded_by); they read status and display names through project_review_status().
-- * A track is approved when its CURRENT version has a counting approval (an approve row with no withdraw row).
--   songs.approved_version_id is only a display cache of the newest approved version, recomputed by every writer
--   under the song's row lock.
-- * Recording a review for the client (record_review_for_client, #178) and studio emails (#171) are later stories.

-- ---------------------------------------------------------------------------------------------------------------------
-- Trim every kind of whitespace (newlines, tabs), not only spaces as btrim(text) does, so "\n" isn't a note or a name.
create function private.trim_ws(t text)
returns text language sql immutable set search_path = ''
as $$ select regexp_replace(t, '^\s+|\s+$', '', 'g') $$;
revoke all on function private.trim_ws(text) from public, anon, authenticated;

-- Tables
create table public.review_submissions (
  id           uuid primary key default gen_random_uuid(),
  project_id   uuid not null references public.projects (id) on delete cascade,
  note         text check (note is null or (note = private.trim_ws(note) and char_length(note) between 1 and 5000)),
  actor_id     uuid not null references auth.users (id),            -- NO ACTION: user cleanup must skip reviewers
  display_name text not null check (display_name = private.trim_ws(display_name) and char_length(display_name) between 1 and 80),
  recorded_by  uuid references auth.users (id),                     -- set when a member records for the client (#178)
  created_at   timestamptz not null default clock_timestamp()
);
create index review_submissions_project_idx on public.review_submissions (project_id, created_at desc);

create table public.review_actions (
  id                  uuid primary key default gen_random_uuid(),
  submission_id       uuid references public.review_submissions (id) on delete cascade,
  song_id             uuid not null references public.songs (id) on delete cascade,
  version_id          uuid not null,
  action              text not null check (action in ('approve', 'withdraw', 'request_changes')),
  withdraws_action_id uuid unique references public.review_actions (id) on delete cascade,
  actor_id            uuid not null references auth.users (id),
  display_name        text not null check (display_name = private.trim_ws(display_name) and char_length(display_name) between 1 and 80),
  recorded_by         uuid references auth.users (id),
  note                text check (note is null or (note = private.trim_ws(note) and char_length(note) between 1 and 2000)),
  file_sha256         text,                                         -- the version's hash at the time, once #170 lands
  created_at          timestamptz not null default clock_timestamp(),  -- orders approvals within one transaction too
  foreign key (song_id, version_id) references public.mix_versions (song_id, id),  -- NO ACTION, as ADR 0015
  check ((action = 'withdraw') = (submission_id is null)),
  check ((action = 'withdraw') = (withdraws_action_id is not null)),
  check ((action = 'request_changes') = (note is not null))         -- a change request says what should change
);
create index review_actions_song_idx on public.review_actions (song_id, version_id, created_at);
create index review_actions_submission_idx on public.review_actions (submission_id);

-- Display cache: the newest version with a counting approval. Written only by the functions (no column grant).
alter table public.songs add column approved_version_id uuid;
alter table public.songs add constraint songs_approved_version_fkey
  foreign key (id, approved_version_id) references public.mix_versions (song_id, id)
  on delete set null (approved_version_id);

-- ---------------------------------------------------------------------------------------------------------------------
-- RLS: members of the studio only (guests read through project_review_status)
alter table public.review_submissions enable row level security;
alter table public.review_actions enable row level security;

create policy "members read their projects' reviews"
  on public.review_submissions for select to authenticated
  using (private.is_project_member(project_id));

create policy "members read their songs' review actions"
  on public.review_actions for select to authenticated
  using (exists (select 1 from public.songs s where s.id = song_id and private.is_member(s.workspace_id)));

grant select on public.review_submissions, public.review_actions to authenticated;
grant all on public.review_submissions, public.review_actions to service_role;

-- ---------------------------------------------------------------------------------------------------------------------
-- The pointer cache: newest version (highest version_number) with a counting approval. Caller holds the song's lock.
create function private.recompute_approved_version(sid uuid)
returns void language sql security definer set search_path = ''
as $$
  update public.songs s set approved_version_id = (
    select v.id from public.mix_versions v
    where v.song_id = sid
      and exists (
        select 1 from public.review_actions a
        where a.song_id = sid and a.version_id = v.id and a.action = 'approve'
          and not exists (select 1 from public.review_actions w where w.withdraws_action_id = a.id)
      )
    order by v.version_number desc limit 1
  )
  where s.id = sid;
$$;
revoke all on function private.recompute_approved_version(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------------------------------------
-- Submit a review. verdicts: [{"song_id": uuid, "version_id": uuid, "verdict": "approve" | "request_changes",
-- "note": text (required for request_changes, what should change on that track; ignored for approve)}, ...]
-- Refused whole (nothing written) when: no session (42501); the caller is a studio member of the project (42501, they
-- use the record path, #178); no live grant on the project (42501); a verdict names a song outside the project (42501);
-- an unknown verdict, a repeated song, a bad name (22023); an empty review or a change request without its track note
-- (22023); the overall note is optional;
-- any version that is no longer the song's current one ('MX409', the reviewer reloads).
create function public.submit_review(p_project_id uuid, p_verdicts jsonb, p_note text, p_display_name text)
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
  if exists (select 1 from jsonb_array_elements(vs) e
             where e ->> 'verdict' = 'request_changes'
               and (jsonb_typeof(e -> 'note') is distinct from 'string'
                    or char_length(private.trim_ws(e ->> 'note')) not between 1 and 2000)) then
    raise exception 'Say what should change on each track you request changes on' using errcode = '22023';
  end if;

  -- Lock every named song (in id order, so two reviews never deadlock), then check it's the project's and current.
  for v in
    select (e ->> 'song_id')::uuid as song_id, (e ->> 'version_id')::uuid as version_id, e ->> 'verdict' as verdict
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

  insert into public.review_actions (submission_id, song_id, version_id, action, actor_id, display_name, note)
  select sub, (e ->> 'song_id')::uuid, (e ->> 'version_id')::uuid, e ->> 'verdict', uid, nm,
    case when e ->> 'verdict' = 'request_changes' then private.trim_ws(e ->> 'note') end
  from jsonb_array_elements(vs) e;

  for v in select distinct (e ->> 'song_id')::uuid as song_id from jsonb_array_elements(vs) e where e ->> 'verdict' = 'approve'
  loop
    perform private.recompute_approved_version(v.song_id);
  end loop;

  return sub;
end;
$$;
revoke all on function public.submit_review(uuid, jsonb, text, text) from public, anon;
grant execute on function public.submit_review(uuid, jsonb, text, text) to authenticated;

-- ---------------------------------------------------------------------------------------------------------------------
-- Withdraw one approval: the guest who made it (with a live grant, not a member), or a studio member of the song
-- (logged as theirs, at the client's request). Anyone else, or an action that isn't a live approval: 42501 / 22023.
create function public.withdraw_approval(p_action_id uuid)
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

  perform private.recompute_approved_version(a.song_id);
  return wid;
end;
$$;
revoke all on function public.withdraw_approval(uuid) from public, anon;
grant execute on function public.withdraw_approval(uuid) to authenticated;

-- ---------------------------------------------------------------------------------------------------------------------
-- Review status of every track of a project the caller can access (member, or guest with a live grant), one row per
-- song. Display names only: never actor_id or recorded_by. Status itself is derived in the app from these columns
-- (src/lib/review-rules.ts). Returns nothing for a project the caller can't access.
create function public.project_review_status(p_project_id uuid)
returns table (
  song_id                uuid,
  current_version_id     uuid,
  current_version_number int,
  approved_version_number int,    -- newest approved version (the cache), for "Approved v3 · v4 in review"
  approved_by            text,    -- the counting approval of the CURRENT version, if any
  also_approved          text[],  -- later live approvals of the current version
  requested_by           text[],  -- open change requests: on the current version
  requests               jsonb,   -- the same requests with what should change: [{"name", "note"}], oldest first
  my_approval_id         uuid     -- the caller's own live approval of the current version (to withdraw)
)
language sql
stable
security definer
set search_path = ''
as $$
  with uid as (select (select auth.uid()) as id),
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
    (select l.display_name from live l where l.song_id = s.id and l.version_id = s.current_version_id
     order by l.created_at, l.id limit 1),
    coalesce((select array_agg(l.display_name order by l.created_at, l.id) from (
      select l.* from live l where l.song_id = s.id and l.version_id = s.current_version_id
      order by l.created_at, l.id offset 1) l), '{}'),
    coalesce((select array_agg(r.display_name order by r.created_at, r.id) from public.review_actions r
      where r.song_id = s.id and r.version_id = s.current_version_id and r.action = 'request_changes'), '{}'),
    coalesce((select jsonb_agg(jsonb_build_object('name', r.display_name, 'note', r.note) order by r.created_at, r.id)
      from public.review_actions r
      where r.song_id = s.id and r.version_id = s.current_version_id and r.action = 'request_changes'), '[]'::jsonb),
    (select l.id from live l, uid where l.song_id = s.id and l.version_id = s.current_version_id
       and l.actor_id = uid.id and l.recorded_by is null order by l.created_at limit 1)
  from public.songs s
  left join public.mix_versions cv on cv.song_id = s.id and cv.id = s.current_version_id
  left join public.mix_versions av on av.song_id = s.id and av.id = s.approved_version_id
  where s.project_id = p_project_id
    and private.can_access_song(s.id);
$$;
revoke all on function public.project_review_status(uuid) from public, anon;
grant execute on function public.project_review_status(uuid) to authenticated;
