-- #583 review fix: client_delivery gains version_id: the delivered version of a track item (null for an extra file). The review page
-- hides the player's own Download only on a version the active delivery lists (one way to download, #541 finding 8);
-- on an Open project a version uploaded after the release still downloads from the player. A new return column, so
-- drop and create; otherwise as 20261207010000_mark_delivery_paid.
drop function public.client_delivery(uuid);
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
  is_approved_file boolean,
  version_id      uuid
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
                  and i.sha256 = i.approved_sha256, false),
         i.version_id
  from d
  left join public.delivery_items i on i.delivery_id = d.id and d.withdrawn_at is null
  order by i.position;
$$;
revoke all on function public.client_delivery(uuid) from public, anon;
grant execute on function public.client_delivery(uuid) to authenticated;
comment on function public.client_delivery(uuid) is
  'API: the review page''s Files card. For a member or a live grantee, the project''s newest delivery: one row per item (tracks, then extra files titled by their file name, #358) with its state (released = free or paid, locked = Require payment unpaid, #94) and a track item''s delivered version (#583), or one row with no item when withdrawn; no rows before release or for anyone else. Never object keys. #359, ADR 0025. See docs/database.md.';
