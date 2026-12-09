-- A delivery render is declared before it uploads (#585, flow review #541 finding 1, ADR 0025): Upload vN on an approved
-- track asks first, and "the file to deliver instead of vM" saves the new version with delivers_for_version_id already
-- set. Such a version never becomes current, not even for the length of a transaction, so the track never shows "in
-- review" and the approved count never drops. Any other new version becomes current, as before (#90).
--
-- Members already insert versions through the table grant (finishUpload), and the composite foreign key keeps the
-- render on its own track; mark_delivery_render stays for marking (or clearing) after the fact through the API.

create or replace function private.make_new_version_current()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.delivers_for_version_id is null then
    update public.tracks s set current_version_id = new.id where s.id = new.track_id;
  end if;
  return null;
end;
$$;
comment on function private.make_new_version_current() is
  'Trigger function for versions_make_current: a new upload becomes the track''s current version, unless it is saved as a delivery render (delivers_for_version_id set at insert, #585). #90, #138. See docs/database.md.';
