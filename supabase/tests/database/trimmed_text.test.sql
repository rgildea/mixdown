-- One rule for "trimmed" text (#785, 20261220020000_trimmed_text.sql). Run: npm run db:test
-- Every CHECK and function that trims strips what JavaScript's trim() strips, so a value that is only newlines, tabs or
-- no-break spaces is refused everywhere, and line breaks inside the text are kept. The exact character set is probed
-- against trim() itself in apps/web/parity/limits.spec.ts; these tests name each rule.
begin;
create extension if not exists pgtap with schema extensions;
select plan(60);
\ir helpers/app_reserves_storage.psql

-- Fixtures: Alice (engineer) with a single (project = track), one version, a link and a comment; Carol, a client on the
-- link, who submits a review (so each review table has a row).
select public.invite_user('alice@example.test');
insert into auth.users (id, email, aud, role, is_anonymous) values
  ('a1111111-1111-1111-1111-111111111111', 'alice@example.test', 'authenticated', 'authenticated', false),
  ('c3333333-3333-3333-3333-333333333333', null,                 'authenticated', 'authenticated', true);
insert into public.profiles (user_id, display_name) values ('a1111111-1111-1111-1111-111111111111', 'A.G.');
insert into public.projects (id, workspace_id, created_by, title)
select '5a000000-0000-0000-0000-00000000000a', workspace_id, user_id, 'Night drive'
from public.workspace_members where user_id = 'a1111111-1111-1111-1111-111111111111';
insert into public.tracks (id, workspace_id, created_by, title, project_id)
  select id, workspace_id, created_by, title, id from public.projects where id = '5a000000-0000-0000-0000-00000000000a';

create function pg_temp.login_as(uid uuid) returns void language sql as $$
  select set_config('role', 'authenticated', true),
         set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
$$;

select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
insert into public.versions (id, track_id, object_key, original_filename, name, mime_type, size_bytes, created_by) values
  ('7a000000-0000-0000-0000-00000000000a', '5a000000-0000-0000-0000-00000000000a', 'k/a.wav', 'a.wav', 'a', 'audio/wav', 10, 'a1111111-1111-1111-1111-111111111111');
reset role;
insert into public.share_links (id, project_id, token, created_by) values
  ('11000000-0000-0000-0000-000000000001', '5a000000-0000-0000-0000-00000000000a', 'tok-trim-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxx', 'a1111111-1111-1111-1111-111111111111');
select pg_temp.login_as('c3333333-3333-3333-3333-333333333333');
select public.redeem_share_link('tok-trim-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxx');
select public.submit_review('5a000000-0000-0000-0000-00000000000a',
  '[{"track_id":"5a000000-0000-0000-0000-00000000000a","version_id":"7a000000-0000-0000-0000-00000000000a","verdict":"approve"}]',
  'Lovely', 'Carol');
-- Alice writes her comment herself: the CHECKs run with the writer's rights, so this also shows they need no grant.
select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select lives_ok($$ insert into public.comments (track_id, version_id, at_ms, body, author_name) values
  ('5a000000-0000-0000-0000-00000000000a', '7a000000-0000-0000-0000-00000000000a', 1000, 'Alice note', 'A') $$,
  'a member writes a comment directly: the trimmed CHECKs need no grant');
reset role;
update public.comments set resolved_at = now(), resolved_by_name = 'A.G.' where body = 'Alice note';

-- Each statement takes the value as %L. Refused: only newlines, only tabs, only a no-break space (U+00A0, which
-- btrim() and \s kept). Kept: a line break inside the text.
create temp table rule (name text, stmt text);
insert into rule values
  ('comments.body',                  $$update public.comments set body = %L$$),
  ('comments.author_name',           $$update public.comments set author_name = %L$$),
  ('comments.resolved_by_name',      $$update public.comments set resolved_by_name = %L$$),
  ('projects.title',                 $$update public.projects set title = %L$$),
  ('tracks.title',                   $$update public.tracks set title = %L$$),
  ('profiles.display_name',          $$update public.profiles set display_name = %L$$),
  ('review_submissions.display_name', $$update public.review_submissions set display_name = %L$$),
  ('review_submissions.note',        $$update public.review_submissions set note = %L$$),
  ('review_actions.display_name',    $$update public.review_actions set display_name = %L$$),
  ('share_links.client_message',     $$update public.share_links set client_message = %L$$);

select throws_ok(format(r.stmt, v.val), '23514', null, r.name || ' refuses ' || v.what)
from rule r cross join (values (E'\n\n', 'only newlines'), (E'\t\t', 'only tabs'), (E'\u00a0', 'only a no-break space'),
  (E'\ufeff', 'only a byte order mark')) v(val, what)
order by r.name, v.what;

select lives_ok(format(r.stmt, E'Line one\nline two'), r.name || ' keeps a line break inside the text')
from rule r order by r.name;

-- Stored trimmed: the profile name and the review tables' names and note refuse a no-break space at either end.
select throws_ok(format(r.stmt, E'Carol\u00a0'), '23514', null, r.name || ' refuses a no-break space at the end')
from rule r where r.name in ('profiles.display_name', 'review_submissions.display_name', 'review_submissions.note',
  'review_actions.display_name')
order by r.name;

-- ---------- Functions trim the same way ----------
select is(private.trim_ws(E'\u00a0\ufeff Line one\nline two\u3000\r\n'), E'Line one\nline two',
  'trim_ws strips what trim() strips at both ends and keeps the line break inside');
select is(private.trim_ws(E'\u200bx\u0085'), E'\u200bx\u0085', 'trim_ws keeps what trim() keeps (zero-width space, next line)');

select pg_temp.login_as('a1111111-1111-1111-1111-111111111111');
select throws_ok($$ select public.edit_comment((select id from public.comments), E'\u00a0\n\t') $$, '23514', null,
  'edit_comment refuses a body that is only whitespace trim() strips');
select is((public.edit_comment((select id from public.comments), E'\u00a0Line one\nline two\ufeff')).body,
  E'Line one\nline two', 'edit_comment saves the body trimmed the way trim() trims, line break kept');
reset role;

-- ---------- No CHECK trims another way ----------
select is_empty($$ select conrelid::regclass || '.' || conname from pg_catalog.pg_constraint
  where contype = 'c' and connamespace = 'public'::regnamespace
    and (pg_catalog.pg_get_constraintdef(oid) ~ 'btrim|trim_ws' or pg_catalog.pg_get_constraintdef(oid) ~ '\\s') $$,
  'no CHECK in public uses btrim(), trim_ws or \s: each lists trim()''s characters');

select * from finish();
rollback;
