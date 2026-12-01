-- The studio name clients see (#80, ADR 0004 amended; mockup A approved by RG 2026-12-01).
--
-- workspaces.name becomes the studio name the owner types on Profile, and it is null until they do. Every studio was
-- named "<email local part>'s studio" when its account was made, which would show clients the start of the engineer's
-- email, so those generated names are cleared and new studios start unnamed. The emails to studio members already say
-- "your studio" when there is no name.
--
-- Writes: the owner (ADR 0012: studio settings) may change the name and nothing else in the row (column grant + policy).
-- Reads: members read the row as before. Clients never read workspaces; they get only the name, through two definer
-- functions: by project (a member, or a guest with a live grant) and by share-link token (an active link, before it is
-- redeemed, for the /s/ landing page; anon too, since that page is shown before anyone signs in).

-- ---------------------------------------------------------------------------------------------------------------------
-- The name: null until set; when set, trimmed and 1 to 100 characters (as before).
alter table public.workspaces drop constraint workspaces_name_check;
alter table public.workspaces alter column name drop not null;

-- Clear the generated names: "<email local part>'s studio", as handle_new_user made them. Matched by shape, not by the
-- owner's current email, which may have changed since. There was no way to set a name before this migration (only the
-- dashboard), so every name of that shape is a generated one.
update public.workspaces set name = null where name like '%''s studio';

-- No whitespace at either end, by JavaScript's trim() (the class mix_versions_name_length uses), so the database agrees
-- with checkStudioName. Spelled inline: the owner's update runs this check with their own rights, and they can't execute
-- private functions.
alter table public.workspaces add constraint workspaces_name_check
  check (name is null or (char_length(name) between 1 and 100
    and name !~ '^[ \t\n\v\f\r   -     　﻿]' and name !~ '[ \t\n\v\f\r   -     　﻿]$'));

comment on column public.workspaces.name is
  'The studio name clients see (#80). Null until the owner sets it on Profile; then trimmed, 1 to 100 characters.';

-- New studios start unnamed. Otherwise unchanged (ADR 0004): anonymous users get nothing.
create or replace function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  new_workspace_id uuid;
begin
  if new.is_anonymous then
    return new;
  end if;

  insert into public.workspaces (name)
  values (null)
  returning id into new_workspace_id;

  insert into public.workspace_members (workspace_id, user_id, role)
  values (new_workspace_id, new.id, 'owner');

  return new;
end;
$$;

-- create or replace keeps the old comment, so it is written again (AGENTS.md).
comment on function private.handle_new_user() is
  'Trigger function for on_auth_user_created: a new non-anonymous user gets a personal workspace, unnamed until they set a studio name (#80), and owns it. ADR 0004. See docs/database.md.';

-- ---------------------------------------------------------------------------------------------------------------------
-- The owner names the studio. Only the name column: the table-wide update grant from 20261124180000 is narrowed first.
revoke update on public.workspaces from authenticated;
grant update (name) on public.workspaces to authenticated;

create policy "owners can name their studio"
  on public.workspaces for update to authenticated
  using (exists (
    select 1 from public.workspace_members m
    where m.workspace_id = workspaces.id and m.user_id = (select auth.uid()) and m.role = 'owner'
  ))
  with check (exists (
    select 1 from public.workspace_members m
    where m.workspace_id = workspaces.id and m.user_id = (select auth.uid()) and m.role = 'owner'
  ));

-- ---------------------------------------------------------------------------------------------------------------------
-- Clients read only the name.

-- The project's studio name, for anyone who may see the project: a member of its studio, or a guest whose grant's link
-- is still live. Null for everyone else, and when no name is set, so ids can't be probed.
create function public.project_studio_name(p_project_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select w.name
  from public.projects p
  join public.workspaces w on w.id = p.workspace_id
  where p.id = p_project_id
    and (private.is_member(p.workspace_id) or private.has_project_grant(p.id));
$$;

revoke all on function public.project_studio_name(uuid) from public, anon;
grant execute on function public.project_studio_name(uuid) to authenticated;
comment on function public.project_studio_name(uuid) is
  'The studio name of a project, for a member of its studio or a guest with a live grant; null for anyone else or when unnamed. Never any other workspace column. #80. See docs/database.md.';

-- The studio name behind an active share link, for its landing page before the link is redeemed. Reveals nothing but the
-- name: never the project. Null for an unknown, revoked or expired link. Callable without a session (anon): the token is
-- the secret, as it is for redeeming.
create function public.share_link_studio_name(link_token text)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select w.name
  from public.share_links l
  join public.projects p on p.id = l.project_id
  join public.workspaces w on w.id = p.workspace_id
  where l.token = link_token
    and l.revoked_at is null
    and (l.expires_at is null or l.expires_at > now());
$$;

revoke all on function public.share_link_studio_name(text) from public;
grant execute on function public.share_link_studio_name(text) to anon, authenticated;
comment on function public.share_link_studio_name(text) is
  'The studio name behind an active share link, for the /s/ landing page before redeeming (anon too); never the project. Null for an unknown, revoked or expired link, or an unnamed studio. #80. See docs/database.md.';
