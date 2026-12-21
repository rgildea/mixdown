-- Beta usage report (#737): one row per studio (workspace), then a total row. Read only: it only selects.
-- Run it in the Supabase dashboard (mixdown-dev -> SQL Editor), or locally:
--   psql "$(npx supabase status -o json | jq -r .DB_URL)" -f supabase/scripts/usage.sql
-- `storage` is what the 20 GB cap counts (private.storage_used, ADR 0027): every version's original, AIFF copy and
-- client preview, every extra delivery file, and uploads in progress or files waiting for the audio worker to delete.
-- `reviewers` (total row only) counts the anonymous accounts review-link clients get (ADR 0005).
-- A deleted studio's files waiting for the audio worker are in no row: their studio is gone.
with studio as (
  select
    w.id,
    coalesce(w.name, '(unnamed)') as studio,
    (select string_agg(u.email, ', ' order by m.role desc, u.email)
       from public.workspace_members m join auth.users u on u.id = m.user_id
      where m.workspace_id = w.id) as members,
    w.created_at,
    (select max(u.last_sign_in_at)
       from public.workspace_members m join auth.users u on u.id = m.user_id
      where m.workspace_id = w.id) as last_sign_in,
    (select count(*) from public.projects p where p.workspace_id = w.id) as projects,
    (select count(*) from public.tracks t where t.workspace_id = w.id) as tracks,
    (select count(*) from public.versions v join public.tracks t on t.id = v.track_id
      where t.workspace_id = w.id) as versions,
    (select count(*) from public.comments c join public.tracks t on t.id = c.track_id
      where t.workspace_id = w.id) as comments,
    private.storage_used(w.id) as used_bytes,
    w.storage_limit_bytes as limit_bytes
  from public.workspaces w
)
select studio, members, since, last_sign_in, projects, tracks, versions, comments, storage, pct_of_cap, reviewers
from (
  select false as total, used_bytes, studio, members, created_at::date as since, last_sign_in::date as last_sign_in,
         projects, tracks, versions, comments, pg_size_pretty(used_bytes) as storage,
         round(100.0 * used_bytes / nullif(limit_bytes, 0), 1) as pct_of_cap, null::bigint as reviewers
  from studio
  union all
  select true, sum(used_bytes), 'Total: ' || count(*) || ' studios',
         (select count(*) from auth.users where not is_anonymous) || ' accounts', null, max(last_sign_in)::date,
         sum(projects), sum(tracks), sum(versions), sum(comments), pg_size_pretty(sum(used_bytes)), null,
         (select count(*) from auth.users where is_anonymous)
  from studio
) report
order by total, used_bytes desc, since;
