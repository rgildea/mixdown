-- A review's email stands in for that reviewer's waiting comment emails (#931, ADR 0014 point 15): enqueue_review_email
-- marks the comment rows it covers, email_claim_batch holds them until the review's email was sent (dropped) or gave up
-- (let go), and "All tracks approved" counts each track's open comments, as the review email does.

alter table private.email_outbox
  add column covered_by uuid references private.email_outbox (id) on delete set null,
  add constraint email_outbox_covered_check check (covered_by is null or kind = 'client_commented');
create index email_outbox_covered_by_idx on private.email_outbox (covered_by) where covered_by is not null;
comment on column private.email_outbox.covered_by is
  'A client_commented row (#931): the same recipient''s review row whose email counts this comment. Not sent while set; email_claim_batch drops the row once that email was sent and clears this once it gave up.';

-- ---------------------------------------------------------------------------------------------------------------------
-- enqueue_review_email: as before, plus covering the reviewer's waiting comment emails.
create or replace function private.enqueue_review_email()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  ws uuid;
  v  uuid[];
  completed boolean := false;
begin
  ws := (select p.workspace_id from public.projects p where p.id = new.project_id);
  if ws is null then
    return null;
  end if;
  perform pg_advisory_xact_lock(hashtext('mixdown.review_email:' || new.project_id::text));
  if exists (select 1 from public.review_actions a where a.submission_id = new.id and a.action = 'approve') then
    v := private.project_approved_versions(new.project_id);
  end if;
  if v is not null then
    -- Atomic: of two reviews committing at once, only one sees the versions change.
    with up as (
      insert into private.project_approval_mail as m (project_id, versions) values (new.project_id, v)
      on conflict (project_id) do update set versions = excluded.versions, sent_at = now()
        where m.versions is distinct from excluded.versions
      returning 1
    )
    select exists (select 1 from up) into completed;
  end if;
  if completed then
    -- Whatever ends this state from here on, it isn't a withdrawal from before it.
    update private.email_outbox set ended_all_approved = false
    where kind = 'approval_withdrawn' and project_id = new.project_id and sent_at is null and ended_all_approved;
  end if;
  -- "All approved" goes to every member; a review's email, to all but the member who recorded it.
  with mail as (
    insert into private.email_outbox (kind, recipient_user_id, project_id, submission_id)
    select case when completed then 'project_approved' else 'review_submitted' end, m.user_id, new.project_id, new.id
    from public.workspace_members m
    where m.workspace_id = ws and (completed or m.user_id is distinct from new.recorded_by)
    returning id, recipient_user_id
  )
  -- That email counts the open comments on each version the review gives a verdict on, so it stands in for the waiting
  -- emails about its author's own ones (#931). email_claim_batch holds them until it was sent or gave up. A recorded
  -- review covers nothing: its author is a member, whose comments email nobody.
  update private.email_outbox o set covered_by = mail.id
  from mail, public.comments c
  where o.kind = 'client_commented' and o.sent_at is null and o.covered_by is null
    and o.recipient_user_id = mail.recipient_user_id
    and c.id = o.comment_id and c.author_user_id = new.actor_id
    -- As email_review_payload counts them (a deleted comment has no author and no row left).
    and c.resolved_at is null and c.parent_id is null
    and exists (select 1 from public.review_actions a
                where a.submission_id = new.id and a.track_id = c.track_id and a.version_id = c.version_id);
  return null;
end;
$$;
comment on function private.enqueue_review_email() is
  'Trigger function for review_submissions_enqueue_email (deferred to commit): one project_approved row per member when this review completed approval (and no unsent withdrawal says it ended that state any more), else one review_submitted row per member except the recorder. A client''s own review also covers (covered_by) their unsent comment rows that its email counts: open, top-level, on a version it gives a verdict on (#931). ADR 0014, ADR 0020, #171, #349, #931. See docs/database.md.';

-- ---------------------------------------------------------------------------------------------------------------------
-- email_review_payload: as before, plus track_id and open_comments on the "all approved" tracks.
CREATE OR REPLACE FUNCTION private.email_review_payload(p_submission_id uuid, p_all boolean)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with r as (select * from public.review_submissions where id = p_submission_id),
  t as (
    select s.*, row_number() over (order by s.position nulls last, s.created_at, s.id) as n
    from public.tracks s where s.project_id = (select project_id from r)
  )
  select jsonb_build_object(
    'display_name', r.display_name,
    'note', r.note,
    'created_at', r.created_at,
    'recorder', private.recorder_label(r.recorded_by, true),
    'arrived_via', r.arrived_via,
    'track_count', (select count(*) from t where t.current_version_id is not null),  -- tracks with a mix
    -- This review's verdicts.
    'verdicts', coalesce((
      select jsonb_agg(jsonb_build_object('n', t.n, 'track_id', t.id, 'title', t.title, 'version_number', v.version_number,
                                          'verdict', a.action,
                                          'open_comments', (select count(*) from public.comments c
                                                            where c.track_id = a.track_id and c.version_id = a.version_id
                                                              and c.resolved_at is null and c.parent_id is null
                                                              and c.deleted_at is null)) order by t.n)
      from public.review_actions a
      join t on t.id = a.track_id
      join public.versions v on v.id = a.version_id
      where a.submission_id = r.id), '[]'::jsonb),
    -- For "all approved": every track, its current version, that version's open comments and its counting approval.
    'tracks', case when p_all then coalesce((
      select jsonb_agg(jsonb_build_object('n', t.n, 'track_id', t.id, 'title', t.title, 'version_number', v.version_number,
                                          'open_comments', (select count(*) from public.comments c
                                                            where c.track_id = t.id and c.version_id = v.id
                                                              and c.resolved_at is null and c.parent_id is null
                                                              and c.deleted_at is null),
                                          'approved_by', f.display_name,
                                          'recorder', private.recorder_label(f.recorded_by, true)) order by t.n)
      from t
      join public.versions v on v.id = t.current_version_id
      left join lateral (
        select a.display_name, a.recorded_by from public.review_actions a
        where a.track_id = t.id and a.version_id = t.current_version_id and a.action = 'approve'
          and not exists (select 1 from public.review_actions w where w.withdraws_action_id = a.id)
        order by a.created_at, a.id limit 1
      ) f on true), '[]'::jsonb) end
  )
  from r;
$function$;
comment on function private.email_review_payload(uuid, boolean) is
  'The review an email is about, as JSON for the sender: verdicts with each track''s open comment count (open threads: no replies or deleted placeholders, #266; #292) and, for project_approved, every track''s open comment count (#931) and approver. Used by email_claim_batch. #171. See docs/database.md.';

-- ---------------------------------------------------------------------------------------------------------------------
-- email_claim_batch: as before, plus settling and holding covered comment rows.
CREATE OR REPLACE FUNCTION public.email_claim_batch(p_key text, p_limit integer DEFAULT 50)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  c_window   constant interval := interval '10 minutes'; -- comments, withdrawals: batching window; and, with versions and files, the gap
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
  -- "Client says they've paid" rows (#728): drop those that need no answer any more: the active delivery has no claim
  -- (marked paid, cleared, withdrawn, released free). A re-release that kept the claim keeps the row.
  update private.email_outbox o set sent_at = now(), last_error = 'the payment claim was answered'
  where o.sent_at is null and o.kind = 'payment_claimed'
    and not exists (select 1 from public.deliveries d
                    where d.project_id = o.project_id and d.withdrawn_at is null and d.replaced_by is null
                      and d.payment_claimed_at is not null);
  -- Withdrawn approvals (#349): drop those whose client has a live approval on that version again. The same client as
  -- write_review means it: the same person on the link, or for a recorded approval the same name.
  update private.email_outbox o set sent_at = now(), last_error = 'approved again'
  where o.sent_at is null and o.kind = 'approval_withdrawn'
    and exists (
      select 1 from public.review_actions w
      join public.review_actions a on a.id = w.withdraws_action_id
      join public.review_actions again on again.track_id = a.track_id and again.version_id = a.version_id
        and again.action = 'approve'
        and case when a.recorded_by is null then again.recorded_by is null and again.actor_id = a.actor_id
                 else again.recorded_by is not null and again.display_name = a.display_name end
      where w.id = o.withdraw_action_id
        and not exists (select 1 from public.review_actions x where x.withdraws_action_id = again.id));
  -- Comments a review's email covers (#931): dropped once that email was sent, let go once it gave up.
  update private.email_outbox o set sent_at = now(), last_error = 'covered by the review email'
  from private.email_outbox r
  where o.sent_at is null and r.id = o.covered_by and r.sent_at is not null;
  update private.email_outbox o set covered_by = null
  from private.email_outbox r
  where o.sent_at is null and r.id = o.covered_by and r.sent_at is null and r.attempts >= c_attempts
    and (r.claimed_until is null or r.claimed_until < now());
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

  -- Groups ready to go, oldest first. "Sendable": unsent, under the attempt limit, no active lease, past its backoff,
  -- and not a comment waiting for a review's email (#931).
  -- Comment and withdrawal (#349) groups wait for their window to close; version groups for 10 quiet minutes or an hour; files groups until
  -- their oldest row is 10 minutes old (#456); review groups (one row each) and payment claims (#728) go at once.
  for g in
    select o.kind, o.recipient_user_id, o.recipient_email, o.recipient_access_user_id, o.track_id, o.project_id,
           o.submission_id, min(o.created_at) as oldest, count(*) as n_rows
    from private.email_outbox o
    where o.sent_at is null and o.covered_by is null and o.attempts < c_attempts
      and (o.claimed_until is null or o.claimed_until < now())
      and (o.next_attempt_at is null or o.next_attempt_at <= now())
    group by o.kind, o.recipient_user_id, o.recipient_email, o.recipient_access_user_id, o.track_id, o.project_id,
             o.submission_id
    having case o.kind
      when 'client_commented' then min(o.created_at) <= now() - c_window
      when 'approval_withdrawn' then min(o.created_at) <= now() - c_window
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
    -- Withdrawals have their own (#349): a version or files email never holds one back.
    continue when g.kind = 'approval_withdrawn' and exists (
      select 1 from private.email_sends e
      where e.kind = 'approval_withdrawn' and e.project_id = g.project_id and e.sent_at > now() - c_window
        and e.recipient_user_id = g.recipient_user_id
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
        and o.sent_at is null and o.covered_by is null and o.attempts < c_attempts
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
      -- Each comment's current text (an edit shows; a deleted comment took its row, or its pending emails, with it).
      'comments', coalesce((
        select jsonb_agg(jsonb_build_object(
          'version_number', v.version_number, 'at_ms', c.at_ms, 'end_ms', c.end_ms, 'body', c.body,
          'author_name', c.author_name, 'created_at', c.created_at,
          'reply_to', (select jsonb_build_object('author_name', p.author_name, 'at_ms', p.at_ms, 'end_ms', p.end_ms)
                       from public.comments p where p.id = c.parent_id))
          order by c.created_at)
        from private.email_outbox o
        join public.comments c on c.id = o.comment_id
        join public.versions v on v.id = c.version_id
        where o.id = any(v_ids)
      ), '[]'::jsonb),
      'review', case when g.submission_id is not null
        then private.email_review_payload(g.submission_id, g.kind = 'project_approved') end,
      'versions', case when g.kind = 'version_uploaded' then private.email_version_payload(v_ids) end,
      'files', case when g.kind = 'files_released' then private.email_files_payload(v_delivery, v_paid, v_updated) end,
      'withdrawal', case when g.kind = 'approval_withdrawn' then private.email_withdrawal_payload(v_ids) end,
      -- Who says they've paid (#728): the active delivery's claim, read now; the name is null when they never gave one.
      'claim', case when g.kind = 'payment_claimed' then (
        select jsonb_build_object('name', d.payment_claimed_name) from public.deliveries d
        where d.project_id = g.project_id and d.withdrawn_at is null and d.replaced_by is null) end
    ));
  end loop;
  return v_result;
end;
$function$;
comment on function public.email_claim_batch(text, integer) is
  'Email worker: hands out due emails as JSON groups under the windows, gaps and caps (20 per recipient, 50 in total a day, at most 20 of them to clients), with a 5-minute lease. Version emails per recipient and project after 10 quiet minutes or an hour; to clients at the address on their grant, read at send time, one per address and project (the send log keeps only its hash); a delivery render is no new version to a client and replaces nothing. Files emails (#456) per address and project 10 minutes after a release or a mark paid, describing the active delivery as it is then, once per delivery and state, "updated" after an earlier delivery''s email; version and files emails share the gap, and both are dropped once the project is archived. A comment that a review''s email covers (#931) is held until that email was sent (then dropped) or gave up (then let go). Withdrawn approvals (#349) per member and project, 10 minutes after the first, dropped once the same client approves that version again. A client''s "I''ve paid" (#728) goes to each member at once, and is dropped once the claim is answered. Every group carries its project_id (a comment group''s from its track, #417); each comment carries its range end, end_ms (#139), and what a reply answers, reply_to (#266). Nothing without the worker key. ADR 0014, #116, #171, #286, #262, #456, #593, #139, #266, #349, #931. See docs/database.md.';
