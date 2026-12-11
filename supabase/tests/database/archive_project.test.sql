-- Archive a project (#136, ADR 0016). Run: npm run db:test
-- Studio members archive and unarchive; a project guest (share-link grantee), another studio and anon can't; the guest
-- still reads the archived project and its track (archive is engineer-side only).
begin;
create extension if not exists pgtap with schema extensions;
select plan(12);

-- Alice (engineer, owns the project), Bob (engineer, another studio), Carol (anonymous guest with the project's link).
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
  ('5a000000-0000-0000-0000-00000000000a', 'tok-archive-xxxxxxxxxxxxxxxxxxxxxxxxxxx', 'a1111111-1111-1111-1111-111111111111');

create function pg_temp.login_as(uid uuid) returns void language sql as $$
  select set_config('role', 'authenticated', true),
         set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
$$;
-- Read past RLS (as the test runner): a 0-row update alone proves nothing.
create function pg_temp.archived(pid uuid) returns boolean language sql security definer as $$
  select archived_at is not null from public.projects where id = pid;
$$;

-- ---------- A member archives and unarchives ----------
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select lives_ok($$ update public.projects set archived_at = now() where id = '5a000000-0000-0000-0000-00000000000a' $$,
  'a member archives a project');
select ok(pg_temp.archived('5a000000-0000-0000-0000-00000000000a'), 'the project is archived');
select lives_ok($$ update public.projects set archived_at = null where id = '5a000000-0000-0000-0000-00000000000a' $$,
  'a member unarchives it');
select ok(not pg_temp.archived('5a000000-0000-0000-0000-00000000000a'), 'the project is active again');
select throws_ok($$ update public.projects set created_by = 'b2222222-2222-2222-2222-222222222222'
                    where id = '5a000000-0000-0000-0000-00000000000a' $$,
  '42501', null, 'members still cannot update other columns');

-- ---------- Nobody else can ----------
select pg_temp.login_as('b2222222-2222-2222-2222-222222222222');
update public.projects set archived_at = now() where id = '5a000000-0000-0000-0000-00000000000a';
select ok(not pg_temp.archived('5a000000-0000-0000-0000-00000000000a'), 'a member of another studio cannot archive it');

select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select is((public.redeem_share_link('tok-archive-xxxxxxxxxxxxxxxxxxxxxxxxxxx') ->> 'project_id')::uuid, '5a000000-0000-0000-0000-00000000000a'::uuid,
  'the guest redeems the project link');
update public.projects set archived_at = now() where id = '5a000000-0000-0000-0000-00000000000a';
select ok(not pg_temp.archived('5a000000-0000-0000-0000-00000000000a'), 'a project guest cannot archive it');

reset role;
set local role anon;
select throws_ok($$ update public.projects set archived_at = now() where id = '5a000000-0000-0000-0000-00000000000a' $$,
  '42501', null, 'anon cannot archive it');
reset role;

-- ---------- Archive is engineer-side only: the guest keeps reading ----------
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
update public.projects set archived_at = now() where id = '5a000000-0000-0000-0000-00000000000a';
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select is((select title from public.projects where id = '5a000000-0000-0000-0000-00000000000a'), 'Alice Project',
  'the guest still reads the archived project');
select is((select count(*)::int from public.tracks where project_id = '5a000000-0000-0000-0000-00000000000a'), 1,
  '…and its track');
update public.projects set archived_at = null where id = '5a000000-0000-0000-0000-00000000000a';
select ok(pg_temp.archived('5a000000-0000-0000-0000-00000000000a'), '…but cannot unarchive it');

select * from finish();
rollback;
