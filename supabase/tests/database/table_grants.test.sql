-- Table grants the app depends on (#11, migration 20261124180000_explicit_table_grants.sql).
-- The 8 existing tables were created under Supabase's old grant-everything defaults, so locally and on production
-- their "has" checks can't fail: only a preview branch proves those grants. Tables created after the migration start
-- with nothing (its alter default privileges; the grants_probe check), so a forgotten grant on a NEW table fails here
-- and in E2E. The "lacks" checks guard against loosening.
-- Run: npm run db:test
begin;
create extension if not exists pgtap with schema extensions;
select plan(53);

-- Signed-in users (members and anonymous share-link clients) can read every app table.
select ok(has_table_privilege('authenticated', 'public.' || t, 'select'), 'authenticated can select ' || t)
from unnest(array['workspaces', 'workspace_members', 'songs', 'mix_versions', 'share_links', 'project_access',
  'comments', 'profiles']) as t;

-- Writes the app makes directly (RLS narrows them to rows the user may touch).
select ok(has_table_privilege('authenticated', 'public.songs', 'insert'), 'authenticated can insert songs');
select ok(has_table_privilege('authenticated', 'public.songs', 'delete'), 'authenticated can delete songs');
select ok(has_column_privilege('authenticated', 'public.songs', 'current_version_id', 'update'),
  'authenticated can update songs.current_version_id');
select ok(has_table_privilege('authenticated', 'public.workspace_members', 'insert')
  and has_table_privilege('authenticated', 'public.workspace_members', 'update')
  and has_table_privilege('authenticated', 'public.workspace_members', 'delete'), 'authenticated can insert, update, delete workspace_members');
select ok(has_table_privilege('authenticated', 'public.workspaces', 'insert')
  and has_table_privilege('authenticated', 'public.workspaces', 'delete')
  and has_column_privilege('authenticated', 'public.workspaces', 'name', 'update'),
  'authenticated can insert, delete workspaces and update workspaces.name (#80)');
select ok(not has_table_privilege('authenticated', 'public.workspaces', 'update'),
  'authenticated cannot update the rest of workspaces (#80)');
select ok(has_table_privilege('authenticated', 'public.mix_versions', 'insert')
  and has_table_privilege('authenticated', 'public.mix_versions', 'delete'), 'authenticated can insert, delete mix_versions');
select ok(has_column_privilege('authenticated', 'public.mix_versions', 'name', 'update'),
  'authenticated can update mix_versions.name (#131)');
select ok(not has_table_privilege('authenticated', 'public.mix_versions', 'update')
  and not has_column_privilege('authenticated', 'public.mix_versions', 'sha256', 'update'),
  'authenticated cannot update the rest of mix_versions (#131)');
select ok(has_table_privilege('authenticated', 'public.share_links', 'insert'), 'authenticated can insert share_links');
select ok(has_column_privilege('authenticated', 'public.share_links', 'revoked_at', 'update'),
  'authenticated can update share_links.revoked_at');
select ok(has_column_privilege('authenticated', 'public.comments', c, 'insert'), 'authenticated can insert comments.' || c)
from unnest(array['song_id', 'version_id', 'at_ms', 'body', 'author_name']) as c;
select ok(has_column_privilege('authenticated', 'public.profiles', 'display_name', 'insert'),
  'authenticated can insert profiles.display_name');
select ok(has_column_privilege('authenticated', 'public.profiles', 'display_name', 'update'),
  'authenticated can update profiles.display_name');

-- What must stay closed.
select ok(not has_table_privilege('authenticated', 'public.songs', 'update'), 'authenticated cannot update all song columns');
select ok(has_column_privilege('authenticated', 'public.songs', 'title', 'update'),
  'authenticated can update songs.title (rename a track, #137)');
select ok(not has_column_privilege('authenticated', 'public.songs', 'project_id', 'update'),
  'authenticated cannot update songs.project_id');
select ok(not has_column_privilege('authenticated', 'public.share_links', 'token', 'update'),
  'authenticated cannot update share_links.token');
select ok(not has_table_privilege('authenticated', 'public.project_access', 'insert, update, delete'),
  'authenticated cannot write project_access (grants come only from redeem_share_link)');
select ok(not has_table_privilege('authenticated', 'public.comments', 'update'), 'authenticated cannot update comments');
select ok(not has_table_privilege('authenticated', 'public.comments', 'delete'), 'authenticated cannot delete comments');
select ok(not has_column_privilege('authenticated', 'public.comments', 'author_user_id', 'insert'),
  'authenticated cannot set comments.author_user_id');
-- A privilege list is true if ANY is held, so `not` means anon holds none of them.
select ok(not has_table_privilege('anon', 'public.' || t, 'select, insert, update, delete'), 'anon has no access to ' || t)
from unnest(array['workspaces', 'workspace_members', 'songs', 'mix_versions', 'share_links', 'project_access',
  'comments', 'profiles']) as t;

-- The service role (invite script, admin tools) has full access.
-- (has_table_privilege with a list is true if ANY is held, so each one is checked separately.)
select ok(has_table_privilege('service_role', 'public.' || t, 'select')
  and has_table_privilege('service_role', 'public.' || t, 'insert')
  and has_table_privilege('service_role', 'public.' || t, 'update')
  and has_table_privilege('service_role', 'public.' || t, 'delete'), 'service_role has full access to ' || t)
from unnest(array['workspaces', 'workspace_members', 'songs', 'mix_versions', 'share_links', 'project_access',
  'comments', 'profiles']) as t;

-- A new table gets nothing by default: its migration must grant explicitly (AGENTS.md).
create table public.grants_probe (id int);
select ok(not has_table_privilege(r, 'public.grants_probe', 'select, insert, update, delete'),
  'a new table gives ' || r || ' nothing by default')
from unnest(array['anon', 'authenticated', 'service_role']) as r;

select * from finish();
rollback;
