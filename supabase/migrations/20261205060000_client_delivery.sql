-- The client's files on the review link (#359, ADR 0025, mockup approved by RG 2026-12-05 in PR #545).
--
-- * Clients read nothing of `deliveries` directly (members only, #103). What the review page shows comes from
--   `client_delivery`: the project's newest delivery, if the caller is a member or holds a live grant on the project.
--   Active and Free download: "released"; active and Require payment: "locked" (listed, nothing downloads; marking it
--   paid is #94, which unlocks it here); withdrawn: one row with no files. Nothing before the first release.
-- * Every download goes through `download_delivery_item`, which checks the same access, that the item's delivery is
--   still the active one and is free (or paid, #94), writes a `delivery_downloads` row, and only then returns the
--   object key the route signs (ADR 0003: the server signs only after a checked read). The log is for #360.
-- * Not here (RG, 2026-12-05): delivered versions streaming lossless on a Preview project lands with `client_access`
--   (#427); extra files (#358); Download all (#384).

-- ---------------------------------------------------------------------------------------------------------------------
-- The download log
create table public.delivery_downloads (
  id            uuid primary key default gen_random_uuid(),
  delivery_id   uuid not null references public.deliveries (id) on delete cascade,
  item_id       uuid not null references public.delivery_items (id) on delete cascade,
  project_id    uuid not null references public.projects (id) on delete cascade,
  user_id       uuid not null references auth.users (id) on delete cascade,
  downloaded_at timestamptz not null default now()
);
create index delivery_downloads_project_idx on public.delivery_downloads (project_id, downloaded_at desc);
create index delivery_downloads_delivery_idx on public.delivery_downloads (delivery_id);
comment on table public.delivery_downloads is
  'One row per signed download of a delivered file (#359, ADR 0025), written only by download_delivery_item before it returns the key to sign. Members read their projects'' rows (the log, #360).';

alter table public.delivery_downloads enable row level security;
create policy "members read their projects' delivery downloads"
  on public.delivery_downloads for select to authenticated using (private.is_project_member(project_id));
grant select on public.delivery_downloads to authenticated;
grant all on public.delivery_downloads to service_role;

-- ---------------------------------------------------------------------------------------------------------------------
-- What the review page shows
create function public.client_delivery(p_project_id uuid)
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
         i.id, i.position, i.kind, i.track_title, i.file_name, i.size_bytes,
         i.sha256 is not null and i.version_id is not distinct from i.approved_version_id and i.sha256 = i.approved_sha256
  from d
  left join public.delivery_items i on i.delivery_id = d.id and d.withdrawn_at is null
  order by i.position;
$$;
revoke all on function public.client_delivery(uuid) from public, anon;
grant execute on function public.client_delivery(uuid) to authenticated;
comment on function public.client_delivery(uuid) is
  'API: the review page''s Files card. For a member or a live grantee, the project''s newest delivery: one row per item with its state (released = free, locked = Require payment unpaid), or one row with no item when withdrawn; no rows before release or for anyone else. Never object keys. #359, ADR 0025. See docs/database.md.';

-- ---------------------------------------------------------------------------------------------------------------------
-- One download: checked, logged, then the key to sign
create function public.download_delivery_item(p_item_id uuid)
returns table (object_key text, file_name text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  me  uuid := (select auth.uid());
  it  record;
  key text;
begin
  select i.id, i.delivery_id, i.project_id, i.version_id, i.file_name, d.payment, d.withdrawn_at, d.replaced_by
    into it
  from public.delivery_items i join public.deliveries d on d.id = i.delivery_id
  where i.id = p_item_id;
  if it.id is null or me is null
     or not (private.is_project_member(it.project_id) or private.has_project_grant(it.project_id)) then
    raise exception 'File not found or not allowed' using errcode = '42501';
  end if;
  if it.withdrawn_at is not null or it.replaced_by is not null then
    raise exception 'These files are no longer available' using errcode = 'MX410';
  end if;
  if it.payment <> 'free' then  -- #94 adds "or paid"
    raise exception 'Ready once the studio marks your payment as received' using errcode = 'MX402';
  end if;
  select v.object_key into key from public.versions v where v.id = it.version_id;
  if key is null then  -- can't happen while active: the version can't be deleted (refuse_delivered_delete)
    raise exception 'These files are no longer available' using errcode = 'MX410';
  end if;

  insert into public.delivery_downloads (delivery_id, item_id, project_id, user_id)
  values (it.delivery_id, it.id, it.project_id, me);
  return query select key, it.file_name;
end;
$$;
revoke all on function public.download_delivery_item(uuid) from public, anon;
grant execute on function public.download_delivery_item(uuid) to authenticated;
comment on function public.download_delivery_item(uuid) is
  'API: a member or live grantee downloads one delivered file: refused unless its delivery is the active one (MX410) and free (MX402 while Require payment is unpaid, #94); writes a delivery_downloads row, then returns the original''s object key and the released file name for the route to sign. #359, ADR 0025. See docs/database.md.';
