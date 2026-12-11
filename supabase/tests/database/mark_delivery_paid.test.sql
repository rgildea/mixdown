-- Marking a delivery paid (#94, ADR 0025). Run: npm run db:test
-- Only a member marks the active Require payment delivery paid or unpaid; each change is logged once. Paid unlocks
-- what "free" unlocks (client_delivery, download_delivery_item, version_audio, client_audio on Preview, Open in
-- set_client_access); unpaid locks it again. A release that replaces a paid delivery and requires payment stays paid.
begin;
create extension if not exists pgtap with schema extensions;
select plan(41);
\ir helpers/app_reserves_storage.psql

-- Alice (engineer, owns the project), Bob (engineer, another studio), Carol (guest with the link), Dave (anonymous,
-- no grant).
select public.invite_user('alice@example.test'), public.invite_user('bob@example.test');
insert into auth.users (id, email, aud, role, is_anonymous, raw_user_meta_data) values
  ('a1111111-1111-1111-1111-111111111111', 'alice@example.test', 'authenticated', 'authenticated', false, '{}'),
  ('b2222222-2222-2222-2222-222222222222', 'bob@example.test',   'authenticated', 'authenticated', false, '{}'),
  ('c3333333-3333-3333-3333-333333333333', null,                 'authenticated', 'authenticated', true, '{"display_name": "Carol"}'),
  ('d4444444-4444-4444-4444-444444444444', null,                 'authenticated', 'authenticated', true, '{}');
insert into public.projects (id, workspace_id, created_by, title)
  select '94000000-0000-0000-0000-00000000000a', workspace_id, user_id, 'Album'
  from public.workspace_members where user_id = 'a1111111-1111-1111-1111-111111111111';
insert into public.tracks (id, workspace_id, created_by, title, project_id, position)
  select '94000000-0000-0000-0000-0000000000a1', p.workspace_id, p.created_by, 'A', p.id, 1
  from public.projects p where p.id = '94000000-0000-0000-0000-00000000000a';
insert into public.share_links (id, project_id, token, created_by) values
  ('94000000-0000-0000-0000-0000000000f1', '94000000-0000-0000-0000-00000000000a', 'tok-mark-paid-xxxxxxxxxxxxxxxxxxxxxxxxx',
   'a1111111-1111-1111-1111-111111111111');

create function pg_temp.login_as(uid uuid) returns void language sql as $$
  select set_config('role', 'authenticated', true),
         set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
$$;
create function pg_temp.release(payment text) returns uuid language sql as $$
  select public.release_delivery('94000000-0000-0000-0000-00000000000a', payment,
    '[{"track_id":"94000000-0000-0000-0000-0000000000a1","version_id":"94000000-0000-0000-0000-0000000000b1"}]'::jsonb);
$$;
-- Past RLS (as the test runner): a refused call alone proves nothing, so read the rows.
create function pg_temp.active() returns uuid language sql security definer as $$
  select id from public.deliveries where project_id = '94000000-0000-0000-0000-00000000000a'
    and withdrawn_at is null and replaced_by is null;
$$;
create function pg_temp.paid(did uuid) returns boolean language sql security definer as $$
  select paid_at is not null from public.deliveries where id = did;
$$;
create function pg_temp.log() returns text language sql security definer as $$
  select coalesce(string_agg(paid::text || ':' || (marked_by = 'a1111111-1111-1111-1111-111111111111')::text, ',' order by marked_at, paid desc), '')
  from public.delivery_payments where project_id = '94000000-0000-0000-0000-00000000000a';
$$;
create function pg_temp.item() returns uuid language sql security definer as $$
  select id from public.delivery_items where delivery_id = pg_temp.active();
$$;
create function pg_temp.carol_state() returns text language sql as $$
  select string_agg(distinct state, ',') from public.client_delivery('94000000-0000-0000-0000-00000000000a');
$$;

select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
insert into public.versions (id, track_id, version_number, object_key, original_filename, name, mime_type, size_bytes, sha256)
  select '94000000-0000-0000-0000-0000000000b1', t.id, 1, t.workspace_id || '/' || t.id || '/v1-94000000-0000-0000-0000-0000000000b1.wav', 'a_mix1.wav', 'a_mix1',
         'audio/wav', 10, repeat('1', 64)
  from public.tracks t where t.id = '94000000-0000-0000-0000-0000000000a1';
reset role;
-- The worker's preview, so the project can go to Preview.
update public.versions set preview_object_key = regexp_replace(object_key, '\.wav$', '.preview.m4a'),
  preview_size_bytes = 7, preview_sha256 = repeat('e', 64)
where id = '94000000-0000-0000-0000-0000000000b1';
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select lives_ok($$ select public.set_client_access('94000000-0000-0000-0000-00000000000a', true, 'preview') $$,
  'the studio asks to get paid, clients hear the preview');
select isnt(pg_temp.release('required'), null, 'the studio releases with Require payment');
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select is((public.redeem_share_link('tok-mark-paid-xxxxxxxxxxxxxxxxxxxxxxxxx') ->> 'project_id')::uuid, '94000000-0000-0000-0000-00000000000a'::uuid,
  'the guest redeems the link');

-- ---------- Unpaid: locked ----------
select is(pg_temp.carol_state(), 'locked', 'unpaid, the guest sees the files locked');
select throws_ok(format('select * from public.download_delivery_item(%L)', pg_temp.item()), 'MX402', null,
  'unpaid, the guest cannot download');
select results_eq($$ select source, can_download from public.version_audio(array['94000000-0000-0000-0000-0000000000b1'::uuid]) $$,
  $$ values ('preview', false) $$, 'unpaid on Preview, the guest hears the preview and is offered no Download');

-- ---------- Who may mark it ----------
select throws_ok(format('select public.mark_delivery_paid(%L, true)', pg_temp.active()), '42501', null,
  'the guest cannot mark the delivery paid');
select throws_ok(format($$ update public.deliveries set paid_at = now(), paid_marked_by = 'c3333333-3333-3333-3333-333333333333' where id = %L $$, pg_temp.active()),
  '42501', null, 'a guest cannot mark it paid directly');
select throws_ok($$ insert into public.delivery_payments (delivery_id, project_id, paid, marked_by)
  values (pg_temp.active(), '94000000-0000-0000-0000-00000000000a', true, 'c3333333-3333-3333-3333-333333333333') $$,
  '42501', null, 'a guest cannot write the payment log');
select pg_temp.login_as('b2222222-2222-2222-2222-222222222222');
select throws_ok(format('select public.mark_delivery_paid(%L, true)', pg_temp.active()), '42501', null,
  'another studio cannot mark it paid');
select pg_temp.login_as('d4444444-4444-4444-4444-444444444444');
select throws_ok(format('select public.mark_delivery_paid(%L, true)', pg_temp.active()), '42501', null,
  'an anonymous user without a grant cannot mark it paid');
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select throws_ok(format($$ update public.deliveries set paid_at = now(), paid_marked_by = 'a1111111-1111-1111-1111-111111111111' where id = %L $$, pg_temp.active()),
  '42501', null, 'nor can a member, past mark_delivery_paid and its log');
select is(pg_temp.paid(pg_temp.active()), false, 'still unpaid');

select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select throws_ok($$ select public.set_client_access('94000000-0000-0000-0000-00000000000a', false, 'open') $$, 'MX402', null,
  'unpaid, the studio cannot turn on downloads before release');

-- ---------- Paid: unlocked ----------
select lives_ok(format('select public.mark_delivery_paid(%L, true)', pg_temp.active()), 'the studio marks it paid');
select is(pg_temp.paid(pg_temp.active()), true, 'the delivery is paid');
select lives_ok(format('select public.mark_delivery_paid(%L, true)', pg_temp.active()), 'marking it paid again (a double click)');
select is(pg_temp.log(), 'true:true', 'logs one change, by the studio member');
select lives_ok($$ select public.set_client_access('94000000-0000-0000-0000-00000000000a', false, 'open') $$,
  'paid, the studio can turn on downloads before release');
select throws_ok(format('select public.mark_delivery_paid(%L, false)', pg_temp.active()), 'MX402', null,
  'but then cannot mark it unpaid: Require payment never with downloads before release');
select is(pg_temp.paid(pg_temp.active()), true, 'it stays paid');
select lives_ok($$ select public.set_client_access('94000000-0000-0000-0000-00000000000a', true, 'preview') $$,
  'the studio goes back to the preview');
select is_empty($$ select * from public.delivery_payments where paid is null $$, 'the member reads the log');
select isnt_empty($$ select * from public.delivery_payments $$, 'and sees the row');

select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select is(pg_temp.carol_state(), 'released', 'paid, the guest sees the files released');
select results_eq(format('select file_name from public.download_delivery_item(%L)', pg_temp.item()), $$ values ('a_mix1.wav') $$,
  'paid, the guest downloads');
select results_eq($$ select source, can_download from public.version_audio(array['94000000-0000-0000-0000-0000000000b1'::uuid]) $$,
  $$ values ('original', true) $$, 'paid on Preview, the guest hears the original and is offered Download');
select is_empty($$ select * from public.delivery_payments $$, 'a guest cannot read the payment log');

-- ---------- Release again ----------
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select isnt(pg_temp.release('required'), null, 'the studio releases again with Require payment');
select is(pg_temp.paid(pg_temp.active()), true, 'the new delivery is paid already: the client paid');
select isnt(pg_temp.release('free'), null, 'released again as a Free download');
select is(pg_temp.paid(pg_temp.active()), false, 'a free delivery carries no payment');
select throws_ok(format('select public.mark_delivery_paid(%L, true)', pg_temp.active()), '22023', null,
  'a free delivery cannot be marked paid');
select isnt(pg_temp.release('required'), null, 'released again with Require payment after a free one');
select is(pg_temp.paid(pg_temp.active()), false, 'it starts unpaid');

-- ---------- Unpaid again ----------
select lives_ok(format('select public.mark_delivery_paid(%L, true)', pg_temp.active()), 'marked paid');
select lives_ok(format('select public.mark_delivery_paid(%L, false)', pg_temp.active()), 'then unpaid');
select is(pg_temp.log(), 'true:true,true:true,false:true', 'both changes are logged');
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select throws_ok(format('select * from public.download_delivery_item(%L)', pg_temp.item()), 'MX402', null,
  'unpaid again, the guest cannot download');

-- ---------- Withdrawn ----------
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
create temp table gone as select pg_temp.active() as id;
select public.withdraw_delivery((select id from gone));
select throws_ok($$ select public.mark_delivery_paid((select id from gone), true) $$, 'MX410', null,
  'a withdrawn delivery cannot be marked paid');
select is(pg_temp.paid((select id from gone)), false, 'and stays as it was');

select * from finish();
rollback;
