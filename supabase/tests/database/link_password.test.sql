-- A review link's password (#428, ADR 0028 points 8 to 13). Run: npm run db:test
-- Members set, change and clear it through set_link_password (a bcrypt hash nobody reads); redeem_share_link refuses
-- without it and caps wrong guesses per link; a grant is live only while its client has typed the current password, so
-- a change locks clients out (no reads, comments or emails) until they type it, and removing it lets them back.
begin;
create extension if not exists pgtap with schema extensions;
select plan(52);
\ir helpers/app_reserves_storage.psql

-- Fixtures: engineers Alice and Bob (separate studios), anonymous clients Carol, Dan and Erin.
select public.invite_user('alice@example.test'), public.invite_user('bob@example.test');
insert into auth.users (id, email, aud, role, is_anonymous) values
  ('a1111111-1111-1111-1111-111111111111', 'alice@example.test', 'authenticated', 'authenticated', false),
  ('b2222222-2222-2222-2222-222222222222', 'bob@example.test',   'authenticated', 'authenticated', false),
  ('c3333333-3333-3333-3333-333333333333', null,                 'authenticated', 'authenticated', true),
  ('d4444444-4444-4444-4444-444444444444', null,                 'authenticated', 'authenticated', true),
  ('e5555555-5555-5555-5555-555555555555', null,                 'authenticated', 'authenticated', true);
insert into public.projects (id, workspace_id, created_by, title)
  select '42800000-0000-0000-0000-00000000000a', workspace_id, user_id, 'Locked'
  from public.workspace_members where user_id = 'a1111111-1111-1111-1111-111111111111';
insert into public.tracks (id, workspace_id, created_by, title, project_id)
  select '42800000-0000-0000-0000-0000000000b1', workspace_id, created_by, 'Low Tide', id from public.projects
  where id = '42800000-0000-0000-0000-00000000000a';
insert into public.share_links (id, project_id, token, created_by) values
  ('42800000-0000-0000-0000-0000000000a1', '42800000-0000-0000-0000-00000000000a', 'tok-pass-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 'a1111111-1111-1111-1111-111111111111');

create function pg_temp.login_as(uid uuid) returns void language sql as $$
  select set_config('role', 'authenticated', true),
         set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
$$;
create function pg_temp.as_anon() returns void language sql as $$
  select set_config('role', 'anon', true), set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
$$;
create function pg_temp.redeem(pw text) returns jsonb language sql as $$
  select public.redeem_share_link('tok-pass-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', pw) $$;
create function pg_temp.set_pw(pw text) returns timestamptz language sql as $$
  select public.set_link_password('42800000-0000-0000-0000-0000000000a1', pw) $$;
-- Past RLS: the link's stamp, guesses logged, a grant's stamp.
create function pg_temp.set_at() returns timestamptz language sql security definer as $$
  select password_set_at from public.share_links where id = '42800000-0000-0000-0000-0000000000a1' $$;
create function pg_temp.guesses() returns int language sql security definer as $$
  select count(*)::int from private.share_link_guesses where share_link_id = '42800000-0000-0000-0000-0000000000a1' $$;
create function pg_temp.has_grant(uid uuid) returns boolean language sql security definer as $$
  select exists (select 1 from public.project_access where user_id = uid and project_id = '42800000-0000-0000-0000-00000000000a') $$;
create function pg_temp.sees_project() returns int language sql as $$
  select count(*)::int from public.projects where id = '42800000-0000-0000-0000-00000000000a' $$;
-- An upload by Alice, and the client rows it queued.
create function pg_temp.upload() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', 'a1111111-1111-1111-1111-111111111111', 'role', 'authenticated')::text, true);
  insert into public.versions (track_id, version_number, object_key, original_filename, name, mime_type, size_bytes, created_by)
  values ('42800000-0000-0000-0000-0000000000b1',
          (select coalesce(max(version_number), 0) + 1 from public.versions where track_id = '42800000-0000-0000-0000-0000000000b1'),
          'k/' || gen_random_uuid(), 'mix.wav', 'mix', 'audio/wav', 10, 'a1111111-1111-1111-1111-111111111111');
  perform set_config('request.jwt.claims', '', true);
end;
$$;
create function pg_temp.client_rows(uid uuid) returns int language sql as $$
  select count(*)::int from private.email_outbox where recipient_access_user_id = uid and sent_at is null $$;

-- Carol is in before any password, with an email address.
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select is((pg_temp.redeem(null) ->> 'project_id')::uuid, '42800000-0000-0000-0000-00000000000a'::uuid,
  'with no password, a client redeems with none');
select public.set_version_email('42800000-0000-0000-0000-00000000000a', 'carol@example.test');

-- ---------- Old signature gone; who may set it ----------
reset role;
select hasnt_function('public', 'redeem_share_link', array['text'], 'the one-argument redeem_share_link is gone (it would skip the password)');
select pg_temp.as_anon();
select throws_ok($$ select pg_temp.set_pw('paper-lanterns') $$, '42501', null, 'anon can''t set a password');
select pg_temp.login_as('b2222222-2222-2222-2222-222222222222');
select throws_ok($$ select pg_temp.set_pw('paper-lanterns') $$, '42501', null, 'another studio''s member can''t set it');
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select throws_ok($$ select pg_temp.set_pw('paper-lanterns') $$, '42501', null, 'a client can''t set it');
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select throws_ok($$ select pg_temp.set_pw('short') $$, '22023', null, 'under 6 characters is refused');
select throws_ok($$ select pg_temp.set_pw(repeat('x', 65)) $$, '22023', null, 'over 64 characters is refused');
select throws_ok($$ select pg_temp.set_pw(repeat('🎛', 20)) $$, '22023', null, 'over 72 bytes is refused (bcrypt reads no further)');
select throws_ok($$ select pg_temp.set_pw(' paper-lanterns') $$, '22023', null, 'a space at the start is refused');
select throws_ok($$ select pg_temp.set_pw('paper-lanterns ') $$, '22023', null, 'a space at the end is refused');
select is(pg_temp.set_at(), null, 'nothing refused set a password');
select isnt(pg_temp.set_pw('paper-lanterns'), null, 'a member sets a password');
select isnt(pg_temp.set_at(), null, '…and the link says it has one');
select throws_ok($$ select count(*) from private.share_link_passwords $$, '42501', null, 'a member can''t read the hash table');
select throws_ok($$ update public.share_links set password_set_at = null where id = '42800000-0000-0000-0000-0000000000a1' $$,
  '42501', null, 'a member can''t write password_set_at directly');
insert into public.share_links (project_id, token, created_by, password_set_at, revoked_at) values
  ('42800000-0000-0000-0000-00000000000a', 'tok-pass-fake-xxxxxxxxxxxxxxxxxxxxxxxx', 'a1111111-1111-1111-1111-111111111111', now(), now());
select is((select password_set_at from public.share_links where token = 'tok-pass-fake-xxxxxxxxxxxxxxxxxxxxxxxx'), null,
  'an insert that sends password_set_at stores null (a link can''t look protected without a password)');
select pg_temp.as_anon();
select results_eq($$ select state from public.share_link_state('tok-pass-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa') $$,
  $$ values ('password') $$, 'the landing''s state says password');

-- ---------- Carol, already in, is asked again ----------
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select is(pg_temp.sees_project(), 0, 'a client already in can''t read the project after a password is added');
select ok(not private.can_comment_on_track('42800000-0000-0000-0000-0000000000b1'), '…nor comment');
select is((select count(*)::int from public.review_link_settings('42800000-0000-0000-0000-00000000000a')), 0, '…nor read the link settings');
select is(public.share_link_granted_project('tok-pass-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'), null, '…and the landing doesn''t skip the field');
select is(public.my_link_state('42800000-0000-0000-0000-00000000000a'), 'tok-pass-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
  'the review page sends a locked client to the link''s landing');
reset role;
select pg_temp.upload();
select is(pg_temp.client_rows('c3333333-3333-3333-3333-333333333333'), 0, 'a locked client gets no new-version email');
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select is(pg_temp.redeem(null), '{"refused": "password"}'::jsonb, 'no password: refused');
select is(pg_temp.redeem(''), '{"refused": "password"}'::jsonb, 'an empty password: refused');
select is(pg_temp.guesses(), 0, '…and neither logs a guess');
select is(pg_temp.redeem('Paper-lanterns'), '{"refused": "password"}'::jsonb, 'a wrong password (case counts): refused');
select is(pg_temp.guesses(), 1, '…and logs one guess');
select is((pg_temp.redeem('paper-lanterns') ->> 'project_id')::uuid, '42800000-0000-0000-0000-00000000000a'::uuid,
  'the right password lets her back in');
select is(pg_temp.sees_project(), 1, '…she reads the project again');
select is((select notify_email from public.project_access where user_id = 'c3333333-3333-3333-3333-333333333333'), 'carol@example.test',
  '…and her email address was kept');
select is((pg_temp.redeem(null) ->> 'project_id')::uuid, '42800000-0000-0000-0000-00000000000a'::uuid,
  'once typed, a client isn''t asked again on that browser');
reset role;
select pg_temp.upload();
select is(pg_temp.client_rows('c3333333-3333-3333-3333-333333333333'), 1, 'her emails resume');

-- ---------- A new client; a member ----------
select pg_temp.login_as('d4444444-4444-4444-4444-444444444444');
select is(pg_temp.redeem('nope-nope'), '{"refused": "password"}'::jsonb, 'a new client with a wrong password: refused');
select ok(not pg_temp.has_grant('d4444444-4444-4444-4444-444444444444'), '…and gets no grant');
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select is((pg_temp.redeem(null) ->> 'project_id')::uuid, '42800000-0000-0000-0000-00000000000a'::uuid,
  'a member opening their own link is never asked');
select is(pg_temp.guesses(), 2, '…and logs nothing (only Dan''s guess was added)');

-- ---------- Change: Carol is asked for the new one ----------
select isnt(pg_temp.set_pw('paper-lanterns-tuesday'), null, 'a member changes the password');
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select is(pg_temp.sees_project(), 0, 'a change locks out a client who typed the old one');
select is(pg_temp.redeem('paper-lanterns'), '{"refused": "password"}'::jsonb, '…and the old one no longer works');
select is((pg_temp.redeem('paper-lanterns-tuesday') ->> 'project_id')::uuid, '42800000-0000-0000-0000-00000000000a'::uuid,
  '…the new one does');

-- ---------- Removing it lets everyone back ----------
select pg_temp.login_as('d4444444-4444-4444-4444-444444444444');
select is((pg_temp.redeem(null) ->> 'project_id')::uuid, null, 'Dan still has nothing before removal');
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select pg_temp.set_pw('paper-lanterns');
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select is(pg_temp.sees_project(), 0, 'Carol locked again by another change');
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select is(pg_temp.set_pw(''), null, 'a member removes the password');
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select is(pg_temp.sees_project(), 1, 'removing it lets a locked client back in');

-- ---------- The guess cap: 10 wrong in 15 minutes, then every try waits ----------
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select pg_temp.set_pw('paper-lanterns');
reset role;
delete from private.share_link_guesses;
insert into private.share_link_guesses (share_link_id, at)
  select '42800000-0000-0000-0000-0000000000a1', now() - interval '1 minute' from generate_series(1, 9);
select pg_temp.login_as('e5555555-5555-5555-5555-555555555555');
select is(pg_temp.redeem('wrong-wrong'), '{"refused": "password"}'::jsonb, 'the 10th wrong guess is still a wrong password');
select is((pg_temp.redeem('paper-lanterns') ->> 'refused'), 'wait', 'the 11th try is refused even when right');
select ok((pg_temp.redeem('paper-lanterns') ->> 'retry_after')::timestamptz > now(), '…with when to try again');
select ok(not pg_temp.has_grant('e5555555-5555-5555-5555-555555555555'), '…and no grant');
reset role;
update private.share_link_guesses set at = now() - interval '16 minutes';
select pg_temp.login_as('e5555555-5555-5555-5555-555555555555');
select is((pg_temp.redeem('paper-lanterns') ->> 'project_id')::uuid, '42800000-0000-0000-0000-00000000000a'::uuid,
  'once the guesses are 15 minutes old, the right password works');

-- ---------- A read-only call (PostgREST GET /rpc) can't skip the count ----------
-- Last: a transaction can't go back to read-write.
select pg_temp.login_as('d4444444-4444-4444-4444-444444444444');
select set_config('transaction_read_only', 'on', true);
select throws_ok($$ select pg_temp.redeem('wrong-wrong') $$, '25006', 'Redeem a link with POST',
  'a read-only call with a wrong password is refused before any check');
select throws_ok($$ select pg_temp.redeem('paper-lanterns') $$, '25006', 'Redeem a link with POST',
  '…and with the right one, the same way (no right-or-wrong signal)');

select * from finish();
rollback;
