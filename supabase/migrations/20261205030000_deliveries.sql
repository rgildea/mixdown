-- Release a project's files (#103, ADR 0025, mockup B approved by RG 2026-12-05 in PR #545).
--
-- * A delivery is an append-only record of what the studio released: one version per track (the approved one by
--   default, another by the studio's choice), each with its file name, size and SHA-256 copied at release, and the
--   approved version it stands for (its number, name and hash copied too), so the record keeps both hashes whatever is
--   deleted later. Free download or Require payment is chosen at release, with no default.
-- * One active delivery per project (a partial unique index): releasing again replaces it (`replaced_by`), withdrawing
--   ends it (`withdrawn_at/by`). Neither is ever undone, and no row is edited otherwise.
-- * Writes only through the definer functions below; members read their projects' deliveries. Clients get nothing here
--   yet: what they see and download is #359, through its own definer function (ADR 0025).
-- * Deletes (amends ADR 0016): a version, track or project the active delivery lists can't be deleted ("Withdraw or
--   replace the delivery first", MX423), by a `before delete` trigger on each table. The project's trigger fires before
--   any cascade, so the order of the cascades can't matter. After withdraw, deletes go ahead: items keep their copies
--   with the reference set null, and a project delete removes its deliveries with it.
-- * A delivery render (`versions.delivers_for_version_id`): a version uploaded to stand in for an approved one (a
--   re-render, new tags). It is the track's default at release, and marking it leaves the approved version current
--   (RG, 2026-12-05: a render doesn't become the version clients review).
-- * Not here (RG, 2026-12-05): Require payment refused on an Open project lands with `client_access` (#427); extra
--   files (#358); marking a delivery paid (#94); the client's view and downloads (#359); the download log (#360).

-- ---------------------------------------------------------------------------------------------------------------------
-- Delivery renders
alter table public.versions
  add column delivers_for_version_id uuid,
  add constraint versions_delivers_for_fkey foreign key (track_id, delivers_for_version_id)
    references public.versions (track_id, id) on delete set null (delivers_for_version_id),
  add constraint versions_delivers_for_check check (delivers_for_version_id <> id);
comment on column public.versions.delivers_for_version_id is
  'This version is the delivery render of that (approved) version of the same track: the default at release (#103, ADR 0025). Set by mark_delivery_render; a composite FK keeps it on the same track.';

-- ---------------------------------------------------------------------------------------------------------------------
-- Tables
create table public.deliveries (
  id             uuid primary key default gen_random_uuid(),
  project_id     uuid not null references public.projects (id) on delete cascade,
  payment        text not null check (payment in ('free', 'required')),
  released_by    uuid not null references auth.users (id),
  released_at    timestamptz not null default now(),
  withdrawn_at   timestamptz,
  withdrawn_by   uuid references auth.users (id),
  -- Set when a newer release replaces this one. Deferred, so the new row can be inserted after the old one points at it.
  replaced_by    uuid references public.deliveries (id) on delete set null deferrable initially deferred,
  check ((withdrawn_at is null) = (withdrawn_by is null)),
  check (withdrawn_at is null or replaced_by is null)
);
create unique index deliveries_one_active on public.deliveries (project_id) where withdrawn_at is null and replaced_by is null;
comment on table public.deliveries is
  'A release of a project''s files (#103, ADR 0025): append-only; at most one active (not withdrawn, not replaced) per project. Written only by release_delivery and withdraw_delivery.';

create table public.delivery_items (
  id                      uuid primary key default gen_random_uuid(),
  delivery_id             uuid not null references public.deliveries (id) on delete cascade,
  project_id              uuid not null references public.projects (id) on delete cascade,
  position                int  not null,
  kind                    text not null check (kind in ('version')),  -- #358 adds 'file'
  -- Required at release (release_delivery), set null if deleted after a withdraw; the copies below stay.
  track_id                uuid references public.tracks (id) on delete set null,
  version_id              uuid references public.versions (id) on delete set null,
  track_title             text not null,
  version_number          int  not null,
  version_name            text not null,
  file_name               text not null,
  size_bytes              bigint not null,
  sha256                  text,
  -- The newest version with a live approval at release, when there was one (it may be the delivered version itself).
  approved_version_id     uuid references public.versions (id) on delete set null,
  approved_version_number int,
  approved_file_name      text,
  approved_sha256         text,
  unique (delivery_id, position)
);
create index delivery_items_version_idx on public.delivery_items (version_id) where version_id is not null;
create index delivery_items_track_idx on public.delivery_items (track_id) where track_id is not null;
comment on table public.delivery_items is
  'What a delivery released, one row per track (#103; extra files are #358): the delivered file and the approved one it stands for, names and hashes copied at release so deletes later can''t change the record.';

alter table public.deliveries enable row level security;
alter table public.delivery_items enable row level security;
create policy "members read their projects' deliveries"
  on public.deliveries for select to authenticated using (private.is_project_member(project_id));
create policy "members read their projects' delivery items"
  on public.delivery_items for select to authenticated using (private.is_project_member(project_id));
grant select on public.deliveries, public.delivery_items to authenticated;
grant all on public.deliveries, public.delivery_items to service_role;

-- ---------------------------------------------------------------------------------------------------------------------
-- Release: the project's tracks with a version, each once, with the version to deliver. Payment chosen explicitly.
create function public.release_delivery(p_project_id uuid, p_payment text, p_versions jsonb)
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
  perform 1 from public.projects where id = p_project_id for update;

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
  return new_id;
end;
$$;
revoke all on function public.release_delivery(uuid, text, jsonb) from public, anon;
grant execute on function public.release_delivery(uuid, text, jsonb) to authenticated;
comment on function public.release_delivery(uuid, text, jsonb) is
  'API: a member releases the project''s files: one version per track with a mix (exactly those tracks), Free download or Require payment. Replaces the active delivery; numbers items in track order; copies names, sizes and hashes of the delivered and approved versions. #103, ADR 0025. See docs/database.md.';

-- Withdraw: ends the active delivery. Downloaded files can't be recalled; the record keeps both events.
create function public.withdraw_delivery(p_delivery_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  pid uuid;
begin
  select d.project_id into pid from public.deliveries d where d.id = p_delivery_id;
  if pid is null or (select auth.uid()) is null or not private.is_project_member(pid) then
    raise exception 'Delivery not found or not allowed' using errcode = '42501';
  end if;
  update public.deliveries set withdrawn_at = now(), withdrawn_by = (select auth.uid())
  where id = p_delivery_id and withdrawn_at is null and replaced_by is null;
  if not found then
    raise exception 'That delivery is no longer active' using errcode = '22023';
  end if;
end;
$$;
revoke all on function public.withdraw_delivery(uuid) from public, anon;
grant execute on function public.withdraw_delivery(uuid) to authenticated;
comment on function public.withdraw_delivery(uuid) is
  'API: a member withdraws the project''s active delivery (withdrawn_at/by); never undone. #103, ADR 0025. See docs/database.md.';

-- Mark (or clear, with null) a version as the delivery render of another version of its track. Marking the current
-- version gives "current" back to the version it stands for: a render isn't what clients review.
create function public.mark_delivery_render(p_version_id uuid, p_for_version_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  tid uuid;
begin
  select v.track_id into tid from public.versions v where v.id = p_version_id;
  if tid is null or (select auth.uid()) is null or not private.is_track_member(tid) then
    raise exception 'Version not found or not allowed' using errcode = '42501';
  end if;
  perform 1 from public.tracks where id = tid for update;
  if p_for_version_id is not null and not exists (
       select 1 from public.versions v where v.id = p_for_version_id and v.track_id = tid and v.id <> p_version_id) then
    raise exception 'A render stands for another version of the same track' using errcode = '22023';
  end if;
  update public.versions set delivers_for_version_id = p_for_version_id where id = p_version_id;
  if p_for_version_id is not null then
    update public.tracks set current_version_id = p_for_version_id where id = tid and current_version_id = p_version_id;
  end if;
end;
$$;
revoke all on function public.mark_delivery_render(uuid, uuid) from public, anon;
grant execute on function public.mark_delivery_render(uuid, uuid) to authenticated;
comment on function public.mark_delivery_render(uuid, uuid) is
  'API: a member marks a version as the delivery render of another version of its track (null clears it); if it was current, the version it stands for becomes current again. #103, ADR 0025. See docs/database.md.';

-- ---------------------------------------------------------------------------------------------------------------------
-- Deletes refused while the active delivery lists the row (amends ADR 0016).
create function private.refuse_delivered_delete()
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
          end) then
    raise exception 'Withdraw or replace the delivery first' using errcode = 'MX423',
      detail = 'The active delivery lists this ' || rtrim(tg_table_name, 's');
  end if;
  return old;
end;
$$;
revoke all on function private.refuse_delivered_delete() from public;
comment on function private.refuse_delivered_delete() is
  'Trigger function for projects/tracks/versions_refuse_delivered_delete: refuses (MX423) deleting a project with an active delivery, or a track or version its active delivery lists. #103, ADR 0025 (amends ADR 0016). See docs/database.md.';

create trigger projects_refuse_delivered_delete before delete on public.projects
  for each row execute function private.refuse_delivered_delete();
create trigger tracks_refuse_delivered_delete before delete on public.tracks
  for each row execute function private.refuse_delivered_delete();
create trigger versions_refuse_delivered_delete before delete on public.versions
  for each row execute function private.refuse_delivered_delete();
comment on trigger projects_refuse_delivered_delete on public.projects is
  'A project with an active delivery can''t be deleted (MX423); fires before any cascade. #103, ADR 0025. See docs/database.md.';
comment on trigger tracks_refuse_delivered_delete on public.tracks is
  'A track the active delivery lists can''t be deleted (MX423). #103, ADR 0025. See docs/database.md.';
comment on trigger versions_refuse_delivered_delete on public.versions is
  'A version the active delivery lists can''t be deleted (MX423). #103, ADR 0025. See docs/database.md.';
