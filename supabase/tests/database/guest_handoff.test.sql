-- Bringing along what a client did as a guest (ADR 0034 points 14 and 15, #978). Run: npm run db:test
-- e2e/client-account-api.spec.ts tries the secret through the raw API, and client-account.spec.ts the whole path.
begin;
create extension if not exists pgtap with schema extensions;
select plan(40);
\ir helpers/app_reserves_storage.psql

-- Alice's studio shares Night drive (tracks A and B). Carol has a client account; Gina, Hugo and Ivy are guests.
select public.invite_user('alice@example.test');
insert into auth.users (id, email, aud, role, is_anonymous, raw_user_meta_data) values
  ('a1111111-1111-1111-1111-111111111111', 'alice@example.test', 'authenticated', 'authenticated', false, '{}'),
  ('c3333333-3333-3333-3333-333333333333', null, 'authenticated', 'authenticated', true, '{}'),
  ('60000000-0000-0000-0000-000000000001', null, 'authenticated', 'authenticated', true, '{"display_name": "Gina"}'),
  ('60000000-0000-0000-0000-000000000002', null, 'authenticated', 'authenticated', true, '{"display_name": "Hugo"}'),
  ('60000000-0000-0000-0000-000000000003', null, 'authenticated', 'authenticated', true, '{}');
update auth.users set email_change = 'carol@example.test', email_change_token_new = 'x' where id = 'c3333333-3333-3333-3333-333333333333';
update auth.users set is_anonymous = false where id = 'c3333333-3333-3333-3333-333333333333';
update auth.users set email = 'carol@example.test', email_change = '', email_change_token_new = '' where id = 'c3333333-3333-3333-3333-333333333333';

create function pg_temp.p(n int) returns uuid language sql immutable as $$ select ('97800000-0000-0000-0000-00000000000' || n)::uuid $$;
insert into public.projects (id, workspace_id, created_by, title)
  select pg_temp.p(n), workspace_id, user_id, 'Project ' || n from public.workspace_members, generate_series(1, 6) n
  where user_id = 'a1111111-1111-1111-1111-111111111111';
-- One track with one version per project, and a second on project 1. Track and version ids end in the project's number.
insert into public.tracks (id, project_id, workspace_id, created_by, title)
  select replace(id::text, '97800000', '97800001')::uuid, id, workspace_id, created_by, 'A' from public.projects where title like 'Project _';
insert into public.tracks (id, project_id, workspace_id, created_by, title)
  select '97800001-0000-0000-0000-000000000011', id, workspace_id, created_by, 'B' from public.projects where id = pg_temp.p(1);
create function pg_temp.t(n int) returns uuid language sql immutable as $$ select ('97800001-0000-0000-0000-0000000000' || lpad(n::text, 2, '0'))::uuid $$;
create function pg_temp.v(n int) returns uuid language sql immutable as $$ select ('97800002-0000-0000-0000-0000000000' || lpad(n::text, 2, '0'))::uuid $$;
select set_config('request.jwt.claims', json_build_object('sub', 'a1111111-1111-1111-1111-111111111111', 'role', 'authenticated')::text, true);
insert into public.versions (id, track_id, version_number, object_key, original_filename, name, mime_type, size_bytes, created_by)
  select pg_temp.v(n), pg_temp.t(n), 1, 'k/' || n || '.wav', 'a.wav', 'a', 'audio/wav', 10, 'a1111111-1111-1111-1111-111111111111'
  from unnest(array[1, 2, 3, 4, 5, 6, 11]) n;
select set_config('request.jwt.claims', '', true);
create function pg_temp.l(n int) returns uuid language sql immutable as $$ select ('97800003-0000-0000-0000-0000000000' || lpad(n::text, 2, '0'))::uuid $$;
insert into public.share_links (id, project_id, token, created_by)
  select pg_temp.l(n), pg_temp.p(n), 'tok-handoff-' || n || '-aaaaaaaaaaaaaaaaaaaaaaaa', 'a1111111-1111-1111-1111-111111111111' from generate_series(1, 6) n;

create function pg_temp.login_as(uid uuid) returns void language sql as $$
  select set_config('role', 'authenticated', true),
         set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
$$;
create function pg_temp.logout() returns void language sql as $$
  select set_config('role', 'postgres', true), set_config('request.jwt.claims', '', true) $$;
create function pg_temp.approve(n int, name text) returns uuid language sql as $$
  select public.submit_review(pg_temp.p(case n when 11 then 1 else n end),
    jsonb_build_array(jsonb_build_object('track_id', pg_temp.t(n), 'version_id', pg_temp.v(n), 'verdict', 'approve')), null, name) $$;
create function pg_temp.redeem(n int) returns void language sql as $$
  select public.redeem_share_link('tok-handoff-' || n || '-aaaaaaaaaaaaaaaaaaaaaaaa') $$;
create function pg_temp.secret_of(uid uuid) returns text language plpgsql as $$
declare s text;
begin
  perform pg_temp.login_as(uid);
  s := public.start_guest_handoff();
  perform pg_temp.logout();
  return s;
end $$;
create temp table secrets (who text, secret text);
grant select on secrets to authenticated;
create function pg_temp.secret(w text) returns text language sql as $$ select secret from secrets where who = w $$;

-- ---------- What Gina does as a guest on project 1 ----------
select pg_temp.login_as('60000000-0000-0000-0000-000000000001');
select pg_temp.redeem(1);
insert into public.comments (track_id, version_id, body, author_name) values
  (pg_temp.t(1), pg_temp.v(1), 'Snare up', 'Gina');
select public.resolve_comment(id) from public.comments where body = 'Snare up';
select public.record_version_play(pg_temp.v(1), 5000);
select public.record_version_play(pg_temp.v(11), 700);
select pg_temp.approve(1, 'Gina');
select public.withdraw_approval(my_approval_id) from public.project_review_status(pg_temp.p(1)) where track_id = pg_temp.t(1);
select pg_temp.approve(11, 'Gina');
select public.set_version_email(pg_temp.p(1), 'gina@example.test');
select pg_temp.logout();
-- Carol has already played and approved track B's version; Hugo is somebody else.
select pg_temp.login_as('60000000-0000-0000-0000-000000000002');
select pg_temp.redeem(1);
insert into public.comments (track_id, version_id, body, author_name) values
  (pg_temp.t(1), pg_temp.v(1), 'Bass down', 'Hugo');
select pg_temp.logout();
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select pg_temp.redeem(1);
select public.record_version_play(pg_temp.v(1), 1000);
select pg_temp.approve(11, 'Carol');
select pg_temp.logout();

create function pg_temp.c(name text) returns uuid language sql as $$ select id from public.comments where author_name = name $$;

-- ---------- The secret ----------
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select throws_ok('select public.start_guest_handoff()', '42501', 'Only a guest can hand over their work', 'an account gets no secret');
select throws_ok('select * from private.guest_handoffs', '42501', null, 'nobody reads the secrets'' hashes');
select pg_temp.logout();
insert into secrets values ('replaced', pg_temp.secret_of('60000000-0000-0000-0000-000000000001'));
insert into secrets values ('gina', pg_temp.secret_of('60000000-0000-0000-0000-000000000001'));
insert into secrets values ('late', pg_temp.secret_of('60000000-0000-0000-0000-000000000002'));
select is((select count(*)::int from private.guest_handoffs where encode(secret_hash, 'hex') = pg_temp.secret('gina')), 0, 'only a hash is kept');
select is((select expires_at from private.guest_handoffs where guest_id = '60000000-0000-0000-0000-000000000002'), now() + interval '24 hours', 'a secret lasts 24 hours');
update private.guest_handoffs set expires_at = now() where guest_id = '60000000-0000-0000-0000-000000000002';

select pg_temp.login_as('60000000-0000-0000-0000-000000000002');
select throws_ok($$ select public.finish_guest_handoff(pg_temp.secret('gina')) $$, '42501', 'Sign in to an account first', 'a guest can''t take another guest''s work');
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select is(public.finish_guest_handoff('60000000-0000-0000-0000-000000000001'), false, 'a guest''s id is no secret');
select is(public.finish_guest_handoff(null), false, '…nor is nothing');
select is(public.finish_guest_handoff(pg_temp.secret('replaced')), false, 'a second secret replaces the first');
select is(public.finish_guest_handoff(pg_temp.secret('late')), false, 'an expired secret does nothing');
select pg_temp.logout();
select is((select author_user_id from public.comments where id = pg_temp.c('Gina')), '60000000-0000-0000-0000-000000000001', 'none of them moved anything');

-- ---------- Everything moves, once ----------
-- A new mix is waiting to be emailed to Gina's address, and an earlier one was sent there.
insert into private.email_outbox (id, kind, recipient_access_user_id, project_id, version_id, sent_at) values
  ('97800005-0000-0000-0000-000000000001', 'version_uploaded', '60000000-0000-0000-0000-000000000001', pg_temp.p(1), pg_temp.v(1), null),
  ('97800005-0000-0000-0000-000000000002', 'version_uploaded', '60000000-0000-0000-0000-000000000001', pg_temp.p(1), pg_temp.v(11), now()),
  ('97800005-0000-0000-0000-000000000003', 'version_uploaded', 'c3333333-3333-3333-3333-333333333333', pg_temp.p(1), pg_temp.v(11), null);
select notify_token as gina_token from public.project_access where user_id = '60000000-0000-0000-0000-000000000001' and project_id = pg_temp.p(1) \gset
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select is(public.finish_guest_handoff(pg_temp.secret('gina')), true, 'the account hands the secret back');
select is(public.finish_guest_handoff(pg_temp.secret('gina')), true, 'trying again after a lost answer still says it worked');
select lives_ok($$ select public.edit_comment(pg_temp.c('Gina'), 'Snare up 1 dB') $$, 'the comment is the account''s to edit');
select throws_ok($$ select public.edit_comment(pg_temp.c('Hugo'), 'x') $$, '42501', null, 'another guest''s isn''t');
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select is(public.finish_guest_handoff(pg_temp.secret('gina')), false, 'another account can''t use it again');
select pg_temp.logout();
select is((select author_name || ':' || (resolved_by = 'c3333333-3333-3333-3333-333333333333') from public.comments where id = pg_temp.c('Gina')),
  'Gina:true', 'it keeps the name it was posted under, and who resolved it');
select results_eq($$ select a.action || ':' || (a.actor_id = 'c3333333-3333-3333-3333-333333333333') from public.review_actions a where a.track_id = pg_temp.t(1) order by a.created_at $$,
  array['approve:true', 'withdraw:true'], 'the review of track A moves with its withdrawal');
select results_eq($$ select s.display_name || ':' || (s.actor_id = 'c3333333-3333-3333-3333-333333333333') || ':' || (a.actor_id = s.actor_id)
    from public.review_submissions s join public.review_actions a on a.submission_id = s.id where a.track_id = pg_temp.t(11) order by s.created_at $$,
  array['Gina:false:true', 'Carol:true:true'], 'a review approving what the account already approved stays the guest''s');
select results_eq($$ select version_id, heard_ms from public.version_plays where user_id = 'c3333333-3333-3333-3333-333333333333' order by heard_ms $$,
  $$ values (pg_temp.v(11), 700::bigint), (pg_temp.v(1), 6000::bigint) $$, 'plays move, and add up on a version both played');
select is((select count(*)::int from public.version_plays where user_id = '60000000-0000-0000-0000-000000000001'), 0, '…and are the guest''s no more');
select is((select notify_email || ':' || (notify_token = :'gina_token') from public.project_access where user_id = 'c3333333-3333-3333-3333-333333333333' and project_id = pg_temp.p(1)),
  'gina@example.test:true', 'the address for updates comes along, and its unsubscribe link still works');
select is((select count(*)::int from public.project_access where user_id = '60000000-0000-0000-0000-000000000001'), 0, 'the guest has no access left');
select results_eq($$ select id from private.email_outbox where recipient_access_user_id = 'c3333333-3333-3333-3333-333333333333' order by id $$,
  $$ values ('97800005-0000-0000-0000-000000000001'::uuid), ('97800005-0000-0000-0000-000000000002'::uuid) $$,
  'the waiting email comes along, and one about a mix they were already told of is dropped');
select is((select raw_user_meta_data ->> 'display_name' from auth.users where id = 'c3333333-3333-3333-3333-333333333333'), 'Gina',
  'an account that never gave a name keeps the guest''s');

-- The guest's session, still open somewhere, can hand over again.
insert into secrets values ('gina again', pg_temp.secret_of('60000000-0000-0000-0000-000000000001'));
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select is(public.finish_guest_handoff(pg_temp.secret('gina')), false, 'a new secret replaces a used one too');
select is(public.finish_guest_handoff(pg_temp.secret('gina again')), true, '…and works');
select pg_temp.logout();

-- ---------- The access that works is kept ----------
-- 2: both work. 3: the guest's is dead (an old password). 4: the account's is dead. 5: only the guest has any. 6: revoked.
insert into public.project_access (project_id, user_id, share_link_id, password_ok_at, notify_email, notify_since, notify_token) values
  (pg_temp.p(2), 'c3333333-3333-3333-3333-333333333333', pg_temp.l(2), null, 'carol@example.test', now(), gen_random_uuid()),
  (pg_temp.p(2), '60000000-0000-0000-0000-000000000003', pg_temp.l(2), null, 'ivy@example.test', now(), gen_random_uuid()),
  (pg_temp.p(3), 'c3333333-3333-3333-3333-333333333333', pg_temp.l(3), '2026-12-02', null, null, null),
  (pg_temp.p(3), '60000000-0000-0000-0000-000000000003', pg_temp.l(3), '2026-12-01', null, null, null),
  (pg_temp.p(4), 'c3333333-3333-3333-3333-333333333333', pg_temp.l(4), '2026-12-01', 'carol@example.test', now(), gen_random_uuid()),
  (pg_temp.p(4), '60000000-0000-0000-0000-000000000003', pg_temp.l(4), '2026-12-02', null, null, null),
  (pg_temp.p(5), '60000000-0000-0000-0000-000000000003', pg_temp.l(5), null, 'ivy@example.test', now(), gen_random_uuid()),
  (pg_temp.p(6), '60000000-0000-0000-0000-000000000003', pg_temp.l(6), null, null, null, null);
update public.share_links set password_set_at = '2026-12-02' where id in (pg_temp.l(3), pg_temp.l(4));
update public.share_links set revoked_at = now() where id = pg_temp.l(6);
insert into public.share_links (id, project_id, token, created_by) values
  (pg_temp.l(16), pg_temp.p(6), 'tok-handoff-16-aaaaaaaaaaaaaaaaaaaaaaa', 'a1111111-1111-1111-1111-111111111111');
insert into public.project_access (project_id, user_id, share_link_id) values (pg_temp.p(6), 'c3333333-3333-3333-3333-333333333333', pg_temp.l(16));
-- Ivy downloaded a released file on 5.
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select public.release_delivery(pg_temp.p(5), 'free', jsonb_build_array(jsonb_build_object('track_id', pg_temp.t(5), 'version_id', pg_temp.v(5))));
select pg_temp.login_as('60000000-0000-0000-0000-000000000003');
select public.download_delivery_item((select item_id from public.client_delivery(pg_temp.p(5))));
select pg_temp.logout();
insert into secrets values ('ivy', pg_temp.secret_of('60000000-0000-0000-0000-000000000003'));
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select is(public.finish_guest_handoff(pg_temp.secret('ivy')), true, 'a second guest of the same person comes along too');
select is(private.has_project_grant(pg_temp.p(2)), true, 'both worked: it still does');
select is(private.has_project_grant(pg_temp.p(3)), true, 'the guest''s old password doesn''t replace the current one');
select is(private.has_project_grant(pg_temp.p(4)), true, 'the guest''s current password replaces the account''s old one');
select is(private.has_project_grant(pg_temp.p(5)), true, 'access only the guest had comes along');
select is(private.has_project_grant(pg_temp.p(6)), true, 'a revoked link doesn''t replace the account''s live one');
select pg_temp.logout();
select results_eq($$ select project_id, notify_email from public.project_access where user_id = 'c3333333-3333-3333-3333-333333333333' and project_id <> pg_temp.p(1) order by project_id $$,
  $$ values (pg_temp.p(2), 'carol@example.test'), (pg_temp.p(3), null), (pg_temp.p(4), 'carol@example.test'), (pg_temp.p(5), 'ivy@example.test'), (pg_temp.p(6), null) $$,
  'the account''s own address goes first, then the guest''s');
select is((select user_id from public.delivery_downloads where project_id = pg_temp.p(5)), 'c3333333-3333-3333-3333-333333333333', 'a download is the account''s');

-- ---------- The account's own studio ----------
-- Alice opens her own link in a private window as Hugo, and signs in there.
select pg_temp.login_as('60000000-0000-0000-0000-000000000002');
select public.record_version_play(pg_temp.v(1), 900);
select pg_temp.approve(1, 'Hugo');
select pg_temp.logout();
insert into secrets values ('hugo', pg_temp.secret_of('60000000-0000-0000-0000-000000000002'));
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select is(public.finish_guest_handoff(pg_temp.secret('hugo')), true, 'an engineer signs in from a private window');
select pg_temp.logout();
select is((select array[
    (select count(*) from public.comments where author_user_id = u), (select count(*) from public.review_submissions where actor_id = u),
    (select count(*) from public.review_actions where actor_id = u), (select count(*) from public.version_plays where user_id = u),
    (select count(*) from public.project_access where user_id = u)]::int[] from (values ('60000000-0000-0000-0000-000000000002'::uuid)) x(u)),
  array[1, 1, 1, 1, 1], 'on their own studio''s project everything stays the guest''s');
select is((select raw_user_meta_data ->> 'display_name' from auth.users where id = 'a1111111-1111-1111-1111-111111111111'), null, 'nor does the guest''s name move');

-- ---------- A guest who registered since is an account of their own ----------
insert into secrets values ('registered', pg_temp.secret_of('60000000-0000-0000-0000-000000000002'));
update auth.users set email_change = 'hugo@example.test', email_change_token_new = 'x' where id = '60000000-0000-0000-0000-000000000002';
update auth.users set is_anonymous = false where id = '60000000-0000-0000-0000-000000000002';
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select is(public.finish_guest_handoff(pg_temp.secret('registered')), false, 'an account''s work can''t be taken with a secret from its guest days');
select pg_temp.logout();

-- Signed out.
select set_config('role', 'anon', true);
select throws_ok('select public.start_guest_handoff()', '42501', null, 'signed out, there is no guest to hand over');
select throws_ok($$ select public.finish_guest_handoff('x') $$, '42501', null, '…and no account to take it');
select set_config('role', 'postgres', true);

select * from finish();
rollback;
