-- The link's landing names the project (#701 C1, ADR 0004 amended). Run: npm run db:test
-- share_link_project(token) returns the title and artist behind a live link without a password, to anon too; nothing
-- for an unknown, revoked, closed or password link, alike.
begin;
create extension if not exists pgtap with schema extensions;
select plan(9);
\ir helpers/app_reserves_storage.psql

select public.invite_user('alice@example.test');
insert into auth.users (id, email, aud, role, is_anonymous) values
  ('a1111111-1111-1111-1111-111111111111', 'alice@example.test', 'authenticated', 'authenticated', false),
  ('c3333333-3333-3333-3333-333333333333', null,                 'authenticated', 'authenticated', true);
insert into public.projects (id, workspace_id, created_by, title, artist)
  select '70100000-0000-0000-0000-00000000000a', workspace_id, user_id, 'Harbour Lights', 'The Tides'
  from public.workspace_members where user_id = 'a1111111-1111-1111-1111-111111111111';
insert into public.share_links (id, project_id, token, created_by) values
  ('70100000-0000-0000-0000-0000000000a1', '70100000-0000-0000-0000-00000000000a', 'tok-c1-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 'a1111111-1111-1111-1111-111111111111');

create function pg_temp.login_as(uid uuid) returns void language sql as $$
  select set_config('role', 'authenticated', true),
         set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
$$;
create function pg_temp.as_anon() returns void language sql as $$
  select set_config('role', 'anon', true), set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
$$;
create function pg_temp.as_owner() returns void language sql as $$
  select set_config('role', 'postgres', true), set_config('request.jwt.claims', '', true);
$$;
create function pg_temp.landing() returns text language sql as $$
  select title || ' / ' || coalesce(artist, '-') from public.share_link_project('tok-c1-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa') $$;

-- A live link without a password: anon and a client's session both read the title and artist.
select pg_temp.as_anon();
select is(pg_temp.landing(), 'Harbour Lights / The Tides', 'anon reads a live link''s title and artist');
select is((select count(*)::int from public.share_link_project('tok-none-nnnnnnnnnnnnnnnnnnnnnnnnnnnnnn')), 0, 'an unknown token reads nothing');
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select is(pg_temp.landing(), 'Harbour Lights / The Tides', 'a signed-in visitor reads it too');

-- A password link says nothing about the project until it is typed; clearing it shows the title again.
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select lives_ok($$ select public.set_link_password('70100000-0000-0000-0000-0000000000a1', 'harbour-pass') $$, 'the studio sets a password');
select pg_temp.as_anon();
select is(pg_temp.landing(), null, 'a password link reads nothing');
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select public.set_link_password('70100000-0000-0000-0000-0000000000a1', null);
select pg_temp.as_anon();
select is(pg_temp.landing(), 'Harbour Lights / The Tides', 'with the password cleared it reads again');

-- A closed link (its date passed) and a revoked one read nothing.
select pg_temp.as_owner();
alter table public.share_links disable trigger share_links_check_closing_date;
update public.share_links set expires_at = now() - interval '1 minute' where id = '70100000-0000-0000-0000-0000000000a1';
select pg_temp.as_anon();
select is(pg_temp.landing(), null, 'a closed link reads nothing');
select pg_temp.as_owner();
update public.share_links set expires_at = null, revoked_at = now() where id = '70100000-0000-0000-0000-0000000000a1';
select pg_temp.as_anon();
select is(pg_temp.landing(), null, 'a revoked link reads nothing');

-- Only through the function: anon can't read projects directly.
select throws_ok($$ select title from public.projects $$, '42501', null, 'anon can''t read projects directly');

select * from finish();
rollback;
