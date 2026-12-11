-- Rename a track (#137, ADR 0016). Run: npm run db:test
-- Studio members rename; a project guest (share-link grantee), another studio and anon can't; only the title and
-- current_version_id are updatable; the title keeps its 1-200 check.
begin;
create extension if not exists pgtap with schema extensions;
select plan(10);

-- Alice (engineer, owns the track), Bob (engineer, another studio), Carol (anonymous guest with a grant).
select public.invite_user('alice@example.test'), public.invite_user('bob@example.test');
insert into auth.users (id, email, aud, role, is_anonymous) values
  ('a1111111-1111-1111-1111-111111111111', 'alice@example.test', 'authenticated', 'authenticated', false),
  ('b2222222-2222-2222-2222-222222222222', 'bob@example.test',   'authenticated', 'authenticated', false),
  ('c3333333-3333-3333-3333-333333333333', null,                 'authenticated', 'authenticated', true);
insert into public.projects (id, workspace_id, created_by, title)
  select '5a000000-0000-0000-0000-00000000000a', workspace_id, user_id, 'Alice Project'
  from public.workspace_members where user_id = 'a1111111-1111-1111-1111-111111111111';
insert into public.tracks (id, workspace_id, created_by, title, project_id)
  select '5a000000-0000-0000-0000-0000000000a1', workspace_id, created_by, 'Night drive', id
  from public.projects where id = '5a000000-0000-0000-0000-00000000000a';
insert into public.share_links (project_id, token, created_by) values
  ('5a000000-0000-0000-0000-00000000000a', 'tok-rename-xxxxxxxxxxxxxxxxxxxxxxxxxxxx', 'a1111111-1111-1111-1111-111111111111');

create function pg_temp.login_as(uid uuid) returns void language sql as $$
  select set_config('role', 'authenticated', true),
         set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
$$;
-- The title read past RLS (as the test runner): a 0-row update alone proves nothing.
create function pg_temp.title_of(track uuid) returns text language sql security definer as $$
  select title from public.tracks where id = track;
$$;

-- ---------- A member renames ----------
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select lives_ok($$ update public.tracks set title = 'Night drive (alt)' where id = '5a000000-0000-0000-0000-0000000000a1' $$,
  'a member renames a track');
select is(pg_temp.title_of('5a000000-0000-0000-0000-0000000000a1'), 'Night drive (alt)', 'the new title is saved');
select throws_ok($$ update public.tracks set title = '   ' where id = '5a000000-0000-0000-0000-0000000000a1' $$,
  '23514', null, 'an empty title is refused');
select throws_ok($$ update public.tracks set title = repeat('x', 201) where id = '5a000000-0000-0000-0000-0000000000a1' $$,
  '23514', null, 'a title over 200 characters is refused');
select throws_ok($$ update public.tracks set created_by = 'b2222222-2222-2222-2222-222222222222'
                    where id = '5a000000-0000-0000-0000-0000000000a1' $$,
  '42501', null, 'members still cannot update other columns');

-- ---------- Nobody else can ----------
select pg_temp.login_as('b2222222-2222-2222-2222-222222222222');
update public.tracks set title = 'Bob was here' where id = '5a000000-0000-0000-0000-0000000000a1';
select is(pg_temp.title_of('5a000000-0000-0000-0000-0000000000a1'), 'Night drive (alt)',
  'a member of another studio cannot rename it');

select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select is((public.redeem_share_link('tok-rename-xxxxxxxxxxxxxxxxxxxxxxxxxxxx') ->> 'project_id')::uuid, '5a000000-0000-0000-0000-00000000000a'::uuid,
  'the guest redeems the project link');
select is((select title from public.tracks where id = '5a000000-0000-0000-0000-0000000000a1'), 'Night drive (alt)',
  'the guest can read the track title');
update public.tracks set title = 'Guest was here' where id = '5a000000-0000-0000-0000-0000000000a1';
select is(pg_temp.title_of('5a000000-0000-0000-0000-0000000000a1'), 'Night drive (alt)', 'a project guest cannot rename it');

reset role;
set local role anon;
select throws_ok($$ update public.tracks set title = 'Anon was here' where id = '5a000000-0000-0000-0000-0000000000a1' $$,
  '42501', null, 'anon has no update privilege on tracks');

select * from finish();
rollback;
