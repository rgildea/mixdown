-- A withdrawn approval emails the studio (#349, ADR 0014 point 14): one approval_withdrawn row per member (not the member
-- who withdrew it), sent as one email per member and project 10 minutes after the first, and dropped if the same client
-- approves that version again first. The withdraw trigger moves to commit and takes enqueue_review_email's per-project
-- lock, so a withdrawal beside the review that approves the last track can't leave a stale project_approval_mail entry.

alter table private.email_outbox
  add column withdraw_action_id uuid references public.review_actions (id) on delete cascade,
  add column ended_all_approved boolean not null default false;
alter table private.email_outbox drop constraint email_outbox_kind_check;
alter table private.email_outbox add constraint email_outbox_kind_check
  check (kind in ('client_commented', 'review_submitted', 'project_approved', 'version_uploaded', 'files_released',
                  'payment_claimed', 'approval_withdrawn'));
alter table private.email_outbox drop constraint email_outbox_subject_check;
alter table private.email_outbox add constraint email_outbox_subject_check check (
  case kind
    when 'client_commented' then track_id is not null and project_id is null and submission_id is null and version_id is null
                                 and delivery_id is null
    when 'version_uploaded' then track_id is null and project_id is not null and submission_id is null and version_id is not null
                                 and delivery_id is null
    when 'files_released' then track_id is null and project_id is not null and submission_id is null and version_id is null
                               and delivery_id is not null and recipient_access_user_id is not null
    when 'payment_claimed' then track_id is null and project_id is not null and submission_id is null and version_id is null
                                and delivery_id is not null and recipient_user_id is not null
    when 'approval_withdrawn' then track_id is null and project_id is not null and submission_id is null and version_id is null
                                   and delivery_id is null and recipient_user_id is not null
    else track_id is null and project_id is not null and submission_id is not null and version_id is null
         and delivery_id is null end);
alter table private.email_outbox add constraint email_outbox_withdrawal_check check (
  (kind = 'approval_withdrawn') = (withdraw_action_id is not null) and (kind = 'approval_withdrawn' or not ended_all_approved));
create index email_outbox_withdraw_action_idx on private.email_outbox (withdraw_action_id) where withdraw_action_id is not null;
comment on table private.email_outbox is
  'Pending notification emails: one row per comment, review, new version, release, payment claim or withdrawn approval and recipient (ADR 0014).';
comment on column private.email_outbox.withdraw_action_id is
  'An approval_withdrawn row''s withdrawal (#349): the withdraw row in review_actions.';
comment on column private.email_outbox.ended_all_approved is
  'An approval_withdrawn row (#349): this withdrawal, or one still unsent before it, ended a state "All tracks approved" was emailed for, and that email hasn''t gone again since.';

-- ---------------------------------------------------------------------------------------------------------------------
-- At commit, under the lock enqueue_review_email takes: whichever of the two commits second sees the other.
drop trigger review_actions_forget_approval on public.review_actions;
drop function private.forget_project_approval();

create function private.enqueue_withdrawal_email()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  pid   uuid := (select t.project_id from public.tracks t where t.id = new.track_id);
  ended boolean := false;
begin
  if pid is null then
    return null;  -- the track was deleted in the same transaction
  end if;
  perform pg_advisory_xact_lock(hashtext('mixdown.review_email:' || pid::text));
  if private.project_approved_versions(pid) is null then
    -- The entry goes either way; the withdrawal ended that state only if no newer mix or track already had.
    with gone as (delete from private.project_approval_mail m where m.project_id = pid returning m.versions)
    select exists (
      select 1 from gone
      where gone.versions = (select array_agg(t.current_version_id order by t.id) from public.tracks t
                             where t.project_id = pid and t.current_version_id is not null)) into ended;
    ended := ended or exists (select 1 from private.email_outbox o
                              where o.kind = 'approval_withdrawn' and o.project_id = pid and o.sent_at is null
                                and o.ended_all_approved);
  end if;
  insert into private.email_outbox (kind, recipient_user_id, project_id, withdraw_action_id, ended_all_approved)
  select 'approval_withdrawn', m.user_id, pid, new.id, ended
  from public.projects p
  join public.workspace_members m on m.workspace_id = p.workspace_id
  where p.id = pid and m.user_id is distinct from new.recorded_by;
  return null;
end;
$$;
revoke all on function private.enqueue_withdrawal_email() from public, anon, authenticated;
comment on function private.enqueue_withdrawal_email() is
  'Trigger review_actions_enqueue_withdrawal, at commit: under enqueue_review_email''s per-project lock, a withdrawal that leaves the project not fully approved deletes its project_approval_mail row (so "all approved" can be sent again), then one approval_withdrawn outbox row per member except the one who withdrew it. ADR 0014 point 14, ADR 0020, #171, #349. See docs/database.md.';

create constraint trigger review_actions_enqueue_withdrawal
  after insert on public.review_actions
  deferrable initially deferred
  for each row when (new.action = 'withdraw')
  execute function private.enqueue_withdrawal_email();
comment on trigger review_actions_enqueue_withdrawal on public.review_actions is
  'At commit, a withdrawn approval emails the studio''s other members and forgets a sent "all approved" (enqueue_withdrawal_email). ADR 0014 point 14, #349. See docs/database.md.';

-- ---------------------------------------------------------------------------------------------------------------------
-- enqueue_review_email: as before, plus sending "all approved" again clears ended_all_approved on unsent withdrawals.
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
    insert into private.email_outbox (kind, recipient_user_id, project_id, submission_id)
    select 'project_approved', m.user_id, new.project_id, new.id
    from public.workspace_members m where m.workspace_id = ws;
  else
    insert into private.email_outbox (kind, recipient_user_id, project_id, submission_id)
    select 'review_submitted', m.user_id, new.project_id, new.id
    from public.workspace_members m
    where m.workspace_id = ws and m.user_id is distinct from new.recorded_by;
  end if;
  return null;
end;
$$;
comment on function private.enqueue_review_email() is
  'Trigger function for review_submissions_enqueue_email (deferred to commit): one project_approved row per member when this review completed approval (and no unsent withdrawal says it ended that state any more), else one review_submitted row per member except the recorder. ADR 0014, ADR 0020, #171, #349. See docs/database.md.';

-- ---------------------------------------------------------------------------------------------------------------------
-- What a withdrawal email says: one line per client and version (the last withdrawal), in track order, and whether the
-- project stopped being fully approved and still isn't.
create function private.email_withdrawal_payload(p_ids uuid[])
returns jsonb language sql stable security definer set search_path = ''
as $$
  with o as (select * from private.email_outbox where id = any(p_ids)),
  t as (
    select s.id, s.title, row_number() over (order by s.position nulls last, s.created_at, s.id) as n
    from public.tracks s where s.project_id = (select project_id from o limit 1)
  ),
  w as (
    select distinct on (a.version_id, a.recorded_by is null, case when a.recorded_by is null then a.actor_id::text else a.display_name end)
           t.n, t.title, v.version_number, a.display_name as client, private.recorder_label(x.recorded_by, true) as withdrawn_by,
           x.created_at
    from o
    join public.review_actions x on x.id = o.withdraw_action_id
    join public.review_actions a on a.id = x.withdraws_action_id
    join public.versions v on v.id = a.version_id
    join t on t.id = a.track_id
    order by a.version_id, a.recorded_by is null, case when a.recorded_by is null then a.actor_id::text else a.display_name end,
             x.created_at desc
  )
  select jsonb_build_object(
    'no_longer_approved', (select bool_or(o.ended_all_approved) from o)
                          and private.project_approved_versions((select project_id from o limit 1)) is null,
    'items', (select jsonb_agg(jsonb_build_object('n', w.n, 'title', w.title, 'version_number', w.version_number,
                                                  'client', w.client, 'withdrawn_by', w.withdrawn_by)
                               order by w.n, w.version_number, w.created_at) from w));
$$;
revoke all on function private.email_withdrawal_payload(uuid[]) from public, anon, authenticated;
comment on function private.email_withdrawal_payload(uuid[]) is
  'Helper: the withdrawals an email is about (track, version, client, and the member who withdrew it if one did), one line per client and version, and whether the project is no longer fully approved after an "all approved" email. ADR 0014 point 14, #349. See docs/database.md.';

-- ---------------------------------------------------------------------------------------------------------------------
-- email_claim_batch: as before, plus approval_withdrawn (drop, window, gap, payload).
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
  -- Comment and withdrawal (#349) groups wait for their window to close; version groups for 10 quiet minutes or an hour; files groups until
  -- their oldest row is 10 minutes old (#456); review groups (one row each) and payment claims (#728) go at once.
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
  'Email worker: hands out due emails as JSON groups under the windows, gaps and caps (20 per recipient, 50 in total a day, at most 20 of them to clients), with a 5-minute lease. Version emails per recipient and project after 10 quiet minutes or an hour; to clients at the address on their grant, read at send time, one per address and project (the send log keeps only its hash); a delivery render is no new version to a client and replaces nothing. Files emails (#456) per address and project 10 minutes after a release or a mark paid, describing the active delivery as it is then, once per delivery and state, "updated" after an earlier delivery''s email; version and files emails share the gap, and both are dropped once the project is archived. Withdrawn approvals (#349) per member and project, 10 minutes after the first, dropped once the same client approves that version again. A client''s "I''ve paid" (#728) goes to each member at once, and is dropped once the claim is answered. Every group carries its project_id (a comment group''s from its track, #417); each comment carries its range end, end_ms (#139), and what a reply answers, reply_to (#266). Nothing without the worker key. ADR 0014, #116, #171, #286, #262, #456, #593, #139, #266, #349. See docs/database.md.';
