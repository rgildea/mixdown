-- "Files are ready" emails to clients who asked for emails (#456, ADR 0014 point 12). Run: npm run db:test
-- A pgTAP file is one transaction, so now() never moves: the tests backdate rows (and send log entries) instead of
-- waiting.
begin;
create extension if not exists pgtap with schema extensions;
select plan(40);
-- Fixtures backdate closing dates, which the share_links_check_closing_date guard refuses (#608; tested in
-- link_closing_date.test.sql). Rolled back with the rest.
alter table public.share_links disable trigger share_links_check_closing_date;
\ir helpers/app_reserves_storage.psql

delete from vault.secrets where name in ('email_worker_key', 'email_drain_url');
select vault.create_secret('test-key', 'email_worker_key');

-- Alice and Gina: studio A. c1 to c7: anonymous clients. c1 and c2 are one person on two devices (one address).
select public.invite_user('alice@example.test'), public.invite_user('gina@example.test');
insert into auth.users (id, email, aud, role, is_anonymous) values
  ('a1111111-1111-1111-1111-111111111111', 'alice@example.test', 'authenticated', 'authenticated', false),
  ('a7777777-7777-7777-7777-777777777777', 'gina@example.test',  'authenticated', 'authenticated', false);
insert into auth.users (id, aud, role, is_anonymous)
  select ('c0000000-0000-0000-0000-00000000000' || n)::uuid, 'authenticated', 'authenticated', true from generate_series(1, 7) n;
insert into public.workspace_members (workspace_id, user_id, role)
  select workspace_id, 'a7777777-7777-7777-7777-777777777777', 'member'
  from public.workspace_members where user_id = 'a1111111-1111-1111-1111-111111111111';
insert into public.projects (id, workspace_id, created_by, title)
  select '45600000-0000-0000-0000-000000000001', workspace_id, user_id, 'Paper Lanterns'
  from public.workspace_members where user_id = 'a1111111-1111-1111-1111-111111111111' and role <> 'member';
insert into public.tracks (id, workspace_id, created_by, title, project_id)
  select '45610000-0000-0000-0000-00000000000a', workspace_id, created_by, 'Low Tide', id from public.projects;
insert into public.share_links (id, project_id, token, created_by) values
  ('45620000-0000-0000-0000-000000000001', '45600000-0000-0000-0000-000000000001', 'tok-files-live-xxxxxxxxxxxxxxxxxxxxxxxx',
   'a1111111-1111-1111-1111-111111111111');

create function pg_temp.login_as(uid uuid) returns void language sql as $$
  select set_config('role', 'authenticated', true),
         set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
$$;
create function pg_temp.alice() returns void language sql as $$ select pg_temp.login_as('a1111111-1111-1111-1111-111111111111') $$;
create function pg_temp.c(n int) returns uuid language sql as $$ select ('c0000000-0000-0000-0000-00000000000' || n)::uuid $$;
create function pg_temp.opt_in(n int, tok text, addr text) returns void language sql as $$
  select pg_temp.login_as(pg_temp.c(n));
  select public.redeem_share_link(tok);
  select public.set_version_email('45600000-0000-0000-0000-000000000001', addr);
  reset role;
$$;
-- A new version of Low Tide by Alice; returns its id.
create function pg_temp.upload() returns uuid language plpgsql as $$
declare
  vid uuid := gen_random_uuid();
begin
  perform pg_temp.alice();
  insert into public.versions (id, track_id, version_number, object_key, original_filename, name, mime_type, size_bytes, created_by)
  values (vid, '45610000-0000-0000-0000-00000000000a',
          (select coalesce(max(version_number), 0) + 1 from public.versions where track_id = '45610000-0000-0000-0000-00000000000a'),
          'k/' || gen_random_uuid(), 'low_tide_v.wav', 'mix', 'audio/wav', 10, 'a1111111-1111-1111-1111-111111111111');
  reset role;
  return vid;
end;
$$;
create function pg_temp.release(payment text) returns uuid language plpgsql as $$
declare
  did uuid;
begin
  perform pg_temp.alice();
  select public.release_delivery('45600000-0000-0000-0000-000000000001', payment,
    jsonb_build_array(jsonb_build_object('track_id', '45610000-0000-0000-0000-00000000000a',
      'version_id', (select id from public.versions where track_id = '45610000-0000-0000-0000-00000000000a' and version_number = 1))))
  into did;
  reset role;
  return did;
end;
$$;
create function pg_temp.as_alice(sql text) returns void language plpgsql as $$
begin
  perform pg_temp.alice();
  execute sql;
  reset role;
end;
$$;
create function pg_temp.files_rows() returns int language sql as $$
  select count(*)::int from private.email_outbox where kind = 'files_released' and sent_at is null $$;
create function pg_temp.backdate(mins int) returns void language sql as $$
  update private.email_outbox set created_at = now() - make_interval(mins => mins) where sent_at is null $$;
-- Move the send log back, so the 10-minute gap no longer holds (the dedupe and "updated" still read it).
create function pg_temp.age_sends() returns void language sql as $$
  update private.email_sends set sent_at = now() - interval '1 hour' $$;
create function pg_temp.drop_pending() returns void language sql as $$
  update private.email_outbox set sent_at = now(), last_error = 'test' where sent_at is null $$;
create function pg_temp.claim() returns jsonb language sql as $$ select public.email_claim_batch('test-key', 50) $$;
create function pg_temp.files(res jsonb) returns jsonb language sql as $$
  select coalesce(jsonb_agg(g order by g->>'to'), '[]'::jsonb) from jsonb_array_elements(res) g where g->>'kind' = 'files_released' $$;
-- The sender: marks every group of a claim sent.
create function pg_temp.send(res jsonb) returns jsonb language sql as $$
  select public.email_mark_sent('test-key', (g->>'claim_id')::uuid, array(select jsonb_array_elements_text(g->'outbox_ids'))::uuid[])
  from jsonb_array_elements(res) g;
  select res;
$$;

select pg_temp.upload();
select pg_temp.opt_in(1, 'tok-files-live-xxxxxxxxxxxxxxxxxxxxxxxx', 'jm@example.test');
select pg_temp.opt_in(2, 'tok-files-live-xxxxxxxxxxxxxxxxxxxxxxxx', 'JM@example.test');
select pg_temp.opt_in(3, 'tok-files-live-xxxxxxxxxxxxxxxxxxxxxxxx', 'kl@example.test');
select pg_temp.login_as(pg_temp.c(4)), public.redeem_share_link('tok-files-live-xxxxxxxxxxxxxxxxxxxxxxxx');  -- no address
reset role;
select pg_temp.drop_pending();

-- ================================ who ================================
update public.share_links set expires_at = now() - interval '1 minute' where id = '45620000-0000-0000-0000-000000000001';
create temp table r0 as select pg_temp.release('free') as id;
select is(pg_temp.files_rows(), 0, 'a release on an expired link emails nobody');
update public.share_links set expires_at = null where id = '45620000-0000-0000-0000-000000000001';
create temp table r1 as select pg_temp.release('free') as id;
select is((select array_agg(recipient_access_user_id order by recipient_access_user_id) from private.email_outbox
           where kind = 'files_released' and delivery_id = (select id from r1)),
  array[pg_temp.c(1), pg_temp.c(2), pg_temp.c(3)],
  'a release adds one row per opted-in grant on a live link: none for members or a client without an address');

-- ================================ the hold ================================
select is(pg_temp.files(pg_temp.claim()), '[]'::jsonb, 'a files row under 10 minutes old is held');
select pg_temp.backdate(11);
create temp table g1 as select pg_temp.files(pg_temp.send(pg_temp.claim())) as g;
select is(jsonb_array_length((select g from g1)), 2, '…and sent after 10 minutes: one email per address (two devices, one email)');
select is((select array_agg(x->>'to' order by x->>'to') from jsonb_array_elements((select g from g1)) x),
  array['jm@example.test', 'kl@example.test'], '…to the addresses read at send time');
select is((select g->0->'files'->>'paid' from g1), 'true', 'a free release says ready to download');
select is((select g->0->'files'->>'updated' from g1), 'false', 'a first release isn''t an update');
select is((select (g->0->'files'->'items'->0) - 'position' from g1),
  '{"kind": "version", "track_title": "Low Tide", "file_name": "low_tide_v.wav"}'::jsonb, 'it lists the delivered file');
select is((select g->0->>'review_token' from g1), 'tok-files-live-xxxxxxxxxxxxxxxxxxxxxxxx', 'the button is the live review link');
select is((select count(*)::int from private.email_sends where kind = 'files_released' and delivery_id = (select id from r1) and paid),
  2, 'the send log records the delivery and the state');
select is(pg_temp.files(pg_temp.claim()), '[]'::jsonb, 'the other device''s row is dropped once the email to that address went');
select is(pg_temp.files_rows(), 0, '…and nothing is left pending');

-- ================================ late opt-in ================================
select pg_temp.opt_in(6, 'tok-files-live-xxxxxxxxxxxxxxxxxxxxxxxx', 'late@example.test');
select is((select count(*)::int from private.email_outbox where kind = 'files_released' and recipient_access_user_id = pg_temp.c(6)), 0,
  'an address opted in after a release gets nothing for it');

-- ================================ withdraw and re-release inside the hold ================================
select pg_temp.age_sends();
create temp table r2 as select pg_temp.release('free') as id;
select pg_temp.as_alice(format('select public.withdraw_delivery(%L)', (select id from r2)));
select pg_temp.backdate(11);
select is(pg_temp.files(pg_temp.claim()), '[]'::jsonb, 'a withdraw inside the hold sends nothing');
select is(pg_temp.files_rows(), 0, '…and drops its rows');

create temp table r3 as select pg_temp.release('free') as id;
select pg_temp.backdate(5);
create temp table r4 as select pg_temp.release('free') as id;
select is(pg_temp.files(pg_temp.claim()), '[]'::jsonb, 'a quick re-release is held 10 minutes from its own release');
select is((select count(*)::int from private.email_outbox where delivery_id = (select id from r3) and sent_at is null), 0,
  '…and the earlier release''s rows are dropped');
select pg_temp.backdate(11);
create temp table g4 as select pg_temp.files(pg_temp.send(pg_temp.claim())) as g;
select is((select array_agg((x->>'to') || ':' || (x->'files'->>'updated') order by x->>'to') from jsonb_array_elements((select g from g4)) x),
  array['jm@example.test:true', 'kl@example.test:true', 'late@example.test:false'],
  'a re-release says updated to an address that got a files email, and is a first release to one opted in since');
select is((select count(distinct x->'files'->>'delivery_id')::int from jsonb_array_elements((select g from g4)) x
           where x->'files'->>'delivery_id' = (select id from r4)::text), 1, '…about the newest release');

-- ================================ the gap, shared with version emails ================================
select pg_temp.upload();
select pg_temp.backdate(11);
select is((select count(*)::int from jsonb_array_elements(pg_temp.claim()) x where (x->>'client')::boolean), 0,
  'a version email to an address waits 10 minutes after its files email');
select pg_temp.drop_pending();

-- ================================ Require payment ================================
select pg_temp.age_sends();
select pg_temp.as_alice(format('select public.withdraw_delivery(%L)', (select id from r4)));
create temp table r5 as select pg_temp.release('required') as id;
select pg_temp.backdate(5);
select pg_temp.as_alice(format('select public.mark_delivery_paid(%L, true)', (select id from r5)));
select is(pg_temp.files_rows(), 8, 'marking paid adds a row per opted-in grant');
select pg_temp.backdate(11);
create temp table g5 as select pg_temp.files(pg_temp.send(pg_temp.claim())) as g;
select is((select array_agg(x->'files'->>'paid') from jsonb_array_elements((select g from g5)) x),
  array['true', 'true', 'true'], 'a release marked paid inside its hold sends one "ready to download" email per address');
select is(pg_temp.files(pg_temp.claim()), '[]'::jsonb, '…and no second one');
select pg_temp.age_sends();
select pg_temp.as_alice(format('select public.mark_delivery_paid(%L, false)', (select id from r5)));
select is(pg_temp.files_rows(), 0, 'unmarking adds no row');
select pg_temp.as_alice(format('select public.mark_delivery_paid(%L, true)', (select id from r5)));
select pg_temp.backdate(11);
select is(pg_temp.files(pg_temp.claim()), '[]'::jsonb, 'mark, unmark, mark sends no second "ready to download"');
select is(pg_temp.files_rows(), 0, '…its rows are dropped');

select pg_temp.as_alice(format('select public.withdraw_delivery(%L)', (select id from r5)));
select pg_temp.opt_in(7, 'tok-files-live-xxxxxxxxxxxxxxxxxxxxxxxx', 'new@example.test');
create temp table r6 as select pg_temp.release('required') as id;
select pg_temp.backdate(11);
create temp table g6 as select pg_temp.files(pg_temp.send(pg_temp.claim())) as g;
select is((select array_agg(x->'files'->>'paid') from jsonb_array_elements((select g from g6)) x),
  array['false', 'false', 'false', 'false'], 'an unpaid release says ready once paid');
select pg_temp.age_sends();
select pg_temp.as_alice(format('select public.mark_delivery_paid(%L, true)', (select id from r6)));
select pg_temp.as_alice(format('select public.mark_delivery_paid(%L, false)', (select id from r6)));
select pg_temp.backdate(11);
select is(pg_temp.files(pg_temp.claim()), '[]'::jsonb, 'a paid row is dropped when the delivery is unpaid again at send time');
select pg_temp.as_alice(format('select public.mark_delivery_paid(%L, true)', (select id from r6)));
select pg_temp.backdate(11);
create temp table g7 as select pg_temp.files(pg_temp.send(pg_temp.claim())) as g;
select is((select array_agg(x->'files'->>'paid') from jsonb_array_elements((select g from g7)) x),
  array['true', 'true', 'true', 'true'], 'marking paid after a "once paid" email sends "ready to download"');
select is((select x->'files'->>'updated' from jsonb_array_elements((select g from g7)) x where x->>'to' = 'new@example.test'), 'false',
  '…which isn''t an update for an address whose only files email was about the same delivery');

-- ================================ the client sub-budget ================================
select pg_temp.age_sends();
-- 10 version and 10 files emails: both kinds count.
insert into private.email_sends (kind, recipient_email, project_id, claim_id, sent_at, delivery_id, paid)
  select case when n <= 10 then 'version_uploaded' else 'files_released' end, 'sha256:x' || n,
         '45600000-0000-0000-0000-000000000001', gen_random_uuid(), now() - interval '2 hours',
         case when n > 10 then (select id from r1) end, case when n > 10 then true end
  from generate_series(1, 20) n;
select pg_temp.release('free');
select pg_temp.backdate(11);
select is(pg_temp.files(pg_temp.claim()), '[]'::jsonb, 'with 20 client emails in the last 24 hours, a files email waits');
select is(pg_temp.files_rows(), 5, '…and its rows stay pending');
delete from private.email_sends where recipient_email like 'sha256:x%';
select pg_temp.drop_pending();

-- ================================ delivery renders ================================
select pg_temp.age_sends();
create temp table v as select pg_temp.upload() as review, null::uuid as render;
update v set render = pg_temp.upload();
select pg_temp.as_alice(format('select public.mark_delivery_render(%L, %L)', (select render from v),
  (select id from public.versions where track_id = '45610000-0000-0000-0000-00000000000a' and version_number = 1)));
select pg_temp.backdate(11);
create temp table g8 as select pg_temp.claim() as g;
select is((select count(*)::int from jsonb_array_elements((select g from g8)) x
           where x->>'kind' = 'version_uploaded' and not (x->>'client')::boolean), 1, 'a member is still emailed about a render');
select is((select array_agg(distinct (y->>'version_number')::int) from jsonb_array_elements((select g from g8)) x,
           jsonb_array_elements(x->'versions') y where (x->>'client')::boolean),
  array[(select version_number from public.versions where id = (select review from v))],
  'a client''s row for a render is dropped, and a pending row for the version before it survives the render');
select is((select count(*)::int from private.email_outbox where version_id = (select render from v)
           and recipient_access_user_id is not null and last_error = 'a delivery render is not for review'), 5,
  '…dropped as a render');

-- ================================ an archived project (#593) ================================
select pg_temp.age_sends();
create temp table r9 as select pg_temp.release('free') as id;
update public.projects set archived_at = now() where id = '45600000-0000-0000-0000-000000000001';
select pg_temp.backdate(11);
select is(pg_temp.files(pg_temp.claim()), '[]'::jsonb, 'a project archived inside the hold sends no files email');
select is((select count(*)::int from private.email_outbox where delivery_id = (select id from r9)
           and sent_at is not null and last_error = 'project archived'), 5, '…its rows are dropped as archived');
update public.projects set archived_at = null where id = '45600000-0000-0000-0000-000000000001';

-- ================================ the checks ================================
select throws_ok($$ insert into private.email_outbox (kind, recipient_user_id, project_id, delivery_id)
  values ('files_released', 'a1111111-1111-1111-1111-111111111111', '45600000-0000-0000-0000-000000000001', (select id from r1)) $$,
  '23514', null, 'a files row goes only to a client grant');
select throws_ok($$ insert into private.email_outbox (kind, recipient_access_user_id, project_id)
  values ('files_released', 'c0000000-0000-0000-0000-000000000001', '45600000-0000-0000-0000-000000000001') $$,
  '23514', null, 'a files row names its delivery');
select throws_ok($$ insert into private.email_sends (kind, recipient_email, project_id, claim_id)
  values ('files_released', 'sha256:y', '45600000-0000-0000-0000-000000000001', gen_random_uuid()) $$,
  '23514', null, 'a files email''s log entry records its delivery and state');

select * from finish();
rollback;
