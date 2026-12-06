-- Client previews made by the audio worker (#455; ADR 0025, ADR 0026; amends ADR 0003 and ADR 0021).
-- Every version gets a lossy preview, AAC-LC in MP4 at 192 kbit/s: what clients on a "Preview until release" project
-- hear (#427), never the original. The original uploads and plays first; a server worker (POST /api/audio/work, ffmpeg)
-- then makes the preview from it. Postgres holds the queue and decides what the worker may write, as for email (ADR 0014).
--
-- * versions.preview_object_key / preview_size_bytes / preview_sha256: all null or all set; the key is the original's
--   with `.preview.m4a` for its extension, in the version's own track folder under its number (versions_guard_preview),
--   and once set it never changes. No member can write them: there is no update grant on these columns (the update
--   grant stays `name` only, ADR 0023). The only writer is audio_finish_preview, with the worker's key.
-- * private.audio_jobs: one `preview` job per version, added by an after-insert trigger in the version's own
--   transaction, so a version never exists without one. Leases of 15 minutes, at most two active at once, retries after
--   2, 4, 8 and 16 minutes, giving up after 5 attempts (or sooner for a failure a retry can't fix, ADR 0026 point 8). The row is the monitor: attempts, last error, time and size.
-- * Worker functions (public, callable without a session; the key is the gate, as ADR 0014): audio_claim_job,
--   audio_finish_preview, audio_fail_job. The key is `audio_worker_key` in Vault, separate from the email worker's.
-- * Members: version_preview_states(version_ids) says which of their versions are still waiting or gave up (the row's
--   state); retry_preview(version_id) starts a job that gave up (or a version that never had one) again.
-- * private.audio_work_tick: pg_cron calls the worker every minute through pg_net on production only (where Vault has
--   `audio_work_url`), as for email; the upload also starts it at once (finishUpload pokes the same route in after()).
-- * delete_version also returns preview_object_key, so the route deletes it from R2 with the version.

-- ---------- The preview's columns ----------
alter table public.versions
  add column preview_object_key text unique
    constraint versions_preview_key_format check (preview_object_key like '%.preview.m4a'),
  add column preview_size_bytes bigint constraint versions_preview_size_check check (preview_size_bytes > 0),
  add column preview_sha256 text constraint versions_preview_sha256_format check (preview_sha256 ~ '^[0-9a-f]{64}$'),
  add constraint versions_preview_all_or_none check (num_nulls(preview_object_key, preview_size_bytes, preview_sha256) in (0, 3));

comment on column public.versions.preview_object_key is
  'The version''s client preview (AAC-LC in MP4, 192 kbit/s), {workspace}/{track}/v{n}-{uuid}.preview.m4a beside the original; null until the audio worker has made it. ADR 0025, ADR 0026, #455.';
comment on column public.versions.preview_size_bytes is 'Size of the client preview. ADR 0026, #455.';
comment on column public.versions.preview_sha256 is
  'SHA-256 of the client preview, 64 lowercase hex, checked by storage on the worker''s PUT (#170). ADR 0026, #455.';

-- The preview's key for a version's original: its extension replaced by .preview.m4a.
create function private.preview_key_for(p_object_key text)
returns text language sql immutable set search_path = ''
as $$
  select regexp_replace(p_object_key, '\.[a-z0-9]+$', '') || '.preview.m4a';
$$;
revoke all on function private.preview_key_for(text) from public, anon, authenticated;
comment on function private.preview_key_for(text) is
  'The client preview''s key for a version''s object key: the extension replaced by .preview.m4a (the app''s previewKeyFor). ADR 0026, #455. See docs/database.md.';

-- ---------- The preview sits beside its original, and is set once ----------
create function private.guard_version_preview()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  ws uuid;
begin
  if tg_op = 'UPDATE' and old.preview_object_key is not null then
    if (new.preview_object_key, new.preview_size_bytes, new.preview_sha256)
       is distinct from (old.preview_object_key, old.preview_size_bytes, old.preview_sha256) then
      raise exception 'this version''s preview is already saved' using errcode = 'MX409';
    end if;
    return new;
  end if;
  -- A new version never has a preview: members hold the insert grant on versions, so this is what keeps the worker
  -- the only writer (audio_finish_preview updates; nothing inserts one).
  if tg_op = 'INSERT' and num_nonnulls(new.preview_object_key, new.preview_size_bytes, new.preview_sha256) > 0 then
    raise exception 'a new version has no preview yet' using errcode = '42501';
  end if;
  if new.preview_object_key is null then
    return new;
  end if;
  -- Read past RLS (definer): the track's workspace, for the folder.
  select t.workspace_id into ws from public.tracks t where t.id = new.track_id;
  if ws is null
     or new.preview_object_key !~ (
       '^' || ws::text || '/' || new.track_id::text || '/v' || new.version_number::text
       || '-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.preview\.m4a$')
     or new.preview_object_key <> private.preview_key_for(new.object_key) then
    raise exception 'the preview must sit beside its version''s file' using errcode = '23514';
  end if;
  return new;
end;
$$;
comment on function private.guard_version_preview() is
  'Trigger function for versions_guard_preview: a new version carries no preview (42501, so only the worker writes one); a client preview''s key must be its version''s own file with .preview.m4a for its extension, in its track''s folder under its number (23514), and a saved preview can''t be changed or cleared (MX409). ADR 0026, #455. See docs/database.md.';

create trigger versions_guard_preview
  before insert or update of preview_object_key, preview_size_bytes, preview_sha256 on public.versions
  for each row execute function private.guard_version_preview();
comment on trigger versions_guard_preview on public.versions is
  'Before insert or an update of the preview columns: the preview sits beside its original, and is set once (private.guard_version_preview). ADR 0026, #455. See docs/database.md.';

-- ---------- The queue ----------
create table private.audio_jobs (
  id              uuid primary key default gen_random_uuid(),
  kind            text not null check (kind in ('preview')),
  version_id      uuid not null references public.versions (id) on delete cascade,
  created_at      timestamptz not null default now(),
  attempts        int not null default 0,
  next_attempt_at timestamptz,
  claimed_until   timestamptz,
  claim_id        uuid,
  started_at      timestamptz,
  done_at         timestamptz,
  duration_ms     int,
  input_bytes     bigint,
  last_error      text,
  too_long        boolean not null default false,
  unique (version_id, kind)
);
create index audio_jobs_open_idx on private.audio_jobs (created_at) where done_at is null;
revoke all on private.audio_jobs from public, anon, authenticated;
comment on table private.audio_jobs is
  'Upload encodes for the audio worker (ADR 0026): one row per version and kind (preview, #455), its lease, attempts, last error, time taken and input size; too_long when the version is over the 3-hour preview limit (no retry). No grants: the worker functions and the members'' state function read it.';

-- After a give-up, how many attempts a job has had.
create function private.audio_max_attempts() returns int language sql immutable set search_path = '' as $$ select 5 $$;
revoke all on function private.audio_max_attempts() from public, anon, authenticated;
comment on function private.audio_max_attempts() is 'A job gives up after this many attempts (5). ADR 0026, #455. See docs/database.md.';

create function private.enqueue_audio_jobs()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  insert into private.audio_jobs (kind, version_id) values ('preview', new.id) on conflict do nothing;
  return null;
end;
$$;
revoke all on function private.enqueue_audio_jobs() from public, anon, authenticated;
comment on function private.enqueue_audio_jobs() is
  'Trigger function for versions_enqueue_audio_jobs: a new version gets its preview job in the same transaction. ADR 0026, #455. See docs/database.md.';

create trigger versions_enqueue_audio_jobs after insert on public.versions
  for each row execute function private.enqueue_audio_jobs();
comment on trigger versions_enqueue_audio_jobs on public.versions is
  'After insert: queues the version''s client preview for the audio worker (private.enqueue_audio_jobs). ADR 0026, #455. See docs/database.md.';

-- ---------- The worker's key ----------
create function private.audio_key_ok(p_key text)
returns boolean language sql stable security definer set search_path = ''
as $$
  select p_key is not null and exists (
    select 1 from vault.decrypted_secrets s
    where s.name = 'audio_worker_key' and s.decrypted_secret is not null
      and extensions.digest(s.decrypted_secret, 'sha256') = extensions.digest(p_key, 'sha256')
  );
$$;
revoke all on function private.audio_key_ok(text) from public, anon, authenticated;
comment on function private.audio_key_ok(text) is
  'Does the key match the audio_worker_key Vault secret? Gates the audio worker functions (ADR 0026). See docs/database.md.';

-- ---------- The worker's functions ----------
/*
  audio_claim_job: one due job, leased for 15 minutes, as { job_id, claim_id, kind, version_id, object_key, mime_type,
  preview_key, attempt (this one, from 1) }, or null: a wrong key, nothing due, or two leases already active. Due: not done, fewer than 5 attempts,
  its retry time passed, and no live lease (an expired one means the run died: it counts as an attempt and frees the job).
*/
create function public.audio_claim_job(p_key text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  j record;
  v_claim uuid := gen_random_uuid();
begin
  if not private.audio_key_ok(p_key) then
    return null;
  end if;
  -- One claim at a time, so the two-lease cap holds.
  perform pg_advisory_xact_lock(hashtext('mixdown.audio_claim_job'));
  if (select count(*) from private.audio_jobs where done_at is null and claimed_until > now()) >= 2 then
    return null;
  end if;
  select a.id, a.kind, a.attempts, v.id as version_id, v.object_key, v.mime_type into j
  from private.audio_jobs a join public.versions v on v.id = a.version_id
  where a.done_at is null
    and a.attempts < private.audio_max_attempts()
    and (a.next_attempt_at is null or a.next_attempt_at <= now())
    and (a.claimed_until is null or a.claimed_until <= now())
  order by a.created_at
  limit 1
  for update of a skip locked;
  if not found then
    return null;
  end if;
  update private.audio_jobs
  set claim_id = v_claim, claimed_until = now() + interval '15 minutes', attempts = attempts + 1, started_at = now()
  where id = j.id;
  return jsonb_build_object(
    'job_id', j.id, 'claim_id', v_claim, 'kind', j.kind, 'version_id', j.version_id,
    'object_key', j.object_key, 'mime_type', j.mime_type, 'preview_key', private.preview_key_for(j.object_key),
    'attempt', j.attempts + 1);
end;
$$;
comment on function public.audio_claim_job(text) is
  'Audio worker (key-gated): leases one due job for 15 minutes, at most two at once, and returns the object to read and the preview key to write (built here, beside the original). ADR 0026, #455. See docs/database.md.';

/*
  audio_finish_preview: the only writer of a version's preview columns. The claim must still be this one's and live.
  Saves the preview (set once; a version that already has one keeps it) and marks the job done. Answers 'saved';
  'gone' when the job no longer exists (its version was deleted: the worker deletes the object it just stored); 'lost'
  when the lease ran out or another claim holds it (the object stays: the next run adopts it through If-None-Match);
  null for a wrong key.
*/
create function public.audio_finish_preview(p_key text, p_claim_id uuid, p_job_id uuid, p_size bigint, p_sha256 text,
  p_input_bytes bigint default null)
returns text language plpgsql security definer set search_path = ''
as $$
declare
  j private.audio_jobs;
begin
  if not private.audio_key_ok(p_key) then
    return null;
  end if;
  select * into j from private.audio_jobs where id = p_job_id for update;
  if not found then
    return 'gone';
  end if;
  if j.claim_id is distinct from p_claim_id or not (j.claimed_until > now()) or j.done_at is not null or j.kind <> 'preview' then
    return 'lost';
  end if;
  update public.versions v
  set preview_object_key = private.preview_key_for(v.object_key), preview_size_bytes = p_size, preview_sha256 = p_sha256
  where v.id = j.version_id and v.preview_object_key is null;
  update private.audio_jobs
  set done_at = now(), claimed_until = null, last_error = null, input_bytes = p_input_bytes,
      duration_ms = (extract(epoch from now() - started_at) * 1000)::int
  where id = j.id;
  return 'saved';
end;
$$;
comment on function public.audio_finish_preview(text, uuid, uuid, bigint, text, bigint) is
  'Audio worker (key-gated): saves a version''s client preview (the only writer of its preview columns; set once) and marks its live job done: saved, lost (claim not live) or gone (version deleted). ADR 0026, #455. See docs/database.md.';

/* audio_fail_job: gives the job back with its error; it's tried again after 2, 4, 8 and 16 minutes, then gives up.
  p_final: a failure a retry can't fix gives up at once (the worker decides: a version over the 3-hour preview limit
  at once; ffmpeg's time limit or a full disk on their second attempt, since the first may have shared the instance
  with another encode). p_too_long (implies final): the version is longer than 3 hours, so it never gets a
  preview and the row offers no retry (retry_preview refuses it too). ADR 0026, point 8. */
create function public.audio_fail_job(p_key text, p_claim_id uuid, p_job_id uuid, p_error text,
  p_final boolean default false, p_too_long boolean default false)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if not private.audio_key_ok(p_key) then
    return;
  end if;
  update private.audio_jobs
  set claimed_until = null, claim_id = null, last_error = left(p_error, 2000),
      attempts = case when p_final or p_too_long then greatest(attempts, private.audio_max_attempts()) else attempts end,
      too_long = too_long or p_too_long,
      next_attempt_at = case when p_final or p_too_long then null
                             else now() + make_interval(mins => power(2, least(attempts, 4))::int) end,
      duration_ms = (extract(epoch from now() - started_at) * 1000)::int
  where id = p_job_id and claim_id = p_claim_id and done_at is null;
end;
$$;
comment on function public.audio_fail_job(text, uuid, uuid, text, boolean, boolean) is
  'Audio worker (key-gated): ends a claim with its error; the job is retried after 2, 4, 8, 16 minutes and gives up after 5 attempts, or at once when p_final (a second time limit or full disk) or p_too_long (over the 3-hour preview limit; never retried). ADR 0026, #455. See docs/database.md.';

-- Supabase grants execute on new public functions to anon directly: revoke, then grant back on purpose. The worker
-- calls them without a session; the key is the gate (ADR 0014's shape).
revoke all on function public.audio_claim_job(text), public.audio_finish_preview(text, uuid, uuid, bigint, text, bigint),
  public.audio_fail_job(text, uuid, uuid, text, boolean, boolean) from public, anon, authenticated;
grant execute on function public.audio_claim_job(text), public.audio_finish_preview(text, uuid, uuid, bigint, text, bigint),
  public.audio_fail_job(text, uuid, uuid, text, boolean, boolean) to anon, authenticated;

-- ---------- What members see ----------
/*
  version_preview_states: for the caller's own versions among p_version_ids that have no preview yet, 'making' (a job
  is due or running), 'retrying' (it failed and waits for its next attempt), 'gave_up' (5 attempts failed, or a
  failure a retry can't fix) or 'too_long' (the version is over the 3-hour preview limit: no retry). The page
  refreshes itself every 5 s while one is 'making', every 60 s while one is 'retrying' (for 20 minutes). Versions with a preview, without a job, or not
  the caller's are left out.
*/
create function public.version_preview_states(p_version_ids uuid[])
returns table (version_id uuid, state text) language sql stable security definer set search_path = ''
as $$
  select v.id, case
           when a.claimed_until > now() then 'making'
           when a.too_long then 'too_long'
           when a.attempts >= private.audio_max_attempts() then 'gave_up'
           when a.next_attempt_at > now() then 'retrying'
           else 'making' end
  from public.versions v join private.audio_jobs a on a.version_id = v.id and a.kind = 'preview'
  where v.id = any(p_version_ids) and v.preview_object_key is null and a.done_at is null
    and private.is_track_member(v.track_id);
$$;
revoke all on function public.version_preview_states(uuid[]) from public, anon, authenticated;
grant execute on function public.version_preview_states(uuid[]) to authenticated;
comment on function public.version_preview_states(uuid[]) is
  'API (definer, members only): which of these versions'' client previews are being made (making), wait to retry (retrying), gave up (gave_up) or are over the 3-hour limit (too_long). ADR 0026, #455. See docs/database.md.';

/*
  retry_preview: a member starts their version's preview again (a job that gave up, or a version saved before
  previews existed): attempts reset, due now. Refuses (42501) anyone else; does nothing for a version with a preview,
  a job still trying, or a version over the 3-hour preview limit (too_long: it would fail the same way).
*/
create function public.retry_preview(p_version_id uuid)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  v record;
begin
  select x.id, x.track_id, x.preview_object_key into v from public.versions x where x.id = p_version_id;
  if not found or not private.is_track_member(v.track_id) then
    raise exception 'version not found or not allowed' using errcode = '42501';
  end if;
  if v.preview_object_key is not null then
    return;
  end if;
  insert into private.audio_jobs (kind, version_id) values ('preview', v.id)
  on conflict (version_id, kind) do update
    set attempts = 0, next_attempt_at = null, claimed_until = null, claim_id = null
    where private.audio_jobs.done_at is null
      and not private.audio_jobs.too_long
      and private.audio_jobs.attempts >= private.audio_max_attempts()
      and (private.audio_jobs.claimed_until is null or private.audio_jobs.claimed_until <= now());
end;
$$;
revoke all on function public.retry_preview(uuid) from public, anon, authenticated;
grant execute on function public.retry_preview(uuid) to authenticated;
comment on function public.retry_preview(uuid) is
  'API (definer, members only, else 42501): starts a version''s client preview again after its job gave up (not one over the 3-hour limit), or for a version without one. ADR 0026, #455. See docs/database.md.';

-- ---------- The safety net: pg_cron pokes the worker on production ----------
create function private.audio_work_tick()
returns void language plpgsql security definer set search_path = ''
as $$
declare
  v_url text := (select decrypted_secret from vault.decrypted_secrets where name = 'audio_work_url');
  v_key text := (select decrypted_secret from vault.decrypted_secrets where name = 'audio_worker_key');
begin
  if v_url is null or v_key is null then
    return;
  end if;
  -- Only when something is due, so an idle minute costs no function call.
  if not exists (
    select 1 from private.audio_jobs a
    where a.done_at is null and a.attempts < private.audio_max_attempts()
      and (a.next_attempt_at is null or a.next_attempt_at <= now())
      and (a.claimed_until is null or a.claimed_until <= now())) then
    return;
  end if;
  perform net.http_post(
    url := v_url,
    body := '{}'::jsonb,
    headers := jsonb_build_object('content-type', 'application/json', 'x-audio-worker-key', v_key),
    timeout_milliseconds := 10000
  );
end;
$$;
revoke all on function private.audio_work_tick() from public, anon, authenticated;
comment on function private.audio_work_tick() is
  'pg_cron, every minute: if a job is due and Vault has audio_work_url (production only), POSTs the worker route with the key. ADR 0026, #455. See docs/database.md.';

select cron.schedule('audio-work', '* * * * *', 'select private.audio_work_tick()');

-- ---------- Deleting a version returns the preview's key too ----------
create or replace function public.delete_version(version_id uuid)
returns jsonb language plpgsql security invoker set search_path = ''
as $$
declare
  vid uuid := delete_version.version_id;
  deleted record;
begin
  -- Track row first (the order reorder_versions uses). FOR NO KEY UPDATE needs the tracks update grant and policy, so a
  -- guest, a non-member, a version already gone, or anyone whose tracks update right was narrowed finds no row.
  perform 1 from public.tracks s
  where s.id = (select v.track_id from public.versions v where v.id = vid)
  for no key update;
  if not found then
    raise exception 'version not found or not allowed' using errcode = '42501';
  end if;

  delete from public.versions v where v.id = vid
  returning v.track_id, v.object_key, v.playback_object_key, v.preview_object_key into deleted;
  if not found then
    raise exception 'version not found or not allowed' using errcode = '42501';
  end if;

  return jsonb_build_object(
    'workspace_id', (select s.workspace_id from public.tracks s where s.id = deleted.track_id),
    'track_id', deleted.track_id,
    'object_key', deleted.object_key,
    'playback_object_key', deleted.playback_object_key,
    'preview_object_key', deleted.preview_object_key
  );
end;
$$;
comment on function public.delete_version(uuid) is
  'API (invoker): locks the track, deletes one version through RLS and the after-delete trigger, and returns {workspace_id, track_id, object_key, playback_object_key, preview_object_key} for the R2 deletes. ADR 0016, #138, ADR 0021, #305, ADR 0026, #455. See docs/database.md.';
