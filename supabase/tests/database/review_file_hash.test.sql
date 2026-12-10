-- Each review action records its version's file hash (#250). Run: npm run db:test
begin;
create extension if not exists pgtap with schema extensions;
select plan(6);
\ir helpers/app_reserves_storage.psql

select public.invite_user('alice@example.test');
insert into auth.users (id, email, aud, role, is_anonymous) values
  ('a1111111-1111-1111-1111-111111111111', 'alice@example.test', 'authenticated', 'authenticated', false),
  ('c3333333-3333-3333-3333-333333333333', null, 'authenticated', 'authenticated', true);
insert into public.projects (id, workspace_id, created_by, title)
  select '70000000-0000-0000-0000-000000000001', workspace_id, user_id, 'Night drive'
  from public.workspace_members where user_id = 'a1111111-1111-1111-1111-111111111111';
insert into public.tracks (id, workspace_id, created_by, title, project_id)
  select s.id::uuid, p.workspace_id, p.created_by, s.t, p.id
  from (values ('71000000-0000-0000-0000-00000000000a', 'A'), ('71000000-0000-0000-0000-00000000000b', 'B')) s(id, t)
  cross join public.projects p;
-- A has a hashed version (after #170); B an older one without a hash.
-- #138: the version-number trigger checks membership with no bypass, so fixtures insert versions as their owner.
select set_config('request.jwt.claims', json_build_object('sub', 'a1111111-1111-1111-1111-111111111111', 'role', 'authenticated')::text, true);
insert into public.versions (id, track_id, version_number, object_key, original_filename, name, mime_type, size_bytes, created_by, sha256) values
  ('72000000-0000-0000-0000-0000000000a1', '71000000-0000-0000-0000-00000000000a', 1, 'k/a1.wav', 'a.wav', 'a', 'audio/wav', 10,
   'a1111111-1111-1111-1111-111111111111', 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'),
  ('72000000-0000-0000-0000-0000000000b1', '71000000-0000-0000-0000-00000000000b', 1, 'k/b1.wav', 'b.wav', 'b', 'audio/wav', 10,
   'a1111111-1111-1111-1111-111111111111', null);
select set_config('request.jwt.claims', '', true);
insert into public.share_links (project_id, token, created_by) values
  ('70000000-0000-0000-0000-000000000001', 'tok-hash-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxx', 'a1111111-1111-1111-1111-111111111111');
insert into public.project_access (project_id, user_id, share_link_id)
  select project_id, 'c3333333-3333-3333-3333-333333333333', id from public.share_links;

create function pg_temp.login_as(uid uuid) returns void language sql as $$
  select set_config('role', 'authenticated', true),
         set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
$$;

insert into public.comments (track_id, version_id, at_ms, body, author_user_id, author_name) values
  ('71000000-0000-0000-0000-00000000000b', '72000000-0000-0000-0000-0000000000b1', null, 'Says what should change (#631)', 'c3333333-3333-3333-3333-333333333333', 'Carol');
-- Carol approves A and requests changes on B in one review.
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select lives_ok($$ select public.submit_review('70000000-0000-0000-0000-000000000001', '[
  {"track_id": "71000000-0000-0000-0000-00000000000a", "version_id": "72000000-0000-0000-0000-0000000000a1", "verdict": "approve"},
  {"track_id": "71000000-0000-0000-0000-00000000000b", "version_id": "72000000-0000-0000-0000-0000000000b1", "verdict": "request_changes"}
]', 'B louder', 'Carol') $$, 'a guest submits a review');
-- Withdraw her approval of A (guests can't read the table, so its id comes from the owner).
reset role;
create temp table ids as select id from public.review_actions where action = 'approve';
grant select on ids to authenticated;
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select lives_ok($$ select public.withdraw_approval((select id from ids)) $$, 'the guest withdraws the approval');
reset role;

select is((select file_sha256 from public.review_actions where action = 'approve'),
  'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad', 'an approval records its version''s hash');
select is((select file_sha256 from public.review_actions where action = 'request_changes'), null,
  'a change request on a version uploaded before #170 records null');
select is((select file_sha256 from public.review_actions where action = 'withdraw'),
  'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad', 'a withdraw records the hash of the version it names');

-- Even a writer that names a value can't choose it: the trigger overwrites it (here as the table owner).
insert into public.review_actions (submission_id, track_id, version_id, action, actor_id, display_name, file_sha256)
  values ((select id from public.review_submissions limit 1), '71000000-0000-0000-0000-00000000000a',
          '72000000-0000-0000-0000-0000000000a1', 'approve', 'c3333333-3333-3333-3333-333333333333', 'Carol', repeat('0', 64));
select is((select array_agg(distinct file_sha256) from public.review_actions where action = 'approve'),
  array['ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'], 'a supplied hash is replaced by the version''s own');

select * from finish();
rollback;
