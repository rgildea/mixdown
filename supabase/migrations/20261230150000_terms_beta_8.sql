-- The Terms and privacy notice cover client accounts (ADR 0034, #434): version beta-8. TERMS_VERSION in
-- apps/web/src/lib/terms.ts says the same (parity/terms.spec.ts); every engineer is asked to accept again on their next
-- studio page (ADR 0032).
create or replace function private.terms_version()
returns text language sql stable set search_path = ''
as $$ select 'beta-8' $$;

comment on function private.terms_version() is
  'The current beta Terms version, as TERMS_VERSION in src/lib/terms.ts says (parity test). accept_terms() accepts only this one. ADR 0032, #734; beta-8 for #434. See docs/database.md.';
