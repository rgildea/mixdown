-- Explicit table grants (#11, ADR 0018).
-- Production and the local stack were created when Supabase granted anon, authenticated and service_role every
-- privilege on new public tables by default, and our migrations relied on that (then revoked what they didn't want).
-- Newer projects, including Supabase preview branches, no longer grant table privileges by default, so on a branch
-- every table read failed with "permission denied". This writes down what production allows today.
--
-- On production and locally this changes nothing: every privilege below is already held. It only GRANTS; it doesn't
-- revoke the truncate/references/trigger that production's old defaults also gave (the API can't use them).
-- RLS still decides which rows a role sees; a grant only opens the table.
-- anon (no session) gets nothing on these tables, as before. Column-level grants from earlier migrations
-- (songs.current_version_id, share_links.revoked_at, comments insert, profiles.display_name) already applied
-- everywhere and are repeated here only for the full picture.
-- Every new table needs its own explicit grants (AGENTS.md).

grant select, insert, update, delete on public.workspaces, public.workspace_members, public.mix_versions,
  public.song_access to authenticated;

grant select, insert, delete on public.songs to authenticated;
grant update (current_version_id) on public.songs to authenticated;

grant select, insert, delete on public.share_links to authenticated;
grant update (revoked_at) on public.share_links to authenticated;

-- Comments change only through the definer functions in 20261123230000_comment_changes.sql.
grant select on public.comments to authenticated;
grant insert (song_id, version_id, at_ms, body, author_name) on public.comments to authenticated;

grant select on public.profiles to authenticated;
grant insert (display_name), update (display_name) on public.profiles to authenticated;

-- The service role bypasses RLS; it's used by the invite script and admin tools, never by the app (ADR 0004).
grant all on public.workspaces, public.workspace_members, public.songs, public.mix_versions, public.share_links,
  public.song_access, public.comments, public.profiles to service_role;
