-- New-version emails to clients who asked for them (#262, ADR 0014 point 10). Run: npm run db:test
-- A pgTAP file is one transaction, so now() never moves: the tests backdate rows instead of waiting.
begin;
create extension if not exists pgtap with schema extensions;
select plan(72);
-- Fixtures backdate closing dates, which the share_links_check_closing_date guard refuses (#608; tested in
-- link_closing_date.test.sql). Rolled back with the rest.
alter table public.share_links disable trigger share_links_check_closing_date;
\ir helpers/app_reserves_storage.psql

delete from vault.secrets where name in ('email_worker_key', 'email_drain_url');
select vault.create_secret('test-key', 'email_worker_key');

-- Alice and Gina: studio A. Bob: studio B. c1 to c7: anonymous clients.
select public.invite_user('alice@example.test'), public.invite_user('gina@example.test'), public.invite_user('bob@example.test');
insert into auth.users (id, email, aud, role, is_anonymous) values
  ('a1111111-1111-1111-1111-111111111111', 'alice@example.test', 'authenticated', 'authenticated', false),
  ('a7777777-7777-7777-7777-777777777777', 'gina@example.test',  'authenticated', 'authenticated', false),
  ('b2222222-2222-2222-2222-222222222222', 'bob@example.test',   'authenticated', 'authenticated', false);
insert into auth.users (id, aud, role, is_anonymous)
  select ('c0000000-0000-0000-0000-00000000000' || n)::uuid, 'authenticated', 'authenticated', true from generate_series(1, 7) n;
insert into public.workspace_members (workspace_id, user_id, role)
  select workspace_id, 'a7777777-7777-7777-7777-777777777777', 'member'
  from public.workspace_members where user_id = 'a1111111-1111-1111-1111-111111111111';
insert into public.projects (id, workspace_id, created_by, title)
  select '70000000-0000-0000-0000-000000000001', workspace_id, user_id, 'Night drive'
  from public.workspace_members where user_id = 'a1111111-1111-1111-1111-111111111111' and role <> 'member';
insert into public.tracks (id, workspace_id, created_by, title, project_id)
  select '71000000-0000-0000-0000-00000000000a', workspace_id, created_by, 'Headlights', id from public.projects;
insert into public.share_links (project_id, token, created_by) values
  ('70000000-0000-0000-0000-000000000001', 'tok-first-xxxxxxxxxxxxxxxxxxxxxxxxxxxxx', 'a1111111-1111-1111-1111-111111111111');

create function pg_temp.login_as(uid uuid) returns void language sql as $$
  select set_config('role', 'authenticated', true),
         set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
$$;
create function pg_temp.c(n int) returns uuid language sql as $$ select ('c0000000-0000-0000-0000-00000000000' || n)::uuid $$;
-- A client opens the link (as the share page does).
create function pg_temp.redeem(n int, tok text) returns void language sql as $$
  select pg_temp.login_as(pg_temp.c(n));
  select public.redeem_share_link(tok);
  reset role;
$$;
create function pg_temp.addr(n int) returns text language sql as $$
  select notify_email from public.project_access where user_id = pg_temp.c(n) $$;
-- An upload by Alice (the version-number trigger checks membership, so the jwt names her, #138).
create function pg_temp.upload() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', 'a1111111-1111-1111-1111-111111111111', 'role', 'authenticated')::text, true);
  insert into public.versions (track_id, version_number, object_key, original_filename, name, mime_type, size_bytes, created_by)
  values ('71000000-0000-0000-0000-00000000000a',
          (select coalesce(max(version_number), 0) + 1 from public.versions where track_id = '71000000-0000-0000-0000-00000000000a'),
          'k/' || gen_random_uuid(), 'mix.wav', 'mix', 'audio/wav', 10, 'a1111111-1111-1111-1111-111111111111');
  perform set_config('request.jwt.claims', '', true);
end;
$$;
-- Unsent client rows, by grant.
create function pg_temp.client_rows() returns int language sql as $$
  select count(*)::int from private.email_outbox where recipient_access_user_id is not null and sent_at is null $$;
create function pg_temp.backdate(mins int) returns void language sql as $$
  update private.email_outbox set created_at = now() - make_interval(mins => mins) where sent_at is null $$;
create function pg_temp.reset() returns void language sql as $$
  update private.email_outbox set sent_at = now() where sent_at is null; delete from private.email_sends; $$;
create function pg_temp.claim() returns jsonb language sql as $$ select public.email_claim_batch('test-key', 50) $$;
create function pg_temp.clients(res jsonb) returns jsonb language sql as $$
  select coalesce(jsonb_agg(g), '[]'::jsonb) from jsonb_array_elements(res) g where (g->>'client')::boolean $$;

select pg_temp.redeem(n, 'tok-first-xxxxxxxxxxxxxxxxxxxxxxxxxxxxx') from generate_series(1, 7) n;

-- ================================ addresses ================================
select pg_temp.login_as(pg_temp.c(1));
select is(public.set_version_email('70000000-0000-0000-0000-000000000001', '  jm@example.test '), 'jm@example.test',
  'a client sets their own address (trimmed)');
select is((select array[email, at_cap::text] from public.version_email_status('70000000-0000-0000-0000-000000000001')),
  array['jm@example.test', 'false'], '…and sees it, with the project under its cap');
select throws_ok($$ select public.set_version_email('70000000-0000-0000-0000-000000000001', 'not an address') $$, '22023', null,
  'a malformed address is refused');
select throws_ok($$ select public.set_version_email('70000000-0000-0000-0000-000000000001', repeat('a', 250) || '@x.io') $$, '22023', null,
  'an address over 254 characters is refused');
select throws_ok($$ update public.project_access set notify_email = 'x@example.test' $$, '42501', null,
  'a client can''t write the grant directly');
select is((select count(*)::int from public.project_access where notify_email is not null), 1, 'a client sees only their own grant''s address');
select pg_temp.login_as(pg_temp.c(2));
select is((select count(*)::int from public.project_access where notify_email = 'jm@example.test'), 0, 'another client never sees it');
select is(public.set_version_email('70000000-0000-0000-0000-000000000001', 'c2@example.test'), 'c2@example.test', 'a second client sets theirs');
select pg_temp.login_as('b2222222-2222-2222-2222-222222222222');
select throws_ok($$ select public.set_version_email('70000000-0000-0000-0000-000000000001', 'bob@example.test') $$, '42501', null,
  'someone without a grant can''t set an address');
select is(public.remove_version_email('70000000-0000-0000-0000-000000000001', pg_temp.c(2)), false,
  'a member of another studio can''t remove a client''s address…');
reset role;
select is(pg_temp.addr(2), 'c2@example.test', '…and it stays');
select pg_temp.login_as('a7777777-7777-7777-7777-777777777777');
select is((select count(*)::int from public.project_access where notify_email is not null), 2, 'the studio sees its clients'' addresses');
select is(public.remove_version_email('70000000-0000-0000-0000-000000000001', pg_temp.c(2)), true, 'a studio member removes one');
reset role;
select is(pg_temp.addr(2), null, '…and it is gone');
select pg_temp.login_as(pg_temp.c(1));
select is(public.set_version_email('70000000-0000-0000-0000-000000000001', ''), null, 'a client turns theirs off');
reset role;
select is(pg_temp.addr(1), null, '…and it is gone');

-- The cap: 5 addresses per project.
select pg_temp.login_as(pg_temp.c(n)), public.set_version_email('70000000-0000-0000-0000-000000000001', 'c' || n || '@example.test')
  from generate_series(1, 5) n;
select pg_temp.login_as(pg_temp.c(6));
select is((select at_cap from public.version_email_status('70000000-0000-0000-0000-000000000001')), true, 'at 5 addresses the project is full');
select throws_ok($$ select public.set_version_email('70000000-0000-0000-0000-000000000001', 'c6@example.test') $$, 'MX429', null,
  'a 6th address is refused');
select pg_temp.login_as(pg_temp.c(5));
select is(public.set_version_email('70000000-0000-0000-0000-000000000001', 'c5b@example.test'), 'c5b@example.test',
  'a client already counted can still change theirs at the cap');
select pg_temp.login_as(pg_temp.c(4));
select is(public.set_version_email('70000000-0000-0000-0000-000000000001', null), null, 'one turns off…');
select pg_temp.login_as(pg_temp.c(6));
select is(public.set_version_email('70000000-0000-0000-0000-000000000001', 'c6@example.test'), 'c6@example.test', '…and there is room again');
reset role;

-- Unsubscribe by token: only its own grant; a wrong token changes nothing; a new address gets a new token.
create temp table tok as select notify_token as t from public.project_access where user_id = pg_temp.c(3);
grant select on tok to anon;
select pg_temp.login_as(pg_temp.c(3));
select public.set_version_email('70000000-0000-0000-0000-000000000001', 'c3@example.test');
reset role;
select isnt((select notify_token from public.project_access where user_id = pg_temp.c(3)), (select t from tok), 'setting an address again makes a new token');
set local role anon;
select is(public.unsubscribe_version_email((select t from tok)), false, 'an old token changes nothing…');
select is(public.unsubscribe_version_email(gen_random_uuid()), false, '…nor does a wrong one');
reset role;
select is((select array[project_title, email] from public.version_email_by_token((select notify_token from public.project_access where user_id = pg_temp.c(3)))),
  array['Night drive', 'c3@example.test'], 'the unsubscribe page shows the project and the address for a token');
create temp table tok3 as select notify_token as t from public.project_access where user_id = pg_temp.c(3);
grant select on tok3 to anon;
set local role anon;
select is(public.unsubscribe_version_email((select t from tok3)), true, 'the right token unsubscribes, with no session');
reset role;
select is(pg_temp.addr(3), null, '…only that grant''s address');
select is((select count(*)::int from public.project_access where notify_email is not null), 4, '…and leaves the others');

-- Who may call: never anon for the client and studio functions; a client can't remove a neighbour's address.
set local role anon;
select throws_ok($$ select public.set_version_email('70000000-0000-0000-0000-000000000001', 'x@example.test') $$, '42501', null,
  'anon can''t set an address');
select throws_ok($$ select * from public.version_email_status('70000000-0000-0000-0000-000000000001') $$, '42501', null,
  'anon can''t read the status');
select throws_ok($$ select public.remove_version_email('70000000-0000-0000-0000-000000000001', pg_temp.c(2)) $$, '42501', null,
  'anon can''t remove an address');
reset role;
select pg_temp.login_as(pg_temp.c(1));
select is(public.remove_version_email('70000000-0000-0000-0000-000000000001', pg_temp.c(2)), false,
  'a client of the same project can''t remove another client''s address…');
reset role;
select is(pg_temp.addr(2), 'c2@example.test', '…and it stays');

-- ================================ enqueue and send ================================
select pg_temp.reset();
select pg_temp.upload();
select is(pg_temp.client_rows(), 4, 'an upload adds one row per client with an address (not for those without)');
select is((select count(*)::int from private.email_outbox where recipient_user_id is not null and sent_at is null), 1,
  '…and one for the other member (Gina), as #286');
select is(pg_temp.claim(), '[]'::jsonb, 'client rows wait out the quiet hold like members''');
select pg_temp.backdate(11);
-- c1 changes their address and c2 unsubscribes before the email goes.
select pg_temp.login_as(pg_temp.c(1));
select public.set_version_email('70000000-0000-0000-0000-000000000001', 'c1new@example.test');
reset role;
update public.project_access set notify_email = null, notify_since = null, notify_token = null where user_id = pg_temp.c(2);
create temp table r1 as select pg_temp.clients(pg_temp.claim()) as res;
select is((select jsonb_agg(g->>'to' order by g->>'to') from r1, jsonb_array_elements(res) g),
  '["c1new@example.test", "c5b@example.test", "c6@example.test"]'::jsonb, 'each client gets one email at the address their grant has now');
select is((select res->0->>'review_token' from r1), 'tok-first-xxxxxxxxxxxxxxxxxxxxxxxxxxxxx', '…with the live link''s token');
select is((select (res->0->>'unsubscribe_token')::uuid from r1),
  (select notify_token from public.project_access where notify_email = (select res->0->>'to' from r1)), '…and their own unsubscribe token');
select is((select jsonb_array_length(res->0->'versions') from r1), 1, '…and the versions, as the studio email');
select is((select last_error from private.email_outbox where recipient_access_user_id = pg_temp.c(2) order by created_at desc limit 1),
  'client has no address or live link', 'a client who unsubscribed before the email went is dropped');
select is((select count(*)::int from private.email_sends
            where recipient_email = 'sha256:' || encode(sha256(convert_to('c1new@example.test', 'UTF8')), 'hex')), 1,
  'the send log counts by address…');
select is((select count(*)::int from private.email_sends where recipient_email like '%@%'), 0, '…keeping only its hash, never the address');
select pg_temp.reset();

-- The sub-budget: 20 client emails in the last day hold the next client email, not a member's.
insert into private.email_sends (kind, recipient_email, track_id, project_id, claim_id, sent_at)
  select 'version_uploaded', 'x' || n || '@example.test', null, '70000000-0000-0000-0000-000000000001', gen_random_uuid(), now() - interval '2 hours'
  from generate_series(1, 20) n;
select pg_temp.upload();
select pg_temp.backdate(11);
create temp table r2 as select pg_temp.claim() as res;
select is((select jsonb_array_length(res) from r2), 1, 'with 20 client emails today, only the member''s version email goes…');
select is((select res->0->>'recipient_user_id' from r2), 'a7777777-7777-7777-7777-777777777777', '…to Gina');
select is(pg_temp.client_rows(), 3, '…and the client rows wait, unsent');
select pg_temp.reset();

-- A link that expires keeps its addresses but sends nothing; revoking clears them.
update public.share_links set expires_at = now() - interval '1 minute' where token = 'tok-first-xxxxxxxxxxxxxxxxxxxxxxxxxxxxx';
select pg_temp.upload();
select is(pg_temp.client_rows(), 0, 'an upload adds no client rows on an expired link');
select is((select count(*)::int from public.project_access where notify_email is not null), 3, '…and the addresses stay');
update public.share_links set expires_at = null where token = 'tok-first-xxxxxxxxxxxxxxxxxxxxxxxxxxxxx';
select pg_temp.upload();
update public.share_links set expires_at = now() - interval '1 minute' where token = 'tok-first-xxxxxxxxxxxxxxxxxxxxxxxxxxxxx';
select pg_temp.backdate(11);
select is(pg_temp.clients(pg_temp.claim()), '[]'::jsonb, 'rows queued before the link expired are dropped at claim');
update public.share_links set expires_at = null where token = 'tok-first-xxxxxxxxxxxxxxxxxxxxxxxxxxxxx';
select pg_temp.reset();

select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
update public.share_links set revoked_at = now() where token = 'tok-first-xxxxxxxxxxxxxxxxxxxxxxxxxxxxx';
reset role;
select is((select count(*)::int from public.project_access where notify_email is not null), 0, 'revoking the link clears its clients'' addresses');
select pg_temp.upload();
select is(pg_temp.client_rows(), 0, '…so an upload emails no client');

-- A new link: redeeming it moves the grant and clears its address; the same link keeps it.
insert into public.share_links (project_id, token, created_by) values
  ('70000000-0000-0000-0000-000000000001', 'tok-second-xxxxxxxxxxxxxxxxxxxxxxxxxxxx', 'a1111111-1111-1111-1111-111111111111');
select pg_temp.redeem(1, 'tok-second-xxxxxxxxxxxxxxxxxxxxxxxxxxxx');
select pg_temp.login_as(pg_temp.c(1));
select public.set_version_email('70000000-0000-0000-0000-000000000001', 'c1@example.test');
reset role;
select pg_temp.redeem(1, 'tok-second-xxxxxxxxxxxxxxxxxxxxxxxxxxxx');
select is(pg_temp.addr(1), 'c1@example.test', 'opening the same link again keeps the address');
update public.project_access set share_link_id = (select id from public.share_links where token = 'tok-first-xxxxxxxxxxxxxxxxxxxxxxxxxxxxx'),
  notify_email = 'c7@example.test', notify_since = now(), notify_token = gen_random_uuid() where user_id = pg_temp.c(7);
select pg_temp.redeem(7, 'tok-second-xxxxxxxxxxxxxxxxxxxxxxxxxxxx');
select is(pg_temp.addr(7), null, 'a grant moved to a new link loses its address');

-- One person, two devices (two grants), one address: one email per upload, and one unsubscribe stops both.
select pg_temp.redeem(7, 'tok-second-xxxxxxxxxxxxxxxxxxxxxxxxxxxx');
select pg_temp.login_as(pg_temp.c(7));
select is(public.set_version_email('70000000-0000-0000-0000-000000000001', 'C1@Example.test'), 'C1@Example.test',
  'the same address on a second grant is allowed');
reset role;
select pg_temp.reset();
select pg_temp.upload();
select pg_temp.backdate(11);
create temp table r3 as select pg_temp.clients(pg_temp.claim()) as res;
select is(jsonb_array_length((select res from r3)), 1, 'one email per address and project, not one per grant…');
select is(pg_temp.clients(pg_temp.claim()), '[]'::jsonb, '…the other grant waits while that email is in flight');
-- That send fails: the other grant's row isn't lost, it goes instead.
select public.email_mark_failed('test-key', (res->0->>'claim_id')::uuid,
  array(select jsonb_array_elements_text(res->0->'outbox_ids'))::uuid[], (res->0->>'send_id')::uuid, 'smtp down') from r3;
create temp table r4 as select pg_temp.clients(pg_temp.claim()) as res;
select is(jsonb_array_length((select res from r4)), 1, 'if it fails, the other grant''s email goes instead');
select isnt((select res->0->>'unsubscribe_token' from r4), (select res->0->>'unsubscribe_token' from r3), '…through the other grant');
-- Once that one is marked sent, the first grant's retry is covered and dropped, not sent twice.
select public.email_mark_sent('test-key', (res->0->>'claim_id')::uuid,
  array(select jsonb_array_elements_text(res->0->'outbox_ids'))::uuid[]) from r4;
update private.email_outbox set next_attempt_at = null, created_at = now() - interval '2 hours' where sent_at is null;
-- …and a row of that grant for a version the sent email didn't list (another track, queued before that grant's
-- partner opted in, say).
insert into public.tracks (id, workspace_id, created_by, title, project_id)
  select '71000000-0000-0000-0000-00000000000b', workspace_id, created_by, 'Overpass', id from public.projects;
select set_config('request.jwt.claims', json_build_object('sub', 'a1111111-1111-1111-1111-111111111111', 'role', 'authenticated')::text, true);
insert into public.versions (id, track_id, version_number, object_key, original_filename, name, mime_type, size_bytes, created_by)
  values ('72000000-0000-0000-0000-00000000000b', '71000000-0000-0000-0000-00000000000b', 1, 'k/overpass', 'mix.wav', 'mix', 'audio/wav', 10,
          'a1111111-1111-1111-1111-111111111111');
select set_config('request.jwt.claims', '', true);
update private.email_outbox set sent_at = now(), last_error = 'test'
  where version_id = '72000000-0000-0000-0000-00000000000b'
    and recipient_access_user_id is distinct from (select recipient_access_user_id from private.email_outbox
                                                    where recipient_access_user_id is not null and sent_at is null
                                                      and version_id <> '72000000-0000-0000-0000-00000000000b' limit 1);
-- A grant that now has this address, but whose email about that version went to another address, covers nothing.
update public.project_access set notify_email = 'c1@example.test', notify_since = now(), notify_token = gen_random_uuid()
  where user_id = pg_temp.c(3);
insert into private.email_outbox (kind, recipient_access_user_id, project_id, version_id, sent_at, claim_id, send_id)
  values ('version_uploaded', pg_temp.c(3), '70000000-0000-0000-0000-000000000001', '72000000-0000-0000-0000-00000000000b', now(),
          'e0000000-0000-0000-0000-000000000003', 'e1000000-0000-0000-0000-000000000003');
insert into private.email_sends (id, kind, recipient_email, project_id, claim_id, sent_at)
  values ('e1000000-0000-0000-0000-000000000003', 'version_uploaded',
          'sha256:' || encode(sha256(convert_to('typo@example.test', 'UTF8')), 'hex'),
          '70000000-0000-0000-0000-000000000001', 'e0000000-0000-0000-0000-000000000003', now() - interval '1 day');
-- …nor does another email to this address in the same claim that didn't list it.
insert into private.email_sends (id, kind, recipient_email, project_id, claim_id, sent_at)
  values ('e1000000-0000-0000-0000-000000000004', 'version_uploaded',
          'sha256:' || encode(sha256(convert_to('c1@example.test', 'UTF8')), 'hex'),
          '70000000-0000-0000-0000-000000000001', 'e0000000-0000-0000-0000-000000000003', now() - interval '1 day');
-- A different address's sent email about that version covers nothing for this one.
update public.project_access set notify_email = 'other@example.test', notify_since = now(), notify_token = gen_random_uuid()
  where user_id = pg_temp.c(2);
insert into private.email_outbox (kind, recipient_access_user_id, project_id, version_id, sent_at)
  values ('version_uploaded', pg_temp.c(2), '70000000-0000-0000-0000-000000000001', '72000000-0000-0000-0000-00000000000b', now());
update private.email_outbox set created_at = now() - interval '2 hours' where sent_at is null;
select is(pg_temp.clients(pg_temp.claim()), '[]'::jsonb, 'once one email to the address is sent, the other grant sends none…');
select is((select count(*)::int from private.email_outbox where recipient_access_user_id is not null
           and last_error = 'sent to the same address from another grant'), 1, '…its row is dropped as covered…');
select is(pg_temp.client_rows(), 1, '…but not its row for a version that email didn''t list');
create temp table tok1 as select notify_token as t from public.project_access where user_id = pg_temp.c(1);
grant select on tok1 to anon;
set local role anon;
select is(public.unsubscribe_version_email((select t from tok1)), true, 'unsubscribing from one grant''s email…');
reset role;
select is(array[pg_temp.addr(1), pg_temp.addr(7)], array[null, null]::text[], '…clears the address on both grants');
select pg_temp.login_as(pg_temp.c(1));
select public.set_version_email('70000000-0000-0000-0000-000000000001', 'c1@example.test');
select pg_temp.login_as(pg_temp.c(7));
select public.set_version_email('70000000-0000-0000-0000-000000000001', 'C1@Example.test');
select is(public.set_version_email('70000000-0000-0000-0000-000000000001', ''), null, 'turning it off on one device…');
reset role;
select is(array[pg_temp.addr(1), pg_temp.addr(7), pg_temp.addr(2)], array[null, null, 'other@example.test'],
  '…turns that address off on every device (any case), and no other address (#389)');
-- Accepted (ADR 0014 point 10, #389): another link holder who knows the address can set it and turn it off.
select pg_temp.login_as(pg_temp.c(1));
select public.set_version_email('70000000-0000-0000-0000-000000000001', 'c1@example.test');
select pg_temp.redeem(2, 'tok-second-xxxxxxxxxxxxxxxxxxxxxxxxxxxx');
select pg_temp.login_as(pg_temp.c(2));
select public.set_version_email('70000000-0000-0000-0000-000000000001', 'c1@example.test');
select public.set_version_email('70000000-0000-0000-0000-000000000001', '');
reset role;
select is(pg_temp.addr(1), null, 'accepted: a link holder who knows an address can turn it off (ADR 0014, #389)');
select pg_temp.login_as(pg_temp.c(1));
select public.set_version_email('70000000-0000-0000-0000-000000000001', 'c1@example.test');
select pg_temp.login_as(pg_temp.c(7));
select public.set_version_email('70000000-0000-0000-0000-000000000001', 'c1@example.test');
select pg_temp.login_as('a7777777-7777-7777-7777-777777777777');
select is(public.remove_version_email('70000000-0000-0000-0000-000000000001', pg_temp.c(7)), true, 'the studio removes it once…');
reset role;
select is(array[pg_temp.addr(1), pg_temp.addr(7)], array[null, null]::text[], '…from both grants');

-- The cap counts different addresses: one address on two grants takes one place, and at 5 a grant may still add one
-- of them.
select pg_temp.redeem(n, 'tok-second-xxxxxxxxxxxxxxxxxxxxxxxxxxxx') from generate_series(1, 6) n;
select pg_temp.login_as(pg_temp.c(n)), public.set_version_email('70000000-0000-0000-0000-000000000001', 'c' || n || '@example.test')
  from generate_series(1, 4) n;
select pg_temp.login_as(pg_temp.c(7));
select public.set_version_email('70000000-0000-0000-0000-000000000001', 'c1@example.test');
select pg_temp.login_as(pg_temp.c(6));
select lives_ok($$ select public.set_version_email('70000000-0000-0000-0000-000000000001', 'c6@example.test') $$,
  'one address on two grants takes one place under the cap');
select pg_temp.login_as(pg_temp.c(5));
select lives_ok($$ select public.set_version_email('70000000-0000-0000-0000-000000000001', 'C3@example.test') $$,
  'at 5 addresses, another grant may still add one of them');
select throws_ok($$ select public.set_version_email('70000000-0000-0000-0000-000000000001', 'c5@example.test') $$, 'MX429', null,
  '…but not a 6th');
reset role;

-- Bob, in another studio, never got a row.
select is((select count(*)::int from private.email_outbox where recipient_user_id = 'b2222222-2222-2222-2222-222222222222'), 0,
  'nobody outside the studio or its link gets a version email');

select * from finish();
rollback;
