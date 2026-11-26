-- Hand check of 20261126030000_project_links.sql on pre-migration data (#20). Re-run it if the migration changes:
--   npx supabase db reset --local --version 20261126010000
--   psql postgresql://postgres:postgres@127.0.0.1:55322/postgres -f docs/specs/20-project-review-link/migration-check.sql
--   npx supabase migration up --local
--   then the queries at the bottom; npm run db:reset afterwards.
-- Data: a single (S1) with a revoked link L3 and an active link L1; an album (S2a, S2b) with two active song links
-- (L2a older, L2b newer). Client c3333333 holds grants via L1, L2a and L2b; client d4444444 only via L2b.

select public.invite_user('alice-mig@example.test');
insert into auth.users (id, email, aud, role, is_anonymous) values
  ('a1111111-1111-1111-1111-111111111111', 'alice-mig@example.test', 'authenticated', 'authenticated', false),
  ('c3333333-3333-3333-3333-333333333333', null, 'authenticated', 'authenticated', true),
  ('d4444444-4444-4444-4444-444444444444', null, 'authenticated', 'authenticated', true);
insert into public.projects (id, workspace_id, created_by, title)
  select x.id, w.workspace_id, 'a1111111-1111-1111-1111-111111111111', x.t from public.workspace_members w,
  (values ('10000000-0000-0000-0000-000000000001'::uuid,'Single'),('20000000-0000-0000-0000-000000000002'::uuid,'Album')) x(id,t)
  where w.user_id='a1111111-1111-1111-1111-111111111111';
insert into public.songs (id, workspace_id, created_by, title, project_id)
  select x.id, p.workspace_id, p.created_by, x.t, x.p from public.projects p join
  (values ('51000000-0000-0000-0000-000000000001'::uuid,'S1','10000000-0000-0000-0000-000000000001'::uuid),
          ('52000000-0000-0000-0000-00000000000a'::uuid,'S2a','20000000-0000-0000-0000-000000000002'::uuid),
          ('52000000-0000-0000-0000-00000000000b'::uuid,'S2b','20000000-0000-0000-0000-000000000002'::uuid)) x(id,t,p) on p.id=x.p;
insert into public.share_links (id, song_id, token, created_by, created_at, revoked_at) values
  ('11000000-0000-0000-0000-000000000003','51000000-0000-0000-0000-000000000001','tok-mig-l3-xxxxxxxxxxxxxxxxxxxxxxxxxxx','a1111111-1111-1111-1111-111111111111', now()-interval '3 day', now()-interval '2 day'),
  ('11000000-0000-0000-0000-000000000001','51000000-0000-0000-0000-000000000001','tok-mig-l1-xxxxxxxxxxxxxxxxxxxxxxxxxxx','a1111111-1111-1111-1111-111111111111', now()-interval '1 day', null),
  ('12000000-0000-0000-0000-00000000000a','52000000-0000-0000-0000-00000000000a','tok-mig-l2a-xxxxxxxxxxxxxxxxxxxxxxxxxx','a1111111-1111-1111-1111-111111111111', now()-interval '2 hour', null),
  ('12000000-0000-0000-0000-00000000000b','52000000-0000-0000-0000-00000000000b','tok-mig-l2b-xxxxxxxxxxxxxxxxxxxxxxxxxx','a1111111-1111-1111-1111-111111111111', now()-interval '1 hour', null);
insert into public.song_access (song_id, user_id, share_link_id, created_at) values
  ('51000000-0000-0000-0000-000000000001','c3333333-3333-3333-3333-333333333333','11000000-0000-0000-0000-000000000001', now()-interval '20 hour'),
  ('52000000-0000-0000-0000-00000000000a','c3333333-3333-3333-3333-333333333333','12000000-0000-0000-0000-00000000000a', now()-interval '90 minute'),
  ('52000000-0000-0000-0000-00000000000b','c3333333-3333-3333-3333-333333333333','12000000-0000-0000-0000-00000000000b', now()-interval '30 minute'),
  ('52000000-0000-0000-0000-00000000000b','d4444444-4444-4444-4444-444444444444','12000000-0000-0000-0000-00000000000b', now()-interval '30 minute');

-- After migrating up, expected: L3 and L2b revoked, L1 and L2a active; project_access has c3333333 on the single via L1,
-- and c3333333 and d4444444 on the album via L2a (d's grant moved from the revoked L2b), so both read S2a and S2b.
-- select substr(token,1,11) tok, project_id, revoked_at is not null revoked from share_links order by created_at;
-- select project_id, user_id, share_link_id from project_access order by 1, 2;
