-- A storage cap per workspace (#573, ADR 0027): the database counts every byte it has let into storage and not yet
-- seen deleted, and refuses an upload that would go over before the server signs it.
--
-- * workspaces.storage_limit_bytes: 20 GB (2^30-byte GB), the free tier (RG, 2026-12-07). No member can change it (the
--   update grant stays `name` only, and there is no insert policy); raised by SQL.
-- * What counts (private.storage_used): each version's original, AIFF copy and client preview; each extra delivery
--   file, removed or not; and every row of private.storage_pending.
-- * private.storage_pending, the ledger of objects the database can't yet see gone: `upload` rows (signed, not yet
--   finished) and `delete` rows (a row that held the object was deleted; the worker hasn't confirmed it's gone). No
--   grants to anon or authenticated, and no foreign key to workspaces, so a workspace delete's rows outlive it.
-- * reserve_storage: the server reserves every key it is about to sign (refuses MX507 past the limit). A version
--   insert (versions_take_storage) and add_delivery_file take the key's live `upload` row, at exactly its size (MX410
--   otherwise). After-delete triggers on versions, delivery_files, tracks and projects write `delete` rows.
-- * The audio worker clears the ledger (audio_claim_storage, audio_storage_gone, worker key only): it deletes objects
--   and folders, and checks abandoned uploads (2 hours after their last signing), keeping them counted for a second
--   pass 24 hours later. Server Actions no longer delete from storage (amends ADR 0016).
-- * Inserts with no user (seeds, admin SQL, the service role) skip the reservation: they bypass RLS anyway.

-- ---------------------------------------------------------------------------------------------------------------------
-- The limit
alter table public.workspaces
  add column storage_limit_bytes bigint not null default 21474836480
    constraint workspaces_storage_limit_check check (storage_limit_bytes >= 0);
comment on column public.workspaces.storage_limit_bytes is
  'How many bytes the workspace may store (originals, copies, previews, extra files and unfinished uploads): 20 GB, the free tier. Set by SQL only; members can''t change it. ADR 0027, #573.';

-- ---------------------------------------------------------------------------------------------------------------------
-- The ledger
create table private.storage_pending (
  object_key    text primary key,
  -- From the key, never a foreign key: a workspace delete's own delete rows must outlive it.
  workspace_id  uuid not null,
  -- A folder row (key ends in /) is 0: its objects are counted by their own rows.
  size_bytes    bigint not null check (size_bytes >= 0),
  reason        text not null check (reason in ('upload', 'delete')),
  since         timestamptz not null default now(),
  check_after   timestamptz not null,
  claimed_until timestamptz,
  claim_id      uuid,
  -- A cancelled upload's reserved size, kept while its PUT URLs could still land (RG 2026-12-08): bounds cancel-then-PUT.
  released_bytes bigint not null default 0 check (released_bytes >= 0)
);
create index storage_pending_workspace_idx on private.storage_pending (workspace_id);
create index storage_pending_due_idx on private.storage_pending (check_after);
revoke all on private.storage_pending from public, anon, authenticated;
comment on table private.storage_pending is
  'Objects the database has let into storage and can''t yet see gone (ADR 0027): upload rows (reserved by reserve_storage, taken by the finish) and delete rows (written by the after-delete triggers). Counted against the workspace until the audio worker removes them. No grants; no foreign key to workspaces.';
comment on column private.storage_pending.released_bytes is
  'A cancelled upload''s reserved size while its row waits for the worker: reserve_storage keeps stored plus these under twice the limit, so cancel-then-PUT through a URL already signed can''t grow without bound. RG 2026-12-08, #573.';

-- The workspace a server-issued key belongs to (its first segment), or null for any other key.
create function private.key_workspace(p_key text)
returns uuid language sql immutable set search_path = ''
as $$
  select case when p_key ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/'
              then split_part(p_key, '/', 1)::uuid end;
$$;
revoke all on function private.key_workspace(text) from public, anon, authenticated;
comment on function private.key_workspace(text) is
  'The workspace id at the start of an object key ({workspace}/…), or null. ADR 0027, #573. See docs/database.md.';

-- Every byte the workspace stores or may store.
create function private.storage_used(p_workspace_id uuid)
returns bigint language sql stable security definer set search_path = ''
as $$
  select
    coalesce((select sum(v.size_bytes + coalesce(v.playback_size_bytes, 0) + coalesce(v.preview_size_bytes, 0))
              from public.versions v join public.tracks t on t.id = v.track_id
              where t.workspace_id = p_workspace_id), 0)
    + coalesce((select sum(f.size_bytes) from public.delivery_files f join public.projects p on p.id = f.project_id
                where p.workspace_id = p_workspace_id), 0)
    + coalesce((select sum(s.size_bytes) from private.storage_pending s where s.workspace_id = p_workspace_id), 0);
$$;
revoke all on function private.storage_used(uuid) from public, anon, authenticated;
comment on function private.storage_used(uuid) is
  'Bytes the workspace stores: versions (original, AIFF copy, preview), extra delivery files (removed or not) and its ledger rows. ADR 0027 point 2, #573. See docs/database.md.';

-- ---------------------------------------------------------------------------------------------------------------------
-- Reserve before signing
/*
  reserve_storage([{key, size}, …]): the server calls it with every key it is about to sign (an AIFF's original and
  copy together; a re-sign too). Keys must be server formats in one workspace the caller belongs to, for a track or
  project of that workspace: {ws}/{track}/v{n}-{uuid}.{ext}, its .play.flac copy, or {ws}/{project}/files/{uuid}. A
  key a version or extra file holds, one with a delete row, or one whose upload row is due or leased to the worker is
  refused (MX410). Under a per-workspace lock, the room needed (each key's size above what it already reserves: a
  reservation never shrinks) must fit under the limit, else MX507 with the bytes left as the detail. Each key's row is
  written (or kept at its larger size) and due for its abandoned check 2 hours from now.
*/
create function public.reserve_storage(p_items jsonb)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  uuid_re constant text := '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
  ws    uuid;
  it    record;
  owner uuid;
  room  bigint;
  need  bigint := 0;
  used  bigint;
  lim   bigint;
  released bigint;
begin
  if (select auth.uid()) is null or jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) = 0
     or jsonb_array_length(p_items) > 2 then
    raise exception 'Invalid upload' using errcode = '22023';
  end if;
  for it in select e ->> 'key' as k, e -> 'size' as s from jsonb_array_elements(p_items) e loop
    if jsonb_typeof(it.s) is distinct from 'number' or (it.s #>> '{}') !~ '^[1-9][0-9]{0,12}$'
       or (it.s #>> '{}')::bigint > 2147483648 then
      raise exception 'Invalid upload' using errcode = '22023';
    end if;
    -- The folder's owner: a track for a version's file or copy, a project for an extra file.
    if coalesce(it.k, '') ~ ('^' || uuid_re || '/' || uuid_re || '/v[1-9][0-9]{0,3}-' || uuid_re || '(\.play)?\.[a-z0-9]+$') then
      select t.workspace_id into owner from public.tracks t
      where t.id = split_part(it.k, '/', 2)::uuid and t.workspace_id = private.key_workspace(it.k);
    elsif coalesce(it.k, '') ~ ('^' || uuid_re || '/' || uuid_re || '/files/' || uuid_re || '$') then
      select p.workspace_id into owner from public.projects p
      where p.id = split_part(it.k, '/', 2)::uuid and p.workspace_id = private.key_workspace(it.k);
    else
      owner := null;
    end if;
    if owner is null or (ws is not null and owner <> ws) or not private.is_member(owner) then
      raise exception 'Invalid upload' using errcode = '22023';
    end if;
    ws := owner;
  end loop;
  if (select count(distinct e ->> 'key') from jsonb_array_elements(p_items) e) <> jsonb_array_length(p_items) then
    raise exception 'Invalid upload' using errcode = '22023';
  end if;

  -- One reservation at a time per workspace: two parallel uploads can't both squeeze into the last gigabyte.
  perform pg_advisory_xact_lock(hashtextextended('mixdown.storage:' || ws::text, 0));

  for it in select e ->> 'key' as k, (e ->> 'size')::bigint as s from jsonb_array_elements(p_items) e loop
    if exists (select 1 from public.versions v
               where v.object_key = it.k or v.playback_object_key = it.k or v.preview_object_key = it.k)
       or exists (select 1 from public.delivery_files f where f.object_key = it.k)
       or exists (select 1 from private.storage_pending s
                  where s.object_key = it.k
                    and (s.reason = 'delete' or s.check_after <= now() or s.claimed_until > now())) then
      raise exception 'This upload has expired. Try again.' using errcode = 'MX410';
    end if;
    need := need + greatest(it.s - coalesce((select s.size_bytes from private.storage_pending s where s.object_key = it.k), 0), 0);
  end loop;

  select w.storage_limit_bytes into lim from public.workspaces w where w.id = ws;
  used := private.storage_used(ws);
  -- Uploads cancelled in the last 2 hours stopped counting, but a URL already signed could still land: together with
  -- what's stored they may not pass twice the limit (RG 2026-12-08), so cancel-then-PUT can't grow without bound.
  released := coalesce((select sum(s.released_bytes) from private.storage_pending s where s.workspace_id = ws), 0);
  if used + need > lim then
    room := greatest(lim - used, 0);
    raise exception 'Not enough room' using errcode = 'MX507', detail = room::text, hint = lim::text;
  end if;
  if used + released + need > 2 * lim then
    raise exception 'Too many cancelled uploads' using errcode = 'MX508';
  end if;

  insert into private.storage_pending (object_key, workspace_id, size_bytes, reason, check_after)
  select e ->> 'key', ws, (e ->> 'size')::bigint, 'upload', now() + interval '2 hours'
  from jsonb_array_elements(p_items) e
  on conflict (object_key) do update
    set size_bytes = greatest(private.storage_pending.size_bytes, excluded.size_bytes), check_after = excluded.check_after;
end;
$$;
revoke all on function public.reserve_storage(jsonb) from public, anon, authenticated;
grant execute on function public.reserve_storage(jsonb) to authenticated;
comment on function public.reserve_storage(jsonb) is
  'API (definer, members): reserves room for keys about to be signed (server formats in one of the caller''s workspaces): refuses MX507 past the workspace''s limit, (detail = bytes left, hint = the limit), MX508 past twice the limit counting uploads cancelled in the last 2 hours, MX410 for a key already held, being deleted, or due to the worker; a reservation never shrinks; due for its abandoned check 2 hours after the last call. ADR 0027 point 3, #573. See docs/database.md.';

-- Takes a key's live upload row at exactly its reserved size, in the finish's own transaction.
create function private.take_reservation(p_key text, p_size bigint)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  r private.storage_pending;
begin
  select * into r from private.storage_pending s where s.object_key = p_key for update;
  if not found or r.reason <> 'upload' or r.check_after <= now() or r.claimed_until > now() then
    raise exception 'This upload has expired. Try again.' using errcode = 'MX410';
  end if;
  if r.size_bytes is distinct from p_size then
    raise exception 'The upload''s size doesn''t match its reservation' using errcode = 'MX410';
  end if;
  delete from private.storage_pending s where s.object_key = p_key;
end;
$$;
revoke all on function private.take_reservation(text, bigint) from public, anon, authenticated;
comment on function private.take_reservation(text, bigint) is
  'A finish takes its key''s live upload row (not due, not leased) at exactly the reserved size, else MX410; the row goes in the same transaction. ADR 0027 point 3, #573. See docs/database.md.';

-- A new version: its file sits in its own track folder, and both its file and AIFF copy were reserved.
create function private.take_version_storage()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  ws uuid;
begin
  if (select auth.uid()) is null then
    return new;  -- seeds, admin SQL, the service role: they bypass RLS anyway
  end if;
  select t.workspace_id into ws from public.tracks t where t.id = new.track_id;
  if ws is null or new.object_key !~ (
       '^' || ws::text || '/' || new.track_id::text || '/v' || new.version_number::text
       || '-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.[a-z0-9]+$') then
    raise exception 'the file must be in this version''s folder' using errcode = '23514';
  end if;
  perform private.take_reservation(new.object_key, new.size_bytes);
  if new.playback_object_key is not null then
    perform private.take_reservation(new.playback_object_key, new.playback_size_bytes);
  end if;
  return new;
end;
$$;
revoke all on function private.take_version_storage() from public, anon, authenticated;
comment on function private.take_version_storage() is
  'Trigger function for versions_take_storage: a member''s new version must have its file in its own track folder under its number (23514) and take the live reservations of its file and AIFF copy at their exact sizes (MX410). Skipped with no user (seeds, admin). ADR 0027, #573. See docs/database.md.';

-- Named to run after versions_claim_number (triggers fire in name order), so a retried finish still gets 23505.
create trigger versions_take_storage before insert on public.versions
  for each row execute function private.take_version_storage();
comment on trigger versions_take_storage on public.versions is
  'Before insert: the file in its own folder, and its reservations taken (private.take_version_storage). ADR 0027, #573. See docs/database.md.';

-- ---------------------------------------------------------------------------------------------------------------------
-- Deletes leave delete rows, counted until the worker sees the objects gone
create function private.pend_delete(p_key text, p_size bigint)
returns void language sql security definer set search_path = ''
as $$
  insert into private.storage_pending (object_key, workspace_id, size_bytes, reason, check_after)
  values (p_key, private.key_workspace(p_key), coalesce(p_size, 0), 'delete', now())
  on conflict (object_key) do update
    set reason = 'delete', size_bytes = greatest(private.storage_pending.size_bytes, excluded.size_bytes),
        check_after = now(), claimed_until = null, claim_id = null;
$$;
revoke all on function private.pend_delete(text, bigint) from public, anon, authenticated;
comment on function private.pend_delete(text, bigint) is
  'Writes (or turns a row into) a delete row due now for an object key, its workspace from the key. ADR 0027 point 3, #573. See docs/database.md.';

-- A cancelled upload stops counting at once (RG 2026-12-08): its upload rows become size-0 delete rows, due 2 hours later,
-- well after every PUT URL signed for them has expired (60 minutes at most, ADR 0003), so the worker deletes whatever
-- landed, late PUTs included. Rows the worker holds are left to it. Returns how many rows it released.
create function private.release_uploads(p_prefix text)
returns int language plpgsql security definer set search_path = ''
as $$
declare n int;
begin
  update private.storage_pending
     set reason = 'delete', released_bytes = size_bytes, size_bytes = 0, check_after = now() + interval '2 hours',
         claimed_until = null, claim_id = null
   where reason = 'upload' and starts_with(object_key, p_prefix)
     and (claimed_until is null or claimed_until <= now());
  get diagnostics n = row_count;
  return n;
end;
$$;
revoke all on function private.release_uploads(text) from public, anon, authenticated;
comment on function private.release_uploads(text) is
  'A cancelled upload stops counting at once: the live upload rows whose key starts with p_prefix become size-0 delete rows due 2 hours later (well after the last PUT URL expires), so the worker still deletes what landed. Rows the worker holds are left to it. RG 2026-12-08, ADR 0027, #573. See docs/database.md.';

create function public.cancel_upload(p_keys text[])
returns void language plpgsql security definer set search_path = ''
as $$
declare k text;
begin
  if (select auth.uid()) is null or p_keys is null or cardinality(p_keys) = 0 or cardinality(p_keys) > 2 then
    raise exception 'Invalid upload' using errcode = '22023';
  end if;
  foreach k in array p_keys loop
    -- Only a key under one of the caller's own workspaces; a key with no live upload row changes nothing.
    if private.key_workspace(k) is null or not private.is_member(private.key_workspace(k)) then
      raise exception 'Invalid upload' using errcode = '22023';
    end if;
    update private.storage_pending
       set reason = 'delete', released_bytes = size_bytes, size_bytes = 0, check_after = now() + interval '2 hours',
           claimed_until = null, claim_id = null
     where object_key = k and reason = 'upload' and (claimed_until is null or claimed_until <= now());
  end loop;
end;
$$;
revoke all on function public.cancel_upload(text[]) from public, anon, authenticated;
grant execute on function public.cancel_upload(text[]) to authenticated;
comment on function public.cancel_upload(text[]) is
  'API (definer, members): the engineer cancelled an upload: its keys'' upload rows (in one of the caller''s workspaces, else 22023) stop counting at once and become size-0 delete rows due 2 hours later, so the worker deletes whatever landed. A later finish or re-sign of those keys is refused (MX410). RG 2026-12-08, ADR 0027, #573. See docs/database.md.';

/*
  After a delete, one delete row per object the row held, but only for keys in the row's own folder (a key from the raw
  API naming another studio's folder writes nothing): a version's {ws}/{track}/…, an extra file's {ws}/{project}/files/…;
  while the parent still exists, {ws} must be its workspace. A track adds a size-0 row for its folder {ws}/{track}/,
  a project one for {ws}/{project}/files/, so the worker clears what the rows don't name.
*/
create function private.pend_deleted_objects()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  keys   text[];
  sizes  bigint[];
  parent uuid;
  pws    uuid;
begin
  -- Each table's fields only in its own branch: plpgsql resolves OLD's fields when a statement first runs.
  -- A folder's uploads in flight are cancelled with it (Cancel all deletes the new tracks).
  if tg_table_name = 'tracks' then
    perform private.pend_delete(old.workspace_id::text || '/' || old.id::text || '/', 0);
    perform private.release_uploads(old.workspace_id::text || '/' || old.id::text || '/');
    return null;
  elsif tg_table_name = 'projects' then
    perform private.pend_delete(old.workspace_id::text || '/' || old.id::text || '/files/', 0);
    perform private.release_uploads(old.workspace_id::text || '/' || old.id::text || '/files/');
    return null;
  elsif tg_table_name = 'versions' then
    parent := old.track_id;
    select t.workspace_id into pws from public.tracks t where t.id = parent;
    -- With no saved preview, its key anyway (size 0): a worker run may have stored it and died before recording it.
    keys := array[old.object_key, old.playback_object_key,
                  coalesce(old.preview_object_key, private.preview_key_for(old.object_key))];
    sizes := array[old.size_bytes, old.playback_size_bytes, coalesce(old.preview_size_bytes, 0)];
  else
    parent := old.project_id;
    select p.workspace_id into pws from public.projects p where p.id = parent;
    keys := array[old.object_key];
    sizes := array[old.size_bytes];
  end if;
  for i in 1 .. array_length(keys, 1) loop
    if keys[i] is not null and private.key_workspace(keys[i]) is not null
       and split_part(keys[i], '/', 2) = parent::text
       and (pws is null or pws = private.key_workspace(keys[i])) then
      perform private.pend_delete(keys[i], sizes[i]);
    end if;
  end loop;
  return null;
end;
$$;
revoke all on function private.pend_deleted_objects() from public, anon, authenticated;
comment on function private.pend_deleted_objects() is
  'Trigger function for versions/delivery_files/tracks/projects_pend_storage_delete: a deleted version or extra file writes a delete row per object it held (a version with no saved preview: its preview key too, size 0) (keys in its own folder only; the workspace from the key, since a cascade''s parent is gone); a track or project writes a size-0 folder row and cancels the uploads in flight under it (release_uploads). ADR 0027 point 3, #573. See docs/database.md.';

create trigger versions_pend_storage_delete after delete on public.versions
  for each row execute function private.pend_deleted_objects();
create trigger delivery_files_pend_storage_delete after delete on public.delivery_files
  for each row execute function private.pend_deleted_objects();
create trigger tracks_pend_storage_delete after delete on public.tracks
  for each row execute function private.pend_deleted_objects();
create trigger projects_pend_storage_delete after delete on public.projects
  for each row execute function private.pend_deleted_objects();
comment on trigger versions_pend_storage_delete on public.versions is
  'After delete: a delete row per object the version held, counted until the worker deletes it (private.pend_deleted_objects). ADR 0027, #573. See docs/database.md.';
comment on trigger delivery_files_pend_storage_delete on public.delivery_files is
  'After delete: a delete row for the file''s object, counted until the worker deletes it (private.pend_deleted_objects). ADR 0027, #573. See docs/database.md.';
comment on trigger tracks_pend_storage_delete on public.tracks is
  'After delete: a folder row for {workspace}/{track}/, so the worker clears the whole folder (private.pend_deleted_objects). ADR 0027, #573. See docs/database.md.';
comment on trigger projects_pend_storage_delete on public.projects is
  'After delete: a folder row for {workspace}/{project}/files/, so the worker clears the extra files (private.pend_deleted_objects). ADR 0027, #573. See docs/database.md.';

-- ---------------------------------------------------------------------------------------------------------------------
-- add_delivery_file takes its reservation (the 20 GB per project stops being advisory). As 20261206060000, plus the
-- take_reservation call before the insert.
create or replace function public.add_delivery_file(p_project_id uuid, p_object_key text, p_file_name text, p_size bigint, p_sha256 text)
returns table (file_id uuid, replaced_key text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  me    uuid := (select auth.uid());
  ws    uuid;
  total bigint;
  old   record;
  new_id uuid;
begin
  select p.workspace_id into ws from public.projects p where p.id = p_project_id;
  if me is null or ws is null or not private.is_project_member(p_project_id) then
    raise exception 'Project not found or not allowed' using errcode = '42501';
  end if;
  -- Only a key this project's upload could have been issued (createDeliveryFileUrl).
  if coalesce(p_object_key, '') !~ ('^' || ws || '/' || p_project_id || '/files/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') then
    raise exception 'Invalid upload' using errcode = '22023';
  end if;
  if p_size is null or p_size > 2147483648 then
    raise exception 'Each file can be up to 2 GB' using errcode = 'MX413';
  end if;

  -- One add, remove or release at a time per project: the total below can't race another add.
  perform 1 from public.projects where id = p_project_id for update;

  -- A retried finish whose first response was lost: already added.
  select f.id into new_id from public.delivery_files f where f.object_key = p_object_key and f.project_id = p_project_id;
  if new_id is not null then
    return query select new_id, null::text;
    return;
  end if;

  -- Replaced, not versioned: a file with the same name leaves the list (kept while the active delivery lists it).
  select f.id, f.object_key, f.size_bytes into old
  from public.delivery_files f
  where f.project_id = p_project_id and f.file_name = p_file_name and f.removed_at is null;

  select coalesce(sum(f.size_bytes), 0) into total
  from public.delivery_files f where f.project_id = p_project_id and f.removed_at is null and f.id is distinct from old.id;
  if total + p_size > 21474836480 then
    raise exception 'A project''s extra files can be up to 20 GB in all' using errcode = 'MX413';
  end if;

  -- The upload's reservation, at exactly the size stored (ADR 0027).
  perform private.take_reservation(p_object_key, p_size);

  if old.id is not null then
    if private.delivery_file_listed(old.id) then
      update public.delivery_files set removed_at = now() where id = old.id;
      old.object_key := null;
    else
      delete from public.delivery_files where id = old.id;
    end if;
  end if;

  insert into public.delivery_files (project_id, object_key, file_name, size_bytes, sha256, uploaded_by)
  values (p_project_id, p_object_key, p_file_name, p_size, p_sha256, me)
  returning id into new_id;
  return query select new_id, old.object_key;
end;
$$;
comment on function public.add_delivery_file(uuid, text, text, bigint, text) is
  'API: a member adds an uploaded extra file to the project''s delivery list (#358) after the server checked the stored object: a key under the project''s files/ folder (22023), up to 2 GB and 20 GB for the list (MX413), taking its storage reservation at exactly that size (MX410, ADR 0027). A file of the same name is replaced (deleted, or set removed while the active delivery lists it); returns the new id and the replaced key (informational: its delete row is written by the trigger). A retried finish returns the same id. ADR 0025. See docs/database.md.';

-- ---------------------------------------------------------------------------------------------------------------------
-- What members see
create function public.workspace_storage(p_workspace_id uuid)
returns table (used_bytes bigint, limit_bytes bigint, pending_delete_bytes bigint, held_bytes bigint)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not private.is_member(p_workspace_id) then
    raise exception 'Workspace not found or not allowed' using errcode = '42501';
  end if;
  return query
    select private.storage_used(p_workspace_id), w.storage_limit_bytes,
           -- Deletes due within the hour: the worker clears them in minutes.
           coalesce((select sum(s.size_bytes) from private.storage_pending s
                     where s.workspace_id = p_workspace_id and s.reason = 'delete'
                       and s.check_after <= now() + interval '1 hour'), 0)::bigint,
           -- Everything else in the ledger: uploads in progress or left unfinished (a cancelled or checked one is size 0).
           coalesce((select sum(s.size_bytes) from private.storage_pending s
                     where s.workspace_id = p_workspace_id
                       and not (s.reason = 'delete' and s.check_after <= now() + interval '1 hour')), 0)::bigint
    from public.workspaces w where w.id = p_workspace_id;
end;
$$;
revoke all on function public.workspace_storage(uuid) from public, anon, authenticated;
grant execute on function public.workspace_storage(uuid) to authenticated;
comment on function public.workspace_storage(uuid) is
  'API (definer, members only, else 42501): the workspace''s used bytes (what counts against it), its limit, how much of the used is deletes the worker clears within the hour, and how much is held by uploads in progress or left unfinished (until the worker''s 2-hour check). ADR 0027 point 5, #573. See docs/database.md.';

-- ---------------------------------------------------------------------------------------------------------------------
-- The worker clears the ledger
/*
  audio_claim_storage: up to p_limit due ledger rows (check_after passed, no live lease), leased for 5 minutes, as
  [{object_key, reason, claim_id}], oldest first; null for a wrong key. A due upload row is refused to finishes and
  re-signs from the moment it is due, so the worker can delete its object safely.
*/
create function public.audio_claim_storage(p_key text, p_limit int default 20)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_claim uuid := gen_random_uuid();
  out jsonb;
begin
  if not private.audio_key_ok(p_key) then
    return null;
  end if;
  with due as (
    select s.object_key from private.storage_pending s
    where s.check_after <= now() and (s.claimed_until is null or s.claimed_until <= now())
    order by s.check_after
    limit greatest(least(coalesce(p_limit, 20), 100), 1)
    for update skip locked
  ), claimed as (
    update private.storage_pending s set claimed_until = now() + interval '5 minutes', claim_id = v_claim
    from due where s.object_key = due.object_key
    returning s.object_key, s.reason
  )
  select coalesce(jsonb_agg(jsonb_build_object('object_key', c.object_key, 'reason', c.reason, 'claim_id', v_claim)), '[]'::jsonb)
  into out from claimed c;
  return out;
end;
$$;
comment on function public.audio_claim_storage(text, int) is
  'Audio worker (key-gated): leases up to p_limit due ledger rows for 5 minutes and returns their keys and reasons. ADR 0027 point 4, #573. See docs/database.md.';

/*
  audio_storage_gone: the worker deleted the object (or folder) under its live claim. A delete row goes; an upload row
  (abandoned) becomes a delete row due 24 hours later, still counted, so a PUT landing late is deleted on that second
  pass. 'gone', 'rechecked', 'lost' (no live claim), or null for a wrong key.
*/
create function public.audio_storage_gone(p_key text, p_object_key text, p_claim_id uuid)
returns text language plpgsql security definer set search_path = ''
as $$
declare
  r private.storage_pending;
begin
  if not private.audio_key_ok(p_key) then
    return null;
  end if;
  select * into r from private.storage_pending s where s.object_key = p_object_key for update;
  if not found or r.claim_id is distinct from p_claim_id or not (r.claimed_until > now()) then
    return 'lost';
  end if;
  if r.reason = 'upload' then
    update private.storage_pending s
    -- Its PUT URLs expired long ago, so it stops counting now (RG 2026-12-08); the second pass only catches a slow PUT.
    set reason = 'delete', size_bytes = 0, check_after = now() + interval '24 hours', claimed_until = null, claim_id = null
    where s.object_key = p_object_key;
    return 'rechecked';
  end if;
  delete from private.storage_pending s where s.object_key = p_object_key;
  return 'gone';
end;
$$;
comment on function public.audio_storage_gone(text, text, uuid) is
  'Audio worker (key-gated): after deleting a claimed key''s object, removes a delete row, or turns an abandoned upload row into a size-0 delete row (it stops counting) due 24 hours later, for a PUT that landed late. ADR 0027 point 4, #573. See docs/database.md.';

revoke all on function public.audio_claim_storage(text, int), public.audio_storage_gone(text, text, uuid)
  from public, anon, authenticated;
grant execute on function public.audio_claim_storage(text, int), public.audio_storage_gone(text, text, uuid)
  to anon, authenticated;

-- pg_cron's poke also fires when a ledger row is due.
create or replace function private.audio_work_tick()
returns void language plpgsql security definer set search_path = ''
as $$
declare
  v_url text := (select decrypted_secret from vault.decrypted_secrets where name = 'audio_work_url');
  v_key text := (select decrypted_secret from vault.decrypted_secrets where name = 'audio_worker_key');
begin
  if v_url is null or v_key is null then
    return;
  end if;
  -- Only when something is due, so an idle minute costs no function call.
  if not exists (
    select 1 from private.audio_jobs a
    where a.done_at is null and a.attempts < private.audio_max_attempts()
      and (a.next_attempt_at is null or a.next_attempt_at <= now())
      and (a.claimed_until is null or a.claimed_until <= now()))
     and not exists (
    select 1 from private.storage_pending s
    where s.check_after <= now() and (s.claimed_until is null or s.claimed_until <= now())) then
    return;
  end if;
  perform net.http_post(
    url := v_url,
    body := '{}'::jsonb,
    headers := jsonb_build_object('content-type', 'application/json', 'x-audio-worker-key', v_key),
    timeout_milliseconds := 10000
  );
end;
$$;
comment on function private.audio_work_tick() is
  'pg_cron, every minute: if an audio job or a storage ledger row is due and Vault has audio_work_url (production only), POSTs the worker route with the key. ADR 0026, ADR 0027, #455, #573. See docs/database.md.';
