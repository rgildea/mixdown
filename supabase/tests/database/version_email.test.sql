-- New-version emails to the studio (#286, ADR 0014 point 9). Run: npm run db:test
-- A pgTAP file is one transaction, so now() never moves: the tests backdate rows instead of waiting.
begin;
create extension if not exists pgtap with schema extensions;
select plan(32);
\ir helpers/app_reserves_storage.psql

delete from vault.secrets where name in ('email_worker_key', 'email_drain_url');
select vault.create_secret('test-key', 'email_worker_key');

-- Alice and Gina: studio A. Bob: studio B.
select public.invite_user('alice@example.test'), public.invite_user('gina@example.test'), public.invite_user('bob@example.test');
insert into auth.users (id, email, aud, role, is_anonymous) values
  ('a1111111-1111-1111-1111-111111111111', 'alice@example.test', 'authenticated', 'authenticated', false),
  ('a7777777-7777-7777-7777-777777777777', 'gina@example.test',  'authenticated', 'authenticated', false),
  ('b2222222-2222-2222-2222-222222222222', 'bob@example.test',   'authenticated', 'authenticated', false);
insert into public.profiles (user_id, display_name) values ('a1111111-1111-1111-1111-111111111111', 'A.L.');
insert into public.workspace_members (workspace_id, user_id, role)
  select workspace_id, 'a7777777-7777-7777-7777-777777777777', 'member'
  from public.workspace_members where user_id = 'a1111111-1111-1111-1111-111111111111';
insert into public.projects (id, workspace_id, created_by, title)
  select p.id::uuid, workspace_id, user_id, p.t
  from public.workspace_members
  cross join (values ('70000000-0000-0000-0000-000000000001', 'Night drive'), ('70000000-0000-0000-0000-000000000002', 'Day drive')) p(id, t)
  where user_id = 'a1111111-1111-1111-1111-111111111111' and role <> 'member';
-- Position is assigned on insert: Headlights is 01, Overpass 02 (inserted second, listed in that order below anyway).
insert into public.tracks (id, workspace_id, created_by, title, project_id)
  select s.id::uuid, p.workspace_id, p.created_by, s.t, s.pid::uuid
  from (values ('71000000-0000-0000-0000-00000000000a', 'Headlights', '70000000-0000-0000-0000-000000000001'),
               ('71000000-0000-0000-0000-00000000000b', 'Overpass',   '70000000-0000-0000-0000-000000000001'),
               ('71000000-0000-0000-0000-00000000000c', 'Daybreak',   '70000000-0000-0000-0000-000000000002')) s(id, t, pid)
  join public.projects p on p.id = s.pid::uuid order by s.id;

-- An upload, as finishUpload inserts it: the next version number, by `who` (the version-number trigger checks
-- membership with no bypass, so the jwt names the uploader, #138).
create function pg_temp.upload(track uuid, who uuid default 'a1111111-1111-1111-1111-111111111111') returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', who, 'role', 'authenticated')::text, true);
  insert into public.versions (track_id, version_number, object_key, original_filename, name, mime_type, size_bytes, created_by)
  values (track, (select coalesce(max(version_number), 0) + 1 from public.versions where track_id = track),
          'k/' || gen_random_uuid(), 'mix.wav', 'mix', 'audio/wav', 10, who);
  perform set_config('request.jwt.claims', '', true);
end;
$$;
-- Unsent version rows, by recipient.
create function pg_temp.rows() returns text[] language sql as $$
  select coalesce(array_agg(coalesce(p.display_name, u.email) order by coalesce(p.display_name, u.email)), '{}')
  from private.email_outbox o join auth.users u on u.id = o.recipient_user_id
  left join public.profiles p on p.user_id = o.recipient_user_id
  where o.kind = 'version_uploaded' and o.sent_at is null $$;
create function pg_temp.backdate(mins int) returns void language sql as $$
  update private.email_outbox set created_at = now() - make_interval(mins => mins) where sent_at is null $$;
-- Mark everything sent and forget the send log (so the gap and caps start afresh).
create function pg_temp.reset() returns void language sql as $$
  update private.email_outbox set sent_at = now() where sent_at is null; delete from private.email_sends; $$;
create function pg_temp.claim(lim int default 50) returns jsonb language sql as $$ select public.email_claim_batch('test-key', lim) $$;
-- The versions in a claim's only group, as "title vN".
create function pg_temp.names(res jsonb) returns text[] language sql as $$
  select coalesce(array_agg((v->>'title') || ' v' || (v->>'version_number') order by (v->>'n')::int), '{}')
  from jsonb_array_elements(res->0->'versions') v $$;

-- ================================ grants ================================
select pg_temp.upload('71000000-0000-0000-0000-00000000000a');
select set_config('role', 'authenticated', true),
       set_config('request.jwt.claims', json_build_object('sub', 'a7777777-7777-7777-7777-777777777777', 'role', 'authenticated')::text, true);
select throws_ok($$ select private.email_version_payload(array[gen_random_uuid()]) $$, '42501', null,
  'a studio member cannot read the version payload');
select throws_ok($$ select count(*) from private.email_outbox where kind = 'version_uploaded' $$, '42501', null,
  'a studio member cannot read the outbox');
reset role;
select set_config('request.jwt.claims', '', true);

-- ================================ enqueue ================================
-- Alice uploaded Headlights v1 above.
select is(pg_temp.rows(), array['gina@example.test'], 'a new version adds one row per other member: Gina, not Alice (the uploader) or Bob');
select is((select array[o.version_id, o.project_id] from private.email_outbox o where o.kind = 'version_uploaded' and o.sent_at is null),
          array[(select id from public.versions where track_id = '71000000-0000-0000-0000-00000000000a'), '70000000-0000-0000-0000-000000000001'::uuid],
          '…naming the version and its project');
select pg_temp.upload('71000000-0000-0000-0000-00000000000b', 'a7777777-7777-7777-7777-777777777777');
select is(pg_temp.rows(), array['A.L.', 'gina@example.test'], 'Gina''s upload adds a row for Alice, not for Gina');
select pg_temp.reset();

-- ================================ the quiet hold ================================
select pg_temp.upload('71000000-0000-0000-0000-00000000000a');
select pg_temp.upload('71000000-0000-0000-0000-00000000000b');
select is(pg_temp.claim(), '[]'::jsonb, 'a version uploaded just now is held (more of the album may be coming)');
select pg_temp.backdate(9);
select is(pg_temp.claim(), '[]'::jsonb, '…still held after 9 quiet minutes');
select pg_temp.backdate(11);
select is(jsonb_array_length(pg_temp.claim()), 1, 'after 10 quiet minutes, both tracks go to Gina as one email');
select pg_temp.reset();
select pg_temp.upload('71000000-0000-0000-0000-00000000000a');
select pg_temp.upload('71000000-0000-0000-0000-00000000000b');
select pg_temp.backdate(11);
create temp table c1 as select pg_temp.claim() as res;
select is((select res->0->>'kind' from c1), 'version_uploaded', 'the email is a version email…');
select is((select res->0->>'recipient_user_id' from c1), 'a7777777-7777-7777-7777-777777777777', '…to Gina…');
select is((select res->0->>'project_title' from c1), 'Night drive', '…about the project…');
select is((select pg_temp.names(res) from c1), array['Headlights v3', 'Overpass v3'], '…naming each track''s new version in project order');
select is((select res->0->'versions'->0->>'uploader' from c1), 'A.L.', '…and who uploaded it');
select is((select jsonb_array_length(res->0->'outbox_ids') from c1), 2, '…claiming both rows');
select is((select res->0->'comments' from c1), '[]'::jsonb, 'a version email carries no comments');
select pg_temp.reset();

-- An upload keeps resetting the quiet time, up to an hour after the first.
select pg_temp.upload('71000000-0000-0000-0000-00000000000a');
select pg_temp.backdate(50);
select pg_temp.upload('71000000-0000-0000-0000-00000000000b');
select is(pg_temp.claim(), '[]'::jsonb, 'a version 50 minutes ago and one just now: held');
update private.email_outbox set created_at = now() - interval '61 minutes'
  where sent_at is null and created_at < now() - interval '40 minutes';
select is(pg_temp.names(pg_temp.claim()), array['Headlights v4', 'Overpass v4'], '…until an hour after the first, then both go');
select pg_temp.reset();

-- ================================ the gap and one email per project ================================
select pg_temp.upload('71000000-0000-0000-0000-00000000000a');
select pg_temp.upload('71000000-0000-0000-0000-00000000000c');
select pg_temp.backdate(11);
select is(jsonb_array_length(pg_temp.claim()), 2, 'uploads to two projects make two emails, one per project');
update private.email_outbox set sent_at = now() where sent_at is null;
select pg_temp.upload('71000000-0000-0000-0000-00000000000a');
select pg_temp.backdate(11);
select is(pg_temp.claim(), '[]'::jsonb, 'a version email to Gina about this project less than 10 minutes ago holds the next one');
update private.email_sends set sent_at = now() - interval '11 minutes';
select is(pg_temp.names(pg_temp.claim()), array['Headlights v6'], '…which goes 10 minutes after it');
select pg_temp.reset();

-- ================================ drops ================================
select pg_temp.upload('71000000-0000-0000-0000-00000000000a');
select pg_temp.upload('71000000-0000-0000-0000-00000000000a');
select pg_temp.backdate(11);
create temp table c2 as select pg_temp.claim() as res;
select is((select pg_temp.names(res) from c2), array['Headlights v8'], 'two uploads to one track: the email names the newest');
select is((select jsonb_array_length(res->0->'outbox_ids') from c2), 1, '…and the older version''s row is dropped, not sent');
select is((select last_error from private.email_outbox o join public.versions v on v.id = o.version_id
           where v.track_id = '71000000-0000-0000-0000-00000000000a' and v.version_number = 7),
          'replaced by a newer version', '…saying why');
select pg_temp.reset();

-- A group bigger than a whole claim goes in parts rather than never: two tracks, claims of one row.
select pg_temp.upload('71000000-0000-0000-0000-00000000000a');
select pg_temp.upload('71000000-0000-0000-0000-00000000000b');
select pg_temp.backdate(11);
select is(jsonb_array_length(pg_temp.claim(1)->0->'outbox_ids'), 1, 'a version group bigger than the whole claim sends a part…');
update private.email_sends set sent_at = now() - interval '11 minutes';
select is(jsonb_array_length(pg_temp.claim(1)->0->'outbox_ids'), 1, '…and the rest after the gap');
select pg_temp.reset();

-- Making an older version current isn't a replacement: the email about the upload still goes (#90).
select pg_temp.upload('71000000-0000-0000-0000-00000000000a');
update public.tracks set current_version_id =
  (select id from public.versions where track_id = '71000000-0000-0000-0000-00000000000a' and version_number = 1)
  where id = '71000000-0000-0000-0000-00000000000a';
select pg_temp.backdate(11);
select is(pg_temp.names(pg_temp.claim()), array['Headlights v10'], 'making an older version current still emails about the new upload');
select pg_temp.reset();

-- A version email goes whole: Day drive's row comes first and uses one of a 2-row claim, so Night drive's two rows
-- wait for the next claim instead of being split.
select pg_temp.upload('71000000-0000-0000-0000-00000000000c');
select pg_temp.backdate(30);
select pg_temp.upload('71000000-0000-0000-0000-00000000000a');
select pg_temp.upload('71000000-0000-0000-0000-00000000000b');
update private.email_outbox set created_at = now() - interval '11 minutes' where sent_at is null and created_at = now();
select is((select jsonb_agg(g->>'project_title') from jsonb_array_elements(pg_temp.claim(2)) g), '["Day drive"]'::jsonb,
  'a version email the claim''s rows left can''t hold waits for the next claim…');
select is(pg_temp.names(pg_temp.claim()), array['Headlights v11', 'Overpass v6'], '…which sends it whole');
select pg_temp.reset();

select pg_temp.upload('71000000-0000-0000-0000-00000000000a');
update public.projects set archived_at = now() where id = '70000000-0000-0000-0000-000000000001';
select pg_temp.backdate(11);
select is(pg_temp.claim(), '[]'::jsonb, 'archiving the project before the email goes drops it');
select is((select last_error from private.email_outbox where version_id =
             (select id from public.versions where track_id = '71000000-0000-0000-0000-00000000000a' order by version_number desc limit 1)),
          'project archived', '…saying why');
select pg_temp.upload('71000000-0000-0000-0000-00000000000b');
select is(pg_temp.rows(), '{}'::text[], 'a version uploaded to an archived project emails nobody');

-- Bob, in another studio, never got a row.
select is((select count(*)::int from private.email_outbox where recipient_user_id = 'b2222222-2222-2222-2222-222222222222'), 0,
  'nobody outside the studio gets a version email');

select * from finish();
rollback;
