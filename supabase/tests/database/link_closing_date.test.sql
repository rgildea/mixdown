-- A review link's closing date (#608, ADR 0028 points 1 to 7). Run: npm run db:test
-- Members set, change and clear share_links.expires_at on a link that isn't revoked; a new date must be in the future
-- (only when set or changed, so revoking or editing a link whose date has passed works); share_link_state says live or
-- closed; my_link_state gives a client their own closed link's token; review_link_settings returns the date.
begin;
create extension if not exists pgtap with schema extensions;
select plan(24);

-- Fixtures: engineers Alice and Bob (separate studios), anonymous clients Carol and Dan.
select public.invite_user('alice@example.test'), public.invite_user('bob@example.test');
insert into auth.users (id, email, aud, role, is_anonymous) values
  ('a1111111-1111-1111-1111-111111111111', 'alice@example.test', 'authenticated', 'authenticated', false),
  ('b2222222-2222-2222-2222-222222222222', 'bob@example.test',   'authenticated', 'authenticated', false),
  ('c3333333-3333-3333-3333-333333333333', null,                 'authenticated', 'authenticated', true),
  ('d4444444-4444-4444-4444-444444444444', null,                 'authenticated', 'authenticated', true);
insert into public.projects (id, workspace_id, created_by, title)
  select '60800000-0000-0000-0000-00000000000a', workspace_id, user_id, 'Closing'
  from public.workspace_members where user_id = 'a1111111-1111-1111-1111-111111111111';
insert into public.share_links (id, project_id, token, created_by) values
  ('60800000-0000-0000-0000-0000000000a1', '60800000-0000-0000-0000-00000000000a', 'tok-close-aaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 'a1111111-1111-1111-1111-111111111111');

create function pg_temp.login_as(uid uuid) returns void language sql as $$
  select set_config('role', 'authenticated', true),
         set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
$$;
create function pg_temp.as_anon() returns void language sql as $$
  select set_config('role', 'anon', true), set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
$$;
-- The date as the link holds it, read past RLS.
create function pg_temp.expires() returns timestamptz language sql security definer as $$
  select expires_at from public.share_links where id = '60800000-0000-0000-0000-0000000000a1';
$$;
-- Backdates the link's date past the guard, as time passing would.
create function pg_temp.pass_date() returns void language sql security definer as $$
  alter table public.share_links disable trigger share_links_check_closing_date;
  update public.share_links set expires_at = now() - interval '1 minute' where id = '60800000-0000-0000-0000-0000000000a1';
  alter table public.share_links enable trigger share_links_check_closing_date;
$$;

-- Carol redeems while the link is live.
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select isnt(public.redeem_share_link('tok-close-aaaaaaaaaaaaaaaaaaaaaaaaaaaaa'), null, 'a client redeems the live link');

-- ---------- Members set, change and clear it; a new date must be in the future ----------
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select lives_ok($$ update public.share_links set expires_at = now() + interval '3 days' where id = '60800000-0000-0000-0000-0000000000a1' $$,
  'a member sets a future closing date');
select ok(pg_temp.expires() > now(), '…and it is stored');
select throws_ok($$ update public.share_links set expires_at = now() - interval '1 minute' where id = '60800000-0000-0000-0000-0000000000a1' $$,
  '22023', null, 'a past date is refused (no backdated revoke)');
select throws_ok($$ update public.share_links set expires_at = now() where id = '60800000-0000-0000-0000-0000000000a1' $$,
  '22023', null, 'now is refused too');
select lives_ok($$ update public.share_links set expires_at = null where id = '60800000-0000-0000-0000-0000000000a1' $$,
  'a member clears the date');
select is(pg_temp.expires(), null, '…and it is cleared');
select pg_temp.login_as('b2222222-2222-2222-2222-222222222222');
update public.share_links set expires_at = now() + interval '1 day' where id = '60800000-0000-0000-0000-0000000000a1';
select is(pg_temp.expires(), null, 'another studio''s member can''t set it (no row through RLS)');
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
update public.share_links set expires_at = now() + interval '1 day' where id = '60800000-0000-0000-0000-0000000000a1';
select is(pg_temp.expires(), null, 'a client can''t set it');
reset role;
select throws_ok($$ insert into public.share_links (project_id, token, created_by, expires_at) values
  ('60800000-0000-0000-0000-00000000000a', 'tok-close-past-xxxxxxxxxxxxxxxxxxxxxxx', 'a1111111-1111-1111-1111-111111111111', now() - interval '1 day') $$,
  '22023', null, 'a link can''t be created with a past date either');

-- ---------- Live, then closed ----------
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
update public.share_links set expires_at = now() + interval '3 days' where id = '60800000-0000-0000-0000-0000000000a1';
select pg_temp.as_anon();
select results_eq($$ select state from public.share_link_state('tok-close-aaaaaaaaaaaaaaaaaaaaaaaaaaaaa') $$,
  $$ values ('live') $$, 'a link with a future date is live (anon asks)');
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select ok((select expires_at from public.review_link_settings('60800000-0000-0000-0000-00000000000a')) > now(),
  'the client reads the date ("Open until")');
select is(public.my_link_state('60800000-0000-0000-0000-00000000000a'), null, 'no token for a live link (the page shows)');

reset role;
select pg_temp.pass_date();
select pg_temp.as_anon();
select results_eq($$ select state from public.share_link_state('tok-close-aaaaaaaaaaaaaaaaaaaaaaaaaaaaa') $$,
  $$ values ('closed') $$, 'once the date passes the link is closed');
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select is((select count(*)::int from public.projects where id = '60800000-0000-0000-0000-00000000000a'), 0,
  'the client already in is cut off');
select is((select count(*)::int from public.review_link_settings('60800000-0000-0000-0000-00000000000a')), 0,
  '…and reads no settings');
select is(public.my_link_state('60800000-0000-0000-0000-00000000000a'), 'tok-close-aaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
  'my_link_state gives the client their own closed link''s token');
select pg_temp.login_as('d4444444-4444-4444-4444-444444444444');
select is(public.my_link_state('60800000-0000-0000-0000-00000000000a'), null, '…and nothing to someone with no grant');

-- ---------- A closed link can still be edited, reopened and revoked ----------
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select lives_ok($$ update public.share_links set client_message = 'Thanks' where id = '60800000-0000-0000-0000-0000000000a1' $$,
  'editing a closed link''s message works (the old date isn''t re-checked)');
select lives_ok($$ update public.share_links set expires_at = now() + interval '1 day' where id = '60800000-0000-0000-0000-0000000000a1' $$,
  'moving the date reopens it');
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select is((select count(*)::int from public.projects where id = '60800000-0000-0000-0000-00000000000a'), 1,
  '…and the client is back in');
reset role;
select pg_temp.pass_date();
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select lives_ok($$ update public.share_links set revoked_at = now() where id = '60800000-0000-0000-0000-0000000000a1' $$,
  'revoking a link whose date has passed works');
update public.share_links set expires_at = now() + interval '1 day' where id = '60800000-0000-0000-0000-0000000000a1';
select ok(pg_temp.expires() < now(), 'a revoked link''s date can''t be set (revoke stays final)');
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select is(public.my_link_state('60800000-0000-0000-0000-00000000000a'), null, 'my_link_state gives nothing for a revoked link');

select * from finish();
rollback;
