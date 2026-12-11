-- The client's files on the review link (#359, ADR 0025). Run: npm run db:test
-- A member or a live grantee sees the project's newest delivery (released, locked while Require payment is unpaid,
-- withdrawn) and nothing before release; anyone else sees nothing. A download is refused unless the delivery is the
-- active one and free, and each allowed download writes exactly one log row, which only members read and nobody writes
-- directly.
begin;
create extension if not exists pgtap with schema extensions;
select plan(46);
\ir helpers/app_reserves_storage.psql
-- A version's key, past RLS: the helper above puts each file in its own folder (#573).
create function pg_temp.key_of(file text) returns text language sql security definer as $$
  select object_key from public.versions where original_filename = file;
$$;

-- Alice (engineer, owns the project), Bob (engineer, another studio), Carol (guest with the link), Dave (anonymous,
-- no grant).
select public.invite_user('alice@example.test'), public.invite_user('bob@example.test');
insert into auth.users (id, email, aud, role, is_anonymous, raw_user_meta_data) values
  ('a1111111-1111-1111-1111-111111111111', 'alice@example.test', 'authenticated', 'authenticated', false, '{}'),
  ('b2222222-2222-2222-2222-222222222222', 'bob@example.test',   'authenticated', 'authenticated', false, '{}'),
  ('c3333333-3333-3333-3333-333333333333', null,                 'authenticated', 'authenticated', true, '{"display_name": " Carol "}'),
  ('d4444444-4444-4444-4444-444444444444', null,                 'authenticated', 'authenticated', true, '{}');
insert into public.projects (id, workspace_id, created_by, title)
  select '5e000000-0000-0000-0000-00000000000a', workspace_id, user_id, 'Album'
  from public.workspace_members where user_id = 'a1111111-1111-1111-1111-111111111111';
insert into public.tracks (id, workspace_id, created_by, title, project_id, position)
  select v.id::uuid, p.workspace_id, p.created_by, v.t, p.id, v.pos
  from public.projects p, (values ('5e000000-0000-0000-0000-0000000000a1', 'A', 1), ('5e000000-0000-0000-0000-0000000000a2', 'B', 2)) v(id, t, pos)
  where p.id = '5e000000-0000-0000-0000-00000000000a';
insert into public.share_links (id, project_id, token, created_by) values
  ('5e000000-0000-0000-0000-0000000000f1', '5e000000-0000-0000-0000-00000000000a', 'tok-client-delivery-xxxxxxxxxxxxxxxxxx',
   'a1111111-1111-1111-1111-111111111111');

create function pg_temp.login_as(uid uuid) returns void language sql as $$
  select set_config('role', 'authenticated', true),
         set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
$$;
create function pg_temp.add_version(id uuid, track uuid, n int, file text) returns void language sql as $$
  insert into public.versions (id, track_id, version_number, object_key, original_filename, name, mime_type, size_bytes, sha256)
  values (id, track, n, 'k/' || file, file, file, 'audio/wav', 10 * n, repeat(n::text, 64));
$$;
-- Past RLS (as the test runner): a refused call alone proves nothing, so count the rows.
create function pg_temp.log_count() returns int language sql security definer as $$
  select count(*)::int from public.delivery_downloads where project_id = '5e000000-0000-0000-0000-00000000000a';
$$;
create function pg_temp.item(pos int) returns uuid language sql security definer as $$
  select i.id from public.delivery_items i join public.deliveries d on d.id = i.delivery_id
  where d.project_id = '5e000000-0000-0000-0000-00000000000a' and d.withdrawn_at is null and d.replaced_by is null
    and i.position = pos;
$$;
create function pg_temp.release(payment text) returns uuid language sql as $$
  select public.release_delivery('5e000000-0000-0000-0000-00000000000a', payment,
    '[{"track_id":"5e000000-0000-0000-0000-0000000000a1","version_id":"7e000000-0000-0000-0000-0000000000a1"},
      {"track_id":"5e000000-0000-0000-0000-0000000000a2","version_id":"7e000000-0000-0000-0000-0000000000b2"}]'::jsonb);
$$;

select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select pg_temp.add_version('7e000000-0000-0000-0000-0000000000a1', '5e000000-0000-0000-0000-0000000000a1', 1, 'a_mix1.wav');
select pg_temp.add_version('7e000000-0000-0000-0000-0000000000b1', '5e000000-0000-0000-0000-0000000000a2', 1, 'b_mix1.wav');
select pg_temp.add_version('7e000000-0000-0000-0000-0000000000b2', '5e000000-0000-0000-0000-0000000000a2', 2, 'b_mix2.wav');
reset role;
-- Carol approved A v1 and B v1; B is delivered as v2, so only A's file is the approved one.
insert into public.review_submissions (id, project_id, actor_id, display_name) values
  ('7e000000-0000-0000-0000-00000000000d', '5e000000-0000-0000-0000-00000000000a', 'c3333333-3333-3333-3333-333333333333', 'Carol');
insert into public.review_actions (submission_id, track_id, version_id, action, actor_id, display_name) values
  ('7e000000-0000-0000-0000-00000000000d', '5e000000-0000-0000-0000-0000000000a1', '7e000000-0000-0000-0000-0000000000a1',
   'approve', 'c3333333-3333-3333-3333-333333333333', 'Carol'),
  ('7e000000-0000-0000-0000-00000000000d', '5e000000-0000-0000-0000-0000000000a2', '7e000000-0000-0000-0000-0000000000b1',
   'approve', 'c3333333-3333-3333-3333-333333333333', 'Carol');

-- ---------- Before release ----------
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select is((public.redeem_share_link('tok-client-delivery-xxxxxxxxxxxxxxxxxx') ->> 'project_id')::uuid, '5e000000-0000-0000-0000-00000000000a'::uuid,
  'the guest redeems the project link');
select is_empty($$ select * from public.client_delivery('5e000000-0000-0000-0000-00000000000a') $$,
  'before release a guest sees no delivery');

-- ---------- Released, Free download ----------
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select isnt(pg_temp.release('free'), null, 'the studio releases A v1 and B v2, Free download');

select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select results_eq(
  $$ select state, item_position, title, file_name, size_bytes, is_approved_file
     from public.client_delivery('5e000000-0000-0000-0000-00000000000a') $$,
  $$ values ('released', 1, 'A', 'a_mix1.wav', 10::bigint, true), ('released', 2, 'B', 'b_mix2.wav', 20::bigint, false) $$,
  'a guest sees each released file in track order, and whether it is the approved file');
select results_eq(
  format('select * from public.download_delivery_item(%L)', pg_temp.item(1)),
  format($$ values (%L, 'a_mix1.wav') $$, pg_temp.key_of('a_mix1.wav')),
  'a guest downloads a released file: the original''s key under the released file name');
select is(pg_temp.log_count(), 1, 'the download wrote one log row');
select lives_ok(format('select * from public.download_delivery_item(%L)', pg_temp.item(1)), 'the guest downloads it again');
select is(pg_temp.log_count(), 1, 'the same user and file within a minute writes no second row');
-- Download all (#384): each file of a zip logs with the zip's id, even right after a single download of it; the same
-- zip asking again within the minute writes nothing more, and a second zip logs its own row.
select lives_ok(format('select * from public.download_delivery_item(%L, %L)', pg_temp.item(1), '2e000000-0000-0000-0000-0000000000a1'),
  'the guest downloads it as part of a zip');
select is(pg_temp.log_count(), 2, 'a zip logs its own row, even within a minute of a single download');
select lives_ok(format('select * from public.download_delivery_item(%L, %L)', pg_temp.item(1), '2e000000-0000-0000-0000-0000000000a1'),
  'the same zip asks again');
select is(pg_temp.log_count(), 2, 'the same zip within a minute writes no second row');
select lives_ok(format('select * from public.download_delivery_item(%L, %L)', pg_temp.item(1), '2e000000-0000-0000-0000-0000000000a2'),
  'a second zip');
select is(pg_temp.log_count(), 3, 'a second zip logs its own row');
select lives_ok($$ select public.download_delivery_item(pg_temp.item(1), gen_random_uuid()) from generate_series(1, 10) $$,
  'a loop asks again with a made-up zip id each time');
select is(pg_temp.log_count(), 3, 'at most 3 rows per user and file a minute, whatever the zip id');
reset role;
select results_eq($$ select zip_id from public.delivery_downloads where project_id = '5e000000-0000-0000-0000-00000000000a'
                   order by downloaded_at, zip_id nulls first $$,
  $$ values (null::uuid), ('2e000000-0000-0000-0000-0000000000a1'::uuid), ('2e000000-0000-0000-0000-0000000000a2'::uuid) $$,
  'each row says which zip it was part of, none for the single download');
delete from public.delivery_downloads where project_id = '5e000000-0000-0000-0000-00000000000a' and zip_id is not null;
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
reset role;
select results_eq($$ select user_id, display_name from public.delivery_downloads $$,
  $$ values ('c3333333-3333-3333-3333-333333333333'::uuid, 'Carol') $$, 'the log row names the guest as they typed it, trimmed');
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select is(public.delivery_item_for_version('7e000000-0000-0000-0000-0000000000a1'), pg_temp.item(1),
  'the player''s Download finds the delivered item for a delivered version');
select is(public.delivery_item_for_version('7e000000-0000-0000-0000-0000000000b1'), null,
  'and none for a version the delivery doesn''t list');
select is_empty($$ select * from public.delivery_downloads $$, 'a guest cannot read the download log');
select throws_ok(
  format($$ insert into public.delivery_downloads (delivery_id, item_id, project_id, user_id)
            select delivery_id, id, project_id, 'c3333333-3333-3333-3333-333333333333' from public.delivery_items where id = %L $$,
         pg_temp.item(1)),
  '42501', null, 'a guest cannot write the download log directly');
select is_empty($$ select * from public.deliveries $$, 'a guest still cannot read deliveries directly');

-- Bob (another studio) and Dave (no grant) see nothing and download nothing.
select pg_temp.login_as('b2222222-2222-2222-2222-222222222222');
select is_empty($$ select * from public.client_delivery('5e000000-0000-0000-0000-00000000000a') $$,
  'another studio sees no delivery');
select throws_ok(format('select * from public.download_delivery_item(%L)', pg_temp.item(1)), '42501', null,
  'another studio cannot download');
select is(public.delivery_item_for_version('7e000000-0000-0000-0000-0000000000a1'), null,
  'another studio finds no delivered item for the version');
select pg_temp.login_as('d4444444-4444-4444-4444-444444444444');
select is_empty($$ select * from public.client_delivery('5e000000-0000-0000-0000-00000000000a') $$,
  'an anonymous user without a grant sees no delivery');
select throws_ok(format('select * from public.download_delivery_item(%L)', pg_temp.item(2)), '42501', null,
  'an anonymous user without a grant cannot download');
select is(pg_temp.log_count(), 1, 'refused downloads write no log row');

-- Members download too (the studio previewing its client's page), and read the log.
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select results_eq(format('select file_name from public.download_delivery_item(%L)', pg_temp.item(2)),
  $$ values ('b_mix2.wav') $$, 'a member downloads a released file');
select results_eq($$ select count(*)::int from public.delivery_downloads $$, $$ values (2) $$,
  'a member reads the project''s download log');

-- ---------- Released again, Require payment ----------
reset role;
create temp table old_item as select pg_temp.item(1) as id;
grant select on old_item to authenticated;
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select isnt(pg_temp.release('required'), null, 'the studio releases again, Require payment');

select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select results_eq(
  $$ select distinct state from public.client_delivery('5e000000-0000-0000-0000-00000000000a') $$,
  $$ values ('locked') $$, 'while payment is required the files show as locked');
select is((select count(*)::int from public.client_delivery('5e000000-0000-0000-0000-00000000000a')), 2,
  'the locked files are still listed');
select results_eq(
  $$ select version_id from public.client_delivery('5e000000-0000-0000-0000-00000000000a') order by item_position $$,
  $$ values ('7e000000-0000-0000-0000-0000000000a1'::uuid), ('7e000000-0000-0000-0000-0000000000b2'::uuid) $$,
  'each track item names its delivered version (#583: the player hides its own Download on those)');
select throws_ok(format('select * from public.download_delivery_item(%L)', pg_temp.item(1)), 'MX402', null,
  'a guest cannot download a file of an unpaid Require payment delivery');
select throws_ok(format('select * from public.download_delivery_item(%L)', (select id from old_item)), 'MX410', null,
  'a guest cannot download a file of a replaced delivery');
select is(pg_temp.log_count(), 2, 'refused downloads write no log row');
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select results_eq(format('select file_name from public.download_delivery_item(%L)', pg_temp.item(1)),
  $$ values ('a_mix1.wav') $$, 'the studio''s own files never lock: a member downloads while payment is required');
select is(pg_temp.log_count(), 3, 'and that download is logged');

-- ---------- Withdrawn ----------
reset role;
create temp table withdrawn_item as select pg_temp.item(1) as id;
grant select on withdrawn_item to authenticated;
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select lives_ok(format('select public.withdraw_delivery(%L)',
  (select delivery_id from public.delivery_items where id = (select id from withdrawn_item))), 'the studio withdraws');
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select results_eq(
  $$ select state, item_id, withdrawn_at is not null from public.client_delivery('5e000000-0000-0000-0000-00000000000a') $$,
  $$ values ('withdrawn', null::uuid, true) $$, 'after withdraw a guest sees one withdrawn row and no files');
select throws_ok(format('select * from public.download_delivery_item(%L)', (select id from withdrawn_item)), 'MX410', null,
  'a guest cannot download a file of a withdrawn delivery');

-- ---------- Revoked link ----------
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select pg_temp.release('free');
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select is((select count(*)::int from public.client_delivery('5e000000-0000-0000-0000-00000000000a')), 2,
  'a new release shows again');
reset role;
update public.share_links set revoked_at = now() where id = '5e000000-0000-0000-0000-0000000000f1';
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select is_empty($$ select * from public.client_delivery('5e000000-0000-0000-0000-00000000000a') $$,
  'once the link is revoked the guest sees no delivery');
select throws_ok(format('select * from public.download_delivery_item(%L)', pg_temp.item(1)), '42501', null,
  'once the link is revoked the guest cannot download');

select * from finish();
rollback;
