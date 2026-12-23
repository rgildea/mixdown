-- When a review link was first and last opened by a client (ADR 0033 points 1 to 6, #727).
--
-- One row per link: no visit count, and nothing about who opened it. The review page calls record_link_open() once it
-- shows in the browser; the function is the only way in, so the times are the database's and only a client's own live
-- link can be marked. Only the studio reads it.

create table public.share_link_opens (
  share_link_id uuid primary key references public.share_links (id) on delete cascade,
  first_opened_at timestamptz not null default now(),
  last_opened_at timestamptz not null default now()
);

comment on table public.share_link_opens is
  'When a client first and last opened each review link; no row means not opened yet (ADR 0033, #727). Written only by record_link_open(), read only by the studio.';

alter table public.share_link_opens enable row level security;
revoke all on public.share_link_opens from anon, authenticated;
grant select on public.share_link_opens to authenticated;
grant all on public.share_link_opens to service_role;

create policy "members read when their projects' links were opened"
  on public.share_link_opens for select to authenticated
  using (exists (
    select 1 from public.share_links l
    where l.id = share_link_id and private.is_project_member(l.project_id)
  ));

create function public.record_link_open(p_project_id uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.share_link_opens (share_link_id)
  select l.id
  from public.project_access a
  join public.share_links l on l.id = a.share_link_id and l.project_id = a.project_id
  where a.project_id = p_project_id
    and a.user_id = (select auth.uid())
    and private.grant_is_live(a, l)
    and not private.is_project_member(p_project_id)
  on conflict (share_link_id) do update set last_opened_at = excluded.last_opened_at;
$$;

revoke all on function public.record_link_open(uuid) from public, anon;
grant execute on function public.record_link_open(uuid) to authenticated;

comment on function public.record_link_open(uuid) is
  'The only write to share_link_opens: marks the caller''s own link on this project as opened now, keeping the first time. Does nothing for a studio member, or when the caller''s grant isn''t live (revoked, closed, or the current password not typed). ADR 0033, #727. See docs/database.md.';

-- Links already out: filled in from the grants clients got when they tapped Listen, so a link in use doesn't say "Not
-- opened yet". Never earlier than the link: a grant that moved to a newer link kept its first date.
insert into public.share_link_opens (share_link_id, first_opened_at, last_opened_at)
select l.id, greatest(min(a.created_at), l.created_at), greatest(max(a.created_at), l.created_at)
from public.share_links l
join public.project_access a on a.share_link_id = l.id
join public.projects p on p.id = l.project_id
where not exists (
  select 1 from public.workspace_members m where m.workspace_id = p.workspace_id and m.user_id = a.user_id
)
group by l.id;

-- ---------------------------------------------------------------------------------------------------------------------
-- The privacy notice says the opening is recorded: version beta-4. TERMS_VERSION in apps/web/src/lib/terms.ts says the
-- same (parity/terms.spec.ts); every engineer is asked to accept again on their next studio page (ADR 0032).
create or replace function private.terms_version()
returns text language sql stable set search_path = ''
as $$ select 'beta-4' $$;

comment on function private.terms_version() is
  'The current beta Terms version, as TERMS_VERSION in src/lib/terms.ts says (parity test). accept_terms() accepts only this one. ADR 0032, #734; beta-4 for #727. See docs/database.md.';
