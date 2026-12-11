-- The studio name clients see (#80, ADR 0004 amended). Run: npm run db:test
-- The owner sets workspaces.name (and nothing else); clients read only the name, through project_studio_name (a member
-- or a guest with a live grant) and share_link_studio_name (an active link's token, anon too). Also share_link_state
-- (#380, #608): whether a link is live or closed, which the name alone can't say (a live link of an unnamed studio reads null too).
begin;
create extension if not exists pgtap with schema extensions;
select plan(37);
-- Fixtures backdate closing dates, which the share_links_check_closing_date guard refuses (#608; tested in
-- link_closing_date.test.sql). Rolled back with the rest.
alter table public.share_links disable trigger share_links_check_closing_date;

-- Fixtures: engineers Alice and Bob (separate studios); Gina, a plain member of Alice's studio; anonymous clients Carol
-- (Alice's guest) and Dave (Bob's guest).
select public.invite_user('alice@example.test'), public.invite_user('bob@example.test'), public.invite_user('gina@example.test');
insert into auth.users (id, email, aud, role, is_anonymous) values
  ('a1111111-1111-1111-1111-111111111111', 'alice@example.test', 'authenticated', 'authenticated', false),
  ('b2222222-2222-2222-2222-222222222222', 'bob@example.test',   'authenticated', 'authenticated', false),
  ('97777777-7777-7777-7777-777777777777', 'gina@example.test',  'authenticated', 'authenticated', false),
  ('c3333333-3333-3333-3333-333333333333', null,                 'authenticated', 'authenticated', true),
  ('d4444444-4444-4444-4444-444444444444', null,                 'authenticated', 'authenticated', true);

create temp table fx (k text primary key, v uuid);
grant select on fx to authenticated;
insert into fx select 'alice_ws', workspace_id from public.workspace_members where user_id = 'a1111111-1111-1111-1111-111111111111';
insert into fx select 'bob_ws',   workspace_id from public.workspace_members where user_id = 'b2222222-2222-2222-2222-222222222222';
insert into public.workspace_members (workspace_id, user_id, role)
  select v, '97777777-7777-7777-7777-777777777777', 'member' from fx where k = 'alice_ws';

insert into public.projects (id, workspace_id, created_by, title) values
  ('5a000000-0000-0000-0000-00000000000a', (select v from fx where k = 'alice_ws'), 'a1111111-1111-1111-1111-111111111111', 'Night drive'),
  ('5c000000-0000-0000-0000-00000000000c', (select v from fx where k = 'alice_ws'), 'a1111111-1111-1111-1111-111111111111', 'Unshared'),
  ('5b000000-0000-0000-0000-00000000000b', (select v from fx where k = 'bob_ws'),   'b2222222-2222-2222-2222-222222222222', 'Bob project');
insert into public.share_links (project_id, token, created_by) values
  ('5a000000-0000-0000-0000-00000000000a', 'tok-alice-aaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 'a1111111-1111-1111-1111-111111111111'),
  ('5b000000-0000-0000-0000-00000000000b', 'tok-bob-bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', 'b2222222-2222-2222-2222-222222222222');
insert into public.share_links (project_id, token, created_by, expires_at) values
  ('5c000000-0000-0000-0000-00000000000c', 'tok-expired-eeeeeeeeeeeeeeeeeeeeeeeeeee', 'a1111111-1111-1111-1111-111111111111', now() - interval '1 day');

create function pg_temp.login_as(uid uuid) returns void language sql as $$
  select set_config('role', 'authenticated', true),
         set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
$$;
create function pg_temp.as_anon() returns void language sql as $$
  select set_config('role', 'anon', true), set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
$$;
create function pg_temp.alice_studio() returns text language sql security definer as $$
  select name from public.workspaces where id = (select v from fx where k = 'alice_ws');
$$;

-- ---------- A new studio has no name ----------
select is(pg_temp.alice_studio(), null, 'a new studio starts unnamed (no name made from the email)');

-- ---------- Only the owner names the studio ----------
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select lives_ok($$ update public.workspaces set name = 'Northside Studio' $$, 'the owner can name their studio');
select is(pg_temp.alice_studio(), 'Northside Studio', '…and the name is stored');
select throws_ok($$ update public.workspaces set created_at = now() $$, '42501', null,
  'the owner cannot change any other column of the studio');
select throws_ok($$ update public.workspaces set name = '   ' $$, '23514', null, 'a blank name is refused');
select throws_ok($$ update public.workspaces set name = ' Northside' $$, '23514', null, 'an untrimmed name is refused');
select throws_ok($$ update public.workspaces set name = U&'\00A0Northside' $$, '23514', null,
  'a name starting with a no-break space is refused (JavaScript trim() whitespace)');
select throws_ok($$ update public.workspaces set name = U&'Northside\FEFF' $$, '23514', null,
  'a name ending with a byte-order mark is refused');
select throws_ok($$ update public.workspaces set name = repeat('x', 101) $$, '23514', null, 'a name over 100 characters is refused');
select lives_ok($$ update public.workspaces set name = repeat('x', 100) $$, 'a 100-character name is fine');

select pg_temp.login_as('97777777-7777-7777-7777-777777777777');
update public.workspaces set name = 'Gina''s room';
select pg_temp.login_as('b2222222-2222-2222-2222-222222222222');
update public.workspaces set name = 'Hijacked' where id = (select v from fx where k = 'alice_ws');
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
update public.workspaces set name = 'Hijacked';
reset role;
select is(pg_temp.alice_studio(), repeat('x', 100),
  'a plain member, another studio and a client cannot rename the studio');

select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select lives_ok($$ update public.workspaces set name = null $$, 'the owner can clear the name');
select is(pg_temp.alice_studio(), null, '…and the studio is unnamed again');
update public.workspaces set name = 'Northside Studio';

-- ---------- By project: members and live guests ----------
select is(public.project_studio_name('5a000000-0000-0000-0000-00000000000a'), 'Northside Studio', 'the owner reads their project''s studio name');
select pg_temp.login_as('97777777-7777-7777-7777-777777777777');
select is(public.project_studio_name('5a000000-0000-0000-0000-00000000000a'), 'Northside Studio', 'a member reads it too');
select pg_temp.login_as('b2222222-2222-2222-2222-222222222222');
select is(public.project_studio_name('5a000000-0000-0000-0000-00000000000a'), null, 'another studio reads nothing');

select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select is(public.project_studio_name('5a000000-0000-0000-0000-00000000000a'), null, 'a client reads nothing before redeeming');
select public.redeem_share_link('tok-alice-aaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
select is(public.project_studio_name('5a000000-0000-0000-0000-00000000000a'), 'Northside Studio', 'a guest with a live grant reads the name');
select is(public.project_studio_name('5c000000-0000-0000-0000-00000000000c'), null,
  '…but not through another project of the same studio');
select is((select count(*)::int from public.workspaces), 0, 'a guest still cannot read the workspaces table');

select pg_temp.login_as('d4444444-4444-4444-4444-444444444444');
select public.redeem_share_link('tok-bob-bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb');
select is(public.project_studio_name('5a000000-0000-0000-0000-00000000000a'), null, 'another project''s guest reads nothing');

select pg_temp.as_anon();
select throws_ok($$ select public.project_studio_name('5a000000-0000-0000-0000-00000000000a') $$, '42501', null,
  'anon cannot call project_studio_name');

-- ---------- By link token: active links only, anon too ----------
select is(public.share_link_studio_name('tok-alice-aaaaaaaaaaaaaaaaaaaaaaaaaaaaa'), 'Northside Studio',
  'anon reads the studio name behind an active link');
select is(public.share_link_studio_name('tok-nothing-nnnnnnnnnnnnnnnnnnnnnnnnnnn'), null, 'an unknown token reads nothing');
select is(public.share_link_studio_name('tok-expired-eeeeeeeeeeeeeeeeeeeeeeeeeee'), null, 'an expired link reads nothing');
select is(public.share_link_studio_name('tok-bob-bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'), null, 'an unnamed studio''s link reads nothing');
select pg_temp.login_as('d4444444-4444-4444-4444-444444444444');
select is(public.share_link_studio_name('tok-alice-aaaaaaaaaaaaaaaaaaaaaaaaaaaaa'), 'Northside Studio',
  'a signed-in visitor reads it too (the landing page before redeeming)');

-- ---------- The link's state (#380, #608): anon too, no other detail ----------
select pg_temp.as_anon();
select is((select state from public.share_link_state('tok-alice-aaaaaaaaaaaaaaaaaaaaaaaaaaaaa')), 'live', 'anon: an active link is live');
select is((select state from public.share_link_state('tok-bob-bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb')), 'live',
  'an unnamed studio''s active link is live (the case the studio name can''t tell apart)');
select is((select count(*)::int from public.share_link_state('tok-nothing-nnnnnnnnnnnnnnnnnnnnnnnnnnn')), 0, 'an unknown token has no state');
select is((select state from public.share_link_state('tok-expired-eeeeeeeeeeeeeeeeeeeeeeeeeee')), 'closed', 'an expired link is closed');
select pg_temp.login_as('d4444444-4444-4444-4444-444444444444');
select is((select state from public.share_link_state('tok-alice-aaaaaaaaaaaaaaaaaaaaaaaaaaaaa')), 'live', 'a signed-in visitor can ask too');

-- ---------- Revoking cuts the name off too ----------
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
update public.share_links set revoked_at = now() where project_id = '5a000000-0000-0000-0000-00000000000a';
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select is(public.project_studio_name('5a000000-0000-0000-0000-00000000000a'), null, 'a revoked guest reads nothing');
select pg_temp.as_anon();
select is(public.share_link_studio_name('tok-alice-aaaaaaaaaaaaaaaaaaaaaaaaaaaaa'), null, 'a revoked link reads nothing');
select is((select count(*)::int from public.share_link_state('tok-alice-aaaaaaaaaaaaaaaaaaaaaaaaaaaaa')), 0, 'a revoked link has no state (like an unknown one)');
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select is(public.project_studio_name('5a000000-0000-0000-0000-00000000000a'), 'Northside Studio',
  'the studio still reads its own name after revoking');

-- ---------- Grants ----------
reset role;
select ok(has_column_privilege('authenticated', 'public.workspaces', 'name', 'update')
  and not has_table_privilege('authenticated', 'public.workspaces', 'update'),
  'authenticated may update workspaces.name and no other column');

select * from finish();
rollback;
