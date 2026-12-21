-- Beta Terms acceptance (ADR 0032, #734). Run: npm run db:test
begin;
create extension if not exists pgtap with schema extensions;
select plan(16);

-- Fixtures: engineers Alice and Bob, anonymous client Carol. Bob accepted an older version long ago.
select public.invite_user('alice@example.test'), public.invite_user('bob@example.test');
insert into auth.users (id, email, aud, role, is_anonymous) values
  ('a1111111-1111-1111-1111-111111111111', 'alice@example.test', 'authenticated', 'authenticated', false),
  ('b2222222-2222-2222-2222-222222222222', 'bob@example.test',   'authenticated', 'authenticated', false),
  ('c3333333-3333-3333-3333-333333333333', null,                 'authenticated', 'authenticated', true);
insert into public.terms_acceptances (user_id, version, accepted_at)
  values ('b2222222-2222-2222-2222-222222222222', 'beta-1', '2026-11-27');

-- The current version, read once as the owner (users can't execute private functions).
select set_config('test.terms', private.terms_version(), true);

create function pg_temp.login_as(uid uuid) returns void language sql as $$
  select set_config('role', 'authenticated', true),
         set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
$$;

-- ---------- An engineer accepts the current version; the database sets who and when ----------
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select is((select count(*)::int from public.terms_acceptances), 0,
  'an engineer cannot read another engineer''s acceptances');
select lives_ok(format('select public.accept_terms(%L)', current_setting('test.terms')),
  'an engineer accepts the current Terms version');
select is((select user_id from public.terms_acceptances), 'a1111111-1111-1111-1111-111111111111'::uuid,
  'the acceptance is the caller''s');
select ok((select accepted_at = now() from public.terms_acceptances), 'the acceptance time is the database''s now()');
select lives_ok(format('select public.accept_terms(%L)', current_setting('test.terms')),
  'accepting the same version again is no error');
select is((select count(*)::int from public.terms_acceptances), 1, '…and keeps one row');

-- ---------- Only the current version, only through accept_terms ----------
select throws_ok($$ select public.accept_terms('beta-1') $$, 'MX409', null,
  'an older Terms version cannot be accepted');
select throws_ok($$ select public.accept_terms('beta-99') $$, 'MX409', null,
  'a made-up Terms version cannot be accepted');
select throws_ok($$ insert into public.terms_acceptances (user_id, version) values
  ('a1111111-1111-1111-1111-111111111111', 'beta-99') $$, '42501', null,
  'an engineer cannot insert an acceptance directly (raw API)');
select throws_ok($$ insert into public.terms_acceptances (user_id, version) values
  ('b2222222-2222-2222-2222-222222222222', 'beta-2') $$, '42501', null,
  'an engineer cannot insert an acceptance for someone else');
select throws_ok($$ update public.terms_acceptances set accepted_at = '2026-01-01' $$, '42501', null,
  'an engineer cannot backdate their acceptance');
select throws_ok($$ delete from public.terms_acceptances $$, '42501', null,
  'an engineer cannot delete an acceptance');

-- ---------- Clients and signed-out callers accept nothing ----------
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select throws_ok(format('select public.accept_terms(%L)', current_setting('test.terms')), '42501', null,
  'an anonymous review-link client cannot accept the Terms');

reset role;
select is((select accepted_at from public.terms_acceptances where user_id = 'b2222222-2222-2222-2222-222222222222'),
  '2026-11-27'::timestamptz, 'another engineer''s acceptance is untouched');
set local role anon;
select throws_ok(format('select public.accept_terms(%L)', current_setting('test.terms')), '42501', null,
  'signed-out callers cannot call accept_terms');

-- ---------- A bump takes effect in a session that already called accept_terms (no cached old version) ----------
reset role;
create or replace function private.terms_version() returns text language sql stable set search_path = '' as $$ select 'beta-next' $$;
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select lives_ok($$ select public.accept_terms('beta-next') $$,
  'after a bump, the new version is accepted in a session that accepted the old one');

select * from finish();
rollback;
