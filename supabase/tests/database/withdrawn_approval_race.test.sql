-- A withdrawal committing beside the review that approves the last track (#349, ADR 0014 point 14). Two real sessions
-- over dblink, so this file commits its fixtures and deletes them at the end. Run: npm run db:test
create extension if not exists pgtap with schema extensions;
create extension if not exists dblink with schema extensions;
select plan(6);

-- Left behind by a run that stopped halfway.
create function pg_temp.clean() returns void language sql as $$
  delete from public.projects where id = '79000000-0000-0000-0000-000000000001';
  delete from private.storage_pending where workspace_id in (select workspace_id from public.workspace_members where user_id = 'a9111111-1111-1111-1111-111111111111');
  delete from public.workspaces where id in (select workspace_id from public.workspace_members where user_id = 'a9111111-1111-1111-1111-111111111111');
  delete from auth.users where id in ('a9111111-1111-1111-1111-111111111111', 'c9333333-3333-3333-3333-333333333333');
  delete from private.invites where email = 'race-alice@example.test' $$;
select pg_temp.clean();

select public.invite_user('race-alice@example.test');
insert into auth.users (id, email, aud, role, is_anonymous) values
  ('a9111111-1111-1111-1111-111111111111', 'race-alice@example.test', 'authenticated', 'authenticated', false),
  ('c9333333-3333-3333-3333-333333333333', null, 'authenticated', 'authenticated', true);
insert into public.projects (id, workspace_id, created_by, title)
  select '79000000-0000-0000-0000-000000000001', workspace_id, user_id, 'Race'
  from public.workspace_members where user_id = 'a9111111-1111-1111-1111-111111111111';
insert into public.tracks (id, workspace_id, created_by, title, project_id)
  select s.id::uuid, p.workspace_id, p.created_by, s.t, p.id
  from (values ('79100000-0000-0000-0000-00000000000a', 'One'), ('79100000-0000-0000-0000-00000000000b', 'Two')) s(id, t)
  join public.projects p on p.id = '79000000-0000-0000-0000-000000000001' order by s.id;
begin;
\ir helpers/app_reserves_storage.psql
select set_config('request.jwt.claims', json_build_object('sub', 'a9111111-1111-1111-1111-111111111111', 'role', 'authenticated')::text, true);
insert into public.versions (id, track_id, version_number, object_key, original_filename, name, mime_type, size_bytes, created_by) values
  ('79200000-0000-0000-0000-0000000000a1', '79100000-0000-0000-0000-00000000000a', 1, 'race/a1.wav', 'a.wav', 'a', 'audio/wav', 10, 'a9111111-1111-1111-1111-111111111111'),
  ('79200000-0000-0000-0000-0000000000b1', '79100000-0000-0000-0000-00000000000b', 1, 'race/b1.wav', 'b.wav', 'b', 'audio/wav', 10, 'a9111111-1111-1111-1111-111111111111');
drop trigger versions_0_test_app_reserves_storage on public.versions;
drop function public.test_app_reserves_storage();
commit;
insert into public.share_links (project_id, token, created_by) values
  ('79000000-0000-0000-0000-000000000001', 'tok-race-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxx', 'a9111111-1111-1111-1111-111111111111');
insert into public.project_access (project_id, user_id, share_link_id)
  select project_id, 'c9333333-3333-3333-3333-333333333333', id from public.share_links where project_id = '79000000-0000-0000-0000-000000000001';

create function pg_temp.approve_sql(t text) returns text language sql as $$
  select format($q$select public.submit_review('79000000-0000-0000-0000-000000000001',
    '[{"track_id": "79100000-0000-0000-0000-00000000000%1$s", "version_id": "79200000-0000-0000-0000-0000000000%1$s1", "verdict": "approve"}]',
    null, 'J.M.')::text$q$, t) $$;
-- Two sessions, both signed in as the client. Over the address this one came in on: loopback asks for no password, and
-- dblink refuses a connection that didn't use one.
select extensions.dblink_connect(c, format('host=%s port=5432 dbname=postgres user=postgres password=postgres', host(inet_server_addr())))
from unnest(array['withdrawal', 'review']) c;
select extensions.dblink_exec(c, $q$
  set request.jwt.claims = '{"sub": "c9333333-3333-3333-3333-333333333333", "role": "authenticated"}';
  set role authenticated $q$) from unnest(array['withdrawal', 'review']) c;
create temp table pids as select c, (select pid from extensions.dblink(c, 'select pg_backend_pid()') t(pid int)) as pid
from unnest(array['withdrawal', 'review']) c;

select * from extensions.dblink('review', pg_temp.approve_sql('a')) t(id text);
-- The review approves the last track and has done its commit-time work, but hasn't committed. The withdrawal of the
-- first track commits meanwhile: it must wait for the review, or it would miss the "all approved" entry.
select extensions.dblink_exec('withdrawal', 'begin');
select * from extensions.dblink('withdrawal', format('select public.withdraw_approval(%L)::text',
  (select id from public.review_actions where track_id = '79100000-0000-0000-0000-00000000000a' and action = 'approve'))) t(id text);
select extensions.dblink_exec('review', 'begin');
select * from extensions.dblink('review', pg_temp.approve_sql('b')) t(id text);
select extensions.dblink_exec('review', 'set constraints all immediate');
select extensions.dblink_send_query('withdrawal', 'commit');
create function pg_temp.waits() returns boolean language plpgsql as $$
begin
  for i in 1..50 loop
    if exists (select 1 from pg_locks l join pids p on p.pid = l.pid where p.c = 'withdrawal' and l.locktype = 'advisory' and not l.granted) then
      return true;
    end if;
    exit when extensions.dblink_is_busy('withdrawal') = 0;
    perform pg_sleep(0.1);
  end loop;
  return false;
end $$;
select ok(pg_temp.waits(), 'a withdrawal waits at commit for the review that is approving the last track');
select extensions.dblink_exec('review', 'commit');
select * from extensions.dblink_get_result('withdrawal') t(r text);
select * from extensions.dblink_get_result('withdrawal') t(r text);  -- the empty result that ends an async query
select is((select count(*)::int from private.email_outbox where project_id = '79000000-0000-0000-0000-000000000001' and kind = 'project_approved'),
  1, 'the review saw every track approved');
select is((select count(*)::int from private.project_approval_mail where project_id = '79000000-0000-0000-0000-000000000001'),
  0, 'the withdrawal then leaves no "all approved" entry behind');
select is((select ended_all_approved from private.email_outbox where project_id = '79000000-0000-0000-0000-000000000001' and kind = 'approval_withdrawn'),
  true, '…and its email says the project is no longer fully approved');
select * from extensions.dblink('review', pg_temp.approve_sql('a')) t(id text);
select is((select count(*)::int from private.email_outbox where project_id = '79000000-0000-0000-0000-000000000001' and kind = 'project_approved'),
  2, 'approving again sends "all approved" again');

select extensions.dblink_disconnect(c) from unnest(array['withdrawal', 'review']) c;
select pg_temp.clean();
drop extension dblink;
select is((select count(*)::int from auth.users where id in ('a9111111-1111-1111-1111-111111111111', 'c9333333-3333-3333-3333-333333333333')),
  0, '(the fixtures are gone)');
select * from finish();
