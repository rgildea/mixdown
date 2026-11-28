-- Delete one version of a track (#138, ADR 0016 "Delete one version"). Typical use: the wrong file uploaded as v3.
--
-- * Who: members of the song's workspace, through a delete policy (the same `exists … songs` check as the insert
--   policy). The app calls public.delete_version(), which locks the song row first (the lock order shared with
--   reorder_versions, #248) and returns the deleted row's key so the route can delete the audio from R2.
-- * Refusals are the database's, since a member can call PostgREST directly:
--   - a version with comments: the comments -> version FK becomes NO ACTION (a song delete still removes comments
--     through comments.song_id);
--   - a version in the review log: review_actions -> version is already NO ACTION (ADR 0020);
--   - the song's only version: an after-delete statement trigger (a song cascade passes: the song row is gone).
-- * Deleting the current version makes the latest remaining one current (the same trigger).
-- * Numbers are never reused: songs.next_version_number, claimed by a before-insert trigger that checks membership
--   first, then refuses any number but the counter's (23505, as a lost race always got).

-- ---------- Who may delete ----------
create policy "members can delete mix versions"
  on public.mix_versions for delete to authenticated
  using (exists (
    select 1 from public.songs s
    where s.id = song_id and private.is_member(s.workspace_id)
  ));

-- ---------- Comments keep their version ----------
alter table public.comments drop constraint comments_song_id_version_id_fkey;
alter table public.comments add constraint comments_song_id_version_id_fkey
  foreign key (song_id, version_id) references public.mix_versions (song_id, id);

-- ---------- A song keeps one version; deleting the current one falls back to the latest ----------
create function private.after_versions_deleted()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  sid uuid;
begin
  for sid in select distinct o.song_id from old_versions o order by 1 loop
    -- Lock the song first (delete_version already holds it; re-locking is a no-op), so two direct deletes racing on
    -- the last two versions serialize: the second counts after the first commits. Read past RLS (definer): a song
    -- the caller can't see still counts as existing.
    perform 1 from public.songs s where s.id = sid for no key update;
    continue when not found;
    if not exists (select 1 from public.mix_versions v where v.song_id = sid) then
      raise exception 'a track keeps at least one version; delete the track instead'
        using errcode = 'MX422', detail = sid::text;
    end if;
    update public.songs s set current_version_id = (
      select v.id from public.mix_versions v where v.song_id = sid order by v.version_number desc limit 1
    )
    where s.id = sid
      and (s.current_version_id is null
           or not exists (select 1 from public.mix_versions v where v.id = s.current_version_id));
  end loop;
  return null;
end;
$$;
revoke all on function private.after_versions_deleted() from public, anon, authenticated;

create trigger mix_versions_after_delete
  after delete on public.mix_versions
  referencing old table as old_versions
  for each statement execute function private.after_versions_deleted();

-- ---------- The delete itself: lock the song, then delete, returning what R2 needs ----------
create function public.delete_version(version_id uuid)
returns jsonb language plpgsql security invoker set search_path = ''
as $$
declare
  vid uuid := delete_version.version_id;
  deleted record;
begin
  -- Song row first (the order reorder_versions uses). FOR NO KEY UPDATE needs the songs update grant and policy, so a
  -- guest, a non-member, a version already gone, or anyone whose songs update right was narrowed finds no row.
  perform 1 from public.songs s
  where s.id = (select v.song_id from public.mix_versions v where v.id = vid)
  for no key update;
  if not found then
    raise exception 'version not found or not allowed' using errcode = '42501';
  end if;

  delete from public.mix_versions v where v.id = vid
  returning v.song_id, v.object_key into deleted;
  if not found then
    raise exception 'version not found or not allowed' using errcode = '42501';
  end if;

  return jsonb_build_object(
    'workspace_id', (select s.workspace_id from public.songs s where s.id = deleted.song_id),
    'song_id', deleted.song_id,
    'object_key', deleted.object_key
  );
end;
$$;
revoke all on function public.delete_version(uuid) from public, anon;
grant execute on function public.delete_version(uuid) to authenticated;

-- ---------- Numbers are never reused ----------
alter table public.songs add column next_version_number int not null default 1 check (next_version_number > 0);
update public.songs s set next_version_number = coalesce(
  (select max(v.version_number) + 1 from public.mix_versions v where v.song_id = s.id), 1);
comment on column public.songs.next_version_number is
  'The number the next upload gets (#138). Claimed by the mix_versions insert trigger; never reused after a delete.';

-- The counter is the database's: a new song always starts at 1, whatever an insert sends (songs has a table-wide
-- insert grant, and no update grant on this column).
create function private.start_version_counter()
returns trigger language plpgsql set search_path = ''
as $$
begin
  new.next_version_number := 1;
  return new;
end;
$$;
revoke all on function private.start_version_counter() from public, anon, authenticated;

create trigger songs_start_version_counter
  before insert on public.songs
  for each row execute function private.start_version_counter();

create function private.claim_version_number()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  ws uuid;
  nxt int;
begin
  -- Authorization first: BEFORE ROW triggers run ahead of the insert policy's WITH CHECK, so without this a
  -- non-member or a share-link client would learn that a song exists and its counter, and lock its row.
  select s.workspace_id into ws from public.songs s where s.id = new.song_id;
  if ws is null or not private.is_member(ws) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  -- NO KEY UPDATE, as make_new_version_current: the FK check on song_id holds KEY SHARE on this row.
  select s.next_version_number into nxt from public.songs s where s.id = new.song_id for no key update;
  if new.version_number is distinct from nxt then
    raise exception 'version % is taken; the next is %', new.version_number, nxt using errcode = 'unique_violation';
  end if;
  update public.songs s set next_version_number = nxt + 1 where s.id = new.song_id;
  return new;
end;
$$;
revoke all on function private.claim_version_number() from public, anon, authenticated;

create trigger mix_versions_claim_number
  before insert on public.mix_versions
  for each row execute function private.claim_version_number();

-- The insert trigger refuses any number but the next, so a lower number can no longer arrive after a higher one: a
-- new upload is always the newest and always becomes current.
create or replace function private.make_new_version_current()
returns trigger language plpgsql set search_path = ''
as $$
begin
  update public.songs s set current_version_id = new.id where s.id = new.song_id;
  return null;
end;
$$;
