-- The Terms and privacy notice name what the offer of an account keeps in a browser (#1008): version beta-9. TERMS_VERSION in
-- apps/web/src/lib/terms.ts says the same (parity/terms.spec.ts); every engineer is asked to accept again on their next
-- studio page (ADR 0032).
create or replace function private.terms_version()
returns text language sql stable set search_path = ''
as $$ select 'beta-9' $$;

comment on function private.terms_version() is
  'The current beta Terms version, as TERMS_VERSION in src/lib/terms.ts says (parity test). accept_terms() accepts only this one. ADR 0032, #734; beta-9 for #1008. See docs/database.md.';
