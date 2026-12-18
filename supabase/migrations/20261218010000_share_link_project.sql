-- The link's landing page names the project (#701 C1, ADR 0004 amended): under "{Studio} shared mixes with you", the
-- project's title and artist, so a client with two links can tell them apart before tapping Listen.
-- * share_link_project(token): the title and artist behind a live link (not revoked, not closed) WITHOUT a password.
--   A password link says nothing about the project until it is typed (RG, 2026-12-18): a password guards against a
--   link travelling further than meant (ADR 0028), and the title of unreleased music is part of what it guards.
--   No row for an unknown, revoked, closed or password link, alike. Anon too: the token is the secret.
-- * share_link_studio_name is unchanged; its comment no longer says "never the project".

create function public.share_link_project(link_token text)
returns table (title text, artist text)
language sql
stable
security definer
set search_path = ''
as $$
  select p.title, p.artist
  from public.share_links l
  join public.projects p on p.id = l.project_id
  where l.token = link_token
    and l.revoked_at is null
    and (l.expires_at is null or l.expires_at > now())
    and l.password_set_at is null;
$$;

revoke all on function public.share_link_project(text) from public;
grant execute on function public.share_link_project(text) to anon, authenticated;
comment on function public.share_link_project(text) is
  'The project title and artist behind a live share link without a password, for the /s/ landing page before redeeming (anon too). No row for an unknown, revoked, closed or password link. ADR 0004 amended, #701. See docs/database.md.';

comment on function public.share_link_studio_name(text) is
  'The studio name behind an active share link, for the /s/ landing page before redeeming (anon too). The project''s title and artist come from share_link_project, only without a password. Null for an unknown, revoked or expired link, or an unnamed studio. #80, #701. See docs/database.md.';
