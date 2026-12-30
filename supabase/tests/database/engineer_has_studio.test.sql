-- An engineer is someone with a studio, not anyone with an account (#1007, ADR 0034 points 2 and 23). Run: npm run db:test
begin;
create extension if not exists pgtap with schema extensions;
select plan(18);

-- Fixtures: engineer Alice with a project; Dana, a permanent account with no studio, as a client account will be (#434).
select public.invite_user('alice@example.test'), public.invite_user('dana@example.test');
insert into auth.users (id, email, aud, role, is_anonymous) values
  ('a1111111-1111-1111-1111-111111111111', 'alice@example.test', 'authenticated', 'authenticated', false),
  ('d4444444-4444-4444-4444-444444444444', 'dana@example.test',  'authenticated', 'authenticated', false);
delete from public.workspaces w using public.workspace_members m
  where m.workspace_id = w.id and m.user_id = 'd4444444-4444-4444-4444-444444444444';
insert into public.projects (id, workspace_id, created_by, title)
  select '70000000-0000-0000-0000-000000000001', workspace_id, user_id, 'Night drive'
  from public.workspace_members where user_id = 'a1111111-1111-1111-1111-111111111111';
select set_config('test.terms', private.terms_version(), true),
       set_config('test.alice_studio', (select workspace_id::text from public.workspace_members
         where user_id = 'a1111111-1111-1111-1111-111111111111'), true);

create function pg_temp.login_as(uid uuid) returns void language sql as $$
  select set_config('role', 'authenticated', true),
         set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
$$;

-- ---------- An account with no studio may do nothing only an engineer may ----------
select is((select count(*)::int from public.workspace_members where user_id = 'd4444444-4444-4444-4444-444444444444'), 0,
  'fixture: the account has no studio');
select pg_temp.login_as('d4444444-4444-4444-4444-444444444444');
select throws_ok(format('select public.accept_terms(%L)', current_setting('test.terms')), '42501', null,
  'an account with no studio cannot accept the engineers'' Terms');
select throws_ok($$ insert into public.profiles (display_name) values ('D.') $$, '42501', null,
  '…nor make a profile');
select throws_ok($$ insert into public.workspaces (name) values ('Mine') $$, '42501', null, '…nor make a studio');
select throws_ok(format($$ insert into public.workspace_members (workspace_id, user_id, role)
  values (%L, 'd4444444-4444-4444-4444-444444444444', 'owner') $$, current_setting('test.alice_studio')), '42501', null,
  '…nor join one');
select throws_ok(format($$ insert into public.projects (workspace_id, title) values (%L, 'Mine') $$,
  current_setting('test.alice_studio')), '42501', null, '…nor make a project');
select is((select count(*)::int from public.workspaces), 0, '…and sees no studio');
select is((select count(*)::int from public.workspace_members), 0, '…no members');
select is((select count(*)::int from public.projects), 0, '…and no projects');
select throws_ok($$ select public.invite_user('dana@example.test') $$, '42501', null, '…and cannot invite itself');

-- ---------- Inviting an address whose account has no studio ----------
reset role;
set local role service_role;
select lives_ok($$ select public.invite_user(' Dana@Example.test ') $$, 'inviting the account''s address works');
reset role;
select results_eq(
  $$ select m.role, w.name from public.workspace_members m join public.workspaces w on w.id = m.workspace_id
     where m.user_id = 'd4444444-4444-4444-4444-444444444444' $$,
  $$ values ('owner', null::text) $$, '…and gives it one unnamed studio, which it owns');

select pg_temp.login_as('d4444444-4444-4444-4444-444444444444');
select lives_ok(format('select public.accept_terms(%L)', current_setting('test.terms')),
  'with a studio, it is an engineer: it accepts the Terms');
select lives_ok($$ insert into public.profiles (display_name) values ('D.') $$, '…and makes a profile');
select is((select count(*)::int from public.projects), 0, '…and still sees nothing of another studio');

-- ---------- Inviting an engineer again changes nothing ----------
reset role;
select set_config('test.before', (select jsonb_agg(m order by m.user_id)::text from public.workspace_members m), true),
       set_config('test.studios', (select count(*)::text from public.workspaces), true);
select lives_ok($$ select public.invite_user('dana@example.test'), public.invite_user('alice@example.test') $$,
  'inviting an engineer again works');
select is((select jsonb_agg(m order by m.user_id)::text from public.workspace_members m), current_setting('test.before'),
  '…and leaves their studio as it was');
select is((select count(*)::text from public.workspaces), current_setting('test.studios'), '…with no studio added');

select * from finish();
rollback;
