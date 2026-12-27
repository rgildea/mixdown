-- Client previews made by the audio worker (#455, ADR 0026). Run: npm run db:test
-- Every new version queues a preview job; only the worker, with its key, claims it (15-minute lease, two at once) and
-- saves the preview (the only writer; set once; key beside the original); failures back off and give up after 5
-- attempts; members see the state and can retry; members can't write the preview columns; delete_version returns the
-- preview's key.
begin;
create extension if not exists pgtap with schema extensions;
select plan(57);
\ir helpers/app_reserves_storage.psql

delete from vault.secrets where name in ('audio_worker_key', 'audio_work_url');
select vault.create_secret('test-key', 'audio_worker_key');

select public.invite_user('alice@example.test');
select public.invite_user('bob@example.test');
insert into auth.users (id, email, aud, role, is_anonymous) values
  ('c3333333-3333-3333-3333-333333333333', null, 'authenticated', 'authenticated', true),
  ('a1111111-1111-1111-1111-111111111111', 'alice@example.test', 'authenticated', 'authenticated', false),
  ('b2222222-2222-2222-2222-222222222222', 'bob@example.test', 'authenticated', 'authenticated', false);
-- Alice has two singles (a project shares its track's id, ADR 0017).
insert into public.projects (id, workspace_id, created_by, title)
  select p.id, m.workspace_id, m.user_id, 'Track'
  from (values ('5a000000-0000-0000-0000-00000000000a'::uuid), ('5a000000-0000-0000-0000-00000000000b'::uuid)) as p(id),
       public.workspace_members m where m.user_id = 'a1111111-1111-1111-1111-111111111111';
insert into public.tracks (id, workspace_id, created_by, title, project_id)
  select id, workspace_id, created_by, title, id from public.projects;

insert into public.share_links (project_id, token, created_by) values
  ('5a000000-0000-0000-0000-00000000000a', 'tok-preview-xxxxxxxxxxxxxxxxxxxxxxxxxx', 'a1111111-1111-1111-1111-111111111111');

create function pg_temp.login_as(uid uuid) returns void language sql as $$
  select set_config('role', 'authenticated', true),
         set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
$$;
create function pg_temp.folder(track uuid) returns text language sql security definer as $$
  select s.workspace_id || '/' || s.id || '/' from public.tracks s where s.id = track;
$$;
create function pg_temp.next_number(track uuid) returns int language sql security definer as $$
  select next_version_number from public.tracks where id = track;
$$;
create function pg_temp.track_a() returns uuid language sql as $$ select '5a000000-0000-0000-0000-00000000000a'::uuid $$;
create function pg_temp.track_b() returns uuid language sql as $$ select '5a000000-0000-0000-0000-00000000000b'::uuid $$;
-- Saves the track's next version (a WAV) with this file stem, and no preview unless one is given.
create function pg_temp.add(track uuid, stem text, preview_key text default null)
returns uuid language sql as $$
  insert into public.versions (track_id, version_number, object_key, original_filename, name, mime_type, size_bytes,
    preview_object_key, preview_size_bytes, preview_sha256)
  values (track, pg_temp.next_number(track), stem || '.wav', 'a.wav', 'a', 'audio/wav', 10,
    preview_key, case when preview_key is null then null else 7 end,
    case when preview_key is null then null else repeat('c', 64) end)
  returning id;
$$;
create function pg_temp.stem(track uuid) returns text language sql as $$
  select pg_temp.folder(track) || 'v' || pg_temp.next_number(track) || '-' || gen_random_uuid();
$$;
-- The job row, read past RLS (the test runs as the owner between logins).
create function pg_temp.job(vid uuid) returns private.audio_jobs language sql security definer as $$
  select * from private.audio_jobs where version_id = vid;
$$;

select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
create temp table v (name text primary key, id uuid, stem text) on commit drop;
grant all on v to authenticated, anon;
create function pg_temp.vid(n text) returns uuid language sql as $$ select id from v where name = n $$;
insert into v select 'one', pg_temp.add(pg_temp.track_a(), s), s from (select pg_temp.stem(pg_temp.track_a()) s) x;
insert into v select 'two', pg_temp.add(pg_temp.track_a(), s), s from (select pg_temp.stem(pg_temp.track_a()) s) x;
insert into v select 'three', pg_temp.add(pg_temp.track_a(), s), s from (select pg_temp.stem(pg_temp.track_a()) s) x;
insert into v select 'keep', pg_temp.add(pg_temp.track_a(), s), s from (select pg_temp.stem(pg_temp.track_a()) s) x;
insert into v select 'other', pg_temp.add(pg_temp.track_b(), s), s from (select pg_temp.stem(pg_temp.track_b()) s) x;
reset role;
-- One transaction gives every job the same created_at, and "oldest first" is then whatever order the rows are read in
-- (it failed once in the #349 build). So: queued a second apart, in the order above.
update private.audio_jobs j set created_at = now() - interval '1 minute' + x.n * interval '1 second'
from (values ('one', 1), ('two', 2), ('three', 3), ('keep', 4), ('other', 5)) x(name, n) where j.version_id = pg_temp.vid(x.name);

-- ---------- Every version is queued ----------
select is((select count(*)::int from private.audio_jobs where version_id in (select id from v)), 5,
  'every new version gets a preview job in its own transaction');
select is((select preview_object_key from public.versions where id = pg_temp.vid('one')), null,
  'and is saved without a preview');

-- ---------- Members can't write the preview ----------
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select throws_ok($$ update public.versions set preview_object_key = (select stem from v where name = 'one') || '.preview.m4a',
  preview_size_bytes = 9, preview_sha256 = repeat('d', 64) where id = pg_temp.vid('one') $$,
  '42501', null, 'a member can''t set a preview: no update grant on the preview columns');
select throws_ok($$ select pg_temp.add(pg_temp.track_a(), pg_temp.stem(pg_temp.track_a()), 'x') $$, '42501', null,
  'a member can''t insert a version that already has a preview');
select throws_ok($$ select pg_temp.add(pg_temp.track_a(), s, s || '.preview.m4a') from (select pg_temp.stem(pg_temp.track_a()) s) x $$,
  '42501', null, 'not even one beside its own file: only the worker writes a preview');
select throws_ok($$ select count(*) from private.audio_jobs $$, '42501', null, 'members can''t read the queue');
reset role;
set local role anon;
select is(public.audio_claim_job('wrong-key'), null, 'a wrong key claims nothing');
select is(public.audio_finish_preview('wrong-key', gen_random_uuid(), (pg_temp.job(pg_temp.vid('one'))).id, 9, repeat('d', 64)), null,
  'a wrong key saves nothing');
reset role;

-- ---------- Claims: oldest first, 15 minutes, two at once ----------
set local role anon;
create temp table c (n int primary key, j jsonb) on commit drop;
reset role;
grant all on c to anon;
set local role anon;
insert into c values (1, public.audio_claim_job('test-key'));
reset role;
select is((select j->>'version_id' from c where n = 1)::uuid, pg_temp.vid('one'), 'the worker claims the oldest job');
select is((select j->>'preview_key' from c where n = 1), (select stem from v where name = 'one') || '.preview.m4a',
  'with the preview key the database built beside the original');
select is((select j->>'object_key' from c where n = 1), (select stem from v where name = 'one') || '.wav', 'and the original to read');
select is((select j->>'mime_type' from c where n = 1), 'audio/wav', 'and its format');
select ok((pg_temp.job(pg_temp.vid('one'))).claimed_until between now() + interval '14 minutes' and now() + interval '16 minutes',
  'leased for 15 minutes');
select is((pg_temp.job(pg_temp.vid('one'))).attempts, 1, 'the claim counts as an attempt');
set local role anon;
insert into c values (2, public.audio_claim_job('test-key'));
insert into c values (3, public.audio_claim_job('test-key'));
reset role;
select is((select j->>'version_id' from c where n = 2)::uuid, pg_temp.vid('two'), 'a second job runs alongside');
select is((select j from c where n = 3), null, 'but not a third: at most two leases at once');

-- ---------- Finishing: the only writer ----------
set local role anon;
select is(public.audio_finish_preview('test-key', gen_random_uuid(), ((select j->>'job_id' from c where n = 1))::uuid, 9, repeat('d', 64)), 'lost',
  'another claim can''t finish the job');
select is(public.audio_finish_preview('test-key', (select j->>'claim_id' from c where n = 1)::uuid,
  (select j->>'job_id' from c where n = 1)::uuid, 9, repeat('d', 64), 1000), 'saved', 'the claim finishes it');
reset role;
select is((select preview_object_key from public.versions where id = pg_temp.vid('one')), (select stem from v where name = 'one') || '.preview.m4a',
  'and the preview is saved beside the original');
select ok((pg_temp.job(pg_temp.vid('one'))).done_at is not null and (pg_temp.job(pg_temp.vid('one'))).input_bytes = 1000,
  'the job is done, with its input size');
set local role anon;
select is(public.audio_finish_preview('test-key', (select j->>'claim_id' from c where n = 1)::uuid,
  (select j->>'job_id' from c where n = 1)::uuid, 9, repeat('e', 64)), 'lost', 'a finished job can''t be finished again');
reset role;

-- ---------- The guard: set once, beside the original ----------
select throws_ok($$ update public.versions set preview_sha256 = repeat('e', 64) where id = pg_temp.vid('one') $$,
  'MX409', null, 'a saved preview can''t be replaced, even past the grants');
select throws_ok($$ update public.versions set preview_object_key = null, preview_size_bytes = null, preview_sha256 = null
  where id = pg_temp.vid('one') $$, 'MX409', null, 'or cleared');
select throws_ok($$ update public.versions set preview_object_key = (select stem from v where name = 'three') || '.preview.m4a',
  preview_size_bytes = 9, preview_sha256 = repeat('d', 64) where id = pg_temp.vid('two') $$,
  '23514', null, 'a preview must sit beside its own version''s file');
select throws_ok($$ update public.versions set preview_object_key = (select stem from v where name = 'two') || '.preview.mp3',
  preview_size_bytes = 9, preview_sha256 = repeat('d', 64) where id = pg_temp.vid('two') $$,
  '23514', null, 'and be an .m4a');
select throws_ok($$ update public.versions set preview_object_key = (select stem from v where name = 'two') || '.preview.m4a'
  where id = pg_temp.vid('two') $$, '23514', null, 'the three columns are all set or all null');

-- ---------- Failing: back off, then give up ----------
set local role anon;
select lives_ok($$ select public.audio_fail_job('test-key', (select j->>'claim_id' from c where n = 2)::uuid,
  (select j->>'job_id' from c where n = 2)::uuid, 'ffmpeg exited 1') $$, 'the worker gives a failed job back');
reset role;
select ok((pg_temp.job(pg_temp.vid('two'))).claimed_until is null and (pg_temp.job(pg_temp.vid('two'))).last_error = 'ffmpeg exited 1',
  'with its error, unleased');
select ok((pg_temp.job(pg_temp.vid('two'))).next_attempt_at between now() + interval '1 minute 50 seconds' and now() + interval '2 minutes 10 seconds',
  'retried after 2 minutes');
set local role anon;
select is(public.audio_claim_job('test-key')->>'version_id', (pg_temp.vid('three'))::text,
  'a job waiting to retry is skipped');
reset role;
-- Its second run is killed at ffmpeg's time limit: a final failure gives up at once (the same file would take as long).
update private.audio_jobs set attempts = 2, next_attempt_at = null, claim_id = 'f0000000-0000-4000-8000-000000000002',
  claimed_until = now() + interval '15 minutes' where version_id = pg_temp.vid('two');
select lives_ok($$ select public.audio_fail_job('test-key', 'f0000000-0000-4000-8000-000000000002',
  (pg_temp.job(pg_temp.vid('two'))).id, 'ffmpeg timed out after 600 s', true) $$, 'the worker fails a job as final');
select ok((pg_temp.job(pg_temp.vid('two'))).attempts = 5 and (pg_temp.job(pg_temp.vid('two'))).next_attempt_at is null
  and (pg_temp.job(pg_temp.vid('two'))).claimed_until is null, 'a final failure gives up at once, unleased');
-- An expired lease frees its job (the run died) and counts as an attempt.
update private.audio_jobs set claimed_until = now() - interval '1 second' where version_id = pg_temp.vid('three');
set local role anon;
select is((select (j->>'version_id') || ' attempt ' || (j->>'attempt') from (select public.audio_claim_job('test-key') j) x),
  (pg_temp.vid('three'))::text || ' attempt 2',
  'an expired lease is claimed again, as its second attempt (the worker''s one retry after a time limit); a job that gave up is not');
reset role;
select is((pg_temp.job(pg_temp.vid('three'))).attempts, 2, 'the dead run counted as an attempt');

-- ---------- What members see, and retry ----------
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select set_eq($$ select version_id, state from public.version_preview_states(array[pg_temp.vid('one'), pg_temp.vid('two'), pg_temp.vid('three')]) $$,
  $$ values (pg_temp.vid('two'), 'gave_up'), (pg_temp.vid('three'), 'making') $$,
  'a member sees which previews are still being made and which gave up');
select lives_ok($$ select public.retry_preview(pg_temp.vid('two')) $$, 'a member retries a preview that gave up');
reset role;
select ok((pg_temp.job(pg_temp.vid('two'))).attempts = 0 and (pg_temp.job(pg_temp.vid('two'))).next_attempt_at is null,
  'its attempts start again, due now');
update private.audio_jobs set attempts = 3, next_attempt_at = now() + interval '4 minutes' where version_id = pg_temp.vid('two');
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select public.retry_preview(pg_temp.vid('two'));
reset role;
select is((pg_temp.job(pg_temp.vid('two'))).attempts, 3, 'retry does nothing to a job still trying');
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select is((select state from public.version_preview_states(array[pg_temp.vid('two')])), 'retrying',
  'a job waiting out its backoff reads as retrying (the page doesn''t refresh for it)');
reset role;
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select is((public.redeem_share_link('tok-preview-xxxxxxxxxxxxxxxxxxxxxxxxxx') ->> 'project_id')::uuid, '5a000000-0000-0000-0000-00000000000a'::uuid,
  'a client redeems the project''s link');
select ok((select count(*) from public.versions where id = pg_temp.vid('two')) = 1, 'and can read the version');
select throws_ok($$ select public.retry_preview(pg_temp.vid('two')) $$, '42501', null, 'but a client with a live grant can''t retry');
select is((select count(*)::int from public.version_preview_states(array[pg_temp.vid('two'), pg_temp.vid('three')])), 0,
  'or see the state');
reset role;
select pg_temp.login_as('b2222222-2222-2222-2222-222222222222');
select throws_ok($$ select public.retry_preview(pg_temp.vid('two')) $$, '42501', null, 'a non-member can''t retry');
select is((select count(*)::int from public.version_preview_states(array[pg_temp.vid('two'), pg_temp.vid('three')])), 0,
  'or see the state');
reset role;

-- ---------- Over the 3-hour limit: no preview, and no retry ----------
update private.audio_jobs set attempts = 1, next_attempt_at = null, claim_id = 'f0000000-0000-4000-8000-000000000003',
  claimed_until = now() + interval '15 minutes' where version_id = pg_temp.vid('two');
select lives_ok($$ select public.audio_fail_job('test-key', 'f0000000-0000-4000-8000-000000000003',
  (pg_temp.job(pg_temp.vid('two'))).id, 'too long: over 3 hours', p_too_long => true) $$, 'the worker fails a job as too long');
select ok((pg_temp.job(pg_temp.vid('two'))).too_long and (pg_temp.job(pg_temp.vid('two'))).attempts = 5
  and (pg_temp.job(pg_temp.vid('two'))).next_attempt_at is null, 'too long gives up at once');
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select is((select state from public.version_preview_states(array[pg_temp.vid('two')])), 'too_long',
  'a member sees it is too long');
select lives_ok($$ select public.retry_preview(pg_temp.vid('two')) $$, 'retrying it is not an error');
reset role;
select ok((pg_temp.job(pg_temp.vid('two'))).too_long and (pg_temp.job(pg_temp.vid('two'))).attempts = 5,
  'but does nothing: it would fail the same way');

-- ---------- Deleting returns the preview's key ----------
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select is(public.delete_version(pg_temp.vid('one'))->>'preview_object_key', (select stem from v where name = 'one') || '.preview.m4a',
  'delete_version returns the preview''s key for the R2 delete');
reset role;
select is((select count(*)::int from private.audio_jobs where version_id = pg_temp.vid('one')), 0, 'and its job goes with it');

-- A version deleted while the worker encodes it: the job goes with it, and finish says so (the worker then deletes
-- the object it stored).
create temp table three_claim on commit drop as
  select (pg_temp.job(pg_temp.vid('three'))).id as job_id, (pg_temp.job(pg_temp.vid('three'))).claim_id as claim_id;
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select lives_ok($$ select public.delete_version(pg_temp.vid('three')) $$, 'a member deletes a version mid-encode');
reset role;
grant select on three_claim to anon;
set local role anon;
select is(public.audio_finish_preview('test-key', (select claim_id from three_claim), (select job_id from three_claim), 9, repeat('d', 64)),
  'gone', 'finishing a deleted version''s job says gone');
reset role;

-- ---------- Grants ----------
select ok(not has_function_privilege('anon', 'private.audio_work_tick()', 'execute')
  and not has_function_privilege('authenticated', 'private.audio_work_tick()', 'execute'), 'no API role can fire the tick');
select ok(not has_function_privilege('anon', 'public.retry_preview(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.version_preview_states(uuid[])', 'execute'),
  'the PostgREST anon role (no session) can''t call retry or state; review-link clients are covered above');
select ok(not has_column_privilege('authenticated', 'public.versions', 'preview_object_key', 'update'),
  'members have no update grant on the preview');

select * from finish();
rollback;
