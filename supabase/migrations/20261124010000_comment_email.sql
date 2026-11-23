-- Email the studio when a client comments (ADR 0014, #116).
--
-- * The database decides who gets what; the Next.js server only sends. A trigger adds one outbox row per studio member
--   for each client comment, in the comment's own transaction. Studio comments add none.
-- * Worker functions (claim, mark sent, mark failed) are callable by anon and authenticated but do nothing without the
--   `email_worker_key` secret from Vault. Claims run one at a time (advisory lock) and hand out one email per recipient
--   and song, after a 10-minute batching window, at most one email per recipient and song per 10 minutes, at most 20 a
--   day per recipient and 50 a day in total (budgets spent inside the lock).
-- * pg_cron calls POST /api/email/drain every minute through pg_net, only where `email_drain_url` is in Vault
--   (production). Local stacks and hosted dev never call out.
-- * Nobody but pg_cron can make the database send requests (pg_net, below).

create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron with schema pg_catalog;

-- ---------------------------------------------------------------------------------------------
-- pg_net: Supabase's event trigger grants anon/authenticated usage on `net` and execute on its http functions (for
-- Database Webhooks, which we don't use). Those grants are made by supabase_admin, so a migration (run as postgres)
-- can't revoke them ("grantor must be current user"; see ADR 0014's changelog). What keeps the database from making
-- requests for anyone: `net` isn't an API schema, so anon and authenticated can't call it through PostgREST, and the
-- only function of ours that calls it (email_drain_tick) can't be executed by them. pgTAP checks both.
-- ---------------------------------------------------------------------------------------------

-- ---------------------------------------------------------------------------------------------
-- Outbox and send log (private: no grants to anon or authenticated).
-- ---------------------------------------------------------------------------------------------
create table private.email_outbox (
  id                uuid primary key default gen_random_uuid(),
  kind              text not null check (kind in ('client_commented')),
  recipient_user_id uuid references auth.users (id) on delete cascade,
  recipient_email   text,
  song_id           uuid not null references public.songs (id) on delete cascade,
  -- A deleted comment takes its pending mail with it (hard delete, ADR 0013).
  comment_id        uuid references public.comments (id) on delete cascade,
  created_at        timestamptz not null default now(),
  sent_at           timestamptz,
  attempts          int not null default 0,
  next_attempt_at   timestamptz,
  claimed_until     timestamptz,
  claim_id          uuid,
  last_error        text,
  check ((recipient_user_id is null) <> (recipient_email is null))
);
create index email_outbox_pending_idx on private.email_outbox (song_id, recipient_user_id) where sent_at is null;

-- One entry per email handed out (not per comment). No foreign keys: deleting a song or comment neither fails on
-- these entries nor resets the caps (ADR 0016). Kept 30 days.
create table private.email_sends (
  id                uuid primary key default gen_random_uuid(),
  kind              text not null,
  recipient_user_id uuid,
  recipient_email   text,
  song_id           uuid not null,
  claim_id          uuid not null,
  sent_at           timestamptz not null default now()
);
create index email_sends_recent_idx on private.email_sends (sent_at);

revoke all on private.email_outbox, private.email_sends from public, anon, authenticated;

comment on table private.email_outbox is 'Pending notification emails, one row per comment and recipient (ADR 0014).';
comment on table private.email_sends is 'One entry per notification email handed to the sender; the caps count from it (ADR 0014).';

-- ---------------------------------------------------------------------------------------------
-- Trigger: a client's comment adds one row per member of the song's workspace.
-- ---------------------------------------------------------------------------------------------
create function private.enqueue_comment_email()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if new.author_is_studio then
    return null;
  end if;
  insert into private.email_outbox (kind, recipient_user_id, song_id, comment_id)
  select 'client_commented', m.user_id, new.song_id, new.id
  from public.songs s
  join public.workspace_members m on m.workspace_id = s.workspace_id
  where s.id = new.song_id;
  return null;
end;
$$;
revoke all on function private.enqueue_comment_email() from public;

-- AFTER, so author_is_studio is already set by the BEFORE trigger (ADR 0011).
create trigger comments_enqueue_email
  after insert on public.comments
  for each row execute function private.enqueue_comment_email();

-- ---------------------------------------------------------------------------------------------
-- Worker functions.
-- ---------------------------------------------------------------------------------------------

-- Does the key match the Vault secret? Constant-time enough for a database comparison of two hashes.
create function private.email_key_ok(p_key text)
returns boolean language sql stable security definer set search_path = ''
as $$
  select p_key is not null and exists (
    select 1 from vault.decrypted_secrets s
    where s.name = 'email_worker_key' and s.decrypted_secret is not null
      and extensions.digest(s.decrypted_secret, 'sha256') = extensions.digest(p_key, 'sha256')
  );
$$;
revoke all on function private.email_key_ok(text) from public;

/*
  email_claim_batch: hands out up to p_limit rows as emails, one per recipient and song, and returns them as a JSON
  array of groups: { send_id, claim_id, kind, recipient_user_id, to, song_id, song_title, studio, outbox_ids,
  comments: [{ version_number, at_ms, body, author_name, created_at }] }. Empty without the right key.
*/
create function public.email_claim_batch(p_key text, p_limit int default 50)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  c_window   constant interval := interval '10 minutes'; -- batching window and the gap between emails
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

  -- Drop (mark sent without sending) rows whose recipient is no longer a member of the song's workspace.
  update private.email_outbox o set sent_at = now(), last_error = 'recipient is no longer a member'
  where o.sent_at is null and o.recipient_user_id is not null
    and not exists (
      select 1 from public.songs s join public.workspace_members m on m.workspace_id = s.workspace_id
      where s.id = o.song_id and m.user_id = o.recipient_user_id
    );

  v_total_left := c_total - (select count(*) from private.email_sends where sent_at > now() - interval '24 hours');

  -- Groups whose window has closed, oldest first. "Sendable": unsent, under the attempt limit, no active lease, past
  -- its backoff. Only sendable rows open the window.
  for g in
    select o.kind, o.recipient_user_id, o.recipient_email, o.song_id, min(o.created_at) as oldest
    from private.email_outbox o
    where o.sent_at is null and o.attempts < c_attempts
      and (o.claimed_until is null or o.claimed_until < now())
      and (o.next_attempt_at is null or o.next_attempt_at <= now())
    group by o.kind, o.recipient_user_id, o.recipient_email, o.song_id
    having min(o.created_at) <= now() - c_window
    order by min(o.created_at)
  loop
    exit when v_total_left <= 0 or v_rows_left <= 0;

    -- The gap: this recipient and song were mailed (or are being mailed) less than 10 minutes ago.
    continue when exists (
      select 1 from private.email_sends e
      where e.song_id = g.song_id and e.sent_at > now() - c_window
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
      where o.kind = g.kind and o.song_id = g.song_id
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

    insert into private.email_sends (kind, recipient_user_id, recipient_email, song_id, claim_id)
    values (g.kind, g.recipient_user_id, g.recipient_email, g.song_id, v_claim)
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
      'studio', (select w.name from public.songs s join public.workspaces w on w.id = s.workspace_id where s.id = g.song_id),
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
      ), '[]'::jsonb)
    ));
  end loop;
  return v_result;
end;
$$;

-- Mark a group's rows sent. Only rows still held by this claim: a worker whose lease ran out can't touch rows a
-- later claim holds.
create function public.email_mark_sent(p_key text, p_claim_id uuid, p_ids uuid[])
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not private.email_key_ok(p_key) then
    return;
  end if;
  update private.email_outbox
  set sent_at = now(), claimed_until = null, last_error = null
  where id = any(p_ids) and claim_id = p_claim_id and sent_at is null;
end;
$$;

-- Mark a group failed: free its rows for a retry after 2^attempts minutes, and delete its email_sends entry so an
-- email that never went out doesn't use up the caps.
create function public.email_mark_failed(p_key text, p_claim_id uuid, p_ids uuid[], p_send_id uuid, p_error text)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not private.email_key_ok(p_key) then
    return;
  end if;
  update private.email_outbox
  set claimed_until = null,
      next_attempt_at = now() + make_interval(mins => (2 ^ attempts)::int),
      last_error = left(p_error, 500)
  where id = any(p_ids) and claim_id = p_claim_id and sent_at is null;
  delete from private.email_sends where id = p_send_id and claim_id = p_claim_id;
end;
$$;

-- Give a claimed group back unsent and uncounted: the sender skipped it at its deadline, or every comment in it was
-- deleted. Clears the lease, returns the attempt and deletes the claim's email_sends entry, so an email that never
-- went out doesn't use up the caps or start the 10-minute gap.
create function public.email_release(p_key text, p_claim_id uuid, p_ids uuid[], p_send_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not private.email_key_ok(p_key) then
    return;
  end if;
  update private.email_outbox
  set claimed_until = null, claim_id = null, attempts = greatest(attempts - 1, 0)
  where id = any(p_ids) and claim_id = p_claim_id and sent_at is null;
  delete from private.email_sends where id = p_send_id and claim_id = p_claim_id;
end;
$$;

-- Supabase grants execute on new public functions to anon directly, so revoke it from anon as well as public, then
-- grant it back on purpose: the drain route calls them without a session, and the key is the gate.
revoke all on function public.email_claim_batch(text, int), public.email_mark_sent(text, uuid, uuid[]),
  public.email_mark_failed(text, uuid, uuid[], uuid, text), public.email_release(text, uuid, uuid[], uuid)
  from public, anon, authenticated;
grant execute on function public.email_claim_batch(text, int), public.email_mark_sent(text, uuid, uuid[]),
  public.email_mark_failed(text, uuid, uuid[], uuid, text), public.email_release(text, uuid, uuid[], uuid)
  to anon, authenticated;

-- ---------------------------------------------------------------------------------------------
-- The drain schedule. Runs everywhere; does nothing unless `email_drain_url` is in Vault (production only).
-- ---------------------------------------------------------------------------------------------
create function private.email_drain_tick()
returns void language plpgsql security definer set search_path = ''
as $$
declare
  v_url text := (select decrypted_secret from vault.decrypted_secrets where name = 'email_drain_url');
  v_key text := (select decrypted_secret from vault.decrypted_secrets where name = 'email_worker_key');
begin
  if v_url is null or v_key is null then
    return;
  end if;
  perform net.http_post(
    url := v_url,
    body := '{}'::jsonb,
    headers := jsonb_build_object('content-type', 'application/json', 'x-email-worker-key', v_key),
    timeout_milliseconds := 10000
  );
end;
$$;
revoke all on function private.email_drain_tick() from public, anon, authenticated;

select cron.schedule('email-drain', '* * * * *', 'select private.email_drain_tick()');
