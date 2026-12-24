-- How far each of a studio's projects is, in one call (#229, ADR 0020). Run: npm run db:test
-- Only a member gets rows. The counts are project_review_status's (a request beside an approval counts as approved, a
-- track with no mix doesn't count), and updated_at follows the last thing that happened.
begin;
create extension if not exists pgtap with schema extensions;
select plan(16);
\ir helpers/app_reserves_storage.psql

select public.invite_user('alice@example.test'), public.invite_user('bob@example.test');
insert into auth.users (id, email, aud, role, is_anonymous) values
  ('a1111111-1111-1111-1111-111111111111', 'alice@example.test', 'authenticated', 'authenticated', false),
  ('b2222222-2222-2222-2222-222222222222', 'bob@example.test',   'authenticated', 'authenticated', false),
  ('c3333333-3333-3333-3333-333333333333', null,                 'authenticated', 'authenticated', true);
-- Album: tracks A, B, C with a mix and D without. Empty: no tracks. Shelved: archived.
insert into public.projects (id, workspace_id, created_by, title, created_at, archived_at)
  select p.id::uuid, m.workspace_id, m.user_id, p.title, '2026-01-01', p.archived::timestamptz
  from public.workspace_members m,
       (values ('22900000-0000-0000-0000-00000000000a', 'Album', null), ('22900000-0000-0000-0000-00000000000b', 'Empty', null),
               ('22900000-0000-0000-0000-00000000000c', 'Shelved', '2026-01-02')) as p (id, title, archived)
  where m.user_id = 'a1111111-1111-1111-1111-111111111111';
insert into public.tracks (id, workspace_id, created_by, title, project_id, position, created_at)
  select t.id::uuid, p.workspace_id, p.created_by, t.title, p.id, t.n, '2026-01-03'
  from public.projects p,
       (values ('22900000-0000-0000-0000-0000000000a1', 'A', 1), ('22900000-0000-0000-0000-0000000000a2', 'B', 2),
               ('22900000-0000-0000-0000-0000000000a3', 'C', 3), ('22900000-0000-0000-0000-0000000000a4', 'D', 4)) as t (id, title, n)
  where p.id = '22900000-0000-0000-0000-00000000000a';
insert into public.share_links (id, project_id, token, created_by, created_at) values
  ('22900000-0000-0000-0000-0000000000f1', '22900000-0000-0000-0000-00000000000a', 'tok-progress-xxxxxxxxxxxxxxxxxxxxxxxxxx',
   'a1111111-1111-1111-1111-111111111111', '2026-01-04');

create function pg_temp.login_as(uid uuid) returns void language sql as $$
  select set_config('role', 'authenticated', true),
         set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
$$;
-- Past RLS, so Bob and Carol name the very studio they're refused.
create function pg_temp.studio() returns uuid language sql security definer as $$
  select workspace_id from public.projects where id = '22900000-0000-0000-0000-00000000000a' $$;
create function pg_temp.album() returns text language sql as $$
  select format('%s reviewable, %s approved, %s changes', reviewable, approved, changes)
  from public.project_progress(pg_temp.studio(), false) where project_id = '22900000-0000-0000-0000-00000000000a' $$;
create function pg_temp.updated() returns timestamptz language sql as $$
  select updated_at from public.project_progress(pg_temp.studio(), false) where project_id = '22900000-0000-0000-0000-00000000000a' $$;
-- One review by Carol: an action on one track's current version, at a time.
create function pg_temp.review(track uuid, what text, at timestamptz) returns void language sql security definer as $$
  with s as (insert into public.review_submissions (project_id, actor_id, display_name, created_at)
    values ('22900000-0000-0000-0000-00000000000a', 'c3333333-3333-3333-3333-333333333333', 'Carol', at) returning id)
  insert into public.review_actions (submission_id, track_id, version_id, action, actor_id, display_name, created_at)
  select s.id, t.id, t.current_version_id, what, 'c3333333-3333-3333-3333-333333333333', 'Carol', at
  from s, public.tracks t where t.id = track $$;

select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select is(pg_temp.album(), '0 reviewable, 0 approved, 0 changes', 'tracks with no mix yet don''t count');
select is(pg_temp.updated(), '2026-01-04'::timestamptz, 'sharing the project moves its time');
insert into public.versions (id, track_id, version_number, object_key, original_filename, name, mime_type, size_bytes, sha256)
  select v.id::uuid, t.id, 1, t.workspace_id || '/' || t.id || '/v1-' || v.id || '.wav', 'mix.wav', 'mix', 'audio/wav', 10, repeat('1', 64)
  from (values ('22900000-0000-0000-0000-0000000000b1', '22900000-0000-0000-0000-0000000000a1'),
               ('22900000-0000-0000-0000-0000000000b2', '22900000-0000-0000-0000-0000000000a2'),
               ('22900000-0000-0000-0000-0000000000b3', '22900000-0000-0000-0000-0000000000a3')) as v (id, track)
  join public.tracks t on t.id = v.track::uuid;
select is(pg_temp.album(), '3 reviewable, 0 approved, 0 changes', 'three of the four tracks have a mix');
select is(pg_temp.updated(), now(), 'a new version moves the time');
reset role;
update public.versions set created_at = '2026-01-05' where track_id in (select id from public.tracks where project_id = '22900000-0000-0000-0000-00000000000a');

select pg_temp.review('22900000-0000-0000-0000-0000000000a1', 'request_changes', '2026-01-06');
select pg_temp.review('22900000-0000-0000-0000-0000000000a2', 'request_changes', '2026-01-06');
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select is(pg_temp.album(), '3 reviewable, 0 approved, 2 changes', 'change requests count per track');
select is(pg_temp.updated(), '2026-01-06'::timestamptz, 'a review moves the time');
reset role;
select pg_temp.review('22900000-0000-0000-0000-0000000000a1', 'approve', '2026-01-07');
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select is(pg_temp.album(), '3 reviewable, 1 approved, 1 changes', 'approved wins over a request on the same version');
reset role;
insert into public.deliveries (project_id, payment, released_by, released_at) values
  ('22900000-0000-0000-0000-00000000000a', 'required', 'a1111111-1111-1111-1111-111111111111', '2026-01-08');
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select is(pg_temp.updated(), '2026-01-08'::timestamptz, 'a release moves the time');
reset role;
update public.deliveries set payment_claimed_at = '2026-01-09' where project_id = '22900000-0000-0000-0000-00000000000a';
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select is(pg_temp.updated(), '2026-01-09'::timestamptz, 'so does the client saying they''ve paid (#728)');

-- ---------- Which projects ----------
select is((select count(*)::int from public.project_progress(pg_temp.studio(), false)), 2, 'active projects, the empty one too');
select is((select updated_at from public.project_progress(pg_temp.studio(), false) where project_id = '22900000-0000-0000-0000-00000000000b'),
  '2026-01-01'::timestamptz, 'a project nothing happened in keeps its own time');
select is((select string_agg(project_id::text, ',') from public.project_progress(pg_temp.studio(), true)),
  '22900000-0000-0000-0000-00000000000c', 'archived projects on their own');

-- ---------- Who may ask ----------
select pg_temp.login_as('b2222222-2222-2222-2222-222222222222');
select is((select count(*)::int from public.project_progress(pg_temp.studio(), false)), 0, 'another studio gets nothing');
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select public.redeem_share_link('tok-progress-xxxxxxxxxxxxxxxxxxxxxxxxxx');
select is((select count(*)::int from public.project_review_status('22900000-0000-0000-0000-00000000000a')), 4, 'a client with the link reads the review status');
select is((select count(*)::int from public.project_progress(pg_temp.studio(), false)), 0, 'and still gets nothing about the studio''s projects');
reset role;
set local role anon;
select throws_ok($$ select * from public.project_progress('22900000-0000-0000-0000-00000000000a', false) $$, '42501', null, 'anon may not call it');

select * from finish();
rollback;
