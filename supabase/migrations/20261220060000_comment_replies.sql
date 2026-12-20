-- Comment replies (#266, ADR 0013 "Replies", accepted 2026-12-20).
--
-- * parent_id: null for a top-level comment; set for a reply, pointing at the top-level comment it answers. A
--   composite FK keeps a reply on its parent's track and version with no lookup. One level: comments_reply_to_top_level
--   refuses a reply to a reply, or to a deleted parent (23514).
-- * A reply has no time (at_ms and end_ms null; it sits under its parent's pin) and never resolves: only the top-level
--   comment does, for the whole thread.
-- * Deleting a top-level comment that has replies keeps its row as a placeholder ("Comment deleted"): deleted_at set,
--   body and author_user_id cleared (the words are gone from the API, and it no longer counts as the author's comment
--   anywhere), its pending emails dropped. Everything else is still a hard delete; the last reply under a placeholder
--   takes the placeholder with it.
-- * A reply is deleted by its author only (Q1); a studio member still deletes top-level comments.
-- * resolve_version_comments: Resolve all for a studio member, on one version's open top-level comments (Q2).
-- * Open counts in the review email count threads, not replies or placeholders; the comment email says what a reply
--   answers (reply_to).

alter table public.comments
  add column parent_id uuid,
  add column deleted_at timestamptz,
  alter column body drop not null;

-- The composite FK needs a unique key on the three columns it references.
alter table public.comments add constraint comments_track_id_version_id_id_key unique (track_id, version_id, id);
alter table public.comments add constraint comments_parent_fkey
  foreign key (track_id, version_id, parent_id) references public.comments (track_id, version_id, id) on delete cascade;
create index comments_parent_idx on public.comments (parent_id);

alter table public.comments add constraint comments_reply_shape
  check (parent_id is null or (at_ms is null and end_ms is null and resolved_at is null));
-- comments_body_check still holds every body (a null body passes a CHECK); this says when it may be null.
alter table public.comments add constraint comments_deleted_shape
  check ((deleted_at is null) = (body is not null) and (deleted_at is null or parent_id is null));

grant insert (parent_id) on public.comments to authenticated;

comment on column public.comments.parent_id is
  'The top-level comment this reply answers; null for a top-level comment. One level deep, same track and version. Fixed once posted. ADR 0013 replies, #266.';
comment on column public.comments.deleted_at is
  'Set when a top-level comment with replies is deleted: the row stays as "Comment deleted" with body and author_user_id cleared. Written only by delete_comment. ADR 0013 replies, #266.';

-- ---------------------------------------------------------------------------------------------------------------------
create function private.check_comment_reply()
returns trigger language plpgsql security invoker set search_path = ''
as $$
declare
  p record;
begin
  if new.parent_id is null then
    return new;
  end if;
  -- Read through the caller's own RLS: a caller who can't see the track finds nothing here and the insert policy
  -- refuses them (42501), so nobody learns whether a comment exists.
  select c.parent_id, c.deleted_at into p from public.comments c where c.id = new.parent_id;
  if found and (p.parent_id is not null or p.deleted_at is not null) then
    raise exception 'A reply answers a top-level comment that is not deleted' using errcode = 'check_violation',
      hint = 'parent_id must name a top-level comment (its own parent_id null) that is not deleted';
  end if;
  return new;
end;
$$;
comment on function private.check_comment_reply() is
  'Refuses (23514) a reply whose parent is itself a reply or was deleted (one level, ADR 0013 replies, #266). Security invoker, so a caller who can''t see the track gets the insert policy''s 42501. See docs/database.md.';

create trigger comments_reply_to_top_level
  before insert on public.comments
  for each row execute function private.check_comment_reply();
comment on trigger comments_reply_to_top_level on public.comments is
  'One level of replies: no reply to a reply or to a deleted comment (23514). ADR 0013 replies, #266.';

-- ---------------------------------------------------------------------------------------------------------------------
create or replace function public.delete_comment(comment_id uuid)
returns public.comments
language plpgsql security definer set search_path = ''
as $$
declare
  c public.comments%rowtype;
  parent uuid;
begin
  -- Parent before reply, in every path: a reply's delete waits for its parent's lock, so its "last reply under a
  -- deleted parent" check runs after any concurrent delete of the parent or a sibling reply has committed, and two
  -- deletes can't deadlock.
  select c0.parent_id into parent from public.comments c0 where c0.id = comment_id;
  if parent is not null then
    perform 1 from public.comments p where p.id = parent for update;
  end if;
  select * into c from public.comments where id = comment_id for update;
  if not found then
    raise exception 'Comment not found or not allowed' using errcode = '42501';
  end if;

  if c.parent_id is not null then
    -- A reply: its author only, while they may comment (Q1).
    if not coalesce(c.author_user_id = (select auth.uid()) and private.can_comment_on_track(c.track_id), false) then
      raise exception 'Comment not found or not allowed' using errcode = '42501';
    end if;
    delete from public.comments where id = comment_id;
    -- The last reply under a deleted parent takes the placeholder with it.
    delete from public.comments p
    where p.id = c.parent_id and p.deleted_at is not null
      and not exists (select 1 from public.comments r where r.parent_id = p.id);
    return c;
  end if;

  if not private.may_moderate_comment(c.track_id, c.author_user_id) then
    raise exception 'Comment not found or not allowed' using errcode = '42501';
  end if;
  if exists (select 1 from public.comments r where r.parent_id = c.id) then
    -- Keep the thread: the row stays as "Comment deleted", without its words or its author.
    delete from private.email_outbox where email_outbox.comment_id = c.id;
    update public.comments set deleted_at = coalesce(deleted_at, now()), body = null, author_user_id = null
    where id = comment_id returning * into c;
    return c;
  end if;
  delete from public.comments where id = comment_id;
  return c;
end;
$$;
comment on function public.delete_comment(uuid) is
  'API: deletes a comment. A reply: its author only, while they may comment (#266 Q1); the last reply under a deleted parent removes the parent too. A top-level comment: its author (while they may comment, #230) or a studio member; with replies it stays as a placeholder (deleted_at set, body and author cleared, pending emails dropped), otherwise a hard delete. ADR 0013, #122, #266. See docs/database.md.';

create or replace function public.resolve_comment(comment_id uuid)
returns public.comments
language plpgsql security definer set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  c public.comments%rowtype;
  name text;
begin
  select * into c from public.comments where id = comment_id for update;
  -- Only a top-level comment resolves (#266); a reply gets the same 42501, so nothing new can be probed.
  if not found or c.parent_id is not null or not private.may_moderate_comment(c.track_id, c.author_user_id) then
    raise exception 'Comment not found or not allowed' using errcode = '42501';
  end if;
  -- Already resolved: keep who resolved it first.
  if c.resolved_at is not null then
    return c;
  end if;
  -- A studio member resolves under their profile name (as they comment, ADR 0011); the author under the name on
  -- the comment. A member without a profile yet shows as "Studio".
  if private.is_track_member(c.track_id) then
    select p.display_name into name from public.profiles p where p.user_id = uid;
    name := coalesce(name, case when c.author_user_id = uid then c.author_name end, 'Studio');
  else
    name := c.author_name;
  end if;
  update public.comments set resolved_at = now(), resolved_by = uid, resolved_by_name = name
  where id = comment_id returning * into c;
  return c;
end;
$$;
comment on function public.resolve_comment(uuid) is
  'API: the author (while they may comment, #230) or a studio member resolves a top-level comment (never a reply, #266); keeps the first resolver. ADR 0013, #115. See docs/database.md.';

create or replace function public.reopen_comment(comment_id uuid)
returns public.comments
language plpgsql security definer set search_path = ''
as $$
declare
  c public.comments%rowtype;
begin
  select * into c from public.comments where id = comment_id for update;
  if not found or c.parent_id is not null or not private.may_moderate_comment(c.track_id, c.author_user_id) then
    raise exception 'Comment not found or not allowed' using errcode = '42501';
  end if;
  update public.comments set resolved_at = null, resolved_by = null, resolved_by_name = null
  where id = comment_id returning * into c;
  return c;
end;
$$;
comment on function public.reopen_comment(uuid) is
  'API: the author (while they may comment, #230) or a studio member reopens a top-level comment (never a reply, #266). ADR 0013, #115. See docs/database.md.';

create function public.resolve_version_comments(p_version_id uuid)
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  tid uuid;
  name text;
  n integer;
begin
  select v.track_id into tid from public.versions v where v.id = p_version_id;
  if not found or not private.is_track_member(tid) then
    raise exception 'Version not found or not allowed' using errcode = '42501';
  end if;
  select p.display_name into name from public.profiles p where p.user_id = uid;
  with done as (
    update public.comments set resolved_at = now(), resolved_by = uid, resolved_by_name = coalesce(name, 'Studio')
    where version_id = p_version_id and parent_id is null and deleted_at is null and resolved_at is null
    returning 1
  )
  select count(*) into n from done;
  return n;
end;
$$;
revoke all on function public.resolve_version_comments(uuid) from public, anon;
grant execute on function public.resolve_version_comments(uuid) to authenticated;
comment on function public.resolve_version_comments(uuid) is
  'API: Resolve all. A studio member resolves every open, not deleted top-level comment on one version, under their profile name (else "Studio"); returns how many. Anyone else gets 42501. ADR 0013 replies Q2, #266. See docs/database.md.';

-- ---------------------------------------------------------------------------------------------------------------------
-- The review email's open count: open threads, not replies or deleted placeholders. Otherwise unchanged from
-- 20261203050000_rename_tracks_versions.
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
    -- For "all approved": every track, its current version and its counting approval.
    'tracks', case when p_all then coalesce((
      select jsonb_agg(jsonb_build_object('n', t.n, 'title', t.title, 'version_number', v.version_number,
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
  'The review an email is about, as JSON for the sender: verdicts with each track''s open comment count (open threads: no replies or deleted placeholders, #266; #292) and, for project_approved, every track''s approver. Used by email_claim_batch. #171. See docs/database.md.';

-- ---------------------------------------------------------------------------------------------------------------------
-- Comment emails say what a reply answers: each comment in a group's JSON gains reply_to (the parent's author_name,
-- at_ms and end_ms; null for a top-level comment). Otherwise unchanged from 20261211030000_range_comments.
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
      'files', case when g.kind = 'files_released' then private.email_files_payload(v_delivery, v_paid, v_updated) end
    ));
  end loop;
  return v_result;
end;
$function$;

comment on function public.email_claim_batch(text, integer) is
  'Email worker: hands out due emails as JSON groups under the windows, gaps and caps (20 per recipient, 50 in total a day, at most 20 of them to clients), with a 5-minute lease. Version emails per recipient and project after 10 quiet minutes or an hour; to clients at the address on their grant, read at send time, one per address and project (the send log keeps only its hash); a delivery render is no new version to a client and replaces nothing. Files emails (#456) per address and project 10 minutes after a release or a mark paid, describing the active delivery as it is then, once per delivery and state, "updated" after an earlier delivery''s email; version and files emails share the gap, and both are dropped once the project is archived. Every group carries its project_id (a comment group''s from its track, #417); each comment carries its range end, end_ms (#139), and what a reply answers, reply_to (#266). Nothing without the worker key. ADR 0014, #116, #171, #286, #262, #456, #593, #139, #266. See docs/database.md.';
