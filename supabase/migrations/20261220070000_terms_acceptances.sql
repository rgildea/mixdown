-- Engineers accept the beta Terms at first sign-in (ADR 0032, #734).
--
-- One row per Terms version an engineer accepted, with the time. Nobody writes the table directly: accept_terms() is
-- the only way in, so the user and the time always come from the database (no row for someone else, no earlier time)
-- and only the current version can be accepted. private.terms_version() is the current version; TERMS_VERSION in
-- apps/web/src/lib/terms.ts must say the same (parity/terms.spec.ts). Bumping the Terms replaces that function in a new
-- migration, and everyone is asked again on their next studio page.

create table public.terms_acceptances (
  user_id uuid not null references auth.users (id) on delete cascade,
  version text not null,
  accepted_at timestamptz not null default now(),
  primary key (user_id, version)
);

comment on table public.terms_acceptances is
  'Which beta Terms versions each engineer accepted, and when (ADR 0032, #734). Written only by accept_terms().';

alter table public.terms_acceptances enable row level security;
revoke all on public.terms_acceptances from anon, authenticated;
grant select on public.terms_acceptances to authenticated;
grant select, insert, delete on public.terms_acceptances to service_role;

create policy "users read their own terms acceptances"
  on public.terms_acceptances for select to authenticated
  using (user_id = (select auth.uid()));

-- ---------------------------------------------------------------------------------------------------------------------
-- The current Terms version. Replaced by the migration that bumps the Terms, so stable, not immutable: its value changes
-- between migrations.
create function private.terms_version()
returns text language sql stable set search_path = ''
as $$ select 'beta-2' $$;

revoke all on function private.terms_version() from public;

comment on function private.terms_version() is
  'The current beta Terms version, as TERMS_VERSION in src/lib/terms.ts says (parity test). accept_terms() accepts only this one. ADR 0032, #734. See docs/database.md.';

-- ---------------------------------------------------------------------------------------------------------------------
-- An engineer accepts the version they were shown. A version that isn't the current one (a page left open across a
-- bump, or a made-up one) is refused with MX409, so nobody records a version they didn't read. Accepting the same
-- version again keeps the first time.
create function public.accept_terms(p_version text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.is_engineer() then
    raise exception 'Only an engineer accepts the Terms' using errcode = '42501';
  end if;
  if p_version is distinct from private.terms_version() then
    raise exception 'The Terms changed: read the current version' using errcode = 'MX409';
  end if;
  insert into public.terms_acceptances (user_id, version)
  values ((select auth.uid()), p_version)
  on conflict (user_id, version) do nothing;
end;
$$;

revoke all on function public.accept_terms(text) from public, anon;
grant execute on function public.accept_terms(text) to authenticated;

comment on function public.accept_terms(text) is
  'An engineer (not an anonymous client) accepts the current beta Terms version: refuses any other version (MX409), records the caller and now(), keeps the first time. ADR 0032, #734. See docs/database.md.';
