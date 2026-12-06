-- What clients get before release (#427, ADR 0025, mockups approved by RG 2026-12-05 in PR #545).
--
-- * projects.client_access: `listen` (the default: full quality, no Download), `open` (full quality and Download of the
--   current version, #92) or `preview` (the 192 kbit/s preview, #455, no Download, until release). The only real lock is
--   `preview`; `listen` is friction, and the share dialog says so.
-- * projects.payment_required: the answer to "Get paid before files go out?" (the intent the release page starts from).
--   Never with `open` (a check constraint). Existing projects keep the defaults (Listen only, not paid): they are test
--   data (RG, 2026-12-03).
-- * projects.first_shared_at: set by a trigger when the project's first share link is inserted, by any path, never
--   cleared. Backfilled below from projects' oldest links, so a project shared before this migration reads as answered
--   ("No") rather than a draft, and its live share dialog can save changes. Null = a draft that was never shared: the share dialog asks its two questions first (#229 reads it later).
-- * Members have no update grant on these three columns. set_client_access (definer, members only) writes the two
--   answers together, so the check never sees half a change. It refuses `open` while a released delivery waits for
--   payment (MX402) and `preview` while a track's current version has no preview yet (MX424): the lock never falls back
--   to the original.
-- * Which file a caller hears: private.client_audio(version) says `original`, `preview` or `none`. Members always get
--   the original. Clients get the original on `listen` and `open`, and for a version in the active free delivery
--   (released files stream lossless even on a Preview project; #94 adds "or paid"); else the preview, or nothing while
--   there is none. public.version_audio returns the keys to sign from it, for the pages and the playback and download
--   routes: the routes sign nothing else.
-- * release_delivery now refuses Require payment on an `open` project (MX402), moved here from #103.

-- ---------------------------------------------------------------------------------------------------------------------
-- The columns
alter table public.projects
  add column client_access text not null default 'listen'
    constraint projects_client_access_check check (client_access in ('listen', 'open', 'preview')),
  add column payment_required boolean not null default false,
  add column first_shared_at timestamptz,
  add constraint projects_payment_not_open check (not (payment_required and client_access = 'open'));
update public.projects p
   set first_shared_at = (select min(s.created_at) from public.share_links s where s.project_id = p.id)
 where p.first_shared_at is null
   and exists (select 1 from public.share_links s where s.project_id = p.id);
comment on column public.projects.client_access is
  'What clients get before release (ADR 0025, #427): listen (full quality, no Download; default), open (full quality + Download of the current version), preview (the 192 kbit/s preview, no Download). Written only by set_client_access.';
comment on column public.projects.payment_required is
  'The studio''s answer to "Get paid before files go out?" (ADR 0025, #427); never with client_access open (projects_payment_not_open). Written only by set_client_access.';
comment on column public.projects.first_shared_at is
  'When the project''s first share link was made (projects_first_shared trigger); never cleared. Null = a draft never shared. ADR 0025, #427.';

-- ---------------------------------------------------------------------------------------------------------------------
-- A project's first link, by any path (the raw API included), marks it shared.
create function private.mark_first_shared()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.projects set first_shared_at = now() where id = new.project_id and first_shared_at is null;
  return new;
end;
$$;
revoke all on function private.mark_first_shared() from public;
comment on function private.mark_first_shared() is
  'Trigger function for share_links_mark_first_shared: sets projects.first_shared_at when the project''s first link is inserted (only a null; definer, as members have no update grant on it). ADR 0025, #427. See docs/database.md.';
create trigger share_links_mark_first_shared after insert on public.share_links
  for each row execute function private.mark_first_shared();
comment on trigger share_links_mark_first_shared on public.share_links is
  'Marks the project shared (first_shared_at) on its first link; revoking never clears it. ADR 0025, #427. See docs/database.md.';

-- ---------------------------------------------------------------------------------------------------------------------
-- The studio's two answers, written together.
create function public.set_client_access(p_project_id uuid, p_payment_required boolean, p_access text)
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
         and d.payment = 'required') then  -- #94 adds "and not paid"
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
revoke all on function public.set_client_access(uuid, boolean, text) from public, anon;
grant execute on function public.set_client_access(uuid, boolean, text) to authenticated;
comment on function public.set_client_access(uuid, boolean, text) is
  'API: a member sets what clients get before release (client_access) and "Get paid before files go out?" (payment_required) together. Refuses open while a released delivery waits for payment (MX402), preview while a track''s current version has no preview (MX424), and payment with open (check, 23514). ADR 0025, #427. See docs/database.md.';

-- ---------------------------------------------------------------------------------------------------------------------
-- Which file the caller hears.
create function private.client_audio(p_version_id uuid)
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
    -- Released files stream lossless, even on a Preview project (#359 → #427). #94 adds "or paid".
    when exists (select 1 from public.delivery_items i
                 join public.deliveries d on d.id = i.delivery_id
                 where i.version_id = v.id and d.withdrawn_at is null and d.replaced_by is null and d.payment = 'free')
      then 'original'
    when v.preview_object_key is not null then 'preview'
    else 'none'
  end
  from (select p_version_id as id) want
  left join public.versions v on v.id = want.id
  left join public.tracks t on t.id = v.track_id
  left join public.projects p on p.id = t.project_id;
$$;
revoke all on function private.client_audio(uuid) from public, anon, authenticated;
comment on function private.client_audio(uuid) is
  'Which file the caller may hear of a version: original (members always; clients on listen and open, and for a version in the active free delivery), preview (clients on preview), or none (no access, or no preview yet: never the original). ADR 0025, #427. See docs/database.md.';

-- The keys to sign, for the pages and the playback and download routes.
create function public.version_audio(p_version_ids uuid[])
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
         -- What the player offers: a delivered version downloads through download_delivery_item (free, or a member).
         case when dl.payment is not null then dl.payment = 'free' or member
              else member or p.client_access = 'open' end
  from public.versions v
  join public.tracks t on t.id = v.track_id
  join public.projects p on p.id = t.project_id
  cross join lateral (select private.is_project_member(t.project_id) as member) m
  cross join lateral (select private.client_audio(v.id) as source) a
  left join lateral (
    select d.payment from public.delivery_items i
    join public.deliveries d on d.id = i.delivery_id and d.withdrawn_at is null and d.replaced_by is null
    where i.version_id = v.id limit 1
  ) dl on true
  where v.id = any (p_version_ids)
    and (member or private.has_project_grant(t.project_id));
$$;
revoke all on function public.version_audio(uuid[]) from public, anon;
grant execute on function public.version_audio(uuid[]) to authenticated;
comment on function public.version_audio(uuid[]) is
  'API: for each of the versions a member or live grantee can reach, what plays (client_audio: original, preview, none) and its key, the original''s key for #92''s Download when allowed (members, and clients on open), and whether the player offers Download (a delivered version: free, or a member). Routes sign only these keys. ADR 0025, #427. See docs/database.md.';

-- ---------------------------------------------------------------------------------------------------------------------
-- Require payment is refused on an Open project (moved here from #103). Otherwise as 20261205030000_deliveries.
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
  -- The same lock as set_client_access, so the access read below can't change before the release commits.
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
  return new_id;
end;
$$;
comment on function public.release_delivery(uuid, text, jsonb) is
  'API: a member releases the project''s files: one version per track with a mix (exactly those tracks), Free download or Require payment (refused on an open project, MX402, #427). Replaces the active delivery; numbers items in track order; copies names, sizes and hashes of the delivered and approved versions. #103, ADR 0025. See docs/database.md.';
