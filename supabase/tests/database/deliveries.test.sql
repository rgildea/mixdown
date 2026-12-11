-- Release files (#103, ADR 0025). Run: npm run db:test
-- A member releases one version per track (Free download or Require payment, chosen), with the delivered and approved
-- files' names and hashes copied; only members read deliveries and nobody writes them directly; releasing again
-- replaces, withdraw ends; while a delivery is active its versions, tracks and project can't be deleted, even through
-- the raw API; after withdraw they can, and the record keeps its copies. A delivery render stands for another version of
-- its own track and gives "current" back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(42);
\ir helpers/app_reserves_storage.psql

-- Alice (engineer, owns the project), Bob (engineer, another studio), Carol (anonymous guest with the project's link).
select public.invite_user('alice@example.test'), public.invite_user('bob@example.test');
insert into auth.users (id, email, aud, role, is_anonymous) values
  ('a1111111-1111-1111-1111-111111111111', 'alice@example.test', 'authenticated', 'authenticated', false),
  ('b2222222-2222-2222-2222-222222222222', 'bob@example.test',   'authenticated', 'authenticated', false),
  ('c3333333-3333-3333-3333-333333333333', null,                 'authenticated', 'authenticated', true);
insert into public.projects (id, workspace_id, created_by, title)
  select '5d000000-0000-0000-0000-00000000000a', workspace_id, user_id, 'Album'
  from public.workspace_members where user_id = 'a1111111-1111-1111-1111-111111111111';
-- Track A (v1 approved by Carol, v2 a render) and track B (v1, v2).
insert into public.tracks (id, workspace_id, created_by, title, project_id)
  select v.id::uuid, p.workspace_id, p.created_by, v.t, p.id
  from public.projects p, (values ('5d000000-0000-0000-0000-0000000000a1', 'A'), ('5d000000-0000-0000-0000-0000000000a2', 'B')) v(id, t)
  where p.id = '5d000000-0000-0000-0000-00000000000a';
insert into public.share_links (project_id, token, created_by) values
  ('5d000000-0000-0000-0000-00000000000a', 'tok-deliver-xxxxxxxxxxxxxxxxxxxxxxxxxx', 'a1111111-1111-1111-1111-111111111111');

create function pg_temp.login_as(uid uuid) returns void language sql as $$
  select set_config('role', 'authenticated', true),
         set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
$$;
create function pg_temp.add_version(id uuid, track uuid, n int, file text) returns void language sql as $$
  insert into public.versions (id, track_id, version_number, object_key, original_filename, name, mime_type, size_bytes, sha256)
  values (id, track, n, 'k/' || track || '/v' || n || '-' || gen_random_uuid() || '.wav', file, file, 'audio/wav', 10 * n,
          repeat(n::text, 64));
$$;
-- Past RLS (as the test runner): a refused call alone proves nothing, so check the rows.
create function pg_temp.exists_row(tbl text, rid uuid) returns boolean language plpgsql security definer as $$
declare found boolean;
begin
  execute format('select exists (select 1 from public.%I where id = $1)', tbl) into found using rid;
  return found;
end;
$$;
create function pg_temp.active_id() returns uuid language sql security definer as $$
  select id from public.deliveries
  where project_id = '5d000000-0000-0000-0000-00000000000a' and withdrawn_at is null and replaced_by is null;
$$;
create function pg_temp.active_count() returns int language sql security definer as $$
  select count(*)::int from public.deliveries
  where project_id = '5d000000-0000-0000-0000-00000000000a' and withdrawn_at is null and replaced_by is null;
$$;
create function pg_temp.current_of(track uuid) returns uuid language sql security definer as $$
  select current_version_id from public.tracks where id = track;
$$;

select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select pg_temp.add_version('7d000000-0000-0000-0000-0000000000a1', '5d000000-0000-0000-0000-0000000000a1', 1, 'a_mix1.wav');
select pg_temp.add_version('7d000000-0000-0000-0000-0000000000a2', '5d000000-0000-0000-0000-0000000000a1', 2, 'a_master.wav');
select pg_temp.add_version('7d000000-0000-0000-0000-0000000000b1', '5d000000-0000-0000-0000-0000000000a2', 1, 'b_mix1.wav');
select pg_temp.add_version('7d000000-0000-0000-0000-0000000000b2', '5d000000-0000-0000-0000-0000000000a2', 2, 'b_mix2.wav');
reset role;
insert into public.review_submissions (id, project_id, actor_id, display_name) values
  ('7c000000-0000-0000-0000-00000000000d', '5d000000-0000-0000-0000-00000000000a', 'c3333333-3333-3333-3333-333333333333', 'Carol');
insert into public.review_actions (submission_id, track_id, version_id, action, actor_id, display_name) values
  ('7c000000-0000-0000-0000-00000000000d', '5d000000-0000-0000-0000-0000000000a1', '7d000000-0000-0000-0000-0000000000a1',
   'approve', 'c3333333-3333-3333-3333-333333333333', 'Carol');

-- ---------- Delivery renders ----------
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select is((public.redeem_share_link('tok-deliver-xxxxxxxxxxxxxxxxxxxxxxxxxx') ->> 'project_id')::uuid, '5d000000-0000-0000-0000-00000000000a'::uuid,
  'the guest redeems the project link');
select throws_ok($$ select public.mark_delivery_render('7d000000-0000-0000-0000-0000000000a2', '7d000000-0000-0000-0000-0000000000a1') $$,
  '42501', null, 'a guest cannot mark a delivery render');
select pg_temp.login_as('b2222222-2222-2222-2222-222222222222');
select throws_ok($$ select public.mark_delivery_render('7d000000-0000-0000-0000-0000000000a2', '7d000000-0000-0000-0000-0000000000a1') $$,
  '42501', null, 'another studio cannot mark a delivery render');

select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select throws_ok($$ update public.versions set delivers_for_version_id = '7d000000-0000-0000-0000-0000000000a1'
                    where id = '7d000000-0000-0000-0000-0000000000a2' $$,
  '42501', null, 'a member cannot set delivers_for_version_id directly (no column grant)');
select throws_ok($$ select public.mark_delivery_render('7d000000-0000-0000-0000-0000000000a2', '7d000000-0000-0000-0000-0000000000b1') $$,
  '22023', null, 'a render cannot stand for another track''s version');
select throws_ok($$ select public.mark_delivery_render('7d000000-0000-0000-0000-0000000000a2', '7d000000-0000-0000-0000-0000000000a2') $$,
  '22023', null, 'a render cannot stand for itself');
select is(pg_temp.current_of('5d000000-0000-0000-0000-0000000000a1'), '7d000000-0000-0000-0000-0000000000a2'::uuid,
  'the newest upload (v2) is current before it is marked');
select lives_ok($$ select public.mark_delivery_render('7d000000-0000-0000-0000-0000000000a2', '7d000000-0000-0000-0000-0000000000a1') $$,
  'a member marks v2 as the delivery render of approved v1');
select is((select delivers_for_version_id from public.versions where id = '7d000000-0000-0000-0000-0000000000a2'),
  '7d000000-0000-0000-0000-0000000000a1'::uuid, '…which is stored on v2');
select is(pg_temp.current_of('5d000000-0000-0000-0000-0000000000a1'), '7d000000-0000-0000-0000-0000000000a1'::uuid,
  '…and v1, the approved version, is current again: a render is not what clients review');

-- ---------- Who may release, and what ----------
select throws_ok($$ select public.release_delivery('5d000000-0000-0000-0000-00000000000a', null,
  '[{"track_id":"5d000000-0000-0000-0000-0000000000a1","version_id":"7d000000-0000-0000-0000-0000000000a2"},
    {"track_id":"5d000000-0000-0000-0000-0000000000a2","version_id":"7d000000-0000-0000-0000-0000000000b2"}]') $$,
  '22023', null, 'release refuses without a payment choice: there is no default');
select throws_ok($$ select public.release_delivery('5d000000-0000-0000-0000-00000000000a', 'free',
  '[{"track_id":"5d000000-0000-0000-0000-0000000000a1","version_id":"7d000000-0000-0000-0000-0000000000a2"}]') $$,
  '22023', null, 'release refuses a list that leaves out a track with a mix');
select throws_ok($$ select public.release_delivery('5d000000-0000-0000-0000-00000000000a', 'free',
  '[{"track_id":"5d000000-0000-0000-0000-0000000000a1","version_id":"7d000000-0000-0000-0000-0000000000b1"},
    {"track_id":"5d000000-0000-0000-0000-0000000000a2","version_id":"7d000000-0000-0000-0000-0000000000b2"}]') $$,
  '22023', null, 'release refuses a version that is not the track''s own');
select throws_ok($$ insert into public.deliveries (project_id, payment, released_by)
                    values ('5d000000-0000-0000-0000-00000000000a', 'free', 'a1111111-1111-1111-1111-111111111111') $$,
  '42501', null, 'a member cannot write deliveries directly');

select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select throws_ok($$ select public.release_delivery('5d000000-0000-0000-0000-00000000000a', 'free',
  '[{"track_id":"5d000000-0000-0000-0000-0000000000a1","version_id":"7d000000-0000-0000-0000-0000000000a2"},
    {"track_id":"5d000000-0000-0000-0000-0000000000a2","version_id":"7d000000-0000-0000-0000-0000000000b2"}]') $$,
  '42501', null, 'a guest cannot release');
select pg_temp.login_as('b2222222-2222-2222-2222-222222222222');
select throws_ok($$ select public.release_delivery('5d000000-0000-0000-0000-00000000000a', 'free',
  '[{"track_id":"5d000000-0000-0000-0000-0000000000a1","version_id":"7d000000-0000-0000-0000-0000000000a2"},
    {"track_id":"5d000000-0000-0000-0000-0000000000a2","version_id":"7d000000-0000-0000-0000-0000000000b2"}]') $$,
  '42501', null, 'another studio cannot release');
select is(pg_temp.active_count(), 0, '…and nothing was released');

-- Tracks can share a position (it isn't unique); the delivery numbers its items afresh.
reset role;
update public.tracks set position = 0 where project_id = '5d000000-0000-0000-0000-00000000000a';
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select lives_ok($$ select public.release_delivery('5d000000-0000-0000-0000-00000000000a', 'free',
  '[{"track_id":"5d000000-0000-0000-0000-0000000000a1","version_id":"7d000000-0000-0000-0000-0000000000a2"},
    {"track_id":"5d000000-0000-0000-0000-0000000000a2","version_id":"7d000000-0000-0000-0000-0000000000b1"}]') $$,
  'a member releases the render of A and v1 of B, free');
select is((select array_agg(position order by position) from public.delivery_items), array[1, 2],
  '…its items numbered 1 and 2 although both tracks sit at the same position');
select results_eq(
  $$ select track_title, version_number, file_name, sha256, approved_version_number, approved_file_name, approved_sha256
     from public.delivery_items order by position $$,
  $$ values ('A', 2, 'a_master.wav', repeat('2', 64), 1, 'a_mix1.wav', repeat('1', 64)),
            ('B', 1, 'b_mix1.wav', repeat('1', 64), null::int, null::text, null::text) $$,
  'the items copy the delivered file and the approved one it stands for (none for the unapproved track), by hash');
select is((select released_by from public.deliveries), 'a1111111-1111-1111-1111-111111111111'::uuid,
  'the release is stamped with who released it');

select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select is((select count(*)::int from public.deliveries) + (select count(*)::int from public.delivery_items), 0,
  'a guest reads no deliveries or items here (the client''s view is #359)');
select pg_temp.login_as('b2222222-2222-2222-2222-222222222222');
select is((select count(*)::int from public.deliveries), 0, 'another studio reads no deliveries');

-- ---------- Deletes while active (raw API as the member) ----------
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select throws_ok($$ select public.delete_version('7d000000-0000-0000-0000-0000000000a2') $$, 'MX423', null,
  'a delivered version cannot be deleted through delete_version while the delivery is active');
select throws_ok($$ delete from public.versions where id = '7d000000-0000-0000-0000-0000000000a2' $$, 'MX423', null,
  '…nor directly');
select throws_ok($$ delete from public.tracks where id = '5d000000-0000-0000-0000-0000000000a2' $$, 'MX423', null,
  'a delivered track cannot be deleted');
select throws_ok($$ delete from public.projects where id = '5d000000-0000-0000-0000-00000000000a' $$, 'MX423', null,
  'the project cannot be deleted while its delivery is active');
select ok(pg_temp.exists_row('projects', '5d000000-0000-0000-0000-00000000000a') and pg_temp.exists_row('versions', '7d000000-0000-0000-0000-0000000000a2'),
  '…and both are still there');
select lives_ok($$ select public.delete_version('7d000000-0000-0000-0000-0000000000b2') $$,
  'a version the delivery does not list can still be deleted');

-- ---------- Release again, withdraw ----------
select lives_ok($$ select public.release_delivery('5d000000-0000-0000-0000-00000000000a', 'required',
  '[{"track_id":"5d000000-0000-0000-0000-0000000000a1","version_id":"7d000000-0000-0000-0000-0000000000a2"},
    {"track_id":"5d000000-0000-0000-0000-0000000000a2","version_id":"7d000000-0000-0000-0000-0000000000b1"}]') $$,
  'releasing again (Require payment) works');
select is(pg_temp.active_count(), 1, '…leaving one active delivery');
select is((select count(*)::int from public.deliveries where replaced_by is not null), 1, '…the first marked replaced by it');
-- The target id is read past RLS and kept (a guest or another studio can't see it, but could have it from elsewhere),
-- so each attempt below hits the same delivery whatever the other did.
select set_config('test.target', pg_temp.active_id()::text, true);
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select throws_ok(format('select public.withdraw_delivery(%L)', current_setting('test.target')), '42501', null,
  'a guest cannot withdraw the active delivery, even knowing its id');
select pg_temp.login_as('b2222222-2222-2222-2222-222222222222');
select throws_ok(format('select public.withdraw_delivery(%L)', current_setting('test.target')), '42501', null,
  'another studio cannot withdraw it either');
select is(pg_temp.active_count(), 1, '…and it is still active');
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select throws_ok($$ select public.withdraw_delivery((select id from public.deliveries where replaced_by is not null)) $$,
  '22023', null, 'a replaced delivery cannot be withdrawn');
select lives_ok($$ select public.withdraw_delivery((select id from public.deliveries where replaced_by is null)) $$,
  'a member withdraws the active delivery');
select is(pg_temp.active_count(), 0, '…and none is active');

-- ---------- After withdraw ----------
select lives_ok($$ select public.delete_version('7d000000-0000-0000-0000-0000000000a2') $$,
  'after withdraw the delivered version can be deleted');
select results_eq(
  $$ select count(*)::int, count(version_id)::int from public.delivery_items
     where file_name = 'a_master.wav' and sha256 = repeat('2', 64) $$,
  $$ values (2, 0) $$,
  '…and both deliveries keep its name and hash, with the reference gone');
select lives_ok($$ delete from public.projects where id = '5d000000-0000-0000-0000-00000000000a' $$,
  'after withdraw the project can be deleted');
select is((select count(*)::int from public.deliveries) + (select count(*)::int from public.delivery_items), 0,
  '…and its deliveries go with it');

select * from finish();
rollback;
