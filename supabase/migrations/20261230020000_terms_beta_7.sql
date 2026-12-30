-- The privacy notice names Turnstile, the captcha on Listen and sign-in (ADR 0035, #23): version beta-7. TERMS_VERSION in
-- apps/web/src/lib/terms.ts says the same (parity/terms.spec.ts); every engineer is asked to accept again on their next
-- studio page (ADR 0032).
create or replace function private.terms_version()
returns text language sql stable set search_path = ''
as $$ select 'beta-7' $$;

comment on function private.terms_version() is
  'The current beta Terms version, as TERMS_VERSION in src/lib/terms.ts says (parity test). accept_terms() accepts only this one. ADR 0032, #734; beta-7 for #23. See docs/database.md.';
