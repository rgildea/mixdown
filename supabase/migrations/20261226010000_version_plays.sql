-- How much of each version each client has heard (ADR 0033 points 7, 8 and 10 to 12, #454).
--
-- One running total per client session and version: not which parts, and not each play. The review page's player calls
-- record_version_play() as it plays; the function is the only way in, so a client adds only to their own total, on a
-- version their live grant covers. Only the studio reads it, with the names clients typed, through project_plays().

create table public.version_plays (
  version_id uuid not null references public.versions (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  heard_ms bigint not null,
  first_played_at timestamptz not null default now(),
  last_played_at timestamptz not null default now(),
  primary key (version_id, user_id)
);
-- Deleting a client's anonymous account deletes their plays.
create index version_plays_user_id_idx on public.version_plays (user_id);

comment on table public.version_plays is
  'How long each client session has heard each version, in all: one running total, no history (ADR 0033, #454). No row means not played. Written only by record_version_play(), read only by the studio.';
comment on column public.version_plays.heard_ms is
  'Milliseconds heard, as the client''s browser counted them: a prompt, not proof. A part heard twice counts twice.';

alter table public.version_plays enable row level security;
revoke all on public.version_plays from anon, authenticated;
grant select on public.version_plays to authenticated;
grant all on public.version_plays to service_role;

create policy "members read what clients played of their versions"
  on public.version_plays for select to authenticated
  using (exists (
    select 1 from public.versions v
    join public.tracks t on t.id = v.track_id
    where v.id = version_id and private.is_project_member(t.project_id)
  ));

create function public.record_version_play(p_version_id uuid, p_heard_ms int)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Only ever adds: a negative time would take away from the total.
  if p_heard_ms is null or p_heard_ms <= 0 then
    raise exception 'The time heard must be more than 0' using errcode = '22023';
  end if;
  insert into public.version_plays (version_id, user_id, heard_ms)
  select v.id, a.user_id, p_heard_ms
  from public.versions v
  join public.tracks t on t.id = v.track_id
  join public.project_access a on a.project_id = t.project_id
  join public.share_links l on l.id = a.share_link_id and l.project_id = a.project_id
  where v.id = p_version_id
    and a.user_id = (select auth.uid())
    and private.grant_is_live(a, l)
    and not private.is_project_member(t.project_id)
  on conflict (version_id, user_id) do update
    set heard_ms = version_plays.heard_ms + excluded.heard_ms, last_played_at = excluded.last_played_at;
end;
$$;

revoke all on function public.record_version_play(uuid, int) from public, anon;
grant execute on function public.record_version_play(uuid, int) to authenticated;

comment on function public.record_version_play(uuid, int) is
  'The only write to version_plays: adds the time just heard to the caller''s own total for this version. Refuses a time that isn''t more than 0 (22023). Does nothing for a studio member, or when the caller''s grant isn''t live (none, revoked, closed, or the current password not typed). ADR 0033, #454. See docs/database.md.';

-- One row per version played, not per play, so a project with many listeners isn't cut short by PostgREST's row limit.
create function public.project_plays(p_project_id uuid)
returns table (version_id uuid, plays jsonb)
language sql
stable
security definer
set search_path = ''
as $$
  select p.version_id,
         jsonb_agg(jsonb_build_object(
           'user_id', p.user_id,
           'name', left(nullif(btrim(u.raw_user_meta_data ->> 'display_name'), ''), 80),
           'heard_ms', p.heard_ms
         ) order by p.first_played_at, p.user_id)
  from public.version_plays p
  join public.versions v on v.id = p.version_id
  join public.tracks t on t.id = v.track_id
  join auth.users u on u.id = p.user_id
  where t.project_id = p_project_id
    and private.is_project_member(p_project_id)
  group by p.version_id;
$$;

revoke all on function public.project_plays(uuid) from public, anon;
grant execute on function public.project_plays(uuid) to authenticated;

comment on function public.project_plays(uuid) is
  'For a studio member: each version of the project that a client played, with every client''s session id, the name they typed (null if none) and the time heard, first to play first. No rows for anyone else. ADR 0033, #454. See docs/database.md.';

-- ---------------------------------------------------------------------------------------------------------------------
-- The privacy notice says what was played is recorded: version beta-6. TERMS_VERSION in apps/web/src/lib/terms.ts says
-- the same (parity/terms.spec.ts); every engineer is asked to accept again on their next studio page (ADR 0032).
create or replace function private.terms_version()
returns text language sql stable set search_path = ''
as $$ select 'beta-6' $$;

comment on function private.terms_version() is
  'The current beta Terms version, as TERMS_VERSION in src/lib/terms.ts says (parity test). accept_terms() accepts only this one. ADR 0032, #734; beta-6 for #454. See docs/database.md.';
