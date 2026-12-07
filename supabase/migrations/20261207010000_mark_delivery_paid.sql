-- #94 (ADR 0025): the studio marks a Require payment delivery paid by hand, which unlocks the client's downloads;
-- marking it unpaid locks them again. Every change is logged in delivery_payments. A release that replaces a paid
-- delivery and requires payment too starts paid (the client already paid). A payment provider (#361) would later set the
-- same paid_at. Everything that asked "is the delivery free?" now asks "free or paid?":
-- set_client_access, client_audio, version_audio, client_delivery, download_delivery_item.

alter table public.deliveries
  add column paid_at        timestamptz,
  add column paid_marked_by uuid references auth.users (id),
  add constraint deliveries_paid_marked check ((paid_at is null) = (paid_marked_by is null)),
  add constraint deliveries_paid_required check (paid_at is null or payment = 'required');
comment on column public.deliveries.paid_at is
  'When the studio marked a Require payment delivery paid (null while unpaid, and always on a free one). Carried over from the delivery a release replaces. Written only by mark_delivery_paid and release_delivery. #94, ADR 0025.';
comment on table public.deliveries is
  'A release of a project''s files (#103, ADR 0025): append-only but for paid_at (#94); at most one active (not withdrawn, not replaced) per project. Written only by release_delivery, withdraw_delivery and mark_delivery_paid.';

-- ---------------------------------------------------------------------------------------------------------------------
-- The log: every mark and unmark, who and when. Members read; written only by mark_delivery_paid.
create table public.delivery_payments (
  id          uuid primary key default gen_random_uuid(),
  delivery_id uuid not null references public.deliveries (id) on delete cascade,
  project_id  uuid not null references public.projects (id) on delete cascade,
  paid        boolean not null,
  marked_by   uuid not null references auth.users (id),
  marked_at   timestamptz not null default now()
);
create index delivery_payments_delivery_idx on public.delivery_payments (delivery_id, marked_at);
comment on table public.delivery_payments is
  'Each time the studio marked a delivery paid or unpaid (#94, ADR 0025: unmarking is allowed and logged). Written only by mark_delivery_paid.';
alter table public.delivery_payments enable row level security;
create policy "members read their projects' delivery payments"
  on public.delivery_payments for select to authenticated using (private.is_project_member(project_id));
grant select on public.delivery_payments to authenticated;
grant all on public.delivery_payments to service_role;

-- ---------------------------------------------------------------------------------------------------------------------
create function public.mark_delivery_paid(p_delivery_id uuid, p_paid boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := (select auth.uid());
  d  record;
begin
  select x.id, x.project_id, x.payment, x.paid_at, x.withdrawn_at, x.replaced_by into d
  from public.deliveries x where x.id = p_delivery_id;
  if me is null or d.id is null or not private.is_project_member(d.project_id) then
    raise exception 'Delivery not found or not allowed' using errcode = '42501';
  end if;
  if p_paid is null then
    raise exception 'Paid or not?' using errcode = '22023';
  end if;
  -- The same lock as release_delivery and set_client_access: no release or access change in between.
  perform 1 from public.projects where id = d.project_id for update;
  select x.payment, x.paid_at, x.withdrawn_at, x.replaced_by into d.payment, d.paid_at, d.withdrawn_at, d.replaced_by
  from public.deliveries x where x.id = p_delivery_id;
  if d.withdrawn_at is not null or d.replaced_by is not null then
    raise exception 'This delivery was withdrawn or replaced' using errcode = 'MX410';
  end if;
  if d.payment <> 'required' then
    raise exception 'This delivery is a free download' using errcode = '22023';
  end if;
  if (d.paid_at is not null) = p_paid then
    return;  -- already so: nothing to change or log (a double click)
  end if;
  -- Paid let the studio turn on downloads before release; unpaid again would pair Require payment with them, which
  -- set_client_access and release_delivery refuse.
  if not p_paid and (select p.client_access from public.projects p where p.id = d.project_id) = 'open' then
    raise exception 'Turn off downloads before release first' using errcode = 'MX402';
  end if;
  update public.deliveries
  set paid_at = case when p_paid then now() end, paid_marked_by = case when p_paid then me end
  where id = p_delivery_id;
  insert into public.delivery_payments (delivery_id, project_id, paid, marked_by) values (p_delivery_id, d.project_id, p_paid, me);
end;
$$;
revoke all on function public.mark_delivery_paid(uuid, boolean) from public, anon;
grant execute on function public.mark_delivery_paid(uuid, boolean) to authenticated;
comment on function public.mark_delivery_paid(uuid, boolean) is
  'API: a member marks the active Require payment delivery paid (unlocking the client''s downloads) or unpaid (locking them again), and logs it in delivery_payments. Refuses a withdrawn or replaced delivery (MX410), a free one (22023), and unpaid while clients can download before release (open, MX402); marking it as it already is changes nothing. #94, ADR 0025. See docs/database.md.';

-- ---------------------------------------------------------------------------------------------------------------------
-- Free or paid unlocks. Otherwise as 20261206050000_client_access.
create or replace function public.set_client_access(p_project_id uuid, p_payment_required boolean, p_access text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not private.is_project_member(p_project_id) then
    raise exception 'Project not found or not allowed' using errcode = '42501';
  end if;
  if p_payment_required is null or coalesce(p_access, '') not in ('listen', 'open', 'preview') then
    raise exception 'Unknown client access' using errcode = '22023';
  end if;
  -- Serialised with release_delivery, which locks the same row.
  perform 1 from public.projects where id = p_project_id for update;

  if p_access = 'open' and exists (
       select 1 from public.deliveries d
       where d.project_id = p_project_id and d.withdrawn_at is null and d.replaced_by is null
         and d.payment = 'required' and d.paid_at is null) then
    raise exception 'Not while the released files wait for payment' using errcode = 'MX402';
  end if;
  -- Preview never falls back to the original: every track's current version (the one the track names, else its
  -- highest-numbered) must have its preview first.
  if p_access = 'preview' and exists (
       select 1 from public.tracks t
       join lateral (
         select v.preview_object_key from public.versions v
         where v.track_id = t.id
         order by (v.id = t.current_version_id) desc, v.version_number desc
         limit 1
       ) cur on true
       where t.project_id = p_project_id and cur.preview_object_key is null) then
    raise exception 'A track''s preview isn''t ready yet' using errcode = 'MX424';
  end if;

  update public.projects set payment_required = p_payment_required, client_access = p_access where id = p_project_id;
end;
$$;
comment on function public.set_client_access(uuid, boolean, text) is
  'API: a member sets what clients get before release (client_access) and "Get paid before files go out?" (payment_required) together. Refuses open while a released delivery waits for payment (required and not paid, MX402), preview while a track''s current version has no preview (MX424), and payment with open (check, 23514). ADR 0025, #427, #94. See docs/database.md.';

create or replace function private.client_audio(p_version_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when v.id is null then 'none'
    when private.is_project_member(t.project_id) then 'original'
    when not private.has_project_grant(t.project_id) then 'none'
    when p.client_access in ('listen', 'open') then 'original'
    -- Released files stream lossless, even on a Preview project (#359 → #427), once free or paid (#94).
    when exists (select 1 from public.delivery_items i
                 join public.deliveries d on d.id = i.delivery_id
                 where i.version_id = v.id and d.withdrawn_at is null and d.replaced_by is null and (d.payment = 'free' or d.paid_at is not null))
      then 'original'
    when v.preview_object_key is not null then 'preview'
    else 'none'
  end
  from (select p_version_id as id) want
  left join public.versions v on v.id = want.id
  left join public.tracks t on t.id = v.track_id
  left join public.projects p on p.id = t.project_id;
$$;
comment on function private.client_audio(uuid) is
  'Which file the caller may hear of a version: original (members always; clients on listen and open, and for a version in the active free or paid delivery), preview (clients on preview), or none (no access, or no preview yet: never the original). ADR 0025, #427, #94. See docs/database.md.';

create or replace function public.version_audio(p_version_ids uuid[])
returns table (version_id uuid, source text, object_key text, download_key text, can_download boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select v.id, a.source,
         case a.source when 'original' then coalesce(v.playback_object_key, v.object_key)
                       when 'preview' then v.preview_object_key end,
         -- The original, for #92's Download of a version no active delivery lists: members, and clients on open.
         case when member or p.client_access = 'open' then v.object_key end,
         -- What the player offers: a delivered version downloads through download_delivery_item (free or paid, or a member).
         case when dl.payment is not null then dl.payment = 'free' or dl.paid_at is not null or member
              else member or p.client_access = 'open' end
  from public.versions v
  join public.tracks t on t.id = v.track_id
  join public.projects p on p.id = t.project_id
  cross join lateral (select private.is_project_member(t.project_id) as member) m
  cross join lateral (select private.client_audio(v.id) as source) a
  left join lateral (
    select d.payment, d.paid_at from public.delivery_items i
    join public.deliveries d on d.id = i.delivery_id and d.withdrawn_at is null and d.replaced_by is null
    where i.version_id = v.id limit 1
  ) dl on true
  where v.id = any (p_version_ids)
    and (member or private.has_project_grant(t.project_id));
$$;
comment on function public.version_audio(uuid[]) is
  'API: for each of the versions a member or live grantee can reach, what plays (client_audio: original, preview, none) and its key, the original''s key for #92''s Download when allowed (members, and clients on open), and whether the player offers Download (a delivered version: free or paid, or a member). Routes sign only these keys. ADR 0025, #427, #94. See docs/database.md.';

-- ---------------------------------------------------------------------------------------------------------------------
-- Free or paid unlocks; a paid delivery's payment carries over. Otherwise as 20261206060000_delivery_files.
create or replace function public.release_delivery(p_project_id uuid, p_payment text, p_versions jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  me   uuid := (select auth.uid());
  prev record;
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

  -- A client who paid for the delivery being replaced stays paid when the new one requires payment too (#94).
  select d.paid_at, d.paid_marked_by into prev from public.deliveries d
  where d.project_id = p_project_id and d.withdrawn_at is null and d.replaced_by is null;
  update public.deliveries set replaced_by = new_id
  where project_id = p_project_id and withdrawn_at is null and replaced_by is null;
  insert into public.deliveries (id, project_id, payment, released_by, paid_at, paid_marked_by)
  values (new_id, p_project_id, p_payment, me,
          case when p_payment = 'required' then prev.paid_at end,
          case when p_payment = 'required' then prev.paid_marked_by end);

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
  'API: a member releases the project''s files: one version per track with a mix (exactly those tracks) and every extra file in the list (#358), Free download or Require payment (refused on an open project, MX402, #427). Replaces the active delivery, whose paid_at carries over when both require payment (#94); numbers items in track order, then the files; copies names, sizes and hashes of the delivered and approved versions and of the files. #103, ADR 0025. See docs/database.md.';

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
         case when d.withdrawn_at is not null then 'withdrawn' when d.payment = 'free' or d.paid_at is not null then 'released' else 'locked' end,
         d.released_at, d.withdrawn_at,
         i.id, i.position, i.kind, coalesce(i.track_title, i.file_name), i.file_name, i.size_bytes,
         coalesce(i.kind = 'version' and i.sha256 is not null and i.version_id is not distinct from i.approved_version_id
                  and i.sha256 = i.approved_sha256, false)
  from d
  left join public.delivery_items i on i.delivery_id = d.id and d.withdrawn_at is null
  order by i.position;
$$;
comment on function public.client_delivery(uuid) is
  'API: the review page''s Files card. For a member or a live grantee, the project''s newest delivery: one row per item (tracks, then extra files titled by their file name, #358) with its state (released = free or paid, locked = Require payment unpaid, #94), or one row with no item when withdrawn; no rows before release or for anyone else. Never object keys. #359, ADR 0025. See docs/database.md.';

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
  select i.id, i.delivery_id, i.project_id, i.kind, i.version_id, i.delivery_file_id, i.file_name, d.payment, d.paid_at,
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
  if it.payment <> 'free' and it.paid_at is null and not member then  -- the studio's own files never lock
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
  'API: a member or live grantee downloads one delivered file (a version''s original, or an extra file, #358): refused unless its delivery is the active one (MX410) and, for a guest, free or paid (MX402 while Require payment is unpaid, #94); logs a delivery_downloads row with the caller''s name (one per user and item per minute), then returns the object key and the released file name for the route to sign as an attachment. #359, ADR 0025. See docs/database.md.';
