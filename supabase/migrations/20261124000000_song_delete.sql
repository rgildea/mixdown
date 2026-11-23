-- Delete a song (ADR 0016, #25). Hard delete, no trash.
--
-- * Studio members of the song's own workspace may delete it (ADR 0012: every studio role). Share-link clients and
--   other workspaces can't: RLS hides the row from them, so their delete removes nothing.
-- * The policy checks the row's own workspace_id, never a lookup of songs by id (AGENTS.md gotcha).
-- * Everything the song owns cascades: versions, share links, grants and comments (ADR 0016's table). The app then
--   deletes the song's audio under {workspace_id}/{song_id}/ in R2, built from the deleted row's own columns.

grant delete on public.songs to authenticated;

create policy "members can delete their workspace's songs"
  on public.songs for delete to authenticated
  using (private.is_member(workspace_id));
