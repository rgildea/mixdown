-- Version names (#131, ADR 0016 "Version names"). A version is shown by its name instead of its file name; the studio
-- renames it in Manage versions. original_filename stays as uploaded (the studio still sees it, small and in mono).
--
-- The rule (also `versionNameFromFile` in src/lib/version-rules.ts, unit-tested; keep the two in step): the last
-- extension stripped, trimmed, cut to 200 characters, and `v{n}` if nothing is left.

alter table public.mix_versions add column name text not null default '';
update public.mix_versions set name = coalesce(
  nullif(btrim(left(btrim(regexp_replace(original_filename, '\.[^.]*$', ''), E' \t\r\n'), 200), E' \t\r\n'), ''),
  'v' || version_number);
alter table public.mix_versions add constraint mix_versions_name_length
  check (char_length(btrim(name)) between 1 and 200);
comment on column public.mix_versions.name is
  'What everyone sees for the version (#131). Pre-filled from the file name at upload; members rename it.';

-- An insert that names no version (the upload names it with the same rule; older callers and tests don't) gets the
-- rule applied here. Invoker, and no reference to another schema: it runs as whoever inserts, service role included.
create function private.default_version_name()
returns trigger language plpgsql set search_path = ''
as $$
begin
  if btrim(coalesce(new.name, '')) = '' then
    new.name := coalesce(
      nullif(btrim(left(btrim(regexp_replace(new.original_filename, '\.[^.]*$', ''), E' \t\r\n'), 200), E' \t\r\n'), ''),
      'v' || new.version_number);
  end if;
  return new;
end;
$$;
revoke all on function private.default_version_name() from public, anon, authenticated;

create trigger mix_versions_default_name
  before insert on public.mix_versions
  for each row execute function private.default_version_name();

-- Rename: mix_versions' first update policy, for members of the song's workspace (a lookup of songs, as the insert and
-- delete policies), and the update privilege narrowed to the name. The revoke is required: the explicit-grants
-- migration gave authenticated a table-wide update, and a column grant doesn't narrow a table grant, so with only the
-- policy a member could PATCH sha256, object_key, song_id, version_number, position and the rest.
create policy "members can rename mix versions"
  on public.mix_versions for update to authenticated
  using (exists (select 1 from public.songs s where s.id = song_id and private.is_member(s.workspace_id)))
  with check (exists (select 1 from public.songs s where s.id = song_id and private.is_member(s.workspace_id)));
revoke update on public.mix_versions from authenticated;
grant update (name) on public.mix_versions to authenticated;
