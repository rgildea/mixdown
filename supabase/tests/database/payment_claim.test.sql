-- A client says they've paid (#728, ADR 0025; the email, ADR 0014 point 13). Run: npm run db:test
-- Only a client with a live grant claims, once per delivery, only while payment is owed. The claim unlocks nothing, emails
-- each member once, and ends when the studio marks it paid, clears it, withdraws, or releases free.
begin;
create extension if not exists pgtap with schema extensions;
select plan(47);
\ir helpers/app_reserves_storage.psql

delete from vault.secrets where name in ('email_worker_key', 'email_drain_url');
select vault.create_secret('test-key', 'email_worker_key');

-- Alice and Gina (studio A), Bob (another studio), Carol (guest, named) and Erin (guest, no name) with the link, Dave
-- (anonymous, no grant).
select public.invite_user('alice@example.test'), public.invite_user('bob@example.test'), public.invite_user('gina@example.test');
insert into auth.users (id, email, aud, role, is_anonymous, raw_user_meta_data) values
  ('a1111111-1111-1111-1111-111111111111', 'alice@example.test', 'authenticated', 'authenticated', false, '{}'),
  ('a7777777-7777-7777-7777-777777777777', 'gina@example.test',  'authenticated', 'authenticated', false, '{}'),
  ('b2222222-2222-2222-2222-222222222222', 'bob@example.test',   'authenticated', 'authenticated', false, '{}'),
  ('c3333333-3333-3333-3333-333333333333', null, 'authenticated', 'authenticated', true, '{"display_name": " Carol "}'),
  ('e5555555-5555-5555-5555-555555555555', null, 'authenticated', 'authenticated', true, '{}'),
  ('d4444444-4444-4444-4444-444444444444', null, 'authenticated', 'authenticated', true, '{}');
insert into public.workspace_members (workspace_id, user_id, role)
  select workspace_id, 'a7777777-7777-7777-7777-777777777777', 'member'
  from public.workspace_members where user_id = 'a1111111-1111-1111-1111-111111111111';
insert into public.projects (id, workspace_id, created_by, title)
  select '72800000-0000-0000-0000-00000000000a', workspace_id, user_id, 'Album'
  from public.workspace_members where user_id = 'a1111111-1111-1111-1111-111111111111';
insert into public.tracks (id, workspace_id, created_by, title, project_id, position)
  select '72800000-0000-0000-0000-0000000000a1', p.workspace_id, p.created_by, 'A', p.id, 1
  from public.projects p where p.id = '72800000-0000-0000-0000-00000000000a';
insert into public.share_links (id, project_id, token, created_by) values
  ('72800000-0000-0000-0000-0000000000f1', '72800000-0000-0000-0000-00000000000a', 'tok-says-paid-xxxxxxxxxxxxxxxxxxxxxxxxx',
   'a1111111-1111-1111-1111-111111111111');

create function pg_temp.login_as(uid uuid) returns void language sql as $$
  select set_config('role', 'authenticated', true),
         set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
$$;
create function pg_temp.alice() returns void language sql as $$ select pg_temp.login_as('a1111111-1111-1111-1111-111111111111') $$;
create function pg_temp.carol() returns void language sql as $$ select pg_temp.login_as('c3333333-3333-3333-3333-333333333333') $$;
create function pg_temp.erin() returns void language sql as $$ select pg_temp.login_as('e5555555-5555-5555-5555-555555555555') $$;
create function pg_temp.release(payment text) returns uuid language sql as $$
  select public.release_delivery('72800000-0000-0000-0000-00000000000a', payment,
    '[{"track_id":"72800000-0000-0000-0000-0000000000a1","version_id":"72800000-0000-0000-0000-0000000000b1"}]'::jsonb);
$$;
-- Past RLS (as the test runner): a refused call alone proves nothing, so read the rows.
create function pg_temp.active() returns uuid language sql security definer as $$
  select id from public.deliveries where project_id = '72800000-0000-0000-0000-00000000000a'
    and withdrawn_at is null and replaced_by is null;
$$;
create function pg_temp.claimed() returns text language sql security definer as $$
  select case when payment_claimed_at is null then 'no' else coalesce(payment_claimed_name, '(no name)') end
  from public.deliveries where id = pg_temp.active();
$$;
create function pg_temp.queued() returns int language sql security definer as $$
  select count(*)::int from private.email_outbox where kind = 'payment_claimed' and sent_at is null;
$$;
create function pg_temp.item() returns uuid language sql security definer as $$
  select id from public.delivery_items where delivery_id = pg_temp.active();
$$;
create function pg_temp.try_claim() returns text language sql as $$
  select format('select public.claim_delivery_paid(%L)', pg_temp.active());
$$;
create function pg_temp.claim_emails() returns jsonb language sql as $$
  select coalesce(jsonb_agg(g order by g->>'to'), '[]'::jsonb)
  from jsonb_array_elements(public.email_claim_batch('test-key', 50)) g where g->>'kind' = 'payment_claimed';
$$;

select pg_temp.alice();
insert into public.versions (id, track_id, version_number, object_key, original_filename, name, mime_type, size_bytes, sha256)
  select '72800000-0000-0000-0000-0000000000b1', t.id, 1, t.workspace_id || '/' || t.id || '/v1-72800000-0000-0000-0000-0000000000b1.wav', 'a_mix1.wav', 'a_mix1',
         'audio/wav', 10, repeat('1', 64)
  from public.tracks t where t.id = '72800000-0000-0000-0000-0000000000a1';
reset role;
update public.versions set preview_object_key = regexp_replace(object_key, '\.wav$', '.preview.m4a'),
  preview_size_bytes = 7, preview_sha256 = repeat('e', 64)
where id = '72800000-0000-0000-0000-0000000000b1';
select pg_temp.alice();
select public.set_client_access('72800000-0000-0000-0000-00000000000a', true, 'preview');
select pg_temp.release('required');
select pg_temp.carol(), public.redeem_share_link('tok-says-paid-xxxxxxxxxxxxxxxxxxxxxxxxx');
select pg_temp.erin(), public.redeem_share_link('tok-says-paid-xxxxxxxxxxxxxxxxxxxxxxxxx');

-- ---------- Who may claim ----------
select pg_temp.alice();
select throws_ok(pg_temp.try_claim(), '42501', null, 'a studio member cannot claim: they mark it paid');
select pg_temp.login_as('b2222222-2222-2222-2222-222222222222');
select throws_ok(pg_temp.try_claim(), '42501', null, 'another studio cannot claim');
select pg_temp.login_as('d4444444-4444-4444-4444-444444444444');
select throws_ok(pg_temp.try_claim(), '42501', null, 'an anonymous user without a grant cannot claim');
select pg_temp.carol();
select throws_ok(format($$ update public.deliveries set payment_claimed_at = now() where id = %L $$, pg_temp.active()),
  '42501', null, 'a client cannot write the claim directly');
select pg_temp.alice();
select throws_ok(format($$ update public.deliveries set payment_claimed_at = now() where id = %L $$, pg_temp.active()),
  '42501', null, 'nor can a member');
reset role;
update public.share_links set revoked_at = now() where id = '72800000-0000-0000-0000-0000000000f1';
select pg_temp.carol();
select throws_ok(pg_temp.try_claim(), '42501', null, 'a client on a revoked link cannot claim');
reset role;
-- Past the guard that refuses a past date, as time passing would.
alter table public.share_links disable trigger share_links_check_closing_date;
update public.share_links set revoked_at = null, expires_at = now() - interval '1 minute' where id = '72800000-0000-0000-0000-0000000000f1';
alter table public.share_links enable trigger share_links_check_closing_date;
select pg_temp.carol();
select throws_ok(pg_temp.try_claim(), '42501', null, 'nor on an expired link');
reset role;
update public.share_links set expires_at = null where id = '72800000-0000-0000-0000-0000000000f1';
select is(pg_temp.claimed(), 'no', 'none of them left a claim');
select is(pg_temp.queued(), 0, 'or an email');

-- ---------- The claim ----------
select pg_temp.carol();
select lives_ok(pg_temp.try_claim(), 'the client says they''ve paid');
select is(pg_temp.claimed(), 'Carol', 'the claim keeps the name they gave');
select is(pg_temp.queued(), 2, 'and queues one email per member');
select lives_ok(pg_temp.try_claim(), 'saying it again');
select pg_temp.erin();
select lives_ok(pg_temp.try_claim(), 'or from another client on the link');
select is(pg_temp.claimed(), 'Carol', '…changes nothing');
select is(pg_temp.queued(), 2, '…and emails nobody again');
select isnt((select payment_claimed_at from public.client_delivery('72800000-0000-0000-0000-00000000000a') limit 1), null,
  'every client on the link sees that the studio was told');
select is_empty($$ select * from public.deliveries $$, 'but not the row, which names who said it');

-- ---------- It unlocks nothing ----------
select is((select string_agg(distinct state, ',') from public.client_delivery('72800000-0000-0000-0000-00000000000a')), 'locked',
  'the files stay locked');
select throws_ok(format('select * from public.download_delivery_item(%L)', pg_temp.item()), 'MX402', null, 'the client cannot download');
select results_eq($$ select source, can_download from public.version_audio(array['72800000-0000-0000-0000-0000000000b1'::uuid]) $$,
  $$ values ('preview', false) $$, 'on Preview, the client still hears the preview');
select pg_temp.alice();
select throws_ok($$ select public.set_client_access('72800000-0000-0000-0000-00000000000a', false, 'open') $$, 'MX402', null,
  'the studio still cannot turn on downloads before release');

-- ---------- The email ----------
select is((select payment_claimed_name from public.deliveries where id = pg_temp.active()), 'Carol', 'the studio reads who said it');
reset role;
update public.projects set archived_at = now() where id = '72800000-0000-0000-0000-00000000000a';
create temp table sent as select pg_temp.claim_emails() as g;
update public.projects set archived_at = null where id = '72800000-0000-0000-0000-00000000000a';
select is((select array_agg(x->>'to' order by x->>'to') from sent, jsonb_array_elements(g) x),
  array['alice@example.test', 'gina@example.test'], 'goes to each member at once, on an archived project too');
select is((select g->0->'claim' from sent), '{"name": "Carol"}'::jsonb, 'and names the client');
select public.email_mark_sent('test-key', (x->>'claim_id')::uuid, array(select jsonb_array_elements_text(x->'outbox_ids'))::uuid[])
  from sent, jsonb_array_elements(g) x;

-- ---------- Payment hasn't arrived ----------
select pg_temp.carol();
select throws_ok(format('select public.clear_payment_claim(%L)', pg_temp.active()), '42501', null, 'a client cannot clear the claim');
select pg_temp.login_as('b2222222-2222-2222-2222-222222222222');
select throws_ok(format('select public.clear_payment_claim(%L)', pg_temp.active()), '42501', null, 'nor can another studio');
select is(pg_temp.claimed(), 'Carol', 'it stays');
select pg_temp.alice();
select lives_ok(format('select public.clear_payment_claim(%L)', pg_temp.active()), 'the studio says the payment hasn''t arrived');
select is(pg_temp.claimed(), 'no', 'the claim is gone');
select is((select count(*)::int from public.delivery_payments), 0, 'without marking anything paid or unpaid');
select pg_temp.erin();
select lives_ok(pg_temp.try_claim(), 'a client can say it again, without a name');
select is(pg_temp.claimed(), '(no name)', 'the claim has none');
select is(pg_temp.queued(), 2, 'and the members are emailed again');

-- ---------- Release again ----------
select pg_temp.alice();
select pg_temp.release('required');
select is(pg_temp.claimed(), '(no name)', 'releasing again with Require payment keeps the claim');
select is(pg_temp.queued(), 2, 'and queues no second email');
reset role;
select is(jsonb_array_length(pg_temp.claim_emails()), 2, 'the waiting ones still go: the claim still needs an answer');
update private.email_outbox set claimed_until = null, attempts = 0 where kind = 'payment_claimed' and sent_at is null;

-- ---------- Marked paid, then unpaid ----------
select pg_temp.alice();
select lives_ok(format('select public.mark_delivery_paid(%L, true)', pg_temp.active()), 'the studio marks it paid');
select is(pg_temp.claimed(), 'no', 'which answers the claim');
reset role;
select is(pg_temp.claim_emails(), '[]'::jsonb, 'an email still waiting is dropped');
select pg_temp.carol();
select lives_ok(pg_temp.try_claim(), 'a claim on a paid delivery');
select is(pg_temp.claimed(), 'no', 'changes nothing');
select pg_temp.alice();
select public.mark_delivery_paid(pg_temp.active(), false);
select pg_temp.carol();
select public.claim_delivery_paid(pg_temp.active());
select is(pg_temp.claimed(), 'Carol', 'marked unpaid again, the client can say it again');

-- ---------- Released free, withdrawn ----------
select pg_temp.alice();
select pg_temp.release('free');
select is(pg_temp.claimed(), 'no', 'a free release carries no claim');
select pg_temp.carol();
select throws_ok(pg_temp.try_claim(), '22023', null, 'and takes none');
select pg_temp.alice();
create temp table gone as select pg_temp.active() as id;
select public.withdraw_delivery((select id from gone));
select throws_ok(format('select public.clear_payment_claim(%L)', (select id from gone)), 'MX410', null, 'a withdrawn delivery has no claim to clear');
select pg_temp.carol();
select throws_ok(format('select public.claim_delivery_paid(%L)', (select id from gone)), 'MX410', null, 'a withdrawn delivery takes none either');

select * from finish();
rollback;
