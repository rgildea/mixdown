-- Project review links (ADR 0017, amends ADR 0005; #20). Share links and client grants move from songs to projects:
-- share link → anonymous session → project_access grant → RLS through each song's project, checked live.
--
-- * share_links.project_id replaces song_id. One active link per project. Every existing link moves to its song's
--   project with its token unchanged, so links already sent keep working.
-- * project_access replaces song_access; every existing grant moves to its song's project, keeping its link.
-- * A track added to a project is visible at once to everyone holding its link; revoking the link cuts off every track.
-- * Deleting a song no longer deletes a link (the link belongs to the project); deleting a project still does.
-- Policies read each row's own columns, never the same table by id (AGENTS.md gotcha), so insert … returning works.

-- ---------------------------------------------------------------------------------------------------------------------
-- Links: song → project
alter table public.share_links add column project_id uuid references public.projects (id) on delete cascade;
update public.share_links l set project_id = s.project_id from public.songs s where s.id = l.song_id;
alter table public.share_links alter column project_id set not null;

-- After #199 a project could hold several tracks, each with its own active link. One active link per project: keep
-- the oldest (the first one sent) and revoke the others, but move their clients' grants onto the kept link below, so
-- nobody who already opened a link loses the project (only a revoked URL stops letting NEW visitors in).
create temporary table merged_links on commit drop as
  select l.id, k.id as kept_id
  from public.share_links l
  join lateral (
    select o.id from public.share_links o
    where o.project_id = l.project_id and o.revoked_at is null
    order by o.created_at, o.id limit 1
  ) k on k.id <> l.id
  where l.revoked_at is null;
update public.share_links l set revoked_at = now() from merged_links m where m.id = l.id;

-- ---------------------------------------------------------------------------------------------------------------------
-- Grants: song_access → project_access
create table public.project_access (
  project_id    uuid not null references public.projects (id) on delete cascade,
  user_id       uuid not null references auth.users (id) on delete cascade,
  share_link_id uuid not null references public.share_links (id) on delete cascade,
  role          text not null default 'client' check (role = 'client'),
  created_at    timestamptz not null default now(),
  primary key (project_id, user_id)
);
create index project_access_user_idx on public.project_access (user_id);
create index project_access_link_idx on public.project_access (share_link_id);

-- Each grant keeps its link, or moves to the kept link if its own was merged above. Where one client held grants on
-- two tracks of one project, a grant through a live link wins, then the newest.
insert into public.project_access (project_id, user_id, share_link_id, role, created_at)
  select distinct on (s.project_id, a.user_id) s.project_id, a.user_id, coalesce(m.kept_id, a.share_link_id), a.role, a.created_at
  from public.song_access a
  join public.songs s on s.id = a.song_id
  join public.share_links l on l.id = a.share_link_id
  left join merged_links m on m.id = a.share_link_id
  order by s.project_id, a.user_id, (l.revoked_at is null or m.id is not null) desc, a.created_at desc;

-- ---------------------------------------------------------------------------------------------------------------------
-- Drop the per-song access path (policies first: they depend on the functions and the column)
drop policy "members and active grantees can read songs" on public.songs;
drop policy "members and song guests can read projects" on public.projects;
drop policy "members can read their songs' links" on public.share_links;
drop policy "members can create links as themselves" on public.share_links;
drop policy "members can revoke their songs' links" on public.share_links;
drop function private.has_song_grant_in_project(uuid);
drop table public.song_access;
drop function private.has_active_grant(uuid);
drop index public.share_links_one_active_per_song;
alter table public.share_links drop column song_id;
create unique index share_links_one_active_per_project on public.share_links (project_id) where revoked_at is null;

-- ---------------------------------------------------------------------------------------------------------------------
-- Helpers (SECURITY DEFINER: they read across RLS without recursion; empty search_path)

-- A member of the project's workspace. Used by share_links and project_access policies, never by projects' own.
create function private.is_project_member(pid uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.projects p where p.id = pid and private.is_member(p.workspace_id));
$$;

-- The current user holds a grant on this project whose link is still active. Reads project_access and share_links,
-- never projects or songs, so the projects and songs policies can use it.
create function private.has_project_grant(pid uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1
    from public.project_access a
    join public.share_links l on l.id = a.share_link_id and l.project_id = a.project_id
    where a.project_id = pid
      and a.user_id = (select auth.uid())
      and l.revoked_at is null
      and (l.expires_at is null or l.expires_at > now())
  );
$$;

-- Member of the song's workspace, or a live grant on the song's project. Used by mix_versions and comments.
create or replace function private.can_access_song(sid uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.songs s
    where s.id = sid and (private.is_member(s.workspace_id) or private.has_project_grant(s.project_id))
  );
$$;

revoke all on function private.is_project_member(uuid), private.has_project_grant(uuid) from public;
grant execute on function private.is_project_member(uuid), private.has_project_grant(uuid) to authenticated;

-- ---------------------------------------------------------------------------------------------------------------------
-- Reads: members OR guests of the project (the row's own columns)
create policy "members and project guests can read songs"
  on public.songs for select to authenticated
  using (private.is_member(workspace_id) or private.has_project_grant(project_id));

create policy "members and project guests can read projects"
  on public.projects for select to authenticated
  using (private.is_member(workspace_id) or private.has_project_grant(id));

-- ---------------------------------------------------------------------------------------------------------------------
-- share_links: studio members only. Revoking = setting revoked_at (the only updatable column), and it's final.
alter table public.project_access enable row level security;

create policy "members can read their projects' links"
  on public.share_links for select to authenticated
  using (private.is_project_member(project_id));

create policy "members can create links as themselves"
  on public.share_links for insert to authenticated
  with check (private.is_project_member(project_id) and created_by = (select auth.uid()));

create policy "members can revoke their projects' links"
  on public.share_links for update to authenticated
  using (private.is_project_member(project_id))
  with check (private.is_project_member(project_id) and revoked_at is not null);

-- project_access: a user sees their own grants; members see grants on their projects. No direct writes.
create policy "users see own grants; members see grants on their projects"
  on public.project_access for select to authenticated
  using (user_id = (select auth.uid()) or private.is_project_member(project_id));

-- ---------------------------------------------------------------------------------------------------------------------
-- Redeem: the ONLY way grants are created. Returns the PROJECT id, or null for an invalid, revoked or expired link.
-- Requires a session (share pages sign visitors in anonymously first).
create or replace function public.redeem_share_link(link_token text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid  uuid := (select auth.uid());
  link public.share_links%rowtype;
begin
  if uid is null then
    raise exception 'Sign in required' using errcode = '42501';
  end if;

  select * into link
  from public.share_links l
  where l.token = link_token
    and l.revoked_at is null
    and (l.expires_at is null or l.expires_at > now());
  if not found then
    return null;
  end if;

  -- Studio members already have access; don't create client grants for them.
  if not private.is_project_member(link.project_id) then
    insert into public.project_access (project_id, user_id, share_link_id)
    values (link.project_id, uid, link.id)
    on conflict (project_id, user_id) do update set share_link_id = excluded.share_link_id;
  end if;

  return link.project_id;
end;
$$;

revoke all on function public.redeem_share_link(text) from public, anon;
grant execute on function public.redeem_share_link(text) to authenticated;

-- ---------------------------------------------------------------------------------------------------------------------
-- Explicit grants (new tables start with none, 20261124180000_explicit_table_grants.sql). No writes to
-- project_access for anyone but redeem_share_link (definer). share_links keeps its grants; project_id is fixed
-- because only revoked_at is updatable.
grant select on public.project_access to authenticated;
grant all on public.project_access to service_role;
