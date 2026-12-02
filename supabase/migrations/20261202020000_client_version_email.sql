-- Email a client who asked for it when a track gets a new version (#262, ADR 0014 points 10 and 11, approved mockups
-- 262-*: A and B).
--
-- * The client gives an address on the review link. It is stored on their grant (project_access): notify_email,
--   notify_since, and notify_token (a random uuid for the unsubscribe link). No direct writes: definer functions set,
--   remove and unsubscribe. At most 5 different addresses per project on live grants, counted under a per-project lock.
--   One person can hold several grants (each device that opens the link is its own anonymous user), so an address is
--   one subscription per project: unsubscribing or a studio Remove clears it on every grant there (turning it off on
--   the review link clears only the caller's own grant), and claim sends one email per address and project.
-- * Removed when the client turns it off or unsubscribes, a studio member removes it, the link is revoked (trigger), or
--   redeem_share_link moves the grant to another link. A link that expires keeps its addresses but sends nothing.
-- * The same upload trigger as #286 adds one version_uploaded row per opted-in grant on a live link
--   (recipient_access_user_id: the grant, with project_id). Claim reads the address at send time, drops rows whose
--   grant lost its address or live link, counts caps by address, and gives client emails at most 20 of the 50 a day.
--   The send log keeps a client's address only as a SHA-256 of its lower-case form (enough for the caps and the gap).

-- ---------------------------------------------------------------------------------------------------------------------
-- The address on the grant.
alter table public.project_access
  add column notify_email text check (notify_email is null or (char_length(notify_email) <= 254
                                      and notify_email ~ '^[^@[:space:]<>,;"()]+@[^@[:space:]<>,;"()]+\.[^@[:space:]<>,;"()]+$')),
  add column notify_since timestamptz,
  add column notify_token uuid unique,
  add constraint project_access_notify_check
    check ((notify_email is null) = (notify_token is null) and (notify_email is null) = (notify_since is null));

comment on column public.project_access.notify_email is
  'The address this client asked to get new-version emails at (#262, ADR 0014 point 10); null for none. Studio members can read it (the share card); set only by set_version_email.';
comment on column public.project_access.notify_since is 'When notify_email was set. #262.';
comment on column public.project_access.notify_token is
  'Random token in the unsubscribe link of this address''s emails; a new one each time the address is set. #262.';

-- ---------------------------------------------------------------------------------------------------------------------
-- Outbox: a client row names the grant (project_id + recipient_access_user_id), never an address: the address is read
-- at send time, so a change or an unsubscribe before the email goes takes effect.
alter table private.email_outbox
  add column recipient_access_user_id uuid,
  add constraint email_outbox_recipient_access_fkey foreign key (project_id, recipient_access_user_id)
    references public.project_access (project_id, user_id) on delete cascade;
alter table private.email_outbox drop constraint email_outbox_check;
alter table private.email_outbox add constraint email_outbox_recipient_check check (
  num_nonnulls(recipient_user_id, recipient_email, recipient_access_user_id) = 1
  and (recipient_access_user_id is null or kind = 'version_uploaded'));
create index email_outbox_recipient_access_idx on private.email_outbox (project_id, recipient_access_user_id)
  where recipient_access_user_id is not null;

-- ---------------------------------------------------------------------------------------------------------------------
-- Set or clear the caller's own address. Clearing never needs a grant; setting needs a live one and room under the
-- project's cap of 5. Returns the stored address (null when cleared).
create function public.set_version_email(p_project_id uuid, p_email text)
returns text language plpgsql security definer set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  v   text := nullif(private.trim_ws(coalesce(p_email, '')), '');
begin
  if uid is null then
    raise exception 'Sign in required' using errcode = '42501';
  end if;
  if v is null then
    -- Only the caller's own grant: typing someone's address and turning it off mustn't stop their emails. The
    -- unsubscribe link (which proves the mailbox) and the studio's Remove clear it everywhere.
    update public.project_access set notify_email = null, notify_since = null, notify_token = null
    where project_id = p_project_id and user_id = uid;
    return null;
  end if;
  if char_length(v) > 254 or v !~ '^[^@[:space:]<>,;"()]+@[^@[:space:]<>,;"()]+\.[^@[:space:]<>,;"()]+$' then
    raise exception 'Enter an email address like name@example.com' using errcode = '22023';
  end if;
  if not private.has_project_grant(p_project_id) then
    raise exception 'No access to this project' using errcode = '42501';
  end if;
  -- One opt-in at a time per project, so two can't both pass the count.
  perform pg_advisory_xact_lock(hashtext('mixdown.version_email:' || p_project_id::text));
  -- Different addresses: the same one on another grant (the client's other device) takes no new place.
  if (select count(distinct lower(a.notify_email)) from public.project_access a
      join public.share_links l on l.id = a.share_link_id and l.project_id = a.project_id
      where a.project_id = p_project_id and a.user_id <> uid and lower(a.notify_email) <> lower(v)
        and l.revoked_at is null and (l.expires_at is null or l.expires_at > now())) >= 5 then
    raise exception 'This project has reached its limit for email updates' using errcode = 'MX429';
  end if;
  update public.project_access
  set notify_email = v, notify_since = now(), notify_token = gen_random_uuid()
  where project_id = p_project_id and user_id = uid;
  return v;
end;
$$;
revoke all on function public.set_version_email(uuid, text) from public, anon;
grant execute on function public.set_version_email(uuid, text) to authenticated;
comment on function public.set_version_email(uuid, text) is
  'API: a client sets (live grant, valid address, under the project''s cap of 5 different addresses, fresh token) or clears (always; their own grant only) their own new-version email address. 22023 bad address, 42501 no live grant, MX429 cap. ADR 0014 point 10, #262. See docs/database.md.';

-- What the review page needs: the caller's own address, and whether the project is at its cap without them. No row
-- without a live grant.
create function public.version_email_status(p_project_id uuid)
returns table (email text, at_cap boolean)
language sql stable security definer set search_path = ''
as $$
  select a.notify_email,
         (select count(distinct lower(o.notify_email)) from public.project_access o
          join public.share_links ol on ol.id = o.share_link_id and ol.project_id = o.project_id
          where o.project_id = p_project_id and o.user_id <> a.user_id and o.notify_email is not null
            and ol.revoked_at is null and (ol.expires_at is null or ol.expires_at > now())) >= 5
  from public.project_access a
  where a.project_id = p_project_id and a.user_id = (select auth.uid()) and private.has_project_grant(p_project_id);
$$;
revoke all on function public.version_email_status(uuid) from public, anon;
grant execute on function public.version_email_status(uuid) to authenticated;
comment on function public.version_email_status(uuid) is
  'API: the caller''s own new-version email address on this project and whether the project is at its cap of 5 without it; no row without a live grant. #262. See docs/database.md.';

-- A studio member removes a client's address, from every grant of the project that has it. Nothing for anyone else.
create function public.remove_version_email(p_project_id uuid, p_user_id uuid)
returns boolean language plpgsql security definer set search_path = ''
as $$
begin
  if not private.is_project_member(p_project_id) then
    return false;
  end if;
  update public.project_access set notify_email = null, notify_since = null, notify_token = null
  where project_id = p_project_id and lower(notify_email) = (
    select lower(a.notify_email) from public.project_access a where a.project_id = p_project_id and a.user_id = p_user_id);
  return found;
end;
$$;
revoke all on function public.remove_version_email(uuid, uuid) from public, anon;
grant execute on function public.remove_version_email(uuid, uuid) to authenticated;
comment on function public.remove_version_email(uuid, uuid) is
  'API: a member of the project''s studio clears a client''s new-version email address (on every grant of the project with it); false (nothing changed) for anyone else. ADR 0014 point 10, #262. See docs/database.md.';

-- The unsubscribe link: no session. The address whose token matches exactly, on every grant of that project with it
-- (the client's other devices); a wrong token changes nothing.
create function public.unsubscribe_version_email(p_token uuid)
returns boolean language plpgsql security definer set search_path = ''
as $$
begin
  update public.project_access o set notify_email = null, notify_since = null, notify_token = null
  from public.project_access t
  where t.notify_token = p_token and o.project_id = t.project_id and lower(o.notify_email) = lower(t.notify_email);
  return found;
end;
$$;
revoke all on function public.unsubscribe_version_email(uuid) from public;
grant execute on function public.unsubscribe_version_email(uuid) to anon, authenticated;
comment on function public.unsubscribe_version_email(uuid) is
  'API (no session): clears the new-version email address whose unsubscribe token matches, on every grant of its project with that address; false when none does. ADR 0014 point 10, #262. See docs/database.md.';

-- What the unsubscribe page shows before the button: the project title and the address. Nothing for a wrong token.
create function public.version_email_by_token(p_token uuid)
returns table (project_title text, email text)
language sql stable security definer set search_path = ''
as $$
  select p.title, a.notify_email
  from public.project_access a join public.projects p on p.id = a.project_id
  where a.notify_token = p_token;
$$;
revoke all on function public.version_email_by_token(uuid) from public;
grant execute on function public.version_email_by_token(uuid) to anon, authenticated;
comment on function public.version_email_by_token(uuid) is
  'API (no session): the project title and address an unsubscribe token belongs to, for the unsubscribe page; no row for a wrong token. #262. See docs/database.md.';

-- ---------------------------------------------------------------------------------------------------------------------
-- Revoking a link clears the addresses on its grants in the same transaction, so a revoked link never emails anyone.
create function private.clear_version_emails()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  update public.project_access set notify_email = null, notify_since = null, notify_token = null
  where share_link_id = new.id and notify_email is not null;
  return null;
end;
$$;
revoke all on function private.clear_version_emails() from public, anon, authenticated;
comment on function private.clear_version_emails() is
  'Trigger (share_links after revoke): clears the new-version email addresses on the revoked link''s grants. ADR 0014 point 10, #262. See docs/database.md.';

create trigger share_links_clear_version_emails
  after update of revoked_at on public.share_links
  for each row when (old.revoked_at is null and new.revoked_at is not null)
  execute function private.clear_version_emails();
comment on trigger share_links_clear_version_emails on public.share_links is
  'Revoking a link removes its clients'' new-version email addresses. #262. See docs/database.md.';

-- ---------------------------------------------------------------------------------------------------------------------
-- Redeem: moving a grant to another link clears its address, so a new link starts again (as #230's settings).
create or replace function public.redeem_share_link(link_token text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid  uuid := (select auth.uid());
  link public.share_links%rowtype;
begin
  if uid is null then
    raise exception 'Sign in required' using errcode = '42501';
  end if;

  select * into link
  from public.share_links l
  where l.token = link_token
    and l.revoked_at is null
    and (l.expires_at is null or l.expires_at > now());
  if not found then
    return null;
  end if;

  -- Studio members already have access; don't create client grants for them.
  if not private.is_project_member(link.project_id) then
    insert into public.project_access (project_id, user_id, share_link_id)
    values (link.project_id, uid, link.id)
    on conflict (project_id, user_id) do update set
      share_link_id = excluded.share_link_id,
      notify_email  = case when project_access.share_link_id = excluded.share_link_id then project_access.notify_email end,
      notify_since  = case when project_access.share_link_id = excluded.share_link_id then project_access.notify_since end,
      notify_token  = case when project_access.share_link_id = excluded.share_link_id then project_access.notify_token end;
  end if;

  return link.project_id;
end;
$$;
comment on function public.redeem_share_link(text) is
  'API: the only way a client grant (project_access) is created. Returns the project id, or null for a bad, revoked or expired link. Moving a grant to another link clears its new-version email address (#262). ADR 0005, ADR 0017, #20. See docs/database.md.';

-- ---------------------------------------------------------------------------------------------------------------------
-- Enqueue: as #286, plus one row per opted-in grant on a live link.
create or replace function private.enqueue_version_email()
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
  insert into private.email_outbox (kind, recipient_access_user_id, project_id, version_id)
  select 'version_uploaded', a.user_id, pid, new.id
  from public.project_access a
  join public.share_links l on l.id = a.share_link_id and l.project_id = a.project_id
  where a.project_id = pid and a.notify_email is not null
    and l.revoked_at is null and (l.expires_at is null or l.expires_at > now());
  return null;
end;
$$;
comment on function private.enqueue_version_email() is
  'Trigger (mix_versions after insert): one version_uploaded outbox row per member of the project''s studio except the uploader, and one per client grant with an address on a live link (#262); none for an archived project. ADR 0014 points 9 and 10, #286. See docs/database.md.';

-- ---------------------------------------------------------------------------------------------------------------------
-- Claim: client rows group per grant and project like members' rows; the address is read now; the gap and the
-- per-recipient cap count by address; client emails get at most 20 of the 50 a day. Everything else as #286.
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
  c_clients  constant int := 20;  -- of which to clients' addresses (#262), so the studio's own emails always fit
  c_attempts constant int := 5;
  c_lease    constant interval := interval '5 minutes';
  v_claim    uuid := gen_random_uuid();
  v_total_left int;
  v_client_left int;
  v_to       text;  -- a client's address, read now (#262)
  v_key      text;  -- what email_sends keeps for it: sha256 of the lower-case address, never the address
  v_covered  timestamptz;  -- when another grant's sent email to the same address went
  v_unsub    uuid;
  v_review   text;  -- the live link's token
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
  -- Client rows (#262): drop those whose grant lost its address or its live link (revoked, expired).
  update private.email_outbox o set sent_at = now(), last_error = 'client has no address or live link'
  where o.sent_at is null and o.recipient_access_user_id is not null
    and not exists (
      select 1 from public.project_access a
      join public.share_links l on l.id = a.share_link_id and l.project_id = a.project_id
      where a.project_id = o.project_id and a.user_id = o.recipient_access_user_id and a.notify_email is not null
        and l.revoked_at is null and (l.expires_at is null or l.expires_at > now()));

  v_total_left := c_total - (select count(*) from private.email_sends where sent_at > now() - interval '24 hours');
  v_client_left := c_clients - (select count(*) from private.email_sends
                                where sent_at > now() - interval '24 hours' and kind = 'version_uploaded'
                                  and recipient_email is not null);

  -- Groups ready to go, oldest first. "Sendable": unsent, under the attempt limit, no active lease, past its backoff.
  -- Comment groups wait for their window to close; version groups for 10 quiet minutes or an hour; review groups (one
  -- row each) go at once.
  for g in
    select o.kind, o.recipient_user_id, o.recipient_email, o.recipient_access_user_id, o.song_id, o.project_id,
           o.submission_id, min(o.created_at) as oldest, count(*) as n_rows
    from private.email_outbox o
    where o.sent_at is null and o.attempts < c_attempts
      and (o.claimed_until is null or o.claimed_until < now())
      and (o.next_attempt_at is null or o.next_attempt_at <= now())
    group by o.kind, o.recipient_user_id, o.recipient_email, o.recipient_access_user_id, o.song_id, o.project_id,
             o.submission_id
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

    -- A client's address and links, read now (#262); dropped above if gone. Client emails share a sub-budget.
    v_to := g.recipient_email;
    v_key := g.recipient_email;
    v_unsub := null;
    v_review := null;
    if g.recipient_access_user_id is not null then
      continue when v_client_left <= 0;
      select a.notify_email, a.notify_token, l.token into v_to, v_unsub, v_review
      from public.project_access a
      join public.share_links l on l.id = a.share_link_id and l.project_id = a.project_id
      where a.project_id = g.project_id and a.user_id = g.recipient_access_user_id and a.notify_email is not null
        and l.revoked_at is null and (l.expires_at is null or l.expires_at > now());
      continue when v_to is null;
      v_key := 'sha256:' || encode(sha256(convert_to(lower(v_to), 'UTF8')), 'hex');
      -- One email per address and project. Another grant's email to this address (the client's other device) since
      -- this group's first row: once it was sent (its rows marked sent), it covered this grant's rows queued before it,
      -- which are dropped. While it's in flight, the gap below (by address) holds this group; a failed or released send
      -- deletes its email_sends entry, so this group then goes as usual.
      select max(x.sent_at) filter (where x.confirmed)
      into v_covered
      from (
        select e.sent_at, exists (
          select 1 from private.email_outbox o2
          where o2.claim_id = e.claim_id and o2.kind = 'version_uploaded' and o2.project_id = g.project_id
            and o2.recipient_access_user_id is not null and o2.recipient_access_user_id <> g.recipient_access_user_id
            and o2.sent_at is not null and o2.last_error is null) as confirmed
        from private.email_sends e
        where e.kind = 'version_uploaded' and e.project_id = g.project_id and e.recipient_email = v_key
          and e.sent_at >= g.oldest
      ) x;
      if v_covered is not null then
        update private.email_outbox o set sent_at = now(), last_error = 'sent to the same address from another grant'
        where o.sent_at is null and o.kind = 'version_uploaded' and o.project_id = g.project_id
          and o.recipient_access_user_id = g.recipient_access_user_id and o.created_at <= v_covered
          and (o.claimed_until is null or o.claimed_until < now());
        continue;
      end if;
    end if;

    -- The gap: this recipient and song (comments) or project (versions) was mailed, or is being mailed, less than
    -- 10 minutes ago.
    continue when g.kind = 'client_commented' and exists (
      select 1 from private.email_sends e
      where e.song_id = g.song_id and e.sent_at > now() - c_window
        and e.recipient_user_id is not distinct from g.recipient_user_id
        and e.recipient_email is not distinct from v_key
    );
    continue when g.kind = 'version_uploaded' and exists (
      select 1 from private.email_sends e
      where e.kind = 'version_uploaded' and e.project_id = g.project_id and e.sent_at > now() - c_window
        and e.recipient_user_id is not distinct from g.recipient_user_id
        and e.recipient_email is not distinct from v_key
    );
    -- This recipient's daily budget.
    v_recipient_left := c_daily - (
      select count(*) from private.email_sends e
      where e.sent_at > now() - interval '24 hours'
        and e.recipient_user_id is not distinct from g.recipient_user_id
        and e.recipient_email is not distinct from v_key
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
        and o.recipient_access_user_id is not distinct from g.recipient_access_user_id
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
    values (g.kind, g.recipient_user_id, v_key, g.song_id, g.project_id, v_claim)
    returning id into v_send;
    v_total_left := v_total_left - 1;
    if g.recipient_access_user_id is not null then
      v_client_left := v_client_left - 1;
    end if;
    v_rows_left := v_rows_left - cardinality(v_ids);

    v_result := v_result || jsonb_build_array(jsonb_build_object(
      'send_id', v_send,
      'claim_id', v_claim,
      'kind', g.kind,
      'recipient_user_id', g.recipient_user_id,
      'to', coalesce(v_to, (select u.email from auth.users u where u.id = g.recipient_user_id)),
      -- A client's email (#262): the live review link's token and the unsubscribe token.
      'client', g.recipient_access_user_id is not null,
      'review_token', v_review,
      'unsubscribe_token', v_unsub,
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
  'Email worker: hands out due emails as JSON groups under the windows, gaps and caps (20 per recipient, 50 in total a day, at most 20 of them to clients), with a 5-minute lease. Version emails per recipient and project after 10 quiet minutes or an hour; to clients at the address on their grant, read at send time, one per address and project (the send log keeps only its hash). Nothing without the worker key. ADR 0014, #116, #171, #286, #262. See docs/database.md.';
