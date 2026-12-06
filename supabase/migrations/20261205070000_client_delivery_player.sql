-- Review of PR #563 (#359, ADR 0025): the player's Download, the log's names, and no log flooding.
--
-- * The player's Download (#92's route) goes through download_delivery_item when the current version is in the active
--   delivery (`delivery_item_for_version`), so the payment lock and the log can't be bypassed from the same page.
-- * Studio members aren't held by Require payment (the files are theirs); their downloads are still logged.
-- * The log copies who downloaded (the profile name, or the name a guest typed) so #360 needs no join and keeps it if
--   the user is deleted (`user_id` set null); one row per user and file per minute, so a loop can't inflate it.

alter table public.delivery_downloads
  alter column user_id drop not null,
  drop constraint delivery_downloads_user_id_fkey,
  add constraint delivery_downloads_user_id_fkey foreign key (user_id) references auth.users (id) on delete set null,
  add column display_name text check (char_length(display_name) <= 80);
comment on column public.delivery_downloads.user_id is 'Who downloaded; null once that user is deleted (the copied name stays).';
comment on column public.delivery_downloads.display_name is
  'The member''s profile name, or the name a guest gave (unverified), at download time; null if they gave none.';
create index delivery_downloads_user_item_idx on public.delivery_downloads (user_id, item_id, downloaded_at desc);
comment on table public.delivery_downloads is
  'One row per signed download of a delivered file (#359, ADR 0025), written only by download_delivery_item before it returns the key to sign (at most one per user and item per minute), with the downloader''s name copied. Members read their projects'' rows (the log, #360).';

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
  select i.id, i.delivery_id, i.project_id, i.version_id, i.file_name, d.payment, d.withdrawn_at, d.replaced_by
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
  select v.object_key into key from public.versions v where v.id = it.version_id;
  if key is null then  -- can't happen while active: the version can't be deleted (refuse_delivered_delete)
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
  'API: a member or live grantee downloads one delivered file: refused unless its delivery is the active one (MX410) and, for a guest, free (MX402 while Require payment is unpaid, #94); logs a delivery_downloads row with the caller''s name (one per user and item per minute), then returns the original''s object key and the released file name for the route to sign. #359, ADR 0025. See docs/database.md.';

-- ---------------------------------------------------------------------------------------------------------------------
-- The player's Download (#92) for a version the active delivery lists: the route then downloads through the item.
create function public.delivery_item_for_version(p_version_id uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select i.id
  from public.delivery_items i
  join public.deliveries d on d.id = i.delivery_id and d.withdrawn_at is null and d.replaced_by is null
  where i.version_id = p_version_id
    and (private.is_project_member(i.project_id) or private.has_project_grant(i.project_id))
  limit 1;
$$;
revoke all on function public.delivery_item_for_version(uuid) from public, anon;
grant execute on function public.delivery_item_for_version(uuid) to authenticated;
comment on function public.delivery_item_for_version(uuid) is
  'API: the active delivery''s item for this version, for a member or live grantee, else null. The version download route (#92) then goes through download_delivery_item, so the payment lock and the log hold for the player''s Download too. #359, ADR 0025. See docs/database.md.';
