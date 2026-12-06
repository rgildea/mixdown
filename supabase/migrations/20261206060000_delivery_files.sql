-- Extra files in a delivery (#358, ADR 0025, mockup B approved by RG 2026-12-05 in PR #545): stems, artwork, PDFs, a
-- DDP image, any file, released with the tracks and downloaded from the review link.
--
-- * `delivery_files`: the project's extra files, any type, up to 2 GB each and 20 GB per project (the files in its list),
--   refused by the database past either (MX413). Replaced, not versioned: a file with the name of one in the list
--   replaces it. Uploaded with ADR 0003's single PUT to `{workspace_id}/{project_id}/files/{uuid}`, never played or shown
--   inline: downloads are signed `Content-Disposition: attachment`, only through `download_delivery_item`.
-- * Writes only through the definer functions below (no insert, update or delete grant): `add_delivery_file` after the
--   server checked the stored object (ADR 0003: the database never points at a missing file), `remove_delivery_file`.
--   The database can't see storage: a member calling add_delivery_file through the raw API is trusted for the size and
--   hash, as a member's version insert already is. The caps hold for the app's flow; against a member, they're advisory.
-- * Deletes: a file the active delivery lists can't be deleted (MX423, `before delete` trigger, as for versions). Remove
--   (or a same-name upload) on such a file sets `removed_at` instead: it leaves the list and the next release, stays
--   downloadable in the current delivery, and is deleted (row and object) once no active delivery lists it
--   (`take_removed_delivery_files`, called after a release, a withdraw, an add and a remove, so a failed cleanup is
--   retried the next time the list changes). RG, 2026-12-06.
-- * Releases list every file in the list after the tracks (`delivery_items.kind` `file`, `delivery_file_id`), with the
--   name, size and SHA-256 copied, so the record keeps them after a delete (`delivery_file_id` set null).

-- ---------------------------------------------------------------------------------------------------------------------
-- The files
create table public.delivery_files (
  id          uuid primary key default gen_random_uuid(),
  project_id  uuid not null references public.projects (id) on delete cascade,
  object_key  text not null unique,
  file_name   text not null check (char_length(file_name) between 1 and 255 and file_name !~ '[\u0000-\u001f\u007f/\\]'),
  -- 2 GB (2^31 bytes) each; the 20 GB per project is checked by add_delivery_file.
  size_bytes  bigint not null check (size_bytes between 1 and 2147483648),
  -- Storage's own SHA-256 of the bytes it received (ADR 0003, #170): the PUT is signed with it.
  sha256      text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  uploaded_by uuid references auth.users (id) on delete set null,
  created_at  timestamptz not null default now(),
  -- Removed while the active delivery listed it: out of the list and the next release, deleted once nothing lists it.
  removed_at  timestamptz
);
create unique index delivery_files_one_name on public.delivery_files (project_id, file_name) where removed_at is null;
create index delivery_files_project_idx on public.delivery_files (project_id, created_at);
comment on table public.delivery_files is
  'A project''s extra delivery files (#358, ADR 0025): any type, up to 2 GB each and 20 GB per project, replaced not versioned (one per name in the list). Written only by add_delivery_file and remove_delivery_file; members read them.';
comment on column public.delivery_files.removed_at is
  'Removed (or replaced) while the active delivery listed it: left out of the list and the next release, kept for that delivery, and deleted by take_removed_delivery_files once no active delivery lists it.';

alter table public.delivery_files enable row level security;
create policy "members read their projects' delivery files"
  on public.delivery_files for select to authenticated using (private.is_project_member(project_id));
grant select on public.delivery_files to authenticated;
grant all on public.delivery_files to service_role;

-- ---------------------------------------------------------------------------------------------------------------------
-- Items: `file` beside `version`. A version item names a track and version (required at release, set null after a
-- delete); a file item names a delivery file instead, and never a track.
alter table public.delivery_items
  drop constraint delivery_items_kind_check,
  add constraint delivery_items_kind_check check (kind in ('version', 'file')),
  add column delivery_file_id uuid references public.delivery_files (id) on delete set null,
  alter column track_title drop not null,
  alter column version_number drop not null,
  alter column version_name drop not null,
  add constraint delivery_items_kind_fields check (
    case kind
      when 'version' then track_title is not null and version_number is not null and version_name is not null
                          and delivery_file_id is null
      else track_id is null and version_id is null and track_title is null and version_number is null
           and version_name is null and approved_version_id is null
    end);
create index delivery_items_file_idx on public.delivery_items (delivery_file_id) where delivery_file_id is not null;
comment on column public.delivery_items.delivery_file_id is
  'A file item''s extra file (#358): required at release, set null if the file is deleted after the delivery ends; the copied name, size and SHA-256 stay.';
comment on table public.delivery_items is
  'What a delivery released: one row per track (the delivered file and the approved one it stands for, #103) and one per extra file (#358), names and hashes copied at release so deletes later can''t change the record.';

-- ---------------------------------------------------------------------------------------------------------------------
-- Is this delivery file listed by its project's active delivery?
create function private.delivery_file_listed(p_file_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.delivery_items i
    join public.deliveries d on d.id = i.delivery_id and d.withdrawn_at is null and d.replaced_by is null
    where i.delivery_file_id = p_file_id);
$$;
revoke all on function private.delivery_file_listed(uuid) from public;
comment on function private.delivery_file_listed(uuid) is
  'Whether the active delivery of the file''s project lists this extra file (#358): remove_delivery_file and add_delivery_file then set removed_at instead of deleting. Not callable by users. See docs/database.md.';

-- Add one uploaded file (the server checked the stored object's size and SHA-256 first). Idempotent for a retried finish.
create function public.add_delivery_file(p_project_id uuid, p_object_key text, p_file_name text, p_size bigint, p_sha256 text)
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
revoke all on function public.add_delivery_file(uuid, text, text, bigint, text) from public, anon;
grant execute on function public.add_delivery_file(uuid, text, text, bigint, text) to authenticated;
comment on function public.add_delivery_file(uuid, text, text, bigint, text) is
  'API: a member adds an uploaded extra file to the project''s delivery list (#358) after the server checked the stored object: a key under the project''s files/ folder (22023), up to 2 GB and 20 GB for the list (MX413), any type. A file of the same name is replaced (deleted, or set removed while the active delivery lists it); returns the new id and the replaced object''s key to delete, if any. A retried finish returns the same id. ADR 0025. See docs/database.md.';

-- Remove one file from the list: deleted, or kept for the active delivery that lists it (removed_at).
create function public.remove_delivery_file(p_file_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  f record;
begin
  select d.id, d.project_id, d.object_key, d.removed_at into f from public.delivery_files d where d.id = p_file_id;
  if f.id is null or (select auth.uid()) is null or not private.is_project_member(f.project_id) then
    raise exception 'File not found or not allowed' using errcode = '42501';
  end if;
  perform 1 from public.projects where id = f.project_id for update;
  if f.removed_at is not null then
    return null;
  end if;
  if private.delivery_file_listed(f.id) then
    update public.delivery_files set removed_at = now() where id = f.id;
    return null;
  end if;
  delete from public.delivery_files where id = f.id;
  return f.object_key;
end;
$$;
revoke all on function public.remove_delivery_file(uuid) from public, anon;
grant execute on function public.remove_delivery_file(uuid) to authenticated;
comment on function public.remove_delivery_file(uuid) is
  'API: a member removes an extra file from the delivery list (#358): deleted, returning its object key for the server to delete; or, while the active delivery lists it, set removed (left out of the next release, kept for that delivery), returning null. ADR 0025. See docs/database.md.';

-- Delete the removed files no active delivery lists any more, returning their keys for the server to delete.
create function public.take_removed_delivery_files(p_project_id uuid)
returns setof text
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not private.is_project_member(p_project_id) then
    raise exception 'Project not found or not allowed' using errcode = '42501';
  end if;
  return query
    delete from public.delivery_files f
    where f.project_id = p_project_id and f.removed_at is not null and not private.delivery_file_listed(f.id)
    returning f.object_key;
end;
$$;
revoke all on function public.take_removed_delivery_files(uuid) from public, anon;
grant execute on function public.take_removed_delivery_files(uuid) to authenticated;
comment on function public.take_removed_delivery_files(uuid) is
  'API: deletes the project''s removed extra files that no active delivery lists any more (after a release, a withdraw, an add and a remove, so a failed cleanup is retried) and returns their object keys for the server to delete from storage. Members only. #358, ADR 0025. See docs/database.md.';

-- ---------------------------------------------------------------------------------------------------------------------
-- Deletes refused while the active delivery lists the row: delivery files too.
create or replace function private.refuse_delivered_delete()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (
    select 1 from public.deliveries d
    where d.withdrawn_at is null and d.replaced_by is null
      and case tg_table_name
            when 'projects' then d.project_id = old.id
            when 'tracks'   then exists (select 1 from public.delivery_items i where i.delivery_id = d.id and i.track_id = old.id)
            when 'versions' then exists (select 1 from public.delivery_items i where i.delivery_id = d.id and i.version_id = old.id)
            when 'delivery_files' then exists (select 1 from public.delivery_items i where i.delivery_id = d.id and i.delivery_file_id = old.id)
          end) then
    raise exception 'Withdraw or replace the delivery first' using errcode = 'MX423',
      detail = 'The active delivery lists this ' || case tg_table_name when 'delivery_files' then 'file' else rtrim(tg_table_name, 's') end;
  end if;
  return old;
end;
$$;
comment on function private.refuse_delivered_delete() is
  'Trigger function for projects/tracks/versions/delivery_files_refuse_delivered_delete: refuses (MX423) deleting a project with an active delivery, or a track, version or extra file its active delivery lists. #103, #358, ADR 0025 (amends ADR 0016). See docs/database.md.';

create trigger delivery_files_refuse_delivered_delete before delete on public.delivery_files
  for each row execute function private.refuse_delivered_delete();
comment on trigger delivery_files_refuse_delivered_delete on public.delivery_files is
  'An extra file the active delivery lists can''t be deleted (MX423); remove_delivery_file sets removed_at instead. #358, ADR 0025. See docs/database.md.';

-- ---------------------------------------------------------------------------------------------------------------------
-- Release: the tracks as before (20261206050000_client_access), then every file in the list, numbered after them.
create or replace function public.release_delivery(p_project_id uuid, p_payment text, p_versions jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  me   uuid := (select auth.uid());
  new_id uuid := gen_random_uuid();
  wanted int;
begin
  if me is null or not private.is_project_member(p_project_id) then
    raise exception 'Project not found or not allowed' using errcode = '42501';
  end if;
  if coalesce(p_payment, '') not in ('free', 'required') then
    raise exception 'Choose Free download or Require payment' using errcode = '22023';
  end if;
  if jsonb_typeof(p_versions) is distinct from 'array' or exists (
       select 1 from jsonb_array_elements(p_versions) e
       where jsonb_typeof(e) <> 'object'
          or coalesce(e ->> 'track_id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          or coalesce(e ->> 'version_id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') then
    raise exception 'Unknown version list' using errcode = '22023';
  end if;

  -- One release at a time per project; tracks added or deleted meanwhile are caught by the exact-list check below.
  -- The same lock as set_client_access and the delivery file functions, so neither the access read below nor the file
  -- list can change before the release commits.
  perform 1 from public.projects where id = p_project_id for update;

  if p_payment = 'required' and (select p.client_access from public.projects p where p.id = p_project_id) = 'open' then
    raise exception 'Clients can already download every track: turn off downloads before release first' using errcode = 'MX402';
  end if;

  select count(*) into wanted from public.tracks t
  where t.project_id = p_project_id and exists (select 1 from public.versions v where v.track_id = t.id);
  if wanted = 0 then
    raise exception 'Nothing to release: no track has a mix yet' using errcode = '22023';
  end if;
  -- Exactly the project's tracks with a version, each once, each with one of its own versions.
  if jsonb_array_length(p_versions) <> wanted
     or (select count(distinct e ->> 'track_id') from jsonb_array_elements(p_versions) e) <> wanted
     or (select count(*) from jsonb_array_elements(p_versions) e
         join public.versions v on v.id = (e ->> 'version_id')::uuid and v.track_id = (e ->> 'track_id')::uuid
         join public.tracks t on t.id = v.track_id and t.project_id = p_project_id) <> wanted then
    raise exception 'The tracks changed; reload and release again' using errcode = '22023';
  end if;

  update public.deliveries set replaced_by = new_id
  where project_id = p_project_id and withdrawn_at is null and replaced_by is null;
  insert into public.deliveries (id, project_id, payment, released_by) values (new_id, p_project_id, p_payment, me);

  insert into public.delivery_items (delivery_id, project_id, position, kind, track_id, version_id, track_title,
    version_number, version_name, file_name, size_bytes, sha256,
    approved_version_id, approved_version_number, approved_file_name, approved_sha256)
  -- Numbered afresh: tracks.position can tie (it isn't unique), delivery_items.position can't.
  select new_id, p_project_id, (row_number() over (order by t.position, t.created_at, t.id))::int, 'version', t.id, v.id, t.title,
         v.version_number, v.name, v.original_filename, v.size_bytes, v.sha256,
         a.id, a.version_number, a.original_filename, a.sha256
  from jsonb_array_elements(p_versions) e
  join public.versions v on v.id = (e ->> 'version_id')::uuid
  join public.tracks t on t.id = v.track_id
  left join lateral (
    -- The newest version with a live approval (ADR 0020), as project_review_status computes it.
    select av.id, av.version_number, av.original_filename, av.sha256
    from public.versions av
    where av.track_id = t.id
      and exists (select 1 from public.review_actions r
                  where r.track_id = t.id and r.version_id = av.id and r.action = 'approve'
                    and not exists (select 1 from public.review_actions w where w.withdraws_action_id = r.id))
    order by av.version_number desc limit 1
  ) a on true;

  -- The extra files in the list (#358), after the tracks, oldest first.
  insert into public.delivery_items (delivery_id, project_id, position, kind, delivery_file_id, file_name, size_bytes, sha256)
  select new_id, p_project_id, wanted + (row_number() over (order by f.created_at, f.file_name, f.id))::int, 'file', f.id, f.file_name,
         f.size_bytes, f.sha256
  from public.delivery_files f
  where f.project_id = p_project_id and f.removed_at is null;
  return new_id;
end;
$$;
comment on function public.release_delivery(uuid, text, jsonb) is
  'API: a member releases the project''s files: one version per track with a mix (exactly those tracks) and every extra file in the list (#358), Free download or Require payment (refused on an open project, MX402, #427). Replaces the active delivery; numbers items in track order, then the files; copies names, sizes and hashes of the delivered and approved versions and of the files. #103, ADR 0025. See docs/database.md.';

-- ---------------------------------------------------------------------------------------------------------------------
-- The review page's Files card: file items too (titled by their file name, never "the approved file").
create or replace function public.client_delivery(p_project_id uuid)
returns table (
  delivery_id     uuid,
  state           text,
  released_at     timestamptz,
  withdrawn_at    timestamptz,
  item_id         uuid,
  item_position   int,
  kind            text,
  title           text,
  file_name       text,
  size_bytes      bigint,
  -- The delivered file is the approved one, so its SHA-256 is on the approval record.
  is_approved_file boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  with d as (
    select d.* from public.deliveries d
    where d.project_id = p_project_id
      and (private.is_project_member(p_project_id) or private.has_project_grant(p_project_id))
    -- The active one, else the last withdrawn (a replaced delivery always has a newer one).
    order by d.replaced_by is null desc, d.withdrawn_at is null desc, d.released_at desc, d.withdrawn_at desc
    limit 1
  )
  select d.id,
         case when d.withdrawn_at is not null then 'withdrawn' when d.payment = 'free' then 'released' else 'locked' end,
         d.released_at, d.withdrawn_at,
         i.id, i.position, i.kind, coalesce(i.track_title, i.file_name), i.file_name, i.size_bytes,
         coalesce(i.kind = 'version' and i.sha256 is not null and i.version_id is not distinct from i.approved_version_id
                  and i.sha256 = i.approved_sha256, false)
  from d
  left join public.delivery_items i on i.delivery_id = d.id and d.withdrawn_at is null
  order by i.position;
$$;
comment on function public.client_delivery(uuid) is
  'API: the review page''s Files card. For a member or a live grantee, the project''s newest delivery: one row per item (tracks, then extra files titled by their file name, #358) with its state (released = free, locked = Require payment unpaid), or one row with no item when withdrawn; no rows before release or for anyone else. Never object keys. #359, ADR 0025. See docs/database.md.';

-- ---------------------------------------------------------------------------------------------------------------------
-- One download: a file item signs its delivery file's object. Otherwise as 20261205070000_client_delivery_player.
create or replace function public.download_delivery_item(p_item_id uuid)
returns table (object_key text, file_name text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  me     uuid := (select auth.uid());
  member boolean;
  it     record;
  key    text;
begin
  select i.id, i.delivery_id, i.project_id, i.kind, i.version_id, i.delivery_file_id, i.file_name, d.payment,
         d.withdrawn_at, d.replaced_by
    into it
  from public.delivery_items i join public.deliveries d on d.id = i.delivery_id
  where i.id = p_item_id;
  member := it.id is not null and private.is_project_member(it.project_id);
  if it.id is null or me is null or not (member or private.has_project_grant(it.project_id)) then
    raise exception 'File not found or not allowed' using errcode = '42501';
  end if;
  if it.withdrawn_at is not null or it.replaced_by is not null then
    raise exception 'These files are no longer available' using errcode = 'MX410';
  end if;
  if it.payment <> 'free' and not member then  -- #94 adds "or paid"; the studio's own files never lock
    raise exception 'Ready once the studio marks your payment as received' using errcode = 'MX402';
  end if;
  if it.kind = 'file' then
    select f.object_key into key from public.delivery_files f where f.id = it.delivery_file_id;
  else
    select v.object_key into key from public.versions v where v.id = it.version_id;
  end if;
  if key is null then  -- can't happen while active: neither can be deleted (refuse_delivered_delete)
    raise exception 'These files are no longer available' using errcode = 'MX410';
  end if;

  -- One row per user and file per minute: a retry or a loop doesn't inflate the log.
  if not exists (select 1 from public.delivery_downloads l
                 where l.user_id = me and l.item_id = it.id and l.downloaded_at > now() - interval '1 minute') then
    insert into public.delivery_downloads (delivery_id, item_id, project_id, user_id, display_name)
    select it.delivery_id, it.id, it.project_id, me,
           left(coalesce((select p.display_name from public.profiles p where p.user_id = me),
                         nullif(btrim(u.raw_user_meta_data ->> 'display_name'), '')), 80)
    from auth.users u where u.id = me;
  end if;
  return query select key, it.file_name;
end;
$$;
comment on function public.download_delivery_item(uuid) is
  'API: a member or live grantee downloads one delivered file (a version''s original, or an extra file, #358): refused unless its delivery is the active one (MX410) and, for a guest, free (MX402 while Require payment is unpaid, #94); logs a delivery_downloads row with the caller''s name (one per user and item per minute), then returns the object key and the released file name for the route to sign as an attachment. #359, ADR 0025. See docs/database.md.';
