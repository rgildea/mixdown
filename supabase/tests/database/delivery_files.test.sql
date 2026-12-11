-- Extra files in a delivery (#358, ADR 0025). Run: npm run db:test
-- Members add and remove extra files only through definer functions; the database refuses a file over 2 GB and a list
-- over 20 GB; a file of the same name replaces the old one; a release lists the files after the tracks with their names
-- and hashes copied; a file the active delivery lists can't be deleted (even past RLS), and Remove keeps it for that
-- delivery until it ends; clients download a file item through download_delivery_item.
begin;
create extension if not exists pgtap with schema extensions;
select plan(38);
\ir helpers/app_reserves_storage.psql

-- Alice (engineer, owns the project), Bob (engineer, another studio), Carol (anonymous guest with the project's link).
select public.invite_user('alice@example.test'), public.invite_user('bob@example.test');
insert into auth.users (id, email, aud, role, is_anonymous) values
  ('a1111111-1111-1111-1111-111111111111', 'alice@example.test', 'authenticated', 'authenticated', false),
  ('b2222222-2222-2222-2222-222222222222', 'bob@example.test',   'authenticated', 'authenticated', false),
  ('c3333333-3333-3333-3333-333333333333', null,                 'authenticated', 'authenticated', true);
insert into public.projects (id, workspace_id, created_by, title)
  select '5e000000-0000-0000-0000-00000000000a', workspace_id, user_id, 'Album'
  from public.workspace_members where user_id = 'a1111111-1111-1111-1111-111111111111';
insert into public.tracks (id, workspace_id, created_by, title, project_id)
  select '5e000000-0000-0000-0000-0000000000a1', p.workspace_id, p.created_by, 'A', p.id
  from public.projects p where p.id = '5e000000-0000-0000-0000-00000000000a';
insert into public.share_links (project_id, token, created_by) values
  ('5e000000-0000-0000-0000-00000000000a', 'tok-extras-xxxxxxxxxxxxxxxxxxxxxxxxxxx', 'a1111111-1111-1111-1111-111111111111');

create function pg_temp.login_as(uid uuid) returns void language sql as $$
  select set_config('role', 'authenticated', true),
         set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
$$;
-- A key this project's upload could have been issued.
create function pg_temp.key() returns text language sql security definer as $$
  select p.workspace_id || '/' || p.id || '/files/' || gen_random_uuid() from public.projects p
  where p.id = '5e000000-0000-0000-0000-00000000000a';
$$;
-- The app reserves storage before it signs the upload (ADR 0027, #573): stand in for it, past the grants.
create function pg_temp.reserve(k text, size bigint) returns text language sql security definer as $$
  insert into private.storage_pending (object_key, workspace_id, size_bytes, reason, check_after)
  values (k, private.key_workspace(k), coalesce(size, 1), 'upload', now() + interval '1 hour') returning object_key;
$$;
create function pg_temp.add(name text, size bigint) returns uuid language sql as $$
  select file_id from public.add_delivery_file('5e000000-0000-0000-0000-00000000000a', pg_temp.reserve(pg_temp.key(), size), name, size, repeat('a', 64));
$$;
-- Past RLS (as the test runner): a refused call alone proves nothing, so check the rows.
create function pg_temp.file(fid uuid) returns public.delivery_files language sql security definer as $$
  select * from public.delivery_files where id = fid;
$$;
create function pg_temp.listed_count() returns int language sql security definer as $$
  select count(*)::int from public.delivery_files where project_id = '5e000000-0000-0000-0000-00000000000a' and removed_at is null;
$$;
create function pg_temp.release() returns uuid language sql as $$
  select public.release_delivery('5e000000-0000-0000-0000-00000000000a', 'free',
    '[{"track_id": "5e000000-0000-0000-0000-0000000000a1", "version_id": "7e000000-0000-0000-0000-0000000000a1"}]');
$$;

select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
insert into public.versions (id, track_id, version_number, object_key, original_filename, name, mime_type, size_bytes, sha256)
  values ('7e000000-0000-0000-0000-0000000000a1', '5e000000-0000-0000-0000-0000000000a1', 1, 'k/a/v1-x.wav', 'a.wav', 'a',
          'audio/wav', 10, repeat('1', 64));

-- ---------- Who may add ----------
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select is((public.redeem_share_link('tok-extras-xxxxxxxxxxxxxxxxxxxxxxxxxxx') ->> 'project_id')::uuid, '5e000000-0000-0000-0000-00000000000a'::uuid,
  'the guest redeems the project link');
select throws_ok($$ select pg_temp.add('stems.zip', 100) $$, '42501', null, 'a guest cannot add a delivery file');
select pg_temp.login_as('b2222222-2222-2222-2222-222222222222');
select throws_ok($$ select pg_temp.add('stems.zip', 100) $$, '42501', null, 'another studio cannot add a delivery file');
select throws_ok($$ insert into public.delivery_files (project_id, object_key, file_name, size_bytes, sha256)
  values ('5e000000-0000-0000-0000-00000000000a', 'x', 'x', 1, repeat('a', 64)) $$,
  '42501', null, 'nobody inserts delivery files directly');

select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select throws_ok($$ select public.add_delivery_file('5e000000-0000-0000-0000-00000000000a',
  'someone/else/files/' || gen_random_uuid(), 'x.pdf', 10, repeat('a', 64)) $$,
  '22023', null, 'a key outside the project''s files folder is refused');
select throws_ok($$ update public.delivery_files set file_name = 'y' $$, '42501', null, 'nobody updates delivery files directly');

-- ---------- The caps (2 GB each, 20 GB in the list) ----------
select throws_ok($$ select pg_temp.add('huge.zip', 2147483649) $$, 'MX413', null, 'a file over 2 GB is refused');
select lives_ok($$ select pg_temp.add('just2gb.zip', 2147483648) $$, 'a file of exactly 2 GB is added');
select lives_ok($$ select pg_temp.add('part' || n || '.zip', 2147483648) from generate_series(2, 9) n $$,
  'files up to 18 GB in all are added');
select lives_ok($$ select pg_temp.add('last.zip', 2147483648) $$, 'a file that brings the list to exactly 20 GB is added');
select throws_ok($$ select pg_temp.add('one-byte-more.txt', 1) $$, 'MX413', null, 'one more byte past 20 GB is refused');
select lives_ok($$ select pg_temp.add('last.zip', 1000) $$, 'a same-name file within the cap replaces the old one');
select is(pg_temp.listed_count(), 10, 'the replaced file left the list (no second last.zip)');
reset role;
delete from public.delivery_files where project_id = '5e000000-0000-0000-0000-00000000000a';

-- ---------- Add, replace, remove before any release ----------
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select set_config('test.key', pg_temp.reserve(pg_temp.key(), 50), true);
select set_config('test.art', (select file_id::text from public.add_delivery_file('5e000000-0000-0000-0000-00000000000a',
  current_setting('test.key'), 'art.jpg', 50, repeat('b', 64))), true);
select is((select file_id::text from public.add_delivery_file('5e000000-0000-0000-0000-00000000000a',
  current_setting('test.key'), 'art.jpg', 50, repeat('b', 64))), current_setting('test.art'),
  'a retried finish with the same key returns the same file');
select set_config('test.key2', pg_temp.reserve(pg_temp.key(), 60), true);
select is((select replaced_key from public.add_delivery_file('5e000000-0000-0000-0000-00000000000a',
  current_setting('test.key2'), 'art.jpg', 60, repeat('c', 64))), current_setting('test.key'),
  'a same-name upload replaces an unreleased file and returns its key to delete');
select ok(pg_temp.file(current_setting('test.art')::uuid) is null, 'the replaced, unreleased file is deleted');
select set_config('test.pdf', pg_temp.add('credits.pdf', 20)::text, true);
select set_config('test.stems', pg_temp.add('stems.zip', 30)::text, true);
select set_config('test.stemskey', (pg_temp.file(current_setting('test.stems')::uuid)).object_key, true);
select pg_temp.login_as('b2222222-2222-2222-2222-222222222222');
select throws_ok(format('select public.remove_delivery_file(%L)', current_setting('test.pdf')), '42501', null,
  'another studio cannot remove a delivery file');
select is((select count(*)::int from public.delivery_files), 0, 'another studio reads no delivery files');
select throws_ok($$ select public.take_removed_delivery_files('5e000000-0000-0000-0000-00000000000a') $$, '42501', null,
  'another studio cannot take removed files');
-- The guest holds a grant on the project: unreleased files stay hidden from them, and they change nothing.
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select is((select count(*)::int from public.delivery_files), 0, 'a guest with the project link reads no delivery files');
select throws_ok(format('select public.remove_delivery_file(%L)', current_setting('test.pdf')), '42501', null,
  'a guest cannot remove a delivery file');
select throws_ok($$ select public.take_removed_delivery_files('5e000000-0000-0000-0000-00000000000a') $$, '42501', null,
  'a guest cannot take removed files');
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select ok((pg_temp.file(current_setting('test.pdf')::uuid)).id is not null, 'after the guest, the file is still there');
select ok(public.remove_delivery_file(current_setting('test.pdf')::uuid) is not null,
  'removing an unreleased file returns its key to delete');
select ok(pg_temp.file(current_setting('test.pdf')::uuid) is null, 'and the row is gone');

-- ---------- Release lists the files after the tracks ----------
select set_config('test.d1', pg_temp.release()::text, true);
select set_config('test.item3', (select id::text from public.delivery_items where delivery_id = current_setting('test.d1')::uuid and position = 3), true);
select results_eq(format($$ select position, kind, file_name, size_bytes, sha256, delivery_file_id::text
  from public.delivery_items where delivery_id = %L order by position $$, current_setting('test.d1')),
  format($$ values (1, 'version', 'a.wav', 10::bigint, repeat('1', 64), null::text),
                   (2, 'file', 'art.jpg', 60::bigint, repeat('c', 64), (select id::text from public.delivery_files where file_name = 'art.jpg')),
                   (3, 'file', 'stems.zip', 30::bigint, repeat('a', 64), %L) $$, current_setting('test.stems')),
  'a release lists every file in the list after the tracks, with names, sizes and hashes copied');

-- ---------- What the active delivery lists can't be deleted ----------
reset role;
select throws_ok(format('delete from public.delivery_files where id = %L', current_setting('test.stems')), 'MX423', null,
  'deleting a listed file is refused, even past RLS');
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select is(public.remove_delivery_file(current_setting('test.stems')::uuid), null,
  'removing a listed file returns no key: it is kept for the active delivery');
select ok((pg_temp.file(current_setting('test.stems')::uuid)).removed_at is not null, 'and is marked removed');
select is(pg_temp.listed_count(), 1, 'it left the list');
select is((select array_agg(t) from public.take_removed_delivery_files('5e000000-0000-0000-0000-00000000000a') t), null,
  'nothing is taken while the active delivery lists it');

-- The guest downloads the removed file from the active delivery.
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select is((select file_name from public.client_delivery('5e000000-0000-0000-0000-00000000000a') where item_position = 3),
  'stems.zip', 'the client''s Files card titles a file item by its name');
select is((select object_key from public.download_delivery_item(current_setting('test.item3')::uuid)),
  current_setting('test.stemskey'),
  'the guest downloads a removed file the active delivery still lists');

-- Releasing again leaves it out, and then it goes.
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select set_config('test.d2', pg_temp.release()::text, true);
select is((select count(*)::int from public.delivery_items where delivery_id = current_setting('test.d2')::uuid and kind = 'file'), 1,
  'releasing again leaves the removed file out');
select is((select array_agg(t) from public.take_removed_delivery_files('5e000000-0000-0000-0000-00000000000a') t),
  array[current_setting('test.stemskey')],
  'once no active delivery lists it, the removed file is taken, with its key');
select ok(pg_temp.file(current_setting('test.stems')::uuid) is null, 'and its row is deleted');
select is((select (file_name, size_bytes, sha256, delivery_file_id)::text from public.delivery_items
  where delivery_id = current_setting('test.d1')::uuid and position = 3),
  ('stems.zip', 30, repeat('a', 64), null)::text, 'the old delivery''s item keeps its name, size and hash');

-- After withdraw a listed file deletes.
select public.withdraw_delivery(current_setting('test.d2')::uuid);
select ok(public.remove_delivery_file((select id from public.delivery_files where file_name = 'art.jpg')) is not null,
  'after withdraw, removing the released file deletes it');

select * from finish();
rollback;
