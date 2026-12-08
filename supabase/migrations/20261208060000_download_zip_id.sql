-- Download all as one zip (#384, ADR 0025; RG picked mockup A, 2026-12-08: a zip is one entry in the delivery log).
-- The browser builds the zip, asking the per-file route for each file's link when its turn comes, so every link is still
-- checked and logged by download_delivery_item. Each of a zip's rows now carries the zip's id (made in the browser),
-- so the log (#360) can show "All 7 files as a zip" as one line, and "Zip of 3 of 7 files" when it stopped partway.
-- The id only groups a person's own rows: it grants nothing, and a made-up one only mislabels the caller's own rows;
-- at most 3 rows per user and file a minute, whatever the id, so a loop of made-up ids can't flood the log.

alter table public.delivery_downloads add column zip_id uuid;
comment on column public.delivery_downloads.zip_id is
  'The Download all zip this row was part of (#384): the same id on each file of one zip, made by the browser; null for a single download.';

drop function public.download_delivery_item(uuid);
create function public.download_delivery_item(p_item_id uuid, p_zip_id uuid default null)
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

  -- One row per user, file and zip per minute (#384), and at most 3 rows per user and file per minute whatever the zip
  -- id: a zip started just after a single download (or a retried zip) still logs its own row, but a retry or a loop,
  -- even one making up a new zip id each time, can't inflate the log (#596 review). The lock serializes a user's calls
  -- for one file, so requests sent at once can't all pass the count before any of them inserts.
  perform pg_advisory_xact_lock(hashtextextended('delivery_download:' || me::text || ':' || it.id::text, 0));
  if not exists (select 1 from public.delivery_downloads l
                 where l.user_id = me and l.item_id = it.id and l.zip_id is not distinct from p_zip_id
                   and l.downloaded_at > now() - interval '1 minute')
     and (select count(*) from public.delivery_downloads l
          where l.user_id = me and l.item_id = it.id and l.downloaded_at > now() - interval '1 minute') < 3 then
    insert into public.delivery_downloads (delivery_id, item_id, project_id, user_id, display_name, zip_id)
    select it.delivery_id, it.id, it.project_id, me,
           left(coalesce((select p.display_name from public.profiles p where p.user_id = me),
                         nullif(btrim(u.raw_user_meta_data ->> 'display_name'), '')), 80),
           p_zip_id
    from auth.users u where u.id = me;
  end if;
  return query select key, it.file_name;
end;
$$;

comment on function public.download_delivery_item(uuid, uuid) is
  'API: a member or live grantee downloads one delivered file (a version''s original, or an extra file, #358): refused unless its delivery is the active one (MX410) and, for a guest, free or paid (MX402 while Require payment is unpaid, #94); logs a delivery_downloads row with the caller''s name and, for a file in a Download all zip, the zip''s id (one per user, item and zip per minute, and at most 3 per user and item per minute, under a per-user-and-item advisory lock so concurrent calls can''t all pass, #384), then returns the object key and the released file name for the route to sign as an attachment. #359, ADR 0025. See docs/database.md.';
revoke all on function public.download_delivery_item(uuid, uuid) from public, anon;
grant execute on function public.download_delivery_item(uuid, uuid) to authenticated;
