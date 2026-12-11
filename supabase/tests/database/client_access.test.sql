-- What clients get before release (#427, ADR 0025). Run: npm run db:test
-- The share dialog's two answers are written only by set_client_access, together; a project's first link marks it
-- shared; which file each caller hears and may download is decided here (client_audio, version_audio), never by the
-- app; Require payment never pairs with downloads before release; released files stream lossless on a Preview project.
begin;
create extension if not exists pgtap with schema extensions;
select plan(45);
\ir helpers/app_reserves_storage.psql

-- Alice (engineer, owns the project), Bob (engineer, another studio), Carol (guest with the link), Dave (anonymous,
-- no grant).
select public.invite_user('alice@example.test'), public.invite_user('bob@example.test');
insert into auth.users (id, email, aud, role, is_anonymous, raw_user_meta_data) values
  ('a1111111-1111-1111-1111-111111111111', 'alice@example.test', 'authenticated', 'authenticated', false, '{}'),
  ('b2222222-2222-2222-2222-222222222222', 'bob@example.test',   'authenticated', 'authenticated', false, '{}'),
  ('c3333333-3333-3333-3333-333333333333', null,                 'authenticated', 'authenticated', true, '{}'),
  ('d4444444-4444-4444-4444-444444444444', null,                 'authenticated', 'authenticated', true, '{}');
insert into public.projects (id, workspace_id, created_by, title)
  select '6a000000-0000-0000-0000-00000000000a', workspace_id, user_id, 'Album'
  from public.workspace_members where user_id = 'a1111111-1111-1111-1111-111111111111';
insert into public.tracks (id, workspace_id, created_by, title, project_id, position)
  select v.id::uuid, p.workspace_id, p.created_by, v.t, p.id, v.pos
  from public.projects p, (values ('6a000000-0000-0000-0000-0000000000a1', 'A', 1), ('6a000000-0000-0000-0000-0000000000a2', 'B', 2)) v(id, t, pos)
  where p.id = '6a000000-0000-0000-0000-00000000000a';

create function pg_temp.login_as(uid uuid) returns void language sql as $$
  select set_config('role', 'authenticated', true),
         set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
$$;
-- Keys as uploads make them, so the preview guard accepts the preview beside each.
create function pg_temp.add_version(vid uuid, track uuid, n int) returns void language sql as $$
  insert into public.versions (id, track_id, version_number, object_key, original_filename, name, mime_type, size_bytes, sha256)
  select vid, track, n, t.workspace_id || '/' || track || '/v' || n || '-' || vid || '.wav', 'mix' || n || '.wav', 'mix' || n,
         'audio/wav', 10 * n, repeat(n::text, 64)
  from public.tracks t where t.id = track;
$$;
-- The worker's write, as the test runner.
create function pg_temp.add_preview(vid uuid) returns void language sql security definer as $$
  update public.versions set preview_object_key = regexp_replace(object_key, '\.wav$', '.preview.m4a'),
    preview_size_bytes = 7, preview_sha256 = repeat('e', 64)
  where id = vid;
$$;
create function pg_temp.project() returns text language sql security definer as $$
  select concat_ws(',', client_access, payment_required, first_shared_at is not null) from public.projects where id = '6a000000-0000-0000-0000-00000000000a';
$$;
create function pg_temp.audio(vid uuid) returns table (source text, object_key text, download_key text, can_download boolean)
language sql as $$
  select source, object_key, download_key, can_download from public.version_audio(array[vid]);
$$;
create function pg_temp.release(payment text) returns uuid language sql as $$
  select public.release_delivery('6a000000-0000-0000-0000-00000000000a', payment,
    '[{"track_id":"6a000000-0000-0000-0000-0000000000a1","version_id":"7a000000-0000-0000-0000-0000000000a1"},
      {"track_id":"6a000000-0000-0000-0000-0000000000a2","version_id":"7a000000-0000-0000-0000-0000000000b1"}]'::jsonb);
$$;

select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select pg_temp.add_version('7a000000-0000-0000-0000-0000000000a1', '6a000000-0000-0000-0000-0000000000a1', 1);
select pg_temp.add_version('7a000000-0000-0000-0000-0000000000b1', '6a000000-0000-0000-0000-0000000000a2', 1);

-- ---------- A new project: Listen only, not paid, a draft ----------
reset role;
select is(pg_temp.project(), 'listen,f,f',
  'a new project is Listen only, without Get paid, and never shared');

-- ---------- The first link marks it shared, by any path; revoking doesn't undo it ----------
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
insert into public.share_links (id, project_id, token) values
  ('6a000000-0000-0000-0000-0000000000f1', '6a000000-0000-0000-0000-00000000000a', 'tok-client-access-xxxxxxxxxxxxxxxxxxxx');
reset role;
select is((select first_shared_at is not null from public.projects where id = '6a000000-0000-0000-0000-00000000000a'), true,
  'a member''s link insert (the raw API) sets first_shared_at');
create temp table first_at as select first_shared_at from public.projects where id = '6a000000-0000-0000-0000-00000000000a';
update public.share_links set revoked_at = now() where id = '6a000000-0000-0000-0000-0000000000f1';
insert into public.share_links (id, project_id, token, created_by) values
  ('6a000000-0000-0000-0000-0000000000f2', '6a000000-0000-0000-0000-00000000000a', 'tok-client-access-yyyyyyyyyyyyyyyyyyyy',
   'a1111111-1111-1111-1111-111111111111');
select is((select first_shared_at from public.projects where id = '6a000000-0000-0000-0000-00000000000a'),
  (select first_shared_at from first_at), 'a later link after a revoke keeps the first date');

-- ---------- Only set_client_access writes the answers ----------
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select throws_ok($$ update public.projects set client_access = 'open' where id = '6a000000-0000-0000-0000-00000000000a' $$,
  '42501', null, 'a member cannot update client_access directly');
select throws_ok($$ update public.projects set payment_required = true where id = '6a000000-0000-0000-0000-00000000000a' $$,
  '42501', null, 'a member cannot update payment_required directly');
select throws_ok($$ update public.projects set first_shared_at = null where id = '6a000000-0000-0000-0000-00000000000a' $$,
  '42501', null, 'a member cannot clear first_shared_at');
select throws_ok($$ select public.set_client_access('6a000000-0000-0000-0000-00000000000a', true, 'open') $$,
  '23514', null, 'Get paid never pairs with downloads before release');
select throws_ok($$ select public.set_client_access('6a000000-0000-0000-0000-00000000000a', false, 'everything') $$,
  '22023', null, 'an unknown access is refused');
select throws_ok($$ select public.set_client_access('6a000000-0000-0000-0000-00000000000a', true, 'preview') $$,
  'MX424', null, 'Preview is refused while a current version has no preview');
reset role;
select pg_temp.add_preview('7a000000-0000-0000-0000-0000000000a1');
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select throws_ok($$ select public.set_client_access('6a000000-0000-0000-0000-00000000000a', true, 'preview') $$,
  'MX424', null, 'and while any track''s current version still has none');
reset role;
select pg_temp.add_preview('7a000000-0000-0000-0000-0000000000b1');

select pg_temp.login_as('b2222222-2222-2222-2222-222222222222');
select throws_ok($$ select public.set_client_access('6a000000-0000-0000-0000-00000000000a', false, 'open') $$,
  '42501', null, 'another studio cannot set it');
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select is((public.redeem_share_link('tok-client-access-yyyyyyyyyyyyyyyyyyyy') ->> 'project_id')::uuid, '6a000000-0000-0000-0000-00000000000a'::uuid,
  'the guest redeems the link');
select throws_ok($$ select public.set_client_access('6a000000-0000-0000-0000-00000000000a', false, 'open') $$,
  '42501', null, 'a guest cannot set it');
reset role;
select is(pg_temp.project(), 'listen,f,t',
  'refused calls changed nothing');

-- ---------- Listen only: the original, no Download ----------
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select results_eq($$ select source, object_key like '%.wav', download_key, can_download from pg_temp.audio('7a000000-0000-0000-0000-0000000000a1') $$,
  $$ values ('original', true, null::text, false) $$, 'Listen only: a guest hears the original and gets no download key');

-- ---------- Open: the original, and Download ----------
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select lives_ok($$ select public.set_client_access('6a000000-0000-0000-0000-00000000000a', false, 'open') $$,
  'a member turns on downloads before release');
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select results_eq($$ select source, download_key like '%.wav', can_download from pg_temp.audio('7a000000-0000-0000-0000-0000000000a1') $$,
  $$ values ('original', true, true) $$, 'Open: a guest hears the original and gets its download key');
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select throws_ok($$ select pg_temp.release('required') $$, 'MX402', null, 'Require payment is refused on an Open project');
select is_empty($$ select * from public.deliveries where project_id = '6a000000-0000-0000-0000-00000000000a' $$,
  'and nothing was released');

-- ---------- Preview: the preview only, never the original ----------
select lives_ok($$ select public.set_client_access('6a000000-0000-0000-0000-00000000000a', true, 'preview') $$,
  'with every current version''s preview made, a member picks Get paid and Preview');
reset role;
select is(pg_temp.project(), 'preview,t,t',
  'both answers are saved together');
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select results_eq($$ select source, object_key like '%.preview.m4a', download_key, can_download from pg_temp.audio('7a000000-0000-0000-0000-0000000000a1') $$,
  $$ values ('preview', true, null::text, false) $$, 'Preview: a guest gets the preview''s key, and no download key');
-- A new version: its preview isn't made yet.
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select pg_temp.add_version('7a000000-0000-0000-0000-0000000000a2', '6a000000-0000-0000-0000-0000000000a1', 2);
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select results_eq($$ select source, object_key from pg_temp.audio('7a000000-0000-0000-0000-0000000000a2') $$,
  $$ values ('none', null::text) $$, 'Preview: a version without a preview gives a guest nothing, never the original');
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select results_eq($$ select source, object_key like '%.wav', download_key like '%.wav', can_download from pg_temp.audio('7a000000-0000-0000-0000-0000000000a2') $$,
  $$ values ('original', true, true, true) $$, 'members always hear and download the original');
select throws_ok($$ select public.set_client_access('6a000000-0000-0000-0000-00000000000a', false, 'preview') $$,
  'MX424', null, 'switching to Preview again is refused while the new current version has no preview');
select lives_ok($$ select public.set_client_access('6a000000-0000-0000-0000-00000000000a', true, 'listen') $$,
  'Get paid with full quality (Listen only) is allowed');
select lives_ok($$ select public.set_client_access('6a000000-0000-0000-0000-00000000000a', false, 'listen') $$,
  'and so is turning off Get paid');

-- ---------- Released: lossless on Preview once free; locked while payment is required ----------
reset role;
delete from public.versions where id = '7a000000-0000-0000-0000-0000000000a2';
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select lives_ok($$ select public.set_client_access('6a000000-0000-0000-0000-00000000000a', true, 'preview') $$, 'back to Preview');
select isnt(pg_temp.release('required'), null, 'the studio releases, Require payment');
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select results_eq($$ select source, can_download from pg_temp.audio('7a000000-0000-0000-0000-0000000000a1') $$,
  $$ values ('preview', false) $$, 'unpaid: a guest on a Preview project still hears the preview, with no Download');
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select throws_ok($$ select public.set_client_access('6a000000-0000-0000-0000-00000000000a', false, 'open') $$,
  'MX402', null, 'downloads before release are refused while the released files wait for payment');
select lives_ok($$ select public.set_client_access('6a000000-0000-0000-0000-00000000000a', false, 'listen') $$,
  'Listen only is allowed then');
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select results_eq($$ select source, download_key, can_download from pg_temp.audio('7a000000-0000-0000-0000-0000000000a1') $$,
  $$ values ('original', null::text, false) $$,
  'Listen only with a required, unpaid delivery: the original streams, and a delivered version offers no download');
select throws_ok(format('select * from public.download_delivery_item(%L)', public.delivery_item_for_version('7a000000-0000-0000-0000-0000000000a1')),
  'MX402', null, 'and its download is refused');
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select lives_ok($$ select public.set_client_access('6a000000-0000-0000-0000-00000000000a', true, 'preview') $$, 'Preview again');
select isnt(pg_temp.release('free'), null, 'the studio releases again, Free download');
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select results_eq($$ select source, object_key like '%.wav', download_key, can_download from pg_temp.audio('7a000000-0000-0000-0000-0000000000a1') $$,
  $$ values ('original', true, null::text, true) $$,
  'released free: a delivered version streams the original on a Preview project, and downloads through the delivery');
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select pg_temp.add_version('7a000000-0000-0000-0000-0000000000a3', '6a000000-0000-0000-0000-0000000000a1', 3);
reset role;
select pg_temp.add_preview('7a000000-0000-0000-0000-0000000000a3');
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select results_eq($$ select source from pg_temp.audio('7a000000-0000-0000-0000-0000000000a3') $$,
  $$ values ('preview') $$, 'a version uploaded after the release is still the preview');
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select lives_ok(format('select public.withdraw_delivery(%L)',
  (select id from public.deliveries where project_id = '6a000000-0000-0000-0000-00000000000a' and withdrawn_at is null and replaced_by is null)),
  'the studio withdraws the delivery');
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select results_eq($$ select source from pg_temp.audio('7a000000-0000-0000-0000-0000000000a1') $$,
  $$ values ('preview') $$, 'after a withdraw the delivered version is the preview again');
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select lives_ok($$ select public.set_client_access('6a000000-0000-0000-0000-00000000000a', false, 'open') $$,
  'with no active delivery, downloads before release can be turned on');

-- ---------- Nobody else gets anything ----------
select pg_temp.login_as('b2222222-2222-2222-2222-222222222222');
select is_empty($$ select * from public.version_audio(array['7a000000-0000-0000-0000-0000000000a1'::uuid]) $$,
  'another studio gets no key');
select pg_temp.login_as('d4444444-4444-4444-4444-444444444444');
select is_empty($$ select * from public.version_audio(array['7a000000-0000-0000-0000-0000000000a1'::uuid]) $$,
  'an anonymous user without a grant gets no key');
reset role;
update public.share_links set revoked_at = now() where id = '6a000000-0000-0000-0000-0000000000f2';
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select is_empty($$ select * from public.version_audio(array['7a000000-0000-0000-0000-0000000000a1'::uuid]) $$,
  'once the link is revoked the guest gets no key');
select throws_ok($$ select private.client_audio('7a000000-0000-0000-0000-0000000000a1') $$, '42501', null,
  'client_audio is not callable by users');

select * from finish();
rollback;
