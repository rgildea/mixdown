-- The beta Terms list Sentry among the processors (error reports, ADR 0031, #735): version beta-3. TERMS_VERSION in
-- apps/web/src/lib/terms.ts says the same (parity/terms.spec.ts); every engineer is asked to accept again on their
-- next studio page (ADR 0032).

create or replace function private.terms_version()
returns text language sql stable set search_path = ''
as $$ select 'beta-3' $$;

comment on function private.terms_version() is
  'The current beta Terms version, as TERMS_VERSION in src/lib/terms.ts says (parity test). accept_terms() accepts only this one. ADR 0032, #734; beta-3 for #735. See docs/database.md.';
