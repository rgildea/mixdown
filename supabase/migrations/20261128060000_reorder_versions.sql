-- Reorder the versions of a track (#248, ADR 0016 "Reorder versions"). The engineer drags versions in Manage versions;
-- Save sends the whole new order in one call. The picker lists the highest position first, for the client too.
-- Version numbers (v1, v2, …) stay as uploaded, and "latest" still means the highest version_number.
--
-- * Backfilled with version_number, so today's newest-first order is kept until someone reorders.
-- * New uploads land on top: the insert trigger that already claims the version number (security definer, members
--   only, song row locked `for no key update`) now also sets position to the song's highest + 1, whatever the insert
--   sends. The song row lock is the one reorder_versions takes, so an upload can't slip past a reorder in progress.
-- * One definer function, not a column grant on position: see reorder_tracks (#261).

alter table public.mix_versions add column position int;
update public.mix_versions set position = version_number;
-- The default only keeps the column optional for inserts: the insert trigger always overwrites it.
alter table public.mix_versions alter column position set not null, alter column position set default 0;
comment on column public.mix_versions.position is
  'Where the version sits in the picker (#248): highest first. Set by the insert trigger, changed only by reorder_versions.';

create or replace function private.claim_version_number()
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
  -- On top of the list (#248), under the same lock as reorder_versions.
  select coalesce(max(v.position), 0) + 1 into new.position from public.mix_versions v where v.song_id = new.song_id;
  return new;
end;
$$;

create function public.reorder_versions(song_id uuid, version_ids uuid[])
returns void language plpgsql security definer set search_path = ''
as $$
declare
  sid uuid := reorder_versions.song_id;
  ws uuid;
begin
  -- Authorization before the lock, so a non-member can't hold a stranger's song row even briefly. The same error for
  -- a song that doesn't exist and one the caller isn't a member of: a non-member learns nothing.
  select s.workspace_id into ws from public.songs s where s.id = sid;
  if ws is null or not private.is_member(ws) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  perform 1 from public.songs s where s.id = sid for no key update;

  -- Exactly the song's versions, each once: a dialog opened before an upload or a delete is refused.
  if version_ids is null
     or array_position(version_ids, null) is not null
     or cardinality(version_ids) <> (select count(distinct x) from unnest(version_ids) x)
     or cardinality(version_ids) <> (select count(*) from public.mix_versions v where v.song_id = sid)
     or exists (select 1 from unnest(version_ids) x
                where not exists (select 1 from public.mix_versions v where v.id = x and v.song_id = sid)) then
    raise exception 'The version list changed. Reload and try again.' using errcode = '22023';
  end if;

  -- Top first: the first id gets n, the last 1.
  update public.mix_versions v set position = cardinality(version_ids) + 1 - o.n
  from unnest(version_ids) with ordinality as o(id, n)
  where v.id = o.id and v.song_id = sid and v.position is distinct from cardinality(version_ids) + 1 - o.n;
end;
$$;
revoke all on function public.reorder_versions(uuid, uuid[]) from public, anon;
grant execute on function public.reorder_versions(uuid, uuid[]) to authenticated;
