-- A storage cap per workspace (#573, ADR 0027). Run: npm run db:test
-- Reservations before signing (the limit, never shrinking, one workspace at a time, only the caller's own folders),
-- finishes that need their live reservation at its exact size, deletes that keep counting until the worker sees the
-- objects gone (raw-API deletes and cascades too), abandoned uploads checked twice, and a ledger only the worker clears.
begin;
create extension if not exists pgtap with schema extensions;
select plan(62);

delete from vault.secrets where name in ('audio_worker_key', 'audio_work_url');
select vault.create_secret('test-key', 'audio_worker_key');

-- Alice and Bob, each with a studio; Alice's project P with track T.
select public.invite_user('alice@example.test'), public.invite_user('bob@example.test');
insert into auth.users (id, email, aud, role, is_anonymous) values
  ('a1111111-1111-1111-1111-111111111111', 'alice@example.test', 'authenticated', 'authenticated', false),
  ('b2222222-2222-2222-2222-222222222222', 'bob@example.test',   'authenticated', 'authenticated', false);
create temp table ws (who text primary key, id uuid);
insert into ws select 'a', workspace_id from public.workspace_members where user_id = 'a1111111-1111-1111-1111-111111111111';
insert into ws select 'b', workspace_id from public.workspace_members where user_id = 'b2222222-2222-2222-2222-222222222222';
grant select on ws to authenticated;
insert into public.projects (id, workspace_id, created_by, title)
  select '5c000000-0000-0000-0000-00000000000a', id, 'a1111111-1111-1111-1111-111111111111', 'P' from ws where who = 'a';
insert into public.tracks (id, workspace_id, created_by, title, project_id)
  select '5c000000-0000-0000-0000-0000000000a1', id, 'a1111111-1111-1111-1111-111111111111', 'T',
         '5c000000-0000-0000-0000-00000000000a' from ws where who = 'a';
update public.workspaces set storage_limit_bytes = 1000 where id = (select id from ws where who = 'a');

create function pg_temp.login_as(uid uuid) returns void language sql as $$
  select set_config('role', 'authenticated', true),
         set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
$$;
-- A version key of track T in Alice's folder, a fixed uuid per name.
create function pg_temp.vkey(n int, name text) returns text language sql as $$
  select (select id from ws where who = 'a') || '/5c000000-0000-0000-0000-0000000000a1/v' || n || '-'
         || md5(name)::uuid || '.wav';
$$;
create function pg_temp.reserve(k text, size bigint) returns void language sql as $$
  select public.reserve_storage(jsonb_build_array(jsonb_build_object('key', k, 'size', size)));
$$;
create function pg_temp.add(n int, k text, size bigint) returns void language sql as $$
  insert into public.versions (track_id, version_number, object_key, original_filename, name, mime_type, size_bytes)
  values ('5c000000-0000-0000-0000-0000000000a1', n, k, 'a.wav', 'a', 'audio/wav', size);
$$;
-- Past the grants (as the test runner): a refused call alone proves nothing.
create function pg_temp.used(who text) returns bigint language sql security definer as $$
  select private.storage_used((select id from ws where ws.who = used.who));
$$;
create function pg_temp.row(k text) returns private.storage_pending language sql security definer as $$
  select * from private.storage_pending where object_key = k;
$$;
create function pg_temp.due(k text) returns void language sql security definer as $$
  update private.storage_pending set check_after = now() - interval '1 second' where object_key = k;
$$;
create function pg_temp.pending(who text) returns bigint language sql security definer as $$
  select count(*) from private.storage_pending where workspace_id = (select id from ws where ws.who = pending.who);
$$;

-- ---------- Reserve ----------
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select lives_ok($$ select pg_temp.reserve(pg_temp.vkey(1, 'one'), 600) $$, 'a member reserves room for an upload');
select is((pg_temp.row(pg_temp.vkey(1, 'one'))).reason, 'upload', 'the reservation is an upload row');
select ok((select count(*) from pg_locks where locktype = 'advisory' and pid = pg_backend_pid() and granted) > 0,
  'reserving takes the workspace''s lock');
select is(pg_temp.used('a'), 600::bigint, 'an unfinished upload counts');
select throws_ok($$ select pg_temp.reserve(pg_temp.vkey(2, 'two'), 401) $$, 'MX507', 'Not enough room',
  'an upload past the limit is refused before signing');
select is(pg_temp.row(pg_temp.vkey(2, 'two')), null, 'and nothing is reserved for it');
select lives_ok($$ select pg_temp.reserve(pg_temp.vkey(2, 'two'), 400) $$, 'one that fits exactly is reserved');
select lives_ok($$ select pg_temp.reserve(pg_temp.vkey(1, 'one'), 1) $$, 're-reserving a key smaller succeeds…');
select is((pg_temp.row(pg_temp.vkey(1, 'one'))).size_bytes, 600::bigint, '…but the reservation never shrinks');
select throws_ok($$ select pg_temp.reserve(pg_temp.vkey(1, 'one'), 601) $$, 'MX507', 'Not enough room',
  'growing a reservation needs room too');
select throws_ok(
  $$ select public.reserve_storage(jsonb_build_array(jsonb_build_object('key', 'elsewhere/a.wav', 'size', 1))) $$,
  '22023', 'Invalid upload', 'a key outside the server''s formats is refused');
select throws_ok(
  $$ select public.reserve_storage(jsonb_build_array(jsonb_build_object('key', pg_temp.vkey(1, 'x'), 'size', 0))) $$,
  '22023', 'Invalid upload', 'a size of 0 is refused');
reset role;
select pg_temp.login_as('b2222222-2222-2222-2222-222222222222');
select throws_ok($$ select pg_temp.reserve(pg_temp.vkey(1, 'bob'), 1) $$, '22023', 'Invalid upload',
  'another studio can''t reserve in Alice''s folder');
select throws_ok(
  $$ select public.reserve_storage(jsonb_build_array(jsonb_build_object('key',
       (select id from ws where who = 'b') || '/5c000000-0000-0000-0000-0000000000a1/v1-' || gen_random_uuid() || '.wav', 'size', 1))) $$,
  '22023', 'Invalid upload', 'nor name Alice''s track under its own workspace');
select throws_ok($$ delete from private.storage_pending $$, '42501', null, 'a member can''t touch the ledger');
select throws_ok($$ update public.workspaces set storage_limit_bytes = 1e12 $$, '42501', null,
  'a member can''t raise their limit');
select is(public.audio_storage_gone('wrong-key', pg_temp.vkey(1, 'one'), gen_random_uuid()), null,
  'the worker''s function does nothing without its key');
reset role;
select is(pg_temp.used('a'), 1000::bigint, 'Alice''s reservations still count after those attempts');

-- ---------- Finish ----------
update public.workspaces set storage_limit_bytes = 100000 where id = (select id from ws where who = 'a');
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select throws_ok($$ select pg_temp.add(1, pg_temp.vkey(1, 'unreserved'), 5) $$, 'MX410', null,
  'a version without a reservation is refused');
select throws_ok($$ select pg_temp.add(1, pg_temp.vkey(1, 'one'), 5) $$, 'MX410', null,
  'a version claiming a smaller file than it reserved is refused');
select throws_ok(
  $$ select pg_temp.add(1, (select id from ws where who = 'a') || '/5c000000-0000-0000-0000-0000000000a9/v1-' || gen_random_uuid() || '.wav', 5) $$,
  '23514', null, 'a version whose file isn''t in its own track''s folder is refused');
select lives_ok($$ select pg_temp.add(1, pg_temp.vkey(1, 'one'), 600) $$, 'a version with its reservation is saved');
select is(pg_temp.row(pg_temp.vkey(1, 'one')), null, 'and takes the reservation with it');
select is(pg_temp.used('a'), 1000::bigint, 'the bytes are counted once, now by the version');
select throws_ok($$ select pg_temp.reserve(pg_temp.vkey(1, 'one'), 600) $$, 'MX410', null,
  'a saved version''s key can''t be reserved again');
reset role;
select pg_temp.due(pg_temp.vkey(2, 'two'));
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select throws_ok($$ select pg_temp.add(2, pg_temp.vkey(2, 'two'), 400) $$, 'MX410', null,
  'a finish is refused once its upload row is due to the worker');
select throws_ok($$ select pg_temp.reserve(pg_temp.vkey(2, 'two'), 400) $$, 'MX410', null,
  'and so is a re-sign');
reset role;
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select pg_temp.reserve(pg_temp.vkey(2, 'leased'), 10);
reset role;
update private.storage_pending set claimed_until = now() + interval '1 minute' where object_key = pg_temp.vkey(2, 'leased');
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select throws_ok($$ select pg_temp.add(2, pg_temp.vkey(2, 'leased'), 10) $$, 'MX410', null,
  'a finish is refused while the worker holds the row');
-- An extra file needs its reservation too: the per-project cap stops being advisory.
select throws_ok(
  $$ select * from public.add_delivery_file('5c000000-0000-0000-0000-00000000000a',
       (select id from ws where who = 'a') || '/5c000000-0000-0000-0000-00000000000a/files/' || gen_random_uuid(), 'x.zip', 5, repeat('a', 64)) $$,
  'MX410', null, 'an extra file without a reservation is refused');
select results_eq($$ select used_bytes, limit_bytes, pending_delete_bytes, held_bytes from public.workspace_storage((select id from ws where who = 'a')) $$,
  $$ values (1010::bigint, 100000::bigint, 0::bigint, 410::bigint) $$, 'a member reads their studio''s usage, uploads not finished apart');
reset role;
select pg_temp.login_as('b2222222-2222-2222-2222-222222222222');
select throws_ok($$ select * from public.workspace_storage((select id from ws where who = 'a')) $$, '42501', null,
  'another studio can''t read it');
reset role;

-- ---------- Cancel (RG 2026-12-08: a cancelled upload stops counting at once) ----------
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select set_config('t.before', pg_temp.used('a')::text, true);
select pg_temp.reserve(pg_temp.vkey(2, 'cancelled'), 300);
select public.cancel_upload(array[pg_temp.vkey(2, 'cancelled')]);
select is(pg_temp.used('a'), current_setting('t.before')::bigint, 'a cancelled upload stops counting at once');
select ok((pg_temp.row(pg_temp.vkey(2, 'cancelled'))).reason = 'delete'
          and (pg_temp.row(pg_temp.vkey(2, 'cancelled'))).check_after > now() + interval '60 minutes',
  'and is deleted once every PUT URL for it has expired, so a late PUT doesn''t stay');
select throws_ok($$ select pg_temp.add(2, pg_temp.vkey(2, 'cancelled'), 300) $$, 'MX410', null,
  'a finish after the cancel is refused');
select throws_ok($$ select pg_temp.reserve(pg_temp.vkey(2, 'cancelled'), 300) $$, 'MX410', null,
  'and so is a re-sign');
-- Cancel-then-PUT can't grow without bound: what's stored plus what was cancelled in the last 2 hours stays under
-- twice the limit (100000 here).
select pg_temp.reserve(pg_temp.vkey(2, 'r1'), 90000);
select public.cancel_upload(array[pg_temp.vkey(2, 'r1')]);
select pg_temp.reserve(pg_temp.vkey(2, 'r2'), 90000);
select public.cancel_upload(array[pg_temp.vkey(2, 'r2')]);
select throws_ok($$ select pg_temp.reserve(pg_temp.vkey(2, 'r3'), 90000) $$, 'MX507', null,
  'reserving again after cancelling twice the limit''s worth is refused');
select lives_ok($$ select pg_temp.reserve(pg_temp.vkey(2, 'r4'), 10000) $$, 'an upload that fits under both still goes');
select public.cancel_upload(array[pg_temp.vkey(2, 'r4')]);
reset role;
select pg_temp.login_as('b2222222-2222-2222-2222-222222222222');
select throws_ok($$ select public.cancel_upload(array[pg_temp.vkey(6, 'alice')]) $$, '22023', null,
  'another studio can''t cancel Alice''s uploads');
reset role;

-- ---------- Delete ----------
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select pg_temp.reserve(pg_temp.vkey(2, 'v2'), 70);
select pg_temp.add(2, pg_temp.vkey(2, 'v2'), 70);
-- Through the raw API, not delete_version: nothing in the app runs.
delete from public.versions where object_key = pg_temp.vkey(2, 'v2');
reset role;
select is((pg_temp.row(pg_temp.vkey(2, 'v2'))).reason, 'delete', 'a raw-API delete writes a delete row');
select is((pg_temp.row(pg_temp.vkey(2, 'v2'))).size_bytes, 70::bigint, 'with the file''s size');
select ok((pg_temp.row(pg_temp.vkey(2, 'v2'))).check_after <= now(), 'due at once');
select is((pg_temp.row(private.preview_key_for(pg_temp.vkey(2, 'v2')))).size_bytes, 0::bigint,
  'a version with no saved preview still writes a row for its preview key (a worker may have stored it unrecorded)');
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select is((select pending_delete_bytes from public.workspace_storage((select id from ws where who = 'a'))), 70::bigint,
  'the usage names the deletes the worker will clear soon');
reset role;
select is(pg_temp.used('a'), 1080::bigint, 'and the bytes still count until the worker deletes them');
-- A row whose key names Bob's workspace (written past every check, as legacy data could be) writes nothing for Bob.
set local session_replication_role = replica;  -- past the insert triggers
insert into public.versions (track_id, version_number, object_key, original_filename, name, mime_type, size_bytes)
  select '5c000000-0000-0000-0000-0000000000a1', 3,
         (select id from ws where who = 'b') || '/5c000000-0000-0000-0000-0000000000a1/v3-' || gen_random_uuid() || '.wav',
         'a.wav', 'a', 'audio/wav', 9;
set local session_replication_role = origin;
delete from public.versions where version_number = 3 and track_id = '5c000000-0000-0000-0000-0000000000a1';
select is(pg_temp.pending('b'), 0::bigint, 'deleting a version whose key names another studio writes nothing for it');

-- ---------- The worker ----------
select is(jsonb_array_length(public.audio_claim_storage('test-key', 100)), 3,
  'the worker claims the due rows (the two deletes and the due upload), not the leased one');
select is(public.audio_claim_storage('test-key', 100), '[]'::jsonb, 'claimed rows aren''t handed out twice');
select is(public.audio_storage_gone('test-key', pg_temp.vkey(2, 'v2'), gen_random_uuid()), 'lost',
  'a stale claim changes nothing');
select is(public.audio_storage_gone('test-key', pg_temp.vkey(2, 'v2'), (pg_temp.row(pg_temp.vkey(2, 'v2'))).claim_id), 'gone',
  'once the object is gone, its delete row goes');
select is(pg_temp.used('a'), 1010::bigint, 'and stops counting');
select set_config('t.used', pg_temp.used('a')::text, true);
select set_config('t.two', (pg_temp.row(pg_temp.vkey(2, 'two'))).size_bytes::text, true);
select is(public.audio_storage_gone('test-key', pg_temp.vkey(2, 'two'), (pg_temp.row(pg_temp.vkey(2, 'two'))).claim_id), 'rechecked',
  'an abandoned upload is checked, then kept for a second pass');
select ok((pg_temp.row(pg_temp.vkey(2, 'two'))).reason = 'delete' and (pg_temp.row(pg_temp.vkey(2, 'two'))).check_after > now() + interval '23 hours',
  'as a delete row due 24 hours later, for a PUT that landed late');
select ok(current_setting('t.two')::bigint > 0 and pg_temp.used('a') = current_setting('t.used')::bigint - current_setting('t.two')::bigint,
  'and it stops counting at the check: its PUT URLs expired long before');
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select is((select pending_delete_bytes from public.workspace_storage((select id from ws where who = 'a'))), 0::bigint,
  'nothing is named as clearing in minutes');
reset role;

-- ---------- Track, project and workspace deletes ----------
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select pg_temp.reserve(pg_temp.vkey(7, 'in flight'), 500);
delete from public.tracks where id = '5c000000-0000-0000-0000-0000000000a1';
reset role;
select is((pg_temp.row(pg_temp.vkey(7, 'in flight'))).size_bytes, 0::bigint,
  'a track delete (Cancel all) cancels the uploads in flight in its folder: they stop counting');
select ok((pg_temp.row(pg_temp.vkey(7, 'in flight'))).reason = 'delete'
          and (pg_temp.row(pg_temp.vkey(7, 'in flight'))).check_after > now() + interval '60 minutes',
  'and the worker deletes them after the last PUT URL expires');
select is((pg_temp.row(pg_temp.vkey(1, 'one'))).reason, 'delete', 'a track delete''s cascade writes its versions'' delete rows');
select is((pg_temp.row((select id from ws where who = 'a') || '/5c000000-0000-0000-0000-0000000000a1/')).size_bytes, 0::bigint,
  'and one size-0 row for the track''s folder');
select ok((select bool_and(workspace_id = (select id from ws where who = 'a')) from private.storage_pending
           where split_part(object_key, '/', 2) = '5c000000-0000-0000-0000-0000000000a1'),
  'every row has Alice''s workspace, taken from the key');
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
delete from public.projects where id = '5c000000-0000-0000-0000-00000000000a';
reset role;
select isnt(pg_temp.row((select id from ws where who = 'a') || '/5c000000-0000-0000-0000-00000000000a/files/'), null,
  'a project delete writes a row for its extra files'' folder');
select is(pg_temp.used('a'), 610::bigint, 'nothing deleted stops counting before the worker');
delete from public.workspaces where id = (select id from ws where who = 'a');
select ok(pg_temp.pending('a') > 0, 'a deleted workspace''s rows outlive it, so the worker still removes its objects');

select * from finish();
rollback;
