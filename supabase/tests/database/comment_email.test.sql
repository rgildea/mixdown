-- Notification email outbox (ADR 0014, #116). Run: npm run db:test
begin;
create extension if not exists pgtap with schema extensions;
select plan(61);
\ir helpers/app_reserves_storage.psql

-- A known key for this test (the seed's local key is put back by the rollback).
delete from vault.secrets where name in ('email_worker_key', 'email_drain_url');
select vault.create_secret('test-key', 'email_worker_key');

-- Alice and Gina: studio A. Bob: studio B. Carol: a client with an active grant on Alice's track.
select public.invite_user('alice@example.test'), public.invite_user('gina@example.test'), public.invite_user('bob@example.test');
insert into auth.users (id, email, aud, role, is_anonymous) values
  ('a1111111-1111-1111-1111-111111111111', 'alice@example.test', 'authenticated', 'authenticated', false),
  ('a7777777-7777-7777-7777-777777777777', 'gina@example.test',  'authenticated', 'authenticated', false),
  ('b2222222-2222-2222-2222-222222222222', 'bob@example.test',   'authenticated', 'authenticated', false),
  ('c3333333-3333-3333-3333-333333333333', null,                 'authenticated', 'authenticated', true);
insert into public.workspace_members (workspace_id, user_id, role)
select workspace_id, 'a7777777-7777-7777-7777-777777777777', 'member'
from public.workspace_members where user_id = 'a1111111-1111-1111-1111-111111111111';
-- Each fixture track is a single: its project shares its id (ADR 0017).
insert into public.projects (id, workspace_id, created_by, title)
select s.id, m.workspace_id, m.user_id, s.title
from public.workspace_members m,
     (values ('5a000000-0000-0000-0000-00000000000a'::uuid, 'Track A'), ('5a000000-0000-0000-0000-0000000000a2'::uuid, 'Track A2')) s(id, title)
where m.user_id = 'a1111111-1111-1111-1111-111111111111';
insert into public.tracks (id, workspace_id, created_by, title, project_id)
  select id, workspace_id, created_by, title, id from public.projects p
  where p.created_at = now() and not exists (select 1 from public.tracks s where s.id = p.id);
-- #138: the version-number trigger checks membership with no bypass, so fixtures insert versions as their owner.
select set_config('request.jwt.claims', json_build_object('sub', 'a1111111-1111-1111-1111-111111111111', 'role', 'authenticated')::text, true);
insert into public.versions (id, track_id, object_key, original_filename, name, mime_type, size_bytes, created_by) values
  ('7a000000-0000-0000-0000-00000000000a', '5a000000-0000-0000-0000-00000000000a', 'k/a.wav', 'a.wav', 'a', 'audio/wav', 10, 'a1111111-1111-1111-1111-111111111111'),
  ('7a000000-0000-0000-0000-0000000000a2', '5a000000-0000-0000-0000-0000000000a2', 'k/a2.wav', 'a.wav', 'a', 'audio/wav', 10, 'a1111111-1111-1111-1111-111111111111');
select set_config('request.jwt.claims', '', true);
insert into public.share_links (project_id, token, created_by) values
  ('5a000000-0000-0000-0000-00000000000a', 'tok-mail-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxx', 'a1111111-1111-1111-1111-111111111111');

create function pg_temp.login_as(uid uuid) returns void language sql as $$
  select set_config('role', 'authenticated', true),
         set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
$$;
-- A comment as the test runner (the triggers still run). Returns its id.
create function pg_temp.comment(author uuid, body text, track uuid default '5a000000-0000-0000-0000-00000000000a') returns uuid language sql as $$
  insert into public.comments (track_id, version_id, at_ms, body, author_user_id, author_name)
  values (track, case track when '5a000000-0000-0000-0000-00000000000a' then '7a000000-0000-0000-0000-00000000000a'::uuid
                          else '7a000000-0000-0000-0000-0000000000a2'::uuid end, 42000, body, author, 'C')
  returning id
$$;
create function pg_temp.claim(lim int default 50) returns jsonb language sql as $$
  select public.email_claim_batch('test-key', lim) $$;
create function pg_temp.backdate(mins int) returns void language sql as $$
  update private.email_outbox set created_at = now() - make_interval(mins => mins) where sent_at is null $$;
create function pg_temp.pending() returns int language sql as $$
  select count(*)::int from private.email_outbox where sent_at is null $$;
create function pg_temp.reset() returns void language sql as $$
  delete from private.email_outbox; delete from private.email_sends; $$;
create function pg_temp.lock_held() returns boolean language sql as $$
  select exists (select 1 from pg_locks where locktype = 'advisory' and pid = pg_backend_pid() and granted
                 and objid = hashtext('mixdown.email_claim_batch')::oid) $$;
-- Groups for one recipient in a claim result.
create function pg_temp.for_user(res jsonb, uid uuid) returns jsonb language sql as $$
  select coalesce(jsonb_agg(g), '[]'::jsonb) from jsonb_array_elements(res) g where g->>'recipient_user_id' = uid::text $$;
-- Fake past emails in the send log.
create function pg_temp.sent(n int, uid uuid, ago interval default interval '1 hour') returns void language sql as $$
  insert into private.email_sends (kind, recipient_user_id, track_id, claim_id, sent_at)
  select 'client_commented', uid, gen_random_uuid(), gen_random_uuid(), now() - ago from generate_series(1, n) $$;

-- The fixture's versions queued new-version emails for the other member (#286, tested in version_email.test.sql).
delete from private.email_outbox where kind = 'version_uploaded';

select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select public.redeem_share_link('tok-mail-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxx');
reset role;

-- ================================ grants ================================
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select throws_ok($$ select count(*) from private.email_outbox $$, '42501', null, 'an active grantee cannot read the outbox');
select throws_ok($$ select count(*) from private.email_sends $$, '42501', null, 'an active grantee cannot read the send log');
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select throws_ok($$ select count(*) from private.email_outbox $$, '42501', null, 'a studio member cannot read the outbox');
select throws_ok($$ insert into private.email_outbox (kind, recipient_email, track_id) values ('client_commented', 'x@example.test', '5a000000-0000-0000-0000-00000000000a') $$,
  '42501', null, 'a studio member cannot write the outbox');
reset role;
set local role anon;
select throws_ok($$ select count(*) from private.email_outbox $$, '42501', null, 'anon cannot read the outbox');
select throws_ok($$ delete from private.email_sends $$, '42501', null, 'anon cannot touch the send log');
select is(public.email_claim_batch('wrong-key', 50), '[]'::jsonb, 'anon with a wrong key claims nothing');
reset role;

-- ================================ trigger ================================
select pg_temp.comment('c3333333-3333-3333-3333-333333333333', 'one');
select is(pg_temp.pending(), 2, 'a client comment adds one row per studio member (Alice and Gina)');
select pg_temp.comment('a1111111-1111-1111-1111-111111111111', 'studio note');
select is(pg_temp.pending(), 2, 'a studio comment adds none');

-- ================================ key ================================
select pg_temp.backdate(11);
select is(public.email_claim_batch('wrong-key', 50), '[]'::jsonb, 'a wrong key claims nothing');
select is(public.email_claim_batch(null, 50), '[]'::jsonb, 'a missing key claims nothing');
select ok(not pg_temp.lock_held(), 'a wrong-key claim never takes the advisory lock');
select is(pg_temp.pending(), 2, '…and leaves the rows unsent');

-- ================================ window and grouping ================================
select pg_temp.reset();
select pg_temp.comment('c3333333-3333-3333-3333-333333333333', 'first');
select pg_temp.comment('c3333333-3333-3333-3333-333333333333', 'second');
select pg_temp.comment('c3333333-3333-3333-3333-333333333333', 'third');
select pg_temp.backdate(9);
select is(pg_temp.claim(), '[]'::jsonb, 'window: nothing goes out before the first comment is 10 minutes old');
select pg_temp.backdate(10);
create temp table c1 as select pg_temp.claim() as r;
select ok(pg_temp.lock_held(), 'a right-key claim holds the advisory lock');
select is(jsonb_array_length((select r from c1)), 2, 'window closed: one email each for Alice and Gina');
select is(jsonb_array_length(pg_temp.for_user((select r from c1), 'a1111111-1111-1111-1111-111111111111')->0->'comments'), 3,
  'all three comments are in one email');
select is(pg_temp.for_user((select r from c1), 'a1111111-1111-1111-1111-111111111111')->0->>'to', 'alice@example.test',
  'the address is read at claim time');
select is(pg_temp.claim(), '[]'::jsonb, 'a second claim straight after gets none of the leased rows');

-- A comment posted while the first email is being sent keeps its own row.
create temp table late as select pg_temp.comment('c3333333-3333-3333-3333-333333333333', 'late') as id;
select public.email_mark_sent('test-key', ((select r from c1)->0->>'claim_id')::uuid,
  array(select jsonb_array_elements_text(g->'outbox_ids')::uuid from jsonb_array_elements((select r from c1)) g));
select is(pg_temp.pending(), 2, 'mark sent leaves the late comment''s rows unsent');
select is((select count(*)::int from private.email_outbox where sent_at is null and comment_id = (select id from late)), 2,
  '…the late comment, for both members');

-- Stale claim ids change nothing.
select pg_temp.backdate(11);
create temp table c2 as select pg_temp.claim() as r;
select is(c2.r, '[]'::jsonb, 'gap: a recipient and track mailed under 10 minutes ago is held, even with the window closed') from c2;
update private.email_sends set sent_at = now() - interval '11 minutes';
create temp table c3 as select pg_temp.claim() as r;
select is(jsonb_array_length((select r from c3)), 2, 'after the gap, the late comment goes out');
select public.email_mark_sent('test-key', gen_random_uuid(),
  array(select jsonb_array_elements_text(g->'outbox_ids')::uuid from jsonb_array_elements((select r from c3)) g));
select is(pg_temp.pending(), 2, 'mark sent with a stale claim id changes nothing');

-- ================================ failure and backoff ================================
select public.email_mark_failed('test-key', ((select r from c3)->0->>'claim_id')::uuid,
  array(select jsonb_array_elements_text((select r from c3)->0->'outbox_ids')::uuid),
  ((select r from c3)->0->>'send_id')::uuid, 'smtp down');
select is((select count(*)::int from private.email_sends where id = ((select r from c3)->0->>'send_id')::uuid), 0,
  'a failed send deletes its own email_sends entry');
select is((select count(*)::int from private.email_sends where id = ((select r from c3)->1->>'send_id')::uuid), 1,
  '…and only its own: the other email of the claim keeps its entry');
update private.email_sends set sent_at = now() - interval '11 minutes';
select is(pg_temp.claim(), '[]'::jsonb, 'a failed row is not claimable before its next_attempt_at');
update private.email_outbox set next_attempt_at = now() where sent_at is null;
select is(jsonb_array_length(pg_temp.claim()), 1, 'it is claimable after (the other one is still leased)');

-- ================================ release (skipped at the deadline, or every comment deleted) ================================
select pg_temp.reset();
select pg_temp.comment('c3333333-3333-3333-3333-333333333333', 'release');
select pg_temp.backdate(11);
create temp table r1 as select pg_temp.claim() as r;
create temp table g0 as select ((select r from r1)->0->>'claim_id')::uuid as claim, ((select r from r1)->0->>'send_id')::uuid as send,
  array(select jsonb_array_elements_text((select r from r1)->0->'outbox_ids')::uuid) as ids,
  (select r from r1)->0->>'recipient_user_id' as uid;
select public.email_release('wrong-key', claim, ids, send) from g0;
select is((select count(*)::int from private.email_sends where id = (select send from g0)), 1, 'release with a wrong key changes nothing');
select public.email_release('test-key', gen_random_uuid(), ids, send) from g0;
select is((select count(*)::int from private.email_sends where id = (select send from g0)), 1, 'release with a stale claim id changes nothing');
select public.email_release('test-key', claim, ids, send) from g0;
select is((select count(*)::int from private.email_sends where id = (select send from g0)), 0,
  'release deletes the group''s email_sends entry (no cap spent)');
select is((select count(*)::int from private.email_sends where id = ((select r from r1)->1->>'send_id')::uuid), 1,
  '…and only its own');
select ok((select bool_and(claimed_until is null and claim_id is null and attempts = 0 and sent_at is null)
           from private.email_outbox, g0 where id = any(g0.ids)),
  'release clears the lease and gives the attempt back');
select is(pg_temp.claim()->0->>'recipient_user_id', (select uid from g0),
  'a released group is claimable again at once (no 10-minute gap started)');

-- ================================ lease ================================
select pg_temp.reset();
select pg_temp.comment('c3333333-3333-3333-3333-333333333333', 'lease');
select pg_temp.backdate(11);
select is(jsonb_array_length(pg_temp.claim()), 2, 'claimed');
update private.email_outbox set claimed_until = now() - interval '1 second';
update private.email_sends set sent_at = now() - interval '11 minutes';
select is(jsonb_array_length(pg_temp.claim()), 2, 'an expired lease frees its rows for the next claim');

-- ================================ attempts and held rows ================================
select pg_temp.reset();
select pg_temp.comment('c3333333-3333-3333-3333-333333333333', 'gave up');
select pg_temp.backdate(30);
update private.email_outbox set attempts = 5;
select pg_temp.comment('c3333333-3333-3333-3333-333333333333', 'fresh');
select is(pg_temp.claim(), '[]'::jsonb, 'a row that gave up doesn''t open the window for a fresh one');
-- The rows waiting on a backoff don't open it either.
update private.email_outbox set attempts = 1, next_attempt_at = now() + interval '1 hour' where comment_id in
  (select id from public.comments where body = 'gave up');
select is(pg_temp.claim(), '[]'::jsonb, 'a row waiting on its backoff doesn''t open the window for a fresh one');
select is((select max(attempts) from private.email_outbox where comment_id in (select id from public.comments where body = 'fresh')), 0,
  'held rows keep their attempts');

-- ================================ per-recipient cap (a budget) ================================
select pg_temp.reset();
select pg_temp.comment('c3333333-3333-3333-3333-333333333333', 'cap A');
select pg_temp.comment('c3333333-3333-3333-3333-333333333333', 'cap A2', '5a000000-0000-0000-0000-0000000000a2');
select pg_temp.backdate(11);
select pg_temp.sent(19, 'a1111111-1111-1111-1111-111111111111');
select pg_temp.sent(20, 'a7777777-7777-7777-7777-777777777777');
create temp table cap as select pg_temp.claim() as r;
select is(jsonb_array_length(pg_temp.for_user((select r from cap), 'a1111111-1111-1111-1111-111111111111')), 1,
  'a recipient with 19 emails in 24 h gets exactly one more, with two tracks waiting');
select is(jsonb_array_length(pg_temp.for_user((select r from cap), 'a7777777-7777-7777-7777-777777777777')), 0,
  'a recipient at 20 gets none');
select is((select max(attempts) from private.email_outbox where recipient_user_id = 'a7777777-7777-7777-7777-777777777777'), 0,
  '…and their held rows keep their attempts');
-- Deleting the comments doesn't reset the cap.
delete from public.comments where body in ('cap A', 'cap A2');
select pg_temp.comment('c3333333-3333-3333-3333-333333333333', 'after delete');
select pg_temp.backdate(11);
select is(jsonb_array_length(pg_temp.for_user(pg_temp.claim(), 'a7777777-7777-7777-7777-777777777777')), 0,
  'the cap still holds after the sent comments are deleted');

-- ================================ total cap (a budget) ================================
select pg_temp.reset();
select pg_temp.sent(50, gen_random_uuid());
select pg_temp.comment('c3333333-3333-3333-3333-333333333333', 'total');
select pg_temp.backdate(11);
select is(pg_temp.claim(), '[]'::jsonb, 'with 50 emails in the last 24 h (to anyone), nothing goes out');
delete from private.email_sends where id = (select id from private.email_sends limit 1);
select pg_temp.comment('c3333333-3333-3333-3333-333333333333', 'total two', '5a000000-0000-0000-0000-0000000000a2');
select pg_temp.backdate(11);
select is(jsonb_array_length(pg_temp.claim()), 1, 'with 49, exactly one email goes out, with four waiting');
select pg_temp.reset();
select pg_temp.sent(50, gen_random_uuid(), interval '25 hours');
select pg_temp.comment('c3333333-3333-3333-3333-333333333333', 'rolling');
select pg_temp.backdate(11);
select is(jsonb_array_length(pg_temp.claim()), 2, 'the caps are a rolling 24 hours');

-- ================================ p_limit, deletes, members, content ================================
select pg_temp.reset();
select pg_temp.comment('c3333333-3333-3333-3333-333333333333', 'limit one');
select pg_temp.comment('c3333333-3333-3333-3333-333333333333', 'limit two');
select pg_temp.backdate(11);
select is((select sum(jsonb_array_length(g->'outbox_ids'))::int from jsonb_array_elements(pg_temp.claim(1)) g), 1,
  'p_limit caps the rows handed out');

select pg_temp.reset();
create temp table gone as select pg_temp.comment('c3333333-3333-3333-3333-333333333333', 'to delete') as id;
delete from public.comments where id = (select id from gone);
select is(pg_temp.pending(), 0, 'a deleted comment leaves no outbox row');

select pg_temp.comment('c3333333-3333-3333-3333-333333333333', 'edited later');
update public.comments set body = 'edited text' where body = 'edited later';
select pg_temp.backdate(11);
delete from public.workspace_members where user_id = 'a7777777-7777-7777-7777-777777777777';
create temp table c9 as select pg_temp.claim() as r;
select is(jsonb_array_length((select r from c9)), 1, 'a recipient who left the workspace gets nothing');
select is((select count(*)::int from private.email_outbox where recipient_user_id = 'a7777777-7777-7777-7777-777777777777' and sent_at is null), 0,
  '…and their rows are dropped');
select is((select r from c9)->0->'comments'->0->>'body', 'edited text', 'the email has the comment''s current text');
select is((select r from c9)->0->>'track_title', 'Track A', 'and the track''s title');

-- ================================ track delete (ADR 0016) ================================
select pg_temp.comment('c3333333-3333-3333-3333-333333333333', 'pending at delete');
select is((select count(*)::int from private.email_sends where track_id = '5a000000-0000-0000-0000-00000000000a') > 0, true,
  'before: the track has a send log entry');
delete from public.tracks where id = '5a000000-0000-0000-0000-00000000000a';
select is((select count(*)::int from private.email_outbox where track_id = '5a000000-0000-0000-0000-00000000000a'), 0,
  'deleting a track drops its pending rows');
select is((select count(*)::int from private.email_sends where track_id = '5a000000-0000-0000-0000-00000000000a') > 0, true,
  '…and keeps its send log entries (the caps stay)');

-- ================================ pg_net ================================
select ok(not has_function_privilege('anon', 'private.email_drain_tick()', 'execute')
      and not has_function_privilege('authenticated', 'private.email_drain_tick()', 'execute'),
  'nobody but the job can run the drain tick (the only caller of pg_net)');
-- Every function that reaches pg_net, directly or through another function (by name in its source), outside the net
-- schema itself.
create temp table reach as
  with recursive reach(oid) as (
    select p.oid from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname <> 'net' and p.prosrc ilike '%net.http%'
    union
    select p.oid from pg_proc p join pg_namespace n on n.oid = p.pronamespace, reach r
    join pg_proc rp on rp.oid = r.oid join pg_namespace rn on rn.oid = rp.pronamespace
    where n.nspname <> 'net' and p.prosrc ilike '%' || rn.nspname || '.' || rp.proname || '%')
  select oid from reach;
-- None may be callable by anon or authenticated, in any schema. Trigger functions can't be called directly (Supabase's
-- webhook and pg_net grant helpers are two), so they're checked by where they fire instead (next test).
select is((select count(*)::int from reach r join pg_proc p on p.oid = r.oid
           where p.prorettype not in ('trigger'::regtype, 'event_trigger'::regtype)
             and (has_function_privilege('anon', r.oid, 'execute') or has_function_privilege('authenticated', r.oid, 'execute'))), 0,
  'no API-callable function reaches pg_net, directly or through another function');
-- A trigger fires for whoever writes the row, also through a cascade (a comment inserts into private.email_outbox) or
-- an anonymous signup (auth.users): no trigger on any table may reach pg_net (a client posting a comment must not make
-- the database send a request). If one is ever wanted, allowlist that table here.
select is((select count(*)::int from pg_trigger t where t.tgfoid in (select oid from reach)), 0,
  'no trigger on any table reaches pg_net');
-- pg_net's own grants to anon/authenticated stay (Supabase made them; ADR 0014), so `net` must never be an API schema.
-- Hosted may set this on the authenticator role. The local stack passes config.toml's list to PostgREST instead (the
-- unit test api-schemas.spec.ts checks it), so without a role setting this is a skip, not a vacuous pass.
select case when exists (select 1 from pg_roles, unnest(rolconfig) c where rolname = 'authenticator' and c ilike 'pgrst.db_schemas=%')
  then ok(not exists (select 1 from pg_roles, unnest(rolconfig) c
                      where rolname = 'authenticator' and c ilike 'pgrst.db_schemas=%' and c ~* '(^|[=,\s])net(,|\s|$)'),
          'net is not an exposed API schema (authenticator role setting)')
  else skip('no pgrst.db_schemas role setting here: config.toml sets the exposed schemas (unit test)', 1) end;
create temp table q as select count(*)::int as n from net.http_request_queue;
select private.email_drain_tick();
select is((select count(*)::int from net.http_request_queue), (select n from q), 'without email_drain_url in Vault the tick calls nothing');
select is((select count(*)::int from cron.job where jobname = 'email-drain' and schedule = '* * * * *'), 1, 'the drain runs every minute');

select * from finish();
rollback;
