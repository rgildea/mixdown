-- Projects (ADR 0017, #199). Every song belongs to exactly one project: a single is a one-track project, an album has
-- two or more (derived from the count, never stored). Share links and grants stay per song until #20.
--
-- * projects: title, optional artist (shown to clients). Members of the workspace read and write them; a guest with an
--   active grant on one of a project's songs reads that project (title and artist), until #20 moves grants to projects.
-- * project_studio_notes: the studio-only client name, in its own members-only table because RLS hides rows, not
--   columns. One row per project, created by a trigger with the project (supabase-js has no transactions).
-- * songs.project_id + songs.position (track order; new tracks append). The composite FK keeps a song in a project of
--   its own workspace, even through the raw API. songs.client_name moves to the notes and is dropped.
-- * Backfill: one project per existing song (title = song title, artist and the notes' client_name both copied from
--   the song's client_name, which clients saw until now). The backfill runs BEFORE the notes trigger exists, so the
--   trigger can't create empty notes rows that the backfill would then collide with.
-- Policies read each row's own columns, never the same table by id (AGENTS.md gotcha), so insert … returning works.

-- ---------------------------------------------------------------------------------------------------------------------
-- Tables
create table public.projects (
  id           uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  title        text not null check (char_length(btrim(title)) between 1 and 200),
  artist       text check (artist is null or char_length(artist) <= 200),
  created_by   uuid not null default auth.uid() references auth.users (id),
  created_at   timestamptz not null default now(),
  unique (id, workspace_id) -- target of the composite FKs below
);
create index projects_workspace_created_idx on public.projects (workspace_id, created_at desc);

create table public.project_studio_notes (
  project_id   uuid primary key,
  workspace_id uuid not null,
  client_name  text check (client_name is null or char_length(client_name) <= 200),
  foreign key (project_id, workspace_id) references public.projects (id, workspace_id) on delete cascade
);

alter table public.songs add column project_id uuid, add column position int;

-- ---------------------------------------------------------------------------------------------------------------------
-- Backfill: one single per existing song.
create temporary table project_backfill on commit drop as
  select s.id as song_id, gen_random_uuid() as project_id from public.songs s;

insert into public.projects (id, workspace_id, title, artist, created_by, created_at)
  select b.project_id, s.workspace_id, s.title, nullif(btrim(s.client_name), ''), s.created_by, s.created_at
  from project_backfill b join public.songs s on s.id = b.song_id;

insert into public.project_studio_notes (project_id, workspace_id, client_name)
  select b.project_id, s.workspace_id, nullif(btrim(s.client_name), '')
  from project_backfill b join public.songs s on s.id = b.song_id;

update public.songs s set project_id = b.project_id, position = 1
  from project_backfill b where b.song_id = s.id;

alter table public.songs
  alter column project_id set not null,
  alter column position set not null,
  alter column position set default 0, -- placeholder: the insert trigger below always sets it
  add constraint songs_project_fkey foreign key (project_id, workspace_id)
    references public.projects (id, workspace_id) on delete cascade,
  drop column client_name;
create index songs_project_position_idx on public.songs (project_id, position, created_at);

-- ---------------------------------------------------------------------------------------------------------------------
-- Triggers (created after the backfill)

-- Every project gets its notes row, in the same statement as the project.
create function private.create_project_studio_notes()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.project_studio_notes (project_id, workspace_id) values (new.id, new.workspace_id);
  return new;
end;
$$;
revoke all on function private.create_project_studio_notes() from public;

create trigger projects_create_studio_notes
  after insert on public.projects
  for each row execute function private.create_project_studio_notes();

-- A new track always goes to the end of its project (max + 1; ties sort by created_at), whatever position the insert
-- names (reordering is a later story, as an update). Not unique on purpose: two uploads at once can't fail on it.
-- SECURITY INVOKER: it reads the project's songs as the inserting member.
create function private.append_song_position()
returns trigger language plpgsql set search_path = ''
as $$
begin
  select coalesce(max(s.position), 0) + 1 into new.position from public.songs s where s.project_id = new.project_id;
  return new;
end;
$$;
revoke all on function private.append_song_position() from public;
grant execute on function private.append_song_position() to authenticated;

create trigger songs_append_position
  before insert on public.songs
  for each row execute function private.append_song_position();

-- ---------------------------------------------------------------------------------------------------------------------
-- Access

-- Until #20: a guest reads a project through a song of it they hold an active grant on. Reads songs, never projects.
create function private.has_song_grant_in_project(pid uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.songs s where s.project_id = pid and private.has_active_grant(s.id));
$$;
revoke all on function private.has_song_grant_in_project(uuid) from public;
grant execute on function private.has_song_grant_in_project(uuid) to authenticated;

alter table public.projects enable row level security;
alter table public.project_studio_notes enable row level security;

create policy "members and song guests can read projects"
  on public.projects for select to authenticated
  using (private.is_member(workspace_id) or private.has_song_grant_in_project(id));

create policy "members can create projects as themselves"
  on public.projects for insert to authenticated
  with check (private.is_member(workspace_id) and created_by = (select auth.uid()));

create policy "members can edit their workspace's projects"
  on public.projects for update to authenticated
  using (private.is_member(workspace_id))
  with check (private.is_member(workspace_id));

-- Same check as deleting a song (ADR 0016); both move to 'delete_songs' at #19 (ADR 0012). The cascade to songs
-- bypasses the songs delete policy, so this one must never be looser than it.
create policy "members can delete their workspace's projects"
  on public.projects for delete to authenticated
  using (private.is_member(workspace_id));

create policy "members can read their projects' notes"
  on public.project_studio_notes for select to authenticated
  using (private.is_member(workspace_id));

create policy "members can add their projects' notes"
  on public.project_studio_notes for insert to authenticated
  with check (private.is_member(workspace_id));

create policy "members can edit their projects' notes"
  on public.project_studio_notes for update to authenticated
  using (private.is_member(workspace_id))
  with check (private.is_member(workspace_id));

-- Explicit grants (new tables start with none, 20261124180000_explicit_table_grants.sql). Column grants keep
-- workspace_id, created_by and project_id fixed. No delete on notes: the row goes with its project.
grant select, insert, delete on public.projects to authenticated;
grant update (title, artist) on public.projects to authenticated;
grant select, insert on public.project_studio_notes to authenticated;
grant update (client_name) on public.project_studio_notes to authenticated;
grant all on public.projects, public.project_studio_notes to service_role;
