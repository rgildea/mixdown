-- Table grants the app depends on (#11, migration 20261124180000_explicit_table_grants.sql).
-- Locally, Supabase's old default grants still exist, so the "has" checks here can't fail locally. Preview branches
-- don't have those defaults, so they are where a missing grant shows. The "lacks" checks guard against loosening.
-- Run: npm run db:test
begin;
create extension if not exists pgtap with schema extensions;
select plan(27);

-- Signed-in users (members and anonymous share-link clients) can read every app table.
select ok(has_table_privilege('authenticated', 'public.' || t, 'select'), 'authenticated can select ' || t)
from unnest(array['workspaces', 'workspace_members', 'songs', 'mix_versions', 'share_links', 'song_access',
  'comments', 'profiles']) as t;

-- Writes the app makes directly (RLS narrows them to rows the user may touch).
select ok(has_table_privilege('authenticated', 'public.songs', 'insert'), 'authenticated can insert songs');
select ok(has_table_privilege('authenticated', 'public.songs', 'delete'), 'authenticated can delete songs');
select ok(has_column_privilege('authenticated', 'public.songs', 'current_version_id', 'update'),
  'authenticated can update songs.current_version_id');
select ok(has_table_privilege('authenticated', 'public.mix_versions', 'insert'), 'authenticated can insert mix_versions');
select ok(has_table_privilege('authenticated', 'public.share_links', 'insert'), 'authenticated can insert share_links');
select ok(has_column_privilege('authenticated', 'public.share_links', 'revoked_at', 'update'),
  'authenticated can update share_links.revoked_at');
select ok(has_column_privilege('authenticated', 'public.comments', 'body', 'insert'), 'authenticated can insert comments.body');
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
select ok(not has_table_privilege('anon', 'public.' || t, 'select'), 'anon cannot select ' || t)
from unnest(array['workspaces', 'songs', 'comments', 'share_links', 'profiles']) as t;

select * from finish();
rollback;
