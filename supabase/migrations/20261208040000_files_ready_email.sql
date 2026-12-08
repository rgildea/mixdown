-- "Files are ready" email to clients who asked for emails, on release (#456, ADR 0014 point 12, approved mockups
-- docs/specs/456-files-ready-email).
--
-- * One opt-in covers new versions and delivered files: the grant's notify_email (#262) is used as it is.
-- * Outbox: kind files_released, one row per opted-in grant on a live link, naming the delivery. Added by an after
--   insert trigger on deliveries (so in release_delivery's transaction) and by mark_delivery_paid when it marks paid.
-- * Claim holds a files row 10 minutes, drops rows whose delivery is no longer active (withdrawn or replaced), and sends
--   one email per address and project describing the active delivery as it is at send time: ready, or ready once paid.
--   It drops a group whose address already got an email about that delivery in that state, and says "Updated" only if
--   an earlier delivery's files email went to that address. email_sends records the delivery and the state.
-- * Version and files emails share the 10-minute gap per address and project, and the client sub-budget.
-- * A delivery render (versions.delivers_for_version_id) is not a new version to a client: claim drops a client's
--   version row for one, and a render doesn't count as a newer upload when claim drops replaced versions' rows.

-- ---------------------------------------------------------------------------------------------------------------------
-- Outbox and send log.
alter table private.email_outbox
  add column delivery_id uuid references public.deliveries (id) on delete cascade;
alter table private.email_outbox drop constraint email_outbox_kind_check;
alter table private.email_outbox add constraint email_outbox_kind_check
  check (kind in ('client_commented', 'review_submitted', 'project_approved', 'version_uploaded', 'files_released'));
alter table private.email_outbox drop constraint email_outbox_subject_check;
alter table private.email_outbox add constraint email_outbox_subject_check check (
  case kind
    when 'client_commented' then track_id is not null and project_id is null and submission_id is null and version_id is null
                                 and delivery_id is null
    when 'version_uploaded' then track_id is null and project_id is not null and submission_id is null and version_id is not null
                                 and delivery_id is null
    when 'files_released' then track_id is null and project_id is not null and submission_id is null and version_id is null
                               and delivery_id is not null and recipient_access_user_id is not null
    else track_id is null and project_id is not null and submission_id is not null and version_id is null
         and delivery_id is null end);
alter table private.email_outbox drop constraint email_outbox_recipient_check;
alter table private.email_outbox add constraint email_outbox_recipient_check check (
  num_nonnulls(recipient_user_id, recipient_email, recipient_access_user_id) = 1
  and (recipient_access_user_id is null or kind in ('version_uploaded', 'files_released')));
create index email_outbox_delivery_idx on private.email_outbox (delivery_id) where delivery_id is not null;
comment on table private.email_outbox is
  'Pending notification emails: one row per comment, review, new version or release and recipient (ADR 0014).';
comment on column private.email_outbox.delivery_id is
  'A files_released row''s delivery (#456): the release, or the delivery marked paid. Claim drops the row once it is no longer active.';

-- No foreign key, like track_id and project_id: deleting a project must not reset the caps or the dedupe.
alter table private.email_sends
  add column delivery_id uuid,
  add column paid boolean,
  add constraint email_sends_files_check check ((kind = 'files_released') = (delivery_id is not null)
                                                and (delivery_id is null) = (paid is null));
comment on column private.email_sends.delivery_id is
  'A files email''s delivery (#456): with paid, what the email said, so the same address isn''t told the same thing twice.';
comment on column private.email_sends.paid is
  'A files email''s state (#456): true for ready to download (free or marked paid), false for ready once paid.';

-- ---------------------------------------------------------------------------------------------------------------------
-- Enqueue: one files_released row per client grant with an address on a live link. None for members.
create function private.enqueue_files_email(p_delivery_id uuid, p_project_id uuid)
returns void language sql security definer set search_path = ''
as $$
  insert into private.email_outbox (kind, recipient_access_user_id, project_id, delivery_id)
  select 'files_released', a.user_id, p_project_id, p_delivery_id
  from public.project_access a
  join public.share_links l on l.id = a.share_link_id and l.project_id = a.project_id
  where a.project_id = p_project_id and a.notify_email is not null
    and l.revoked_at is null and (l.expires_at is null or l.expires_at > now());
$$;
revoke all on function private.enqueue_files_email(uuid, uuid) from public, anon, authenticated;
comment on function private.enqueue_files_email(uuid, uuid) is
  'One files_released outbox row per client grant with an address on a live link, for that delivery; none for members. Called by the deliveries insert trigger and by mark_delivery_paid when it marks paid. ADR 0014 point 12, #456. See docs/database.md.';

create function private.enqueue_files_released()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  perform private.enqueue_files_email(new.id, new.project_id);
  return null;
end;
$$;
revoke all on function private.enqueue_files_released() from public, anon, authenticated;
comment on function private.enqueue_files_released() is
  'Trigger (deliveries after insert): a release emails the clients who asked for emails (enqueue_files_email), in release_delivery''s transaction. ADR 0014 point 12, #456. See docs/database.md.';
create trigger deliveries_enqueue_email after insert on public.deliveries
  for each row execute function private.enqueue_files_released();
comment on trigger deliveries_enqueue_email on public.deliveries is
  'A release adds a files_released outbox row per opted-in client grant on a live link. #456.';

-- ---------------------------------------------------------------------------------------------------------------------
-- Marking paid emails again. Otherwise as 20261207010000_mark_delivery_paid.
create or replace function public.mark_delivery_paid(p_delivery_id uuid, p_paid boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := (select auth.uid());
  d  record;
begin
  select x.id, x.project_id, x.payment, x.paid_at, x.withdrawn_at, x.replaced_by into d
  from public.deliveries x where x.id = p_delivery_id;
  if me is null or d.id is null or not private.is_project_member(d.project_id) then
    raise exception 'Delivery not found or not allowed' using errcode = '42501';
  end if;
  if p_paid is null then
    raise exception 'Paid or not?' using errcode = '22023';
  end if;
  -- The same lock as release_delivery and set_client_access: no release or access change in between.
  perform 1 from public.projects where id = d.project_id for update;
  select x.payment, x.paid_at, x.withdrawn_at, x.replaced_by into d.payment, d.paid_at, d.withdrawn_at, d.replaced_by
  from public.deliveries x where x.id = p_delivery_id;
  if d.withdrawn_at is not null or d.replaced_by is not null then
    raise exception 'This delivery was withdrawn or replaced' using errcode = 'MX410';
  end if;
  if d.payment <> 'required' then
    raise exception 'This delivery is a free download' using errcode = '22023';
  end if;
  if (d.paid_at is not null) = p_paid then
    return;  -- already so: nothing to change or log (a double click)
  end if;
  -- Paid let the studio turn on downloads before release; unpaid again would pair Require payment with them, which
  -- set_client_access and release_delivery refuse.
  if not p_paid and (select p.client_access from public.projects p where p.id = d.project_id) = 'open' then
    raise exception 'Turn off downloads before release first' using errcode = 'MX402';
  end if;
  update public.deliveries
  set paid_at = case when p_paid then now() end, paid_marked_by = case when p_paid then me end
  where id = p_delivery_id;
  insert into public.delivery_payments (delivery_id, project_id, paid, marked_by) values (p_delivery_id, d.project_id, p_paid, me);
  -- Marking it paid emails the clients who asked again, "ready to download" (#456); unmarking emails nobody.
  if p_paid then
    perform private.enqueue_files_email(p_delivery_id, d.project_id);
  end if;
end;
$$;

comment on function public.mark_delivery_paid(uuid, boolean) is
  'API: a member marks the active Require payment delivery paid (unlocking the client''s downloads, and emailing the clients who asked, #456) or unpaid (locking them again), and logs it in delivery_payments. Refuses a withdrawn or replaced delivery (MX410), a free one (22023), and unpaid while clients can download before release (open, MX402); marking it as it already is changes nothing. #94, ADR 0025. See docs/database.md.';

-- ---------------------------------------------------------------------------------------------------------------------
-- What a files email lists: the delivery's items in order (tracks with the delivered file name, then extra files),
-- the count and total size, and its state.
create function private.email_files_payload(p_delivery_id uuid, p_paid boolean, p_updated boolean)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'delivery_id', p_delivery_id,
    'paid', p_paid,
    'updated', p_updated,
    'total_bytes', coalesce(sum(i.size_bytes), 0),
    'items', coalesce(jsonb_agg(jsonb_build_object(
        'kind', i.kind, 'position', i.position, 'track_title', i.track_title, 'file_name', i.file_name)
      order by i.position), '[]'::jsonb))
  from public.delivery_items i
  where i.delivery_id = p_delivery_id;
$$;
revoke all on function private.email_files_payload(uuid, boolean, boolean) from public, anon, authenticated;
comment on function private.email_files_payload(uuid, boolean, boolean) is
  'The delivery a files email is about (#456): items in release order (track title and delivered file name, then extra files by name), total size, ready or ready once paid, and whether it is an update. ADR 0014 point 12.';

-- ---------------------------------------------------------------------------------------------------------------------
-- Claim: files rows, the render rules, the shared gap and sub-budget. Same signature, so the grants stay.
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
  -- Version rows: drop those of a project archived since, and those whose version a newer upload of the same track
  -- replaced (that upload has its own row, unless the recipient uploaded it). Making an older version current (#90)
  -- isn't a replacement: the row stays.
  update private.email_outbox o set sent_at = now(), last_error = 'project archived'
  where o.sent_at is null and o.kind = 'version_uploaded'
    and exists (select 1 from public.projects p where p.id = o.project_id and p.archived_at is not null);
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
        and l.revoked_at is null and (l.expires_at is null or l.expires_at > now()));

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
        and l.revoked_at is null and (l.expires_at is null or l.expires_at > now());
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

comment on function public.email_claim_batch(text, integer) is
  'Email worker: hands out due emails as JSON groups under the windows, gaps and caps (20 per recipient, 50 in total a day, at most 20 of them to clients), with a 5-minute lease. Version emails per recipient and project after 10 quiet minutes or an hour; to clients at the address on their grant, read at send time, one per address and project (the send log keeps only its hash); a delivery render is no new version to a client and replaces nothing. Files emails (#456) per address and project 10 minutes after a release or a mark paid, describing the active delivery as it is then, once per delivery and state, "updated" after an earlier delivery''s email; version and files emails share the gap. Every group carries its project_id (a comment group''s from its track, #417). Nothing without the worker key. ADR 0014, #116, #171, #286, #262, #456. See docs/database.md.';
