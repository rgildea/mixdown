-- One meaning of "a client's grant is live" (#428, ADR 0028 point 10), with NO change in behaviour. Until now about a
-- dozen functions spelled it out ("its link isn't revoked and hasn't passed its closing date"); they now all ask
-- private.grant_is_live(grant, link), so #428's password condition is added there once (next migration). Functions
-- that go through has_project_grant (the review functions, client_delivery, version_audio, the download functions,
-- share_link_granted_project, project_studio_name…) follow it without being touched. create or replace keeps each
-- function's comment and grants.

create function private.grant_is_live(a public.project_access, l public.share_links)
returns boolean
language sql
stable
set search_path = ''
as $$
  select l.id = a.share_link_id
     and l.revoked_at is null
     and (l.expires_at is null or l.expires_at > now());
$$;
revoke all on function private.grant_is_live(public.project_access, public.share_links) from public;
comment on function private.grant_is_live(public.project_access, public.share_links) is
  'Is this client grant live through this link: the grant''s own link, not revoked, not past its closing date. The one place the rule is spelled out; every check of a client''s grant calls it. ADR 0028 point 10, #428. See docs/database.md.';

CREATE OR REPLACE FUNCTION private.has_project_grant(pid uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (
    select 1
    from public.project_access a
    join public.share_links l on l.id = a.share_link_id and l.project_id = a.project_id
    where a.project_id = pid
      and a.user_id = (select auth.uid())
      and private.grant_is_live(a, l)
  );
$function$;

CREATE OR REPLACE FUNCTION private.can_comment_on_track(tid uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (
    select 1 from public.tracks s
    where s.id = tid
      and (private.is_member(s.workspace_id)
           or exists (select 1
                      from public.project_access a
                      join public.share_links l on l.id = a.share_link_id and l.project_id = a.project_id
                      where a.project_id = s.project_id
                        and a.user_id = (select auth.uid())
                        and private.grant_is_live(a, l)
                        and l.clients_can_comment))
  );
$function$;

CREATE OR REPLACE FUNCTION private.enqueue_files_email(p_delivery_id uuid, p_project_id uuid)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  insert into private.email_outbox (kind, recipient_access_user_id, project_id, delivery_id)
  select 'files_released', a.user_id, p_project_id, p_delivery_id
  from public.project_access a
  join public.share_links l on l.id = a.share_link_id and l.project_id = a.project_id
  where a.project_id = p_project_id and a.notify_email is not null
    and private.grant_is_live(a, l);
$function$;

CREATE OR REPLACE FUNCTION private.enqueue_version_email()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  pid uuid;
  ws  uuid;
begin
  select p.id, p.workspace_id into pid, ws
  from public.tracks s join public.projects p on p.id = s.project_id
  where s.id = new.track_id and p.archived_at is null;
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
    and private.grant_is_live(a, l);
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION public.email_claim_batch(p_key text, p_limit integer DEFAULT 50)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  c_window   constant interval := interval '10 minutes'; -- comments: batching window; comments, versions, files: the gap
  c_hold     constant interval := interval '10 minutes'; -- files (#456): held this long after the release or the mark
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
  v_unsub    uuid;
  v_review   text;  -- the live link's token
  v_rows_left  int := greatest(coalesce(p_limit, 0), 0);
  g record;
  v_ids uuid[];
  v_send uuid;
  v_recipient_left int;
  v_result jsonb := '[]'::jsonb;
  v_delivery uuid;     -- files (#456): the project's active delivery, read now
  v_paid     boolean;  -- …and whether it is ready to download (free, or marked paid) rather than ready once paid
  v_updated  boolean;  -- …and whether an earlier delivery's files email already went to this address
begin
  if not private.email_key_ok(p_key) then
    return '[]'::jsonb;
  end if;
  -- One claim at a time, so each sees the leases and email_sends entries the previous one committed.
  perform pg_advisory_xact_lock(hashtext('mixdown.email_claim_batch'));

  delete from private.email_sends where sent_at < now() - interval '30 days';

  -- Drop (mark sent without sending) rows whose recipient is no longer a member of the track's or project's studio.
  update private.email_outbox o set sent_at = now(), last_error = 'recipient is no longer a member'
  where o.sent_at is null and o.recipient_user_id is not null
    and not exists (
      select 1 from public.workspace_members m
      where m.user_id = o.recipient_user_id
        and m.workspace_id = coalesce(
          (select s.workspace_id from public.tracks s where s.id = o.track_id),
          (select p.workspace_id from public.projects p where p.id = o.project_id))
    );
  -- Version and files rows of a project archived since are dropped (files: #593).
  update private.email_outbox o set sent_at = now(), last_error = 'project archived'
  where o.sent_at is null and o.kind in ('version_uploaded', 'files_released')
    and exists (select 1 from public.projects p where p.id = o.project_id and p.archived_at is not null);
  -- Version rows whose version a newer upload of the same track replaced (that upload has its own row, unless the
  -- recipient uploaded it). Making an older version current (#90) isn't a replacement: the row stays.
  -- A delivery render (ADR 0025) isn't a newer upload: it replaces nothing (#456, ADR 0014 point 12).
  update private.email_outbox o set sent_at = now(), last_error = 'replaced by a newer version'
  where o.sent_at is null and o.kind = 'version_uploaded'
    and exists (
      select 1 from public.versions v join public.versions newer
        on newer.track_id = v.track_id and newer.version_number > v.version_number
           and newer.delivers_for_version_id is null
      where v.id = o.version_id);
  -- …and isn't for review, so a client's row for one is dropped, read now (the mark can come after the upload).
  -- Members keep theirs.
  update private.email_outbox o set sent_at = now(), last_error = 'a delivery render is not for review'
  where o.sent_at is null and o.kind = 'version_uploaded' and o.recipient_access_user_id is not null
    and exists (select 1 from public.versions v where v.id = o.version_id and v.delivers_for_version_id is not null);
  -- Files rows (#456): drop those whose delivery is no longer active (withdrawn, or replaced by a newer release, which
  -- has rows of its own), so a withdraw or a re-release inside the hold sends nothing about it.
  update private.email_outbox o set sent_at = now(), last_error = 'delivery withdrawn or replaced'
  where o.sent_at is null and o.kind = 'files_released'
    and not exists (select 1 from public.deliveries d
                    where d.id = o.delivery_id and d.withdrawn_at is null and d.replaced_by is null);
  -- Client rows (#262): drop those whose grant lost its address or its live link (revoked, expired).
  update private.email_outbox o set sent_at = now(), last_error = 'client has no address or live link'
  where o.sent_at is null and o.recipient_access_user_id is not null
    and not exists (
      select 1 from public.project_access a
      join public.share_links l on l.id = a.share_link_id and l.project_id = a.project_id
      where a.project_id = o.project_id and a.user_id = o.recipient_access_user_id and a.notify_email is not null
        and private.grant_is_live(a, l));

  v_total_left := c_total - (select count(*) from private.email_sends where sent_at > now() - interval '24 hours');
  v_client_left := c_clients - (select count(*) from private.email_sends
                                where sent_at > now() - interval '24 hours'
                                  and kind in ('version_uploaded', 'files_released') and recipient_email is not null);

  -- Groups ready to go, oldest first. "Sendable": unsent, under the attempt limit, no active lease, past its backoff.
  -- Comment groups wait for their window to close; version groups for 10 quiet minutes or an hour; files groups until
  -- their oldest row is 10 minutes old (#456); review groups (one row each) go at once.
  for g in
    select o.kind, o.recipient_user_id, o.recipient_email, o.recipient_access_user_id, o.track_id, o.project_id,
           o.submission_id, min(o.created_at) as oldest, count(*) as n_rows
    from private.email_outbox o
    where o.sent_at is null and o.attempts < c_attempts
      and (o.claimed_until is null or o.claimed_until < now())
      and (o.next_attempt_at is null or o.next_attempt_at <= now())
    group by o.kind, o.recipient_user_id, o.recipient_email, o.recipient_access_user_id, o.track_id, o.project_id,
             o.submission_id
    having case o.kind
      when 'client_commented' then min(o.created_at) <= now() - c_window
      when 'version_uploaded' then max(o.created_at) <= now() - c_quiet or min(o.created_at) <= now() - c_longest
      when 'files_released' then min(o.created_at) <= now() - c_hold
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
    v_delivery := null;
    v_paid := null;
    v_updated := null;
    if g.recipient_access_user_id is not null then
      continue when v_client_left <= 0;
      select a.notify_email, a.notify_token, l.token into v_to, v_unsub, v_review
      from public.project_access a
      join public.share_links l on l.id = a.share_link_id and l.project_id = a.project_id
      where a.project_id = g.project_id and a.user_id = g.recipient_access_user_id and a.notify_email is not null
        and private.grant_is_live(a, l);
      continue when v_to is null;
      v_key := 'sha256:' || encode(sha256(convert_to(lower(v_to), 'UTF8')), 'hex');
      -- One email per address and project: this grant's rows for versions that another grant's email to the same
      -- address (the client's other device) already listed, and that was sent, are dropped. While that email is in
      -- flight, the gap below (by address) holds this group; if it fails, its rows aren't sent and nothing is dropped.
      update private.email_outbox o set sent_at = now(), last_error = 'sent to the same address from another grant'
      where o.sent_at is null and o.kind = 'version_uploaded' and o.project_id = g.project_id
        and o.recipient_access_user_id = g.recipient_access_user_id
        and (o.claimed_until is null or o.claimed_until < now())
        and exists (
          select 1 from private.email_outbox o2
          where o2.version_id = o.version_id and o2.kind = 'version_uploaded'
            and o2.recipient_access_user_id <> g.recipient_access_user_id
            and o2.sent_at is not null and o2.last_error is null
            -- …and that email went to this address (the hash logged at send time, not the grant's address now).
            and exists (select 1 from private.email_sends e
                        where e.id = o2.send_id and e.recipient_email = v_key));
      continue when found;  -- any rows left wait for the next claim (the gap holds them meanwhile)
    end if;

    -- Files (#456): one email per address and project describing the active delivery as it is now (rows of an inactive
    -- one were dropped above). If an email to this address already covered this delivery in this state (sent, not
    -- just in flight: the gap below holds this group meanwhile), every row of the group is dropped: so mark, unmark,
    -- mark sends once, and two grants with one address get one email.
    if g.kind = 'files_released' then
      select d.id, (d.payment = 'free' or d.paid_at is not null) into v_delivery, v_paid
      from public.deliveries d
      where d.project_id = g.project_id and d.withdrawn_at is null and d.replaced_by is null;
      continue when v_delivery is null;
      update private.email_outbox o set sent_at = now(), last_error = 'already emailed about this delivery'
      where o.sent_at is null and o.kind = 'files_released' and o.project_id = g.project_id
        and o.recipient_access_user_id = g.recipient_access_user_id
        and (o.claimed_until is null or o.claimed_until < now())
        and exists (
          select 1 from private.email_sends e
          where e.kind = 'files_released' and e.recipient_email = v_key
            and e.delivery_id = v_delivery and e.paid = v_paid
            and exists (select 1 from private.email_outbox o2
                        where o2.send_id = e.id and o2.sent_at is not null and o2.last_error is null));
      continue when found;
      -- "Updated files" only if an earlier delivery's files email to this address went out.
      v_updated := exists (
        select 1 from private.email_sends e
        where e.kind = 'files_released' and e.recipient_email = v_key and e.project_id = g.project_id
          and e.delivery_id <> v_delivery
          and exists (select 1 from private.email_outbox o2
                      where o2.send_id = e.id and o2.sent_at is not null and o2.last_error is null));
    end if;

    -- The gap: this recipient and track (comments) or project (versions) was mailed, or is being mailed, less than
    -- 10 minutes ago.
    continue when g.kind = 'client_commented' and exists (
      select 1 from private.email_sends e
      where e.track_id = g.track_id and e.sent_at > now() - c_window
        and e.recipient_user_id is not distinct from g.recipient_user_id
        and e.recipient_email is not distinct from v_key
    );
    -- Version and files emails share it (#456).
    continue when g.kind in ('version_uploaded', 'files_released') and exists (
      select 1 from private.email_sends e
      where e.kind in ('version_uploaded', 'files_released') and e.project_id = g.project_id
        and e.sent_at > now() - c_window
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
    v_send := gen_random_uuid();
    with picked as (
      select o.id from private.email_outbox o
      where o.kind = g.kind
        and o.track_id is not distinct from g.track_id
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
      set claimed_until = now() + c_lease, claim_id = v_claim, send_id = v_send, attempts = o.attempts + 1
      from picked where o.id = picked.id
      returning o.id
    )
    select array_agg(id) into v_ids from claimed;
    continue when v_ids is null;

    insert into private.email_sends (id, kind, recipient_user_id, recipient_email, track_id, project_id, claim_id,
                                     delivery_id, paid)
    values (v_send, g.kind, g.recipient_user_id, v_key, g.track_id, g.project_id, v_claim, v_delivery, v_paid);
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
      'track_id', g.track_id,
      'track_title', (select s.title from public.tracks s where s.id = g.track_id),
      'project_id', coalesce(g.project_id, (select s.project_id from public.tracks s where s.id = g.track_id)),
      'project_title', (select p.title from public.projects p where p.id = g.project_id),
      'studio', (select w.name from public.workspaces w where w.id = coalesce(
        (select s.workspace_id from public.tracks s where s.id = g.track_id),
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
        join public.versions v on v.id = c.version_id
        where o.id = any(v_ids)
      ), '[]'::jsonb),
      'review', case when g.submission_id is not null
        then private.email_review_payload(g.submission_id, g.kind = 'project_approved') end,
      'versions', case when g.kind = 'version_uploaded' then private.email_version_payload(v_ids) end,
      'files', case when g.kind = 'files_released' then private.email_files_payload(v_delivery, v_paid, v_updated) end
    ));
  end loop;
  return v_result;
end;
$function$;

CREATE OR REPLACE FUNCTION public.set_version_email(p_project_id uuid, p_email text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  uid uuid := (select auth.uid());
  v   text := nullif(private.trim_ws(coalesce(p_email, '')), '');
begin
  if uid is null then
    raise exception 'Sign in required' using errcode = '42501';
  end if;
  if v is null then
    -- Every grant of the project with the caller's address (their other devices), as unsubscribe and Remove do:
    -- someone typing the same address on a private link is almost certainly the same person, and the worst case is a
    -- bandmate turning it off, which can be set again (Ryan, #389).
    update public.project_access o set notify_email = null, notify_since = null, notify_token = null
    from public.project_access t
    where t.project_id = p_project_id and t.user_id = uid
      and o.project_id = t.project_id and lower(o.notify_email) = lower(t.notify_email);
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
        and private.grant_is_live(a, l)) >= 5 then
    raise exception 'This project has reached its limit for email updates' using errcode = 'MX429';
  end if;
  update public.project_access
  set notify_email = v, notify_since = now(), notify_token = gen_random_uuid()
  where project_id = p_project_id and user_id = uid;
  return v;
end;
$function$;

CREATE OR REPLACE FUNCTION public.version_email_status(p_project_id uuid)
 RETURNS TABLE(email text, at_cap boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select a.notify_email,
         (select count(distinct lower(o.notify_email)) from public.project_access o
          join public.share_links ol on ol.id = o.share_link_id and ol.project_id = o.project_id
          where o.project_id = p_project_id and o.user_id <> a.user_id and o.notify_email is not null
            and private.grant_is_live(o, ol)) >= 5
  from public.project_access a
  where a.project_id = p_project_id and a.user_id = (select auth.uid()) and private.has_project_grant(p_project_id);
$function$;

-- The review page's link settings: a member sees the active link while it is open by date; a client their own grant's
-- link while that grant is live.
create or replace function public.review_link_settings(p_project_id uuid)
returns table (client_message text, client_message_from text, clients_can_comment boolean, expires_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select l.client_message, l.client_message_from, l.clients_can_comment, l.expires_at
  from public.share_links l
  where l.project_id = p_project_id
    and l.revoked_at is null
    and ((private.is_project_member(p_project_id) and (l.expires_at is null or l.expires_at > now()))
         or exists (select 1 from public.project_access a
                    where a.project_id = p_project_id and a.user_id = (select auth.uid()) and a.share_link_id = l.id
                      and private.grant_is_live(a, l)));
$$;

-- The review page's redirect: the caller's own grant whose link isn't revoked but whose grant isn't live (today: the
-- link has closed).
create or replace function public.my_link_state(p_project_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select l.token
  from public.project_access a
  join public.share_links l on l.id = a.share_link_id
  where a.project_id = p_project_id
    and a.user_id = (select auth.uid())
    and l.revoked_at is null
    and not private.grant_is_live(a, l)
  limit 1;
$$;
