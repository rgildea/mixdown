-- Table grants the app depends on (#11, migration 20261124180000_explicit_table_grants.sql).
-- Locally, Supabase's old default grants still exist, so the "has" checks here can't fail locally. Preview branches
-- don't have those defaults, so they are where a missing grant shows. The "lacks" checks guard against loosening.
-- Run: npm run db:test
begin;
create extension if not exists pgtap with schema extensions;
select plan(46);

-- Signed-in users (members and anonymous share-link clients) can read every app table.
select ok(has_table_privilege('authenticated', 'public.' || t, 'select'), 'authenticated can select ' || t)
from unnest(array['workspaces', 'workspace_members', 'songs', 'mix_versions', 'share_links', 'song_access',
  'comments', 'profiles']) as t;

-- Writes the app makes directly (RLS narrows them to rows the user may touch).
select ok(has_table_privilege('authenticated', 'public.songs', 'insert'), 'authenticated can insert songs');
select ok(has_table_privilege('authenticated', 'public.songs', 'delete'), 'authenticated can delete songs');
select ok(has_column_privilege('authenticated', 'public.songs', 'current_version_id', 'update'),
  'authenticated can update songs.current_version_id');
select ok(has_table_privilege('authenticated', 'public.' || t, 'insert')
  and has_table_privilege('authenticated', 'public.' || t, 'update')
  and has_table_privilege('authenticated', 'public.' || t, 'delete'), 'authenticated can insert, update, delete ' || t)
from unnest(array['workspaces', 'workspace_members', 'mix_versions', 'song_access']) as t;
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
select ok(not has_column_privilege('authenticated', 'public.songs', 'title', 'update'), 'authenticated cannot update songs.title');
select ok(not has_column_privilege('authenticated', 'public.share_links', 'token', 'update'),
  'authenticated cannot update share_links.token');
select ok(not has_table_privilege('authenticated', 'public.comments', 'update'), 'authenticated cannot update comments');
select ok(not has_table_privilege('authenticated', 'public.comments', 'delete'), 'authenticated cannot delete comments');
select ok(not has_column_privilege('authenticated', 'public.comments', 'author_user_id', 'insert'),
  'authenticated cannot set comments.author_user_id');
-- A privilege list is true if ANY is held, so `not` means anon holds none of them.
select ok(not has_table_privilege('anon', 'public.' || t, 'select, insert, update, delete'), 'anon has no access to ' || t)
from unnest(array['workspaces', 'workspace_members', 'songs', 'mix_versions', 'share_links', 'song_access',
  'comments', 'profiles']) as t;

-- The service role (invite script, admin tools) has full access.
-- (has_table_privilege with a list is true if ANY is held, so each one is checked separately.)
select ok(has_table_privilege('service_role', 'public.' || t, 'select')
  and has_table_privilege('service_role', 'public.' || t, 'insert')
  and has_table_privilege('service_role', 'public.' || t, 'update')
  and has_table_privilege('service_role', 'public.' || t, 'delete'), 'service_role has full access to ' || t)
from unnest(array['workspaces', 'workspace_members', 'songs', 'mix_versions', 'share_links', 'song_access',
  'comments', 'profiles']) as t;

select * from finish();
rollback;
