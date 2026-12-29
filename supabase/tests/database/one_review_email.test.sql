-- One email for a review and its comments (ADR 0014 point 15, #931). Run: npm run db:test
-- The review's trigger is deferred to commit; pg_temp.commit_now() runs it at that point instead, since this file never
-- commits.
begin;
create extension if not exists pgtap with schema extensions;
select plan(18);
\ir helpers/app_reserves_storage.psql

delete from vault.secrets where name in ('email_worker_key', 'email_drain_url');
select vault.create_secret('test-key', 'email_worker_key');

-- Alice and Gina: the studio. Carol and Dan: clients with the project's link.
select public.invite_user('alice@example.test'), public.invite_user('gina@example.test');
insert into auth.users (id, email, aud, role, is_anonymous) values
  ('a1111111-1111-1111-1111-111111111111', 'alice@example.test', 'authenticated', 'authenticated', false),
  ('a7777777-7777-7777-7777-777777777777', 'gina@example.test',  'authenticated', 'authenticated', false),
  ('c3333333-3333-3333-3333-333333333333', null,                 'authenticated', 'authenticated', true),
  ('d4444444-4444-4444-4444-444444444444', null,                 'authenticated', 'authenticated', true);
insert into public.profiles (user_id, display_name) values ('a1111111-1111-1111-1111-111111111111', 'A.L.');
insert into public.workspace_members (workspace_id, user_id, role)
  select workspace_id, 'a7777777-7777-7777-7777-777777777777', 'member'
  from public.workspace_members where user_id = 'a1111111-1111-1111-1111-111111111111';
insert into public.projects (id, workspace_id, created_by, title)
  select '70000000-0000-0000-0000-000000000001', workspace_id, user_id, 'Night drive'
  from public.workspace_members where user_id = 'a1111111-1111-1111-1111-111111111111' and role <> 'member';
insert into public.tracks (id, workspace_id, created_by, title, project_id)
  select s.id::uuid, p.workspace_id, p.created_by, s.t, p.id
  from (values ('71000000-0000-0000-0000-00000000000a', 'Headlights'), ('71000000-0000-0000-0000-00000000000b', 'Overpass'),
               ('71000000-0000-0000-0000-00000000000c', 'Low tide')) s(id, t)
  cross join public.projects p order by s.id;
select set_config('request.jwt.claims', json_build_object('sub', 'a1111111-1111-1111-1111-111111111111', 'role', 'authenticated')::text, true);
insert into public.versions (id, track_id, version_number, object_key, original_filename, name, mime_type, size_bytes, created_by) values
  ('72000000-0000-0000-0000-0000000000a1', '71000000-0000-0000-0000-00000000000a', 1, 'k/a1.wav', 'a.wav', 'a', 'audio/wav', 10, 'a1111111-1111-1111-1111-111111111111'),
  ('72000000-0000-0000-0000-0000000000b1', '71000000-0000-0000-0000-00000000000b', 1, 'k/b1.wav', 'b.wav', 'b', 'audio/wav', 10, 'a1111111-1111-1111-1111-111111111111'),
  ('72000000-0000-0000-0000-0000000000b2', '71000000-0000-0000-0000-00000000000b', 2, 'k/b2.wav', 'b.wav', 'b2', 'audio/wav', 10, 'a1111111-1111-1111-1111-111111111111'),
  ('72000000-0000-0000-0000-0000000000c1', '71000000-0000-0000-0000-00000000000c', 1, 'k/c1.wav', 'c.wav', 'c', 'audio/wav', 10, 'a1111111-1111-1111-1111-111111111111');
select set_config('request.jwt.claims', '', true);
insert into public.share_links (project_id, token, created_by) values
  ('70000000-0000-0000-0000-000000000001', 'tok-onemail--xxxxxxxxxxxxxxxxxxxxxxxxxx', 'a1111111-1111-1111-1111-111111111111');
insert into public.project_access (project_id, user_id, share_link_id)
  select project_id, u::uuid, id from public.share_links,
    unnest(array['c3333333-3333-3333-3333-333333333333', 'd4444444-4444-4444-4444-444444444444']) u;

delete from private.email_outbox;  -- the fixture's version emails (#286)

create function pg_temp.commit_now() returns void language plpgsql as $$
  begin set constraints all immediate; set constraints all deferred; end $$;
-- who ('carol', 'dan') comments on a version ('a1', 'b2', …).
create function pg_temp.comment(who text, v text, txt text, parent text default null) returns void language sql as $$
  insert into public.comments (track_id, version_id, body, author_user_id, author_name, parent_id)
  values (('71000000-0000-0000-0000-00000000000' || left(v, 1))::uuid, ('72000000-0000-0000-0000-0000000000' || v)::uuid, txt,
          case who when 'carol' then 'c3333333-3333-3333-3333-333333333333' else 'd4444444-4444-4444-4444-444444444444' end::uuid,
          case who when 'carol' then 'J.M.' else 'K.L.' end, (select id from public.comments where body = parent)) $$;
create function pg_temp.verdicts(j jsonb) returns jsonb language sql as $$
  select jsonb_agg(jsonb_build_object('track_id', '71000000-0000-0000-0000-00000000000' || left(k, 1),
                                      'version_id', '72000000-0000-0000-0000-0000000000' || k, 'verdict', val))
  from jsonb_each_text(j) x(k, val) $$;
create function pg_temp.login_as(uid uuid) returns void language sql as $$
  select set_config('role', 'authenticated', true),
         set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true) $$;
create function pg_temp.logout() returns void language plpgsql as $$
begin
  perform set_config('role', 'postgres', true), set_config('request.jwt.claims', '', true);
  perform pg_temp.commit_now();
end $$;
-- Carol sends a review: {"a1": "approve", …}.
create function pg_temp.review(j jsonb, note text default null) returns void language plpgsql as $$
declare vs jsonb := coalesce(pg_temp.verdicts(j), '[]');
begin
  perform pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
  perform public.submit_review('70000000-0000-0000-0000-000000000001', vs, note, 'J.M.');
  perform pg_temp.logout();
end $$;
create function pg_temp.past_window() returns void language sql as $$
  update private.email_outbox set created_at = now() - interval '11 minutes' where sent_at is null $$;
create function pg_temp.claim() returns jsonb language sql as $$ select public.email_claim_batch('test-key', 50) $$;
-- What a claim emails one person: 'review_submitted', or a comment email's bodies, sorted.
create function pg_temp.got(j jsonb, who text) returns text[] language sql as $$
  select coalesce(array_agg(x order by x), '{}') from (
    select case when g ->> 'kind' = 'client_commented' then c ->> 'body' else g ->> 'kind' end as x
    from jsonb_array_elements(j) g left join lateral jsonb_array_elements(g -> 'comments') c on true
    where g ->> 'to' = who || '@example.test') y $$;
create function pg_temp.mark_sent(j jsonb, who text) returns void language sql as $$
  select public.email_mark_sent('test-key', (g ->> 'claim_id')::uuid, array(select jsonb_array_elements_text(g -> 'outbox_ids')::uuid))
  from jsonb_array_elements(j) g where g ->> 'to' = who || '@example.test' $$;
create function pg_temp.done() returns void language sql as $$
  delete from private.email_outbox; delete from private.email_sends; delete from public.comments $$;

-- 1. Comments on an approved track and on one with changes requested, then the review: one email each.
select pg_temp.comment('carol', 'a1', 'on approved');
select pg_temp.comment('carol', 'a1', 'on approved too');
select pg_temp.comment('carol', 'b2', 'on changes');
-- …and the ones it doesn't cover.
select pg_temp.comment('dan', 'a1', 'by another person');
select pg_temp.comment('carol', 'a1', 'a reply', 'by another person');
select pg_temp.comment('carol', 'a1', 'resolved');
update public.comments set resolved_at = now(), resolved_by_name = 'A.L.' where body = 'resolved';
select pg_temp.comment('carol', 'b1', 'on an older version');
select pg_temp.comment('carol', 'c1', 'on an unmentioned track');
select pg_temp.review('{"a1": "approve", "b2": "request_changes"}');
create temp table c1 as select pg_temp.claim() as j;
select is(pg_temp.got(j, 'alice'), array['review_submitted'], 'the review emails the studio at once') from c1;
select is(pg_temp.got(j, 'gina'), array['review_submitted'], '…every member') from c1;
select is((select array_agg((x ->> 'open_comments')::int order by x ->> 'title') from jsonb_array_elements(j -> 0 -> 'review' -> 'verdicts') x), array[3, 1],
  '…with the open comment count of the approved track as well as the other') from c1;
select pg_temp.past_window();
select is(pg_temp.got(pg_temp.claim(), 'alice'),
  array['a reply', 'by another person', 'on an older version', 'on an unmentioned track', 'resolved'],
  'while the review email is on its way, the comments it covers are held and the rest still go');
select pg_temp.mark_sent(j, 'alice'), pg_temp.mark_sent(j, 'gina') from c1;
select pg_temp.comment('carol', 'a1', 'after the review');
delete from private.email_sends;  -- the gap
select pg_temp.past_window();
create temp table c2 as select pg_temp.claim() as j;
select is(pg_temp.got(j, 'alice'), array['after the review'], 'once it was sent, only a comment posted after the review is emailed') from c2;
select is(pg_temp.got(j, 'gina'), array['after the review'], '…for every member') from c2;
select is((select count(*)::int from private.email_outbox where last_error = 'covered by the review email' and sent_at is not null), 6,
  'the covered comments'' rows are dropped, per member');
select pg_temp.done();

-- 2. The review email gives up for Alice and was sent to Gina: only Alice gets the comment after all.
select pg_temp.comment('carol', 'b2', 'not lost');
select pg_temp.review('{"b2": "request_changes"}');
select pg_temp.past_window();
create temp table tries as select 1 as n, pg_temp.claim() as j;
select pg_temp.mark_sent(j, 'gina') from tries;
create function pg_temp.fail_last() returns void language plpgsql as $$
declare g jsonb;
begin
  select x into g from tries t, jsonb_array_elements(t.j) x where t.n = (select max(n) from tries) and x ->> 'to' = 'alice@example.test';
  perform public.email_mark_failed('test-key', (g ->> 'claim_id')::uuid, array(select jsonb_array_elements_text(g -> 'outbox_ids')::uuid),
                                   (g ->> 'send_id')::uuid, 'smtp down');
end $$;
do $$ begin
  for i in 2..5 loop
    perform pg_temp.fail_last();
    update private.email_outbox set next_attempt_at = null where sent_at is null;
    insert into tries values (i, pg_temp.claim());
  end loop; end $$;
select is((select array_agg(distinct pg_temp.got(j, 'alice')::text) from tries), array['{review_submitted}'], 'each retry is the review email alone');
select is(pg_temp.claim(), '[]'::jsonb, 'the comment is still held during the last attempt');
select pg_temp.fail_last();
create temp table c3 as select pg_temp.claim() as j;
select is(pg_temp.got(j, 'alice'), array['not lost'], 'when the review email gives up, the comment it covered is emailed') from c3;
select is(pg_temp.got(j, 'gina'), '{}'::text[], '…but not to a member whose review email was sent') from c3;
select pg_temp.done();

-- 3. A note-only review mentions no track, so it covers nothing.
select pg_temp.comment('carol', 'a1', 'beside a note');
select pg_temp.review('{}', 'Nearly there');
select pg_temp.past_window();
select is(pg_temp.got(pg_temp.claim(), 'alice'), array['beside a note', 'review_submitted'], 'a note-only review covers no comment');
select pg_temp.done();

-- 4. A review recorded by a member covers nothing: the client on the link didn't send it.
select pg_temp.comment('carol', 'a1', 'beside a recorded review');
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select public.record_review_for_client('70000000-0000-0000-0000-000000000001', pg_temp.verdicts('{"a1": "approve"}'), null, 'J.M.', 'call');
select pg_temp.logout();
select pg_temp.past_window();
select is(pg_temp.got(pg_temp.claim(), 'gina'), array['beside a recorded review', 'review_submitted'],
  'a recorded review covers no comment, even with the client''s name on it');
select pg_temp.done();

-- 5. "All tracks approved" covers and counts them too.
select pg_temp.comment('carol', 'c1', 'approved with a note');
select pg_temp.comment('dan', 'a1', 'on a track approved earlier');
select pg_temp.review('{"b2": "approve", "c1": "approve"}');
create temp table c4 as select pg_temp.claim() as j;
select is(pg_temp.got(j, 'alice'), array['project_approved'], 'the review that approves the last track sends "all approved"') from c4;
select is((select array_agg((x ->> 'open_comments')::int order by (x ->> 'n')::int) from jsonb_array_elements(j -> 0 -> 'review' -> 'tracks') x),
  array[1, 0, 1], '…with every track''s open comment count') from c4;
select pg_temp.mark_sent(j, 'alice') from c4;
select pg_temp.past_window();
select is(pg_temp.got(pg_temp.claim(), 'alice'), array['on a track approved earlier'], '…and its own comments aren''t emailed again');

-- 6. The table's own rules.
select throws_ok($$ update private.email_outbox set covered_by = id where kind = 'project_approved' $$, '23514', null,
  'only a comment''s row can be covered');
select is((select count(*)::int from private.email_outbox o join private.email_outbox r on r.id = o.covered_by
           where o.recipient_user_id <> r.recipient_user_id), 0, 'a comment waits for the same member''s review email');

select * from finish();
rollback;
