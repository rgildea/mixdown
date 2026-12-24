-- A client can say they've paid (#728, ADR 0025 and ADR 0014 point 13). While the active delivery waits for payment, a
-- client with a live grant records one claim on it (claim_delivery_paid). It emails the studio's members once and unlocks
-- nothing: no lock reads it, and Mark as paid stays the only step that opens the downloads. Mark as paid clears it, and so
-- does the studio's "Payment hasn't arrived" (clear_payment_claim). A re-release that requires payment keeps it.

alter table public.deliveries
  add column payment_claimed_at   timestamptz,
  add column payment_claimed_name text,
  add constraint deliveries_claim_unpaid check (payment_claimed_at is null or (payment = 'required' and paid_at is null)),
  add constraint deliveries_claim_name check (payment_claimed_name is null or payment_claimed_at is not null);
comment on column public.deliveries.payment_claimed_at is
  'When a client said they''ve paid (#728, ADR 0025): only on a Require payment delivery not marked paid. Unlocks nothing. Written by claim_delivery_paid, carried over by release_delivery, cleared by mark_delivery_paid and clear_payment_claim.';
comment on column public.deliveries.payment_claimed_name is
  'The display name of the client who said they''ve paid (#728), copied then; null when they never gave one. Members read it; client_delivery never returns it.';
comment on table public.deliveries is
  'A release of a project''s files (#103, ADR 0025): append-only but for paid_at (#94) and the client''s payment claim (#728); at most one active (not withdrawn, not replaced) per project. Written only by release_delivery, withdraw_delivery, mark_delivery_paid, claim_delivery_paid and clear_payment_claim.';

-- ---------------------------------------------------------------------------------------------------------------------
-- Outbox: payment_claimed, one row per member, naming the project and the delivery.
alter table private.email_outbox drop constraint email_outbox_kind_check;
alter table private.email_outbox add constraint email_outbox_kind_check
  check (kind in ('client_commented', 'review_submitted', 'project_approved', 'version_uploaded', 'files_released', 'payment_claimed'));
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
    else track_id is null and project_id is not null and submission_id is not null and version_id is null
         and delivery_id is null end);
comment on table private.email_outbox is
  'Pending notification emails: one row per comment, review, new version, release or payment claim and recipient (ADR 0014).';
comment on column private.email_outbox.delivery_id is
  'A files_released row''s delivery (#456): the release, or the delivery marked paid; claim drops the row once it is no longer active. A payment_claimed row''s delivery (#728): the one the client said they paid for.';

-- ---------------------------------------------------------------------------------------------------------------------
create function public.claim_delivery_paid(p_delivery_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := (select auth.uid());
  d  record;
begin
  select x.id, x.project_id into d from public.deliveries x where x.id = p_delivery_id;
  -- A client only: the studio marks it paid instead.
  if me is null or d.id is null or private.is_project_member(d.project_id) or not private.has_project_grant(d.project_id) then
    raise exception 'Delivery not found or not allowed' using errcode = '42501';
  end if;
  -- The same lock as mark_delivery_paid and release_delivery: two clients at once make one claim and one email.
  perform 1 from public.projects where id = d.project_id for update;
  select x.id, x.project_id, x.payment, x.paid_at, x.payment_claimed_at, x.withdrawn_at, x.replaced_by into d
  from public.deliveries x where x.id = p_delivery_id;
  if d.withdrawn_at is not null or d.replaced_by is not null then
    raise exception 'This delivery was withdrawn or replaced' using errcode = 'MX410';
  end if;
  if d.payment <> 'required' then
    raise exception 'This delivery is a free download' using errcode = '22023';
  end if;
  if d.paid_at is not null or d.payment_claimed_at is not null then
    return;  -- already paid, or already said (a second press, or another client): nothing to change or send
  end if;
  update public.deliveries
  set payment_claimed_at = now(),
      payment_claimed_name = (select left(nullif(btrim(u.raw_user_meta_data ->> 'display_name'), ''), 80) from auth.users u where u.id = me)
  where id = p_delivery_id;
  insert into private.email_outbox (kind, recipient_user_id, project_id, delivery_id)
  select 'payment_claimed', m.user_id, d.project_id, p_delivery_id
  from public.projects p join public.workspace_members m on m.workspace_id = p.workspace_id
  where p.id = d.project_id;
end;
$$;
revoke all on function public.claim_delivery_paid(uuid) from public, anon;
grant execute on function public.claim_delivery_paid(uuid) to authenticated;
comment on function public.claim_delivery_paid(uuid) is
  'API: a client with a live grant says they''ve paid for the active Require payment delivery: stores the time and their display name, and queues one payment_claimed email per studio member. Unlocks nothing. Refuses a member or anyone without a grant (42501), a withdrawn or replaced delivery (MX410) and a free one (22023); changes nothing when already claimed or marked paid. #728, ADR 0025. See docs/database.md.';

create function public.clear_payment_claim(p_delivery_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  d record;
begin
  select x.id, x.project_id into d from public.deliveries x where x.id = p_delivery_id;
  if (select auth.uid()) is null or d.id is null or not private.is_project_member(d.project_id) then
    raise exception 'Delivery not found or not allowed' using errcode = '42501';
  end if;
  perform 1 from public.projects where id = d.project_id for update;
  if exists (select 1 from public.deliveries x
             where x.id = p_delivery_id and (x.withdrawn_at is not null or x.replaced_by is not null)) then
    raise exception 'This delivery was withdrawn or replaced' using errcode = 'MX410';
  end if;
  update public.deliveries set payment_claimed_at = null, payment_claimed_name = null where id = p_delivery_id;
end;
$$;
revoke all on function public.clear_payment_claim(uuid) from public, anon;
grant execute on function public.clear_payment_claim(uuid) to authenticated;
comment on function public.clear_payment_claim(uuid) is
  'API: a member answers a client''s claim with "Payment hasn''t arrived": the active delivery waits for the client again, who can say it again later. Emails nobody; changes nothing without a claim. 42501 for anyone else, MX410 for a withdrawn or replaced delivery. #728, ADR 0025. See docs/database.md.';

-- ---------------------------------------------------------------------------------------------------------------------
-- Marking it paid or unpaid ends the claim. Otherwise as 20261208040000_files_ready_email.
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
  set paid_at = case when p_paid then now() end, paid_marked_by = case when p_paid then me end,
      payment_claimed_at = null, payment_claimed_name = null  -- answered (#728)
  where id = p_delivery_id;
  insert into public.delivery_payments (delivery_id, project_id, paid, marked_by) values (p_delivery_id, d.project_id, p_paid, me);
  -- Marking it paid emails the clients who asked again, "ready to download" (#456); unmarking emails nobody.
  if p_paid then
    perform private.enqueue_files_email(p_delivery_id, d.project_id);
  end if;
end;
$$;
comment on function public.mark_delivery_paid(uuid, boolean) is
  'API: a member marks the active Require payment delivery paid (unlocking the client''s downloads, and emailing the clients who asked, #456) or unpaid (locking them again), logs it in delivery_payments, and clears the client''s claim that they''ve paid (#728). Refuses a withdrawn or replaced delivery (MX410), a free one (22023), and unpaid while clients can download before release (open, MX402); marking it as it already is changes nothing. #94, ADR 0025. See docs/database.md.';

-- ---------------------------------------------------------------------------------------------------------------------
-- A release that requires payment keeps the claim. Otherwise as 20261207010000_mark_delivery_paid.
create or replace function public.release_delivery(p_project_id uuid, p_payment text, p_versions jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  me   uuid := (select auth.uid());
  prev record;
  new_id uuid := gen_random_uuid();
  wanted int;
begin
  if me is null or not private.is_project_member(p_project_id) then
    raise exception 'Project not found or not allowed' using errcode = '42501';
  end if;
  if coalesce(p_payment, '') not in ('free', 'required') then
    raise exception 'Choose Free download or Require payment' using errcode = '22023';
  end if;
  if jsonb_typeof(p_versions) is distinct from 'array' or exists (
       select 1 from jsonb_array_elements(p_versions) e
       where jsonb_typeof(e) <> 'object'
          or coalesce(e ->> 'track_id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          or coalesce(e ->> 'version_id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') then
    raise exception 'Unknown version list' using errcode = '22023';
  end if;

  -- One release at a time per project; tracks added or deleted meanwhile are caught by the exact-list check below.
  -- The same lock as set_client_access and the delivery file functions, so neither the access read below nor the file
  -- list can change before the release commits.
  perform 1 from public.projects where id = p_project_id for update;

  if p_payment = 'required' and (select p.client_access from public.projects p where p.id = p_project_id) = 'open' then
    raise exception 'Clients can already download every track: turn off downloads before release first' using errcode = 'MX402';
  end if;

  select count(*) into wanted from public.tracks t
  where t.project_id = p_project_id and exists (select 1 from public.versions v where v.track_id = t.id);
  if wanted = 0 then
    raise exception 'Nothing to release: no track has a mix yet' using errcode = '22023';
  end if;
  -- Exactly the project's tracks with a version, each once, each with one of its own versions.
  if jsonb_array_length(p_versions) <> wanted
     or (select count(distinct e ->> 'track_id') from jsonb_array_elements(p_versions) e) <> wanted
     or (select count(*) from jsonb_array_elements(p_versions) e
         join public.versions v on v.id = (e ->> 'version_id')::uuid and v.track_id = (e ->> 'track_id')::uuid
         join public.tracks t on t.id = v.track_id and t.project_id = p_project_id) <> wanted then
    raise exception 'The tracks changed; reload and release again' using errcode = '22023';
  end if;

  -- A client who paid for the delivery being replaced stays paid when the new one requires payment too (#94).
  -- So does a client's claim that they've paid (#728): they don't say it twice.
  select d.paid_at, d.paid_marked_by, d.payment_claimed_at, d.payment_claimed_name into prev from public.deliveries d
  where d.project_id = p_project_id and d.withdrawn_at is null and d.replaced_by is null;
  update public.deliveries set replaced_by = new_id
  where project_id = p_project_id and withdrawn_at is null and replaced_by is null;
  insert into public.deliveries (id, project_id, payment, released_by, paid_at, paid_marked_by, payment_claimed_at, payment_claimed_name)
  values (new_id, p_project_id, p_payment, me,
          case when p_payment = 'required' then prev.paid_at end,
          case when p_payment = 'required' then prev.paid_marked_by end,
          case when p_payment = 'required' then prev.payment_claimed_at end,
          case when p_payment = 'required' then prev.payment_claimed_name end);

  insert into public.delivery_items (delivery_id, project_id, position, kind, track_id, version_id, track_title,
    version_number, version_name, file_name, size_bytes, sha256,
    approved_version_id, approved_version_number, approved_file_name, approved_sha256)
  -- Numbered afresh: tracks.position can tie (it isn't unique), delivery_items.position can't.
  select new_id, p_project_id, (row_number() over (order by t.position, t.created_at, t.id))::int, 'version', t.id, v.id, t.title,
         v.version_number, v.name, v.original_filename, v.size_bytes, v.sha256,
         a.id, a.version_number, a.original_filename, a.sha256
  from jsonb_array_elements(p_versions) e
  join public.versions v on v.id = (e ->> 'version_id')::uuid
  join public.tracks t on t.id = v.track_id
  left join lateral (
    -- The newest version with a live approval (ADR 0020), as project_review_status computes it.
    select av.id, av.version_number, av.original_filename, av.sha256
    from public.versions av
    where av.track_id = t.id
      and exists (select 1 from public.review_actions r
                  where r.track_id = t.id and r.version_id = av.id and r.action = 'approve'
                    and not exists (select 1 from public.review_actions w where w.withdraws_action_id = r.id))
    order by av.version_number desc limit 1
  ) a on true;

  -- The extra files in the list (#358), after the tracks, oldest first.
  insert into public.delivery_items (delivery_id, project_id, position, kind, delivery_file_id, file_name, size_bytes, sha256)
  select new_id, p_project_id, wanted + (row_number() over (order by f.created_at, f.file_name, f.id))::int, 'file', f.id, f.file_name,
         f.size_bytes, f.sha256
  from public.delivery_files f
  where f.project_id = p_project_id and f.removed_at is null;
  return new_id;
end;
$$;
comment on function public.release_delivery(uuid, text, jsonb) is
  'API: a member releases the project''s files: one version per track with a mix (exactly those tracks) and every extra file in the list (#358), Free download or Require payment (refused on an open project, MX402, #427). Replaces the active delivery, whose paid_at carries over when both require payment (#94), as does a client''s claim that they''ve paid (#728); numbers items in track order, then the files; copies names, sizes and hashes of the delivered and approved versions and of the files. #103, ADR 0025. See docs/database.md.';

-- ---------------------------------------------------------------------------------------------------------------------
-- The Files card shows that the studio was told. A new return column, so drop and create; otherwise as
-- 20261208020000_client_delivery_versions.
drop function public.client_delivery(uuid);
create function public.client_delivery(p_project_id uuid)
returns table (
  delivery_id     uuid,
  state           text,
  released_at     timestamptz,
  withdrawn_at    timestamptz,
  item_id         uuid,
  item_position   int,
  kind            text,
  title           text,
  file_name       text,
  size_bytes      bigint,
  -- The delivered file is the approved one, so its SHA-256 is on the approval record.
  is_approved_file boolean,
  version_id      uuid,
  -- When a client said they've paid (#728): the time only, never who.
  payment_claimed_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  with d as (
    select d.* from public.deliveries d
    where d.project_id = p_project_id
      and (private.is_project_member(p_project_id) or private.has_project_grant(p_project_id))
    -- The active one, else the last withdrawn (a replaced delivery always has a newer one).
    order by d.replaced_by is null desc, d.withdrawn_at is null desc, d.released_at desc, d.withdrawn_at desc
    limit 1
  )
  select d.id,
         case when d.withdrawn_at is not null then 'withdrawn' when d.payment = 'free' or d.paid_at is not null then 'released' else 'locked' end,
         d.released_at, d.withdrawn_at,
         i.id, i.position, i.kind, coalesce(i.track_title, i.file_name), i.file_name, i.size_bytes,
         coalesce(i.kind = 'version' and i.sha256 is not null and i.version_id is not distinct from i.approved_version_id
                  and i.sha256 = i.approved_sha256, false),
         i.version_id,
         d.payment_claimed_at
  from d
  left join public.delivery_items i on i.delivery_id = d.id and d.withdrawn_at is null
  order by i.position;
$$;
revoke all on function public.client_delivery(uuid) from public, anon;
grant execute on function public.client_delivery(uuid) to authenticated;
comment on function public.client_delivery(uuid) is
  'API: the review page''s Files card. For a member or a live grantee, the project''s newest delivery: one row per item (tracks, then extra files titled by their file name, #358) with its state (released = free or paid, locked = Require payment unpaid, #94) a track item''s delivered version (#583) and when a client said they''ve paid (#728, never who), or one row with no item when withdrawn; no rows before release or for anyone else. Never object keys. #359, ADR 0025. See docs/database.md.';

-- ---------------------------------------------------------------------------------------------------------------------
-- The email worker hands out payment_claimed rows at once. Otherwise as 20261220060000_comment_replies.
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
  -- "Client says they've paid" rows (#728): drop those that need no answer any more: the active delivery has no claim
  -- (marked paid, cleared, withdrawn, released free). A re-release that kept the claim keeps the row.
  update private.email_outbox o set sent_at = now(), last_error = 'the payment claim was answered'
  where o.sent_at is null and o.kind = 'payment_claimed'
    and not exists (select 1 from public.deliveries d
                    where d.project_id = o.project_id and d.withdrawn_at is null and d.replaced_by is null
                      and d.payment_claimed_at is not null);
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
      'files', case when g.kind = 'files_released' then private.email_files_payload(v_delivery, v_paid, v_updated) end,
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
  'Email worker: hands out due emails as JSON groups under the windows, gaps and caps (20 per recipient, 50 in total a day, at most 20 of them to clients), with a 5-minute lease. Version emails per recipient and project after 10 quiet minutes or an hour; to clients at the address on their grant, read at send time, one per address and project (the send log keeps only its hash); a delivery render is no new version to a client and replaces nothing. Files emails (#456) per address and project 10 minutes after a release or a mark paid, describing the active delivery as it is then, once per delivery and state, "updated" after an earlier delivery''s email; version and files emails share the gap, and both are dropped once the project is archived. A client''s "I''ve paid" (#728) goes to each member at once, and is dropped once the claim is answered. Every group carries its project_id (a comment group''s from its track, #417); each comment carries its range end, end_ms (#139), and what a reply answers, reply_to (#266). Nothing without the worker key. ADR 0014, #116, #171, #286, #262, #456, #593, #139, #266. See docs/database.md.';

-- ---------------------------------------------------------------------------------------------------------------------
-- The privacy notice lists the claim: version beta-5. TERMS_VERSION in apps/web/src/lib/terms.ts says the same
-- (parity/terms.spec.ts); every engineer is asked to accept again on their next studio page (ADR 0032).
create or replace function private.terms_version()
returns text language sql stable set search_path = ''
as $$ select 'beta-5' $$;
comment on function private.terms_version() is
  'The current beta Terms version, as TERMS_VERSION in src/lib/terms.ts says (parity test). accept_terms() accepts only this one. ADR 0032, #734; beta-5 for #728. See docs/database.md.';
