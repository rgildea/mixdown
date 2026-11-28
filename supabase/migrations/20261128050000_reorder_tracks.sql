-- Reorder the tracks of a project (#261, ADR 0016 "Reorder tracks"). The engineer drags a track; the app sends the
-- whole new order in one call. Track numbers are the order (1…n), never stored.
--
-- * One definer function, not a column grant on songs.position: supabase-js has no transactions (n row updates could
--   stop halfway), a grant would let the raw API write any position, and only a function can refuse a stale list.
-- * Lock order: the project row first (`for no key update`, as every parent-row lock in ADR 0016), shared with the
--   songs insert trigger below, so a reorder and a new track run one after the other instead of the new track landing
--   on a position the reorder is rewriting.

-- New tracks still append (max + 1), now after locking the project row. SECURITY DEFINER so the lock doesn't depend on
-- the inserting member's update rights on projects (a row filtered out by RLS would lock nothing, silently, if #19
-- narrows who may edit a project). It locks only for a member, or a caller with no user (service role, migrations):
-- anyone else's insert is refused by the songs policy anyway, and must not hold a stranger's row meanwhile.
create or replace function private.append_song_position()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if (select auth.uid()) is null
     or private.is_member((select p.workspace_id from public.projects p where p.id = new.project_id)) then
    perform 1 from public.projects p where p.id = new.project_id for no key update;
  end if;
  select coalesce(max(s.position), 0) + 1 into new.position from public.songs s where s.project_id = new.project_id;
  return new;
end;
$$;

create function public.reorder_tracks(project_id uuid, song_ids uuid[])
returns void language plpgsql security definer set search_path = ''
as $$
declare
  pid uuid := reorder_tracks.project_id;
  ws uuid;
begin
  -- Authorization before the lock, so a non-member can't hold a stranger's project row even briefly. The same error
  -- for a project that doesn't exist and one the caller isn't a member of: a non-member learns nothing.
  select p.workspace_id into ws from public.projects p where p.id = pid;
  if ws is null or not private.is_member(ws) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  perform 1 from public.projects p where p.id = pid for no key update;

  -- Exactly the project's tracks, each once. A page loaded before a track was added or deleted is refused rather than
  -- silently dropping or keeping a track out of order.
  if song_ids is null
     or array_position(song_ids, null) is not null
     or cardinality(song_ids) <> (select count(distinct x) from unnest(song_ids) x)
     or cardinality(song_ids) <> (select count(*) from public.songs s where s.project_id = pid)
     or exists (select 1 from unnest(song_ids) x
                where not exists (select 1 from public.songs s where s.id = x and s.project_id = pid)) then
    raise exception 'The track list changed. Reload and try again.' using errcode = '22023';
  end if;

  update public.songs s set position = o.n
  from unnest(song_ids) with ordinality as o(id, n)
  where s.id = o.id and s.project_id = pid and s.position is distinct from o.n;
end;
$$;
revoke all on function public.reorder_tracks(uuid, uuid[]) from public, anon;
grant execute on function public.reorder_tracks(uuid, uuid[]) to authenticated;
