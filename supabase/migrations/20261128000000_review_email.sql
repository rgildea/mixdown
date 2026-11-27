-- Email the studio about client reviews (ADR 0014 amended, ADR 0020, #171, approved mockups).
--
-- * One `review_submitted` email per submitted review to each member of the project's studio, except the member who
--   recorded it (#178). No batching window: a review is already one batch.
-- * When a review leaves every track of the project approved on its current version, that review's email is a single
--   `project_approved` email to every member instead, sent once per transition: `private.project_approval_mail`
--   remembers the versions it was sent for, and a withdrawal forgets them, so it goes again only after a change.
-- * Enqueued by a deferred constraint trigger on review_submissions, so it runs at commit, after submit_review /
--   record_review_for_client have written every action and recomputed approval.
-- * email_claim_batch groups by submission for these kinds (one row per email), skips the window and the gap for them,
--   and keeps the caps (20 per member, 50 in total per rolling 24 hours).

-- ---------------------------------------------------------------------------------------------
-- Outbox and send log: review rows name a project and a submission instead of a song.
-- ---------------------------------------------------------------------------------------------
alter table private.email_outbox
  alter column song_id drop not null,
  add column project_id uuid references public.projects (id) on delete cascade,
  add column submission_id uuid references public.review_submissions (id) on delete cascade;
alter table private.email_outbox drop constraint email_outbox_kind_check;
alter table private.email_outbox add constraint email_outbox_kind_check
  check (kind in ('client_commented', 'review_submitted', 'project_approved'));
alter table private.email_outbox add constraint email_outbox_subject_check check (
  case when kind = 'client_commented' then song_id is not null and project_id is null and submission_id is null
       else song_id is null and project_id is not null and submission_id is not null end);
create index email_outbox_pending_submission_idx on private.email_outbox (submission_id, recipient_user_id) where sent_at is null;

alter table private.email_sends
  alter column song_id drop not null,
  add column project_id uuid;

comment on table private.email_outbox is
  'Pending notification emails: one row per comment and recipient, or per review and recipient (ADR 0014).';

-- The current versions a project was last emailed as fully approved for. No grants.
create table private.project_approval_mail (
  project_id uuid primary key references public.projects (id) on delete cascade,
  versions   uuid[] not null,
  sent_at    timestamptz not null default now()
);
revoke all on private.project_approval_mail from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------------
-- Is every track approved? The current version ids (in song id order) when every track of the project that has a mix
-- has a live approval on its current version, else null. As projectStatus (review-rules.ts): tracks with no mix don't
-- count, and a project with no mix at all is not approved.
-- ---------------------------------------------------------------------------------------------
create function private.project_approved_versions(p_project_id uuid)
returns uuid[] language sql stable security definer set search_path = ''
as $$
  select case when count(*) > 0 and bool_and(exists (
      select 1 from public.review_actions a
      where a.song_id = s.id and a.version_id = s.current_version_id and a.action = 'approve'
        and not exists (select 1 from public.review_actions w where w.withdraws_action_id = a.id)))
    then array_agg(s.current_version_id order by s.id) end
  from public.songs s
  where s.project_id = p_project_id and s.current_version_id is not null;
$$;
revoke all on function private.project_approved_versions(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------------
-- Enqueue at commit: the "all approved" email if this review completed approval, else the review email. Only a review
-- with an approval can complete it. A per-project lock, then a fresh read: of two reviews committing at once that
-- approve the last tracks between them, the second sees the first's approvals.
-- ---------------------------------------------------------------------------------------------
create function private.enqueue_review_email()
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
revoke all on function private.enqueue_review_email() from public, anon, authenticated;

create constraint trigger review_submissions_enqueue_email
  after insert on public.review_submissions
  deferrable initially deferred
  for each row execute function private.enqueue_review_email();

-- A withdrawal that leaves a track unapproved ends the approved state: the next time every track is approved, the
-- email goes again. One that leaves another approval standing changes nothing.
create function private.forget_project_approval()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  pid uuid := (select s.project_id from public.songs s where s.id = new.song_id);
begin
  if private.project_approved_versions(pid) is null then
    delete from private.project_approval_mail m where m.project_id = pid;
  end if;
  return null;
end;
$$;
revoke all on function private.forget_project_approval() from public, anon, authenticated;

create trigger review_actions_forget_approval
  after insert on public.review_actions
  for each row when (new.action = 'withdraw')
  execute function private.forget_project_approval();

-- ---------------------------------------------------------------------------------------------
-- The review an email is about, as the sender renders it. Tracks are numbered as on the project page (position).
-- ---------------------------------------------------------------------------------------------
create function private.email_review_payload(p_submission_id uuid, p_all boolean)
returns jsonb language sql stable security definer set search_path = ''
as $$
  with r as (select * from public.review_submissions where id = p_submission_id),
  t as (
    select s.*, row_number() over (order by s.position nulls last, s.created_at, s.id) as n
    from public.songs s where s.project_id = (select project_id from r)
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
      select jsonb_agg(jsonb_build_object('n', t.n, 'title', t.title, 'version_number', v.version_number,
                                          'verdict', a.action, 'note', a.note) order by t.n)
      from public.review_actions a
      join t on t.id = a.song_id
      join public.mix_versions v on v.id = a.version_id
      where a.submission_id = r.id), '[]'::jsonb),
    -- For "all approved": every track, its current version and its counting approval.
    'tracks', case when p_all then coalesce((
      select jsonb_agg(jsonb_build_object('n', t.n, 'title', t.title, 'version_number', v.version_number,
                                          'approved_by', f.display_name,
                                          'recorder', private.recorder_label(f.recorded_by, true)) order by t.n)
      from t
      join public.mix_versions v on v.id = t.current_version_id
      left join lateral (
        select a.display_name, a.recorded_by from public.review_actions a
        where a.song_id = t.id and a.version_id = t.current_version_id and a.action = 'approve'
          and not exists (select 1 from public.review_actions w where w.withdraws_action_id = a.id)
        order by a.created_at, a.id limit 1
      ) f on true), '[]'::jsonb) end
  )
  from r;
$$;
revoke all on function private.email_review_payload(uuid, boolean) from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------------
-- email_claim_batch: as before (ADR 0014) for comments; review rows group by submission, with no window and no gap.
-- Groups: { send_id, claim_id, kind, recipient_user_id, to, song_id, song_title, project_id, project_title, studio,
-- outbox_ids, comments, review }. Empty without the right key.
-- ---------------------------------------------------------------------------------------------
create or replace function public.email_claim_batch(p_key text, p_limit int default 50)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  c_window   constant interval := interval '10 minutes'; -- comments: batching window and the gap between emails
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

  v_total_left := c_total - (select count(*) from private.email_sends where sent_at > now() - interval '24 hours');

  -- Groups ready to go, oldest first. "Sendable": unsent, under the attempt limit, no active lease, past its backoff.
  -- Comment groups wait for their window to close; review groups (one row each) go at once.
  for g in
    select o.kind, o.recipient_user_id, o.recipient_email, o.song_id, o.project_id, o.submission_id,
           min(o.created_at) as oldest
    from private.email_outbox o
    where o.sent_at is null and o.attempts < c_attempts
      and (o.claimed_until is null or o.claimed_until < now())
      and (o.next_attempt_at is null or o.next_attempt_at <= now())
    group by o.kind, o.recipient_user_id, o.recipient_email, o.song_id, o.project_id, o.submission_id
    having o.kind <> 'client_commented' or min(o.created_at) <= now() - c_window
    order by min(o.created_at)
  loop
    exit when v_total_left <= 0 or v_rows_left <= 0;

    -- The gap (comments only): this recipient and song were mailed (or are being mailed) less than 10 minutes ago.
    continue when g.kind = 'client_commented' and exists (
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
      where o.kind = g.kind
        and o.song_id is not distinct from g.song_id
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
        then private.email_review_payload(g.submission_id, g.kind = 'project_approved') end
    ));
  end loop;
  return v_result;
end;
$$;
-- create or replace keeps the existing grants (anon and authenticated, gated by the key; ADR 0014).
