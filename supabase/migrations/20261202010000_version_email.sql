-- Email the studio when a track gets a new version (#286, ADR 0014 point 9, approved mockup 286-email).
--
-- * An after-insert trigger on mix_versions adds one `version_uploaded` outbox row per member of the project's studio,
--   except the member who uploaded it (created_by), and none for an archived project (#136). finishUpload inserts the
--   row only once the file is in storage, so a cancelled or failed upload never emails anyone.
-- * email_claim_batch groups these rows per recipient and project, and holds a group until no new version has arrived
--   for 10 minutes, or an hour after the first: an album upload that takes 20 minutes is still one email. The 10-minute
--   gap since the last version email to that recipient and project still applies; the caps (20 per recipient, 50 in
--   total a day) are unchanged.
-- * Claim drops (marks sent unsent) rows whose project was archived meanwhile, or whose version a newer upload of the
--   same track replaced (the email names the newest). Making an older version current cancels nothing. A deleted
--   version takes its row with it. A version group goes whole: it waits for the next claim rather than be split by
--   the claim's row limit.
-- * The client half (opted-in addresses, #262) comes later on the same kind.

-- ---------------------------------------------------------------------------------------------
-- Outbox: version rows name a project and a version.
-- ---------------------------------------------------------------------------------------------
alter table private.email_outbox
  add column version_id uuid references public.mix_versions (id) on delete cascade;
alter table private.email_outbox drop constraint email_outbox_kind_check;
alter table private.email_outbox add constraint email_outbox_kind_check
  check (kind in ('client_commented', 'review_submitted', 'project_approved', 'version_uploaded'));
alter table private.email_outbox drop constraint email_outbox_subject_check;
alter table private.email_outbox add constraint email_outbox_subject_check check (
  case kind
    when 'client_commented' then song_id is not null and project_id is null and submission_id is null and version_id is null
    when 'version_uploaded' then song_id is null and project_id is not null and submission_id is null and version_id is not null
    else song_id is null and project_id is not null and submission_id is not null and version_id is null end);
create index email_outbox_pending_project_idx on private.email_outbox (project_id, recipient_user_id)
  where sent_at is null and kind = 'version_uploaded';
create index email_outbox_version_idx on private.email_outbox (version_id) where version_id is not null;

comment on table private.email_outbox is
  'Pending notification emails: one row per comment, review or new version and recipient (ADR 0014).';

-- ---------------------------------------------------------------------------------------------
-- Enqueue: one row per other member of the studio. Definer: the uploader can't read other members' rows or write the
-- outbox. A track's project never changes, so the project read here is the one claim checks.
-- ---------------------------------------------------------------------------------------------
create function private.enqueue_version_email()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  pid uuid;
  ws  uuid;
begin
  select p.id, p.workspace_id into pid, ws
  from public.songs s join public.projects p on p.id = s.project_id
  where s.id = new.song_id and p.archived_at is null;
  if pid is null then
    return null;  -- archived project (or no project): no email
  end if;
  insert into private.email_outbox (kind, recipient_user_id, project_id, version_id)
  select 'version_uploaded', m.user_id, pid, new.id
  from public.workspace_members m
  where m.workspace_id = ws and m.user_id is distinct from new.created_by;
  return null;
end;
$$;
revoke all on function private.enqueue_version_email() from public, anon, authenticated;
comment on function private.enqueue_version_email() is
  'Trigger (mix_versions after insert): one version_uploaded outbox row per member of the project''s studio except the uploader; none for an archived project. ADR 0014 point 9, #286. See docs/database.md.';

create trigger mix_versions_enqueue_email
  after insert on public.mix_versions
  for each row execute function private.enqueue_version_email();
comment on trigger mix_versions_enqueue_email on public.mix_versions is
  'A new version emails the other studio members (version_uploaded rows in private.email_outbox). ADR 0014 point 9, #286. See docs/database.md.';

-- ---------------------------------------------------------------------------------------------
-- The versions an email is about, as the sender renders them: one per track (the newest), in project order, numbered
-- as on the project page (position), with who uploaded each.
-- ---------------------------------------------------------------------------------------------
create function private.email_version_payload(p_ids uuid[])
returns jsonb language sql stable security definer set search_path = ''
as $$
  with v as (
    select distinct on (mv.song_id) mv.song_id, mv.version_number, mv.name, mv.created_by, mv.created_at
    from private.email_outbox o join public.mix_versions mv on mv.id = o.version_id
    where o.id = any(p_ids)
    order by mv.song_id, mv.version_number desc
  ),
  t as (
    select s.id, s.title, row_number() over (order by s.position nulls last, s.created_at, s.id) as n
    from public.songs s
    where s.project_id = (select o.project_id from private.email_outbox o where o.id = p_ids[1])
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'n', t.n, 'song_id', t.id, 'title', t.title, 'version_number', v.version_number, 'name', v.name,
      'uploader', coalesce(nullif(private.trim_ws((select p.display_name from public.profiles p where p.user_id = v.created_by)), ''), 'A studio member'),
      'created_at', v.created_at)
    order by t.n), '[]'::jsonb)
  from v join t on t.id = v.song_id;
$$;
revoke all on function private.email_version_payload(uuid[]) from public, anon, authenticated;
comment on function private.email_version_payload(uuid[]) is
  'The new versions a version_uploaded email is about, as JSON for the sender: the newest per track, in project order, with the uploader''s display name. Used by email_claim_batch. #286. See docs/database.md.';

-- ---------------------------------------------------------------------------------------------
-- Claim: version rows are grouped per recipient and project, wait for 10 quiet minutes (or an hour), and keep a
-- 10-minute gap per recipient and project. Everything else as before (#116, #171).
-- ---------------------------------------------------------------------------------------------
create or replace function public.email_claim_batch(p_key text, p_limit int default 50)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  c_window   constant interval := interval '10 minutes'; -- comments: batching window; comments and versions: the gap
  c_quiet    constant interval := interval '10 minutes'; -- versions: no new version for this long
  c_longest  constant interval := interval '1 hour';     -- versions: or this long after the first
  c_daily    constant int := 20;  -- emails per recipient per rolling 24 hours
  c_total    constant int := 50;  -- emails in total per rolling 24 hours
  c_attempts constant int := 5;
  c_lease    constant interval := interval '5 minutes';
  v_claim    uuid := gen_random_uuid();
  v_total_left int;
  v_rows_left  int := greatest(coalesce(p_limit, 0), 0);
  g record;
  v_ids uuid[];
  v_send uuid;
  v_recipient_left int;
  v_result jsonb := '[]'::jsonb;
begin
  if not private.email_key_ok(p_key) then
    return '[]'::jsonb;
  end if;
  -- One claim at a time, so each sees the leases and email_sends entries the previous one committed.
  perform pg_advisory_xact_lock(hashtext('mixdown.email_claim_batch'));

  delete from private.email_sends where sent_at < now() - interval '30 days';

  -- Drop (mark sent without sending) rows whose recipient is no longer a member of the song's or project's studio.
  update private.email_outbox o set sent_at = now(), last_error = 'recipient is no longer a member'
  where o.sent_at is null and o.recipient_user_id is not null
    and not exists (
      select 1 from public.workspace_members m
      where m.user_id = o.recipient_user_id
        and m.workspace_id = coalesce(
          (select s.workspace_id from public.songs s where s.id = o.song_id),
          (select p.workspace_id from public.projects p where p.id = o.project_id))
    );
  -- Version rows: drop those of a project archived since, and those whose version a newer upload of the same track
  -- replaced (that upload has its own row, unless the recipient uploaded it). Making an older version current (#90)
  -- isn't a replacement: the row stays.
  update private.email_outbox o set sent_at = now(), last_error = 'project archived'
  where o.sent_at is null and o.kind = 'version_uploaded'
    and exists (select 1 from public.projects p where p.id = o.project_id and p.archived_at is not null);
  update private.email_outbox o set sent_at = now(), last_error = 'replaced by a newer version'
  where o.sent_at is null and o.kind = 'version_uploaded'
    and exists (
      select 1 from public.mix_versions v join public.mix_versions newer
        on newer.song_id = v.song_id and newer.version_number > v.version_number
      where v.id = o.version_id);

  v_total_left := c_total - (select count(*) from private.email_sends where sent_at > now() - interval '24 hours');

  -- Groups ready to go, oldest first. "Sendable": unsent, under the attempt limit, no active lease, past its backoff.
  -- Comment groups wait for their window to close; version groups for 10 quiet minutes or an hour; review groups (one
  -- row each) go at once.
  for g in
    select o.kind, o.recipient_user_id, o.recipient_email, o.song_id, o.project_id, o.submission_id,
           min(o.created_at) as oldest, count(*) as n_rows
    from private.email_outbox o
    where o.sent_at is null and o.attempts < c_attempts
      and (o.claimed_until is null or o.claimed_until < now())
      and (o.next_attempt_at is null or o.next_attempt_at <= now())
    group by o.kind, o.recipient_user_id, o.recipient_email, o.song_id, o.project_id, o.submission_id
    having case o.kind
      when 'client_commented' then min(o.created_at) <= now() - c_window
      when 'version_uploaded' then max(o.created_at) <= now() - c_quiet or min(o.created_at) <= now() - c_longest
      else true end
    order by min(o.created_at)
  loop
    exit when v_total_left <= 0 or v_rows_left <= 0;
    -- A version email lists every track at once: a group the rows left can't hold waits for the next claim (unless
    -- it's bigger than a whole claim, when it goes in parts).
    continue when g.kind = 'version_uploaded' and g.n_rows > v_rows_left
      and v_rows_left < greatest(coalesce(p_limit, 0), 0);

    -- The gap: this recipient and song (comments) or project (versions) was mailed, or is being mailed, less than
    -- 10 minutes ago.
    continue when g.kind = 'client_commented' and exists (
      select 1 from private.email_sends e
      where e.song_id = g.song_id and e.sent_at > now() - c_window
        and e.recipient_user_id is not distinct from g.recipient_user_id
        and e.recipient_email is not distinct from g.recipient_email
    );
    continue when g.kind = 'version_uploaded' and exists (
      select 1 from private.email_sends e
      where e.kind = 'version_uploaded' and e.project_id = g.project_id and e.sent_at > now() - c_window
        and e.recipient_user_id is not distinct from g.recipient_user_id
        and e.recipient_email is not distinct from g.recipient_email
    );
    -- This recipient's daily budget.
    v_recipient_left := c_daily - (
      select count(*) from private.email_sends e
      where e.sent_at > now() - interval '24 hours'
        and e.recipient_user_id is not distinct from g.recipient_user_id
        and e.recipient_email is not distinct from g.recipient_email
    );
    continue when v_recipient_left <= 0;

    -- Lock this group's sendable rows (skip any another claim holds), up to the rows left in p_limit.
    with picked as (
      select o.id from private.email_outbox o
      where o.kind = g.kind
        and o.song_id is not distinct from g.song_id
        and o.project_id is not distinct from g.project_id
        and o.submission_id is not distinct from g.submission_id
        and o.recipient_user_id is not distinct from g.recipient_user_id
        and o.recipient_email is not distinct from g.recipient_email
        and o.sent_at is null and o.attempts < c_attempts
        and (o.claimed_until is null or o.claimed_until < now())
        and (o.next_attempt_at is null or o.next_attempt_at <= now())
      order by o.created_at
      limit v_rows_left
      for update skip locked
    ), claimed as (
      update private.email_outbox o
      set claimed_until = now() + c_lease, claim_id = v_claim, attempts = o.attempts + 1
      from picked where o.id = picked.id
      returning o.id
    )
    select array_agg(id) into v_ids from claimed;
    continue when v_ids is null;

    insert into private.email_sends (kind, recipient_user_id, recipient_email, song_id, project_id, claim_id)
    values (g.kind, g.recipient_user_id, g.recipient_email, g.song_id, g.project_id, v_claim)
    returning id into v_send;
    v_total_left := v_total_left - 1;
    v_rows_left := v_rows_left - cardinality(v_ids);

    v_result := v_result || jsonb_build_array(jsonb_build_object(
      'send_id', v_send,
      'claim_id', v_claim,
      'kind', g.kind,
      'recipient_user_id', g.recipient_user_id,
      'to', coalesce(g.recipient_email, (select u.email from auth.users u where u.id = g.recipient_user_id)),
      'song_id', g.song_id,
      'song_title', (select s.title from public.songs s where s.id = g.song_id),
      'project_id', g.project_id,
      'project_title', (select p.title from public.projects p where p.id = g.project_id),
      'studio', (select w.name from public.workspaces w where w.id = coalesce(
        (select s.workspace_id from public.songs s where s.id = g.song_id),
        (select p.workspace_id from public.projects p where p.id = g.project_id))),
      'outbox_ids', to_jsonb(v_ids),
      -- Each comment's current text (an edit shows; a deleted comment took its row with it).
      'comments', coalesce((
        select jsonb_agg(jsonb_build_object(
          'version_number', v.version_number, 'at_ms', c.at_ms, 'body', c.body,
          'author_name', c.author_name, 'created_at', c.created_at)
          order by c.created_at)
        from private.email_outbox o
        join public.comments c on c.id = o.comment_id
        join public.mix_versions v on v.id = c.version_id
        where o.id = any(v_ids)
      ), '[]'::jsonb),
      'review', case when g.submission_id is not null
        then private.email_review_payload(g.submission_id, g.kind = 'project_approved') end,
      'versions', case when g.kind = 'version_uploaded' then private.email_version_payload(v_ids) end
    ));
  end loop;
  return v_result;
end;
$$;
comment on function public.email_claim_batch(text, integer) is
  'Email worker: hands out due emails as JSON groups under the windows, gaps and caps (20 per recipient, 50 in total a day), with a 5-minute lease. Version emails per recipient and project after 10 quiet minutes or an hour. Nothing without the worker key. ADR 0014, #116, #171, #286. See docs/database.md.';
