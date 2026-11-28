-- Archive a project (#136, ADR 0016 "Archive a project"). Engineer-side only: an archived project leaves the studio's
-- Projects list and shows under "Archived (n)". Nothing else changes: the client's link, comments, reviews and studio
-- emails keep working, and the project page works in full.
--
-- Members set and clear archived_at through the existing update policy ("members can edit their workspace's
-- projects", is_member on the row's own workspace) and this column grant. Guests and anon have no update policy.
-- Guests can read the column through the raw API (RLS hides rows, not columns); it says only that the studio filed
-- the project away.

alter table public.projects add column archived_at timestamptz;
comment on column public.projects.archived_at is
  'When the studio archived the project (#136); null while active. Engineer-side only: hides it from the Projects list.';

grant update (archived_at) on public.projects to authenticated;
