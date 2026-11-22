-- A song's current version (#90): what the version picker, the song list and the client's link open on.
--
-- * songs.current_version_id points at one of the song's own versions: a composite FK to
--   mix_versions (song_id, id), as comments do, so it can't name another song's version. Null only while
--   a song has no version yet; deleting the version it names sets it back to null.
-- * Uploading a version makes it current in the same statement (trigger below), unless a higher-numbered
--   version already exists (two uploads finishing out of order).
-- * Studio members may change it; clients (share-link grantees) can't. The first update privilege on songs:
--   only this column is granted, so members still can't rename, move or re-own a song through the API.
-- * The update policy checks the row's own workspace_id, never a lookup of songs by id (AGENTS.md gotcha).

alter table public.songs add column current_version_id uuid;
alter table public.songs add constraint songs_current_version_fkey
  foreign key (id, current_version_id) references public.mix_versions (song_id, id)
  on delete set null (current_version_id);
comment on column public.songs.current_version_id is
  'The version clients hear by default and the picker opens on (#90). Null until the first upload.';

-- Existing songs: their latest version.
update public.songs s set current_version_id = (
  select v.id from public.mix_versions v where v.song_id = s.id order by v.version_number desc limit 1
);

-- Members may change current_version_id, and only that column.
revoke update on public.songs from authenticated;
grant update (current_version_id) on public.songs to authenticated;

create policy "members can set a song's current version"
  on public.songs for update to authenticated
  using (private.is_member(workspace_id))
  with check (private.is_member(workspace_id));

-- A new upload becomes current. SECURITY INVOKER (the default): the update runs as the uploader, so it
-- goes through the policy above; only members can insert versions anyway.
create function private.make_new_version_current()
returns trigger language plpgsql set search_path = ''
as $$
begin
  -- Lock the song first: under READ COMMITTED the next statement then takes a fresh snapshot and sees a
  -- higher version that another upload committed while this one waited (PR #158 review). NO KEY UPDATE, not
  -- FOR UPDATE: the FK check on mix_versions.song_id already holds KEY SHARE on this row, and FOR UPDATE would
  -- deadlock two uploads finishing together. NO KEY UPDATE still serializes them (it conflicts with itself).
  perform 1 from public.songs s where s.id = new.song_id for no key update;
  update public.songs s set current_version_id = new.id
  where s.id = new.song_id
    and not exists (
      select 1 from public.mix_versions v
      where v.song_id = new.song_id and v.version_number > new.version_number
    );
  return null;
end;
$$;
revoke all on function private.make_new_version_current() from public;

create trigger mix_versions_make_current
  after insert on public.mix_versions
  for each row execute function private.make_new_version_current();
