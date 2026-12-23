-- When a client opened a review link (ADR 0033 points 1 to 6, #727). Run: npm run db:test
-- A client marks only their own live link and reads nothing; a member records nothing and reads only their own
-- studio's links; a revoked, closed or locked link records nothing.
begin;
create extension if not exists pgtap with schema extensions;
select plan(21);

-- Fixtures: engineers Alice and Bob (separate studios), anonymous clients Carol and Dan. Alice has two projects.
select public.invite_user('alice@example.test'), public.invite_user('bob@example.test');
insert into auth.users (id, email, aud, role, is_anonymous) values
  ('a1111111-1111-1111-1111-111111111111', 'alice@example.test', 'authenticated', 'authenticated', false),
  ('b2222222-2222-2222-2222-222222222222', 'bob@example.test',   'authenticated', 'authenticated', false),
  ('c3333333-3333-3333-3333-333333333333', null,                 'authenticated', 'authenticated', true),
  ('d4444444-4444-4444-4444-444444444444', null,                 'authenticated', 'authenticated', true);
insert into public.projects (id, workspace_id, created_by, title)
  select p.id::uuid, m.workspace_id, m.user_id, p.title
  from public.workspace_members m,
       (values ('72700000-0000-0000-0000-00000000000a', 'Shared'), ('72700000-0000-0000-0000-00000000000b', 'Other')) as p (id, title)
  where m.user_id = 'a1111111-1111-1111-1111-111111111111';
insert into public.share_links (id, project_id, token, created_by) values
  ('72700000-0000-0000-0000-0000000000a1', '72700000-0000-0000-0000-00000000000a', 'tok-open-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 'a1111111-1111-1111-1111-111111111111'),
  ('72700000-0000-0000-0000-0000000000b1', '72700000-0000-0000-0000-00000000000b', 'tok-open-bbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', 'a1111111-1111-1111-1111-111111111111');

create function pg_temp.login_as(uid uuid) returns void language sql as $$
  select set_config('role', 'authenticated', true),
         set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
$$;
create function pg_temp.open() returns void language sql as $$
  select public.record_link_open('72700000-0000-0000-0000-00000000000a') $$;
-- Past RLS: the opens recorded, and one backdated, since now() doesn't move inside this transaction.
create function pg_temp.opens() returns int language sql security definer as $$
  select count(*)::int from public.share_link_opens $$;
create function pg_temp.backdate() returns void language sql security definer as $$
  update public.share_link_opens set first_opened_at = '2026-01-01', last_opened_at = '2026-01-02' $$;
create function pg_temp.last_is(t timestamptz) returns boolean language sql security definer as $$
  select last_opened_at = t from public.share_link_opens
  where share_link_id = '72700000-0000-0000-0000-0000000000a1' $$;

-- ---------- Who records an opening ----------
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select pg_temp.open();
select is(pg_temp.opens(), 0, 'a stranger with no grant records nothing');
select public.redeem_share_link('tok-open-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
select is(pg_temp.opens(), 0, 'redeeming alone is not an opening: the page reports it');
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select pg_temp.open();
select is(pg_temp.opens(), 0, 'a studio member opening their own link records nothing');

-- A grant held from before joining the studio doesn't make a member a client.
reset role;
insert into public.project_access (project_id, user_id, share_link_id) values
  ('72700000-0000-0000-0000-00000000000a', 'a1111111-1111-1111-1111-111111111111', '72700000-0000-0000-0000-0000000000a1');
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select pg_temp.open();
select is(pg_temp.opens(), 0, 'a studio member who also holds a grant records nothing');

select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select pg_temp.open();
select is(pg_temp.opens(), 1, 'a client''s first visit is recorded, for their own link only');
select pg_temp.backdate();
select pg_temp.open();
select is(pg_temp.opens(), 1, 'a later visit keeps one row');
select ok(pg_temp.last_is(now()), 'a later visit moves the latest time to now');

-- ---------- Who reads it ----------
select is((select count(*)::int from public.share_link_opens), 0, 'a client reads nothing, not even their own link''s');
select pg_temp.login_as('b2222222-2222-2222-2222-222222222222');
select is((select count(*)::int from public.share_link_opens), 0, 'another studio reads nothing');
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select is((select first_opened_at from public.share_link_opens), '2026-01-01'::timestamptz,
  'the studio reads it, and a later visit kept the first time');

-- ---------- Only through the function ----------
select throws_ok($$ insert into public.share_link_opens (share_link_id) values ('72700000-0000-0000-0000-0000000000b1') $$,
  '42501', null, 'a member cannot insert an opening directly (raw API)');
select throws_ok($$ update public.share_link_opens set last_opened_at = now() $$, '42501', null, 'a member cannot change one');
select throws_ok($$ delete from public.share_link_opens $$, '42501', null, 'a member cannot delete one');
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select throws_ok($$ insert into public.share_link_opens (share_link_id) values ('72700000-0000-0000-0000-0000000000b1') $$,
  '42501', null, 'a client cannot insert an opening directly (raw API)');
reset role;
set local role anon;
select throws_ok($$ select public.record_link_open('72700000-0000-0000-0000-00000000000a') $$, '42501', null,
  'signed-out callers cannot call record_link_open');

-- ---------- A link that isn't live records nothing ----------
reset role;
select pg_temp.backdate();
update public.share_links set password_set_at = now() where id = '72700000-0000-0000-0000-0000000000a1';
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select pg_temp.open();
select ok(pg_temp.last_is('2026-01-02'), 'a client who has not typed the new password records nothing');

reset role;
update public.share_links set password_set_at = null where id = '72700000-0000-0000-0000-0000000000a1';
set local session_replication_role = replica; -- a past closing date, which the guard refuses to set
update public.share_links set expires_at = now() - interval '1 minute' where id = '72700000-0000-0000-0000-0000000000a1';
set local session_replication_role = origin;
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select pg_temp.open();
select ok(pg_temp.last_is('2026-01-02'), 'a closed link records nothing');

reset role;
update public.share_links set expires_at = null where id = '72700000-0000-0000-0000-0000000000a1';
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select pg_temp.open();
select ok(pg_temp.last_is(now()), 'reopened, it records again');

reset role;
select pg_temp.backdate();
update public.share_links set revoked_at = now() where id = '72700000-0000-0000-0000-0000000000a1';
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select pg_temp.open();
select ok(pg_temp.last_is('2026-01-02'), 'a revoked link records nothing');

-- ---------- Kept with the link ----------
reset role;
select is(pg_temp.opens(), 1, 'revoking keeps the row');
delete from public.projects where id = '72700000-0000-0000-0000-00000000000a';
select is(pg_temp.opens(), 0, 'deleting the project deletes it');

select * from finish();
rollback;
