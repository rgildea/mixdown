-- Rename a track (#137, ADR 0016 "Rename"). Studio members may change a song's title; clients (project grantees),
-- other studios and anonymous users can't. The title joins current_version_id as the only updatable columns of
-- songs, under the existing update policy ("members can set a song's current version", which checks the row's own
-- workspace_id). The title keeps its check (1-200 characters after trimming); the app trims before saving.
grant update (title) on public.songs to authenticated;

alter policy "members can set a song's current version" on public.songs rename to "members can update a song";
