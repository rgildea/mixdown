-- Version names (#131, ADR 0016 "Version names"). A version is shown by its name instead of its file name; the studio
-- renames it in Manage versions. original_filename stays as uploaded (the studio still sees it, small and in mono).
--
-- The rule (also `versionNameFromFile` in src/lib/version-rules.ts, unit-tested; keep the two in step): the last
-- extension stripped, trimmed, cut to 200 characters, and `v{n}` if nothing is left.
-- "Trimmed" means JavaScript's `trim()` whitespace everywhere: the class below lists exactly those characters, and the
-- CHECK refuses a name that isn't trimmed by it, so the database, the route and the dialog agree on what a name is.
--
-- Re-runnable (if not exists / or replace / drop if exists): a PR's preview database ran an earlier copy of this file
-- under another version number.

alter table public.mix_versions add column if not exists name text not null default '';
update public.mix_versions set name = coalesce(
  nullif(regexp_replace(left(regexp_replace(regexp_replace(original_filename, '\.[^.]*$', ''), '^[ \t\n\v\f\r\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+|[ \t\n\v\f\r\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+$', '', 'g'), 200), '^[ \t\n\v\f\r\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+|[ \t\n\v\f\r\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+$', '', 'g'), ''),
  'v' || version_number);
-- 1 to 200 characters, with no whitespace at either end (so at least one character that isn't whitespace).
alter table public.mix_versions drop constraint if exists mix_versions_name_length;
alter table public.mix_versions add constraint mix_versions_name_length
  check (char_length(name) between 1 and 200 and name !~ '^[ \t\n\v\f\r\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]' and name !~ '[ \t\n\v\f\r\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]$');
comment on column public.mix_versions.name is
  'What everyone sees for the version (#131). Pre-filled from the file name at upload; members rename it.';

-- An insert that names no version (the upload names it with the same rule; older callers and tests don't) gets the
-- rule applied here. Invoker, and no reference to another schema: it runs as whoever inserts, service role included.
create or replace function private.default_version_name()
returns trigger language plpgsql set search_path = ''
as $$
begin
  if regexp_replace(coalesce(new.name, ''), '^[ \t\n\v\f\r\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+|[ \t\n\v\f\r\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+$', '', 'g') = '' then
    new.name := coalesce(
      nullif(regexp_replace(left(regexp_replace(regexp_replace(new.original_filename, '\.[^.]*$', ''), '^[ \t\n\v\f\r\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+|[ \t\n\v\f\r\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+$', '', 'g'), 200), '^[ \t\n\v\f\r\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+|[ \t\n\v\f\r\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+$', '', 'g'), ''),
      'v' || new.version_number);
  end if;
  return new;
end;
$$;
revoke all on function private.default_version_name() from public, anon, authenticated;

drop trigger if exists mix_versions_default_name on public.mix_versions;
create trigger mix_versions_default_name
  before insert on public.mix_versions
  for each row execute function private.default_version_name();
comment on function private.default_version_name() is
  'Trigger function for mix_versions_default_name: a version inserted with a blank name is named from its file (last extension stripped, trimmed, cut to 200, v{n} if empty), the rule of versionNameFromFile. ADR 0016, #131. See docs/database.md.';
comment on trigger mix_versions_default_name on public.mix_versions is
  'Names a version inserted without a name from its file name. ADR 0016, #131. See docs/database.md.';

-- Rename: mix_versions' first update policy, for members of the song's workspace (a lookup of songs, as the insert and
-- delete policies), and the update privilege narrowed to the name. The revoke is required: the explicit-grants
-- migration gave authenticated a table-wide update, and a column grant doesn't narrow a table grant, so with only the
-- policy a member could PATCH sha256, object_key, song_id, version_number, position and the rest.
drop policy if exists "members can rename mix versions" on public.mix_versions;
create policy "members can rename mix versions"
  on public.mix_versions for update to authenticated
  using (exists (select 1 from public.songs s where s.id = song_id and private.is_member(s.workspace_id)))
  with check (exists (select 1 from public.songs s where s.id = song_id and private.is_member(s.workspace_id)));
revoke update on public.mix_versions from authenticated;
grant update (name) on public.mix_versions to authenticated;
