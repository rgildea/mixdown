-- What a client did as a guest comes along when they sign in to their account (#978, ADR 0034 points 14 and 15).
--
-- The guest's session asks for a one-time secret, the browser signs in, and the account's session hands the secret back.
-- Only someone who holds both sessions can do that, so nobody can take another person's work, or name whose it is.

create table private.guest_handoffs (
  -- One per guest: asking again replaces the secret.
  guest_id    uuid primary key references auth.users (id) on delete cascade,
  secret_hash bytea not null unique,
  expires_at  timestamptz not null
);
revoke all on private.guest_handoffs from public, anon, authenticated;
comment on table private.guest_handoffs is
  'A guest about to sign in to an account: the SHA-256 of the one-time secret that lets the account take over their work (ADR 0034 point 14, #978).';

create function public.start_guest_handoff()
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid    uuid := (select auth.uid());
  secret text := encode(extensions.gen_random_bytes(32), 'hex');
begin
  if not exists (select 1 from auth.users u where u.id = uid and u.is_anonymous) then
    raise exception 'Only a guest can hand over their work' using errcode = '42501';
  end if;
  insert into private.guest_handoffs (guest_id, secret_hash, expires_at)
  values (uid, extensions.digest(secret, 'sha256'), now() + interval '10 minutes')
  on conflict (guest_id) do update set secret_hash = excluded.secret_hash, expires_at = excluded.expires_at;
  return secret;
end;
$$;
revoke all on function public.start_guest_handoff() from public, anon;
grant execute on function public.start_guest_handoff() to authenticated;

comment on function public.start_guest_handoff() is
  'A guest about to sign in gets a one-time secret, good for 10 minutes, that finish_guest_handoff takes. Only its hash is kept. Refuses (42501) anyone but a guest. ADR 0034 point 14, #978. See docs/database.md.';

create function public.finish_guest_handoff(p_secret text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  me     uuid := (select auth.uid());
  guest  uuid;
  own    uuid[];  -- projects of the account's own studio: nothing moves there (point 15)
  moved  uuid[];  -- the guest's reviews that become the account's
  theirs public.project_access%rowtype;
  mine   public.project_access%rowtype;
  kept   public.project_access%rowtype;
  other  public.project_access%rowtype;
begin
  if not exists (select 1 from auth.users u where u.id = me and not u.is_anonymous) then
    raise exception 'Sign in to an account first' using errcode = '42501';
  end if;
  delete from private.guest_handoffs h
  where h.secret_hash = extensions.digest(p_secret, 'sha256') and h.expires_at > now()
    -- A guest who registered since is an account of their own.
    and exists (select 1 from auth.users u where u.id = h.guest_id and u.is_anonymous)
  returning h.guest_id into guest;
  if guest is null then
    return false;
  end if;

  select coalesce(array_agg(p.id), '{}') into own
  from public.projects p join public.workspace_members m on m.workspace_id = p.workspace_id
  where m.user_id = me;

  update public.comments c set author_user_id = me
  from public.tracks t
  where t.id = c.track_id and c.author_user_id = guest and t.project_id <> all (own);
  update public.comments c set resolved_by = me
  from public.tracks t
  where t.id = c.track_id and c.resolved_by = guest and t.project_id <> all (own);

  -- Locked as write_review does (in id order), so an approval from the account's other device can't slip in between.
  perform 1 from public.tracks t
  where t.project_id <> all (own)
    and exists (select 1 from public.review_actions a where a.track_id = t.id and a.actor_id = guest)
  order by t.id for update;
  -- A person approves a version once: a review with an approval the account also holds stays the guest's.
  with mv as (
    update public.review_submissions s set actor_id = me
    where s.actor_id = guest and s.project_id <> all (own)
      and not exists (
        select 1
        from public.review_actions g
        join public.review_actions a on a.version_id = g.version_id and a.actor_id = me and a.recorded_by is null
        where g.submission_id = s.id and g.action = 'approve' and a.action = 'approve'
          and not exists (select 1 from public.review_actions w where w.withdraws_action_id in (g.id, a.id)))
    returning s.id
  )
  select coalesce(array_agg(mv.id), '{}') into moved from mv;
  update public.review_actions a set actor_id = me
  where a.actor_id = guest
    and (a.submission_id = any (moved)
         or a.withdraws_action_id in (select g.id from public.review_actions g where g.submission_id = any (moved)));

  -- Plays of one version add up.
  with gone as (
    delete from public.version_plays p
    using public.versions v, public.tracks t
    where v.id = p.version_id and t.id = v.track_id and p.user_id = guest and t.project_id <> all (own)
    returning p.*
  )
  insert into public.version_plays as p (version_id, user_id, heard_ms, first_played_at, last_played_at)
  select g.version_id, me, g.heard_ms, g.first_played_at, g.last_played_at from gone g
  on conflict (version_id, user_id) do update set
    heard_ms        = p.heard_ms + excluded.heard_ms,
    first_played_at = least(p.first_played_at, excluded.first_played_at),
    last_played_at  = greatest(p.last_played_at, excluded.last_played_at);
  update public.delivery_downloads d set user_id = me where d.user_id = guest and d.project_id <> all (own);

  -- Access, project by project, with its address for updates and the emails waiting for it.
  for theirs in
    select * from public.project_access a where a.user_id = guest and a.project_id <> all (own) order by a.project_id for update
  loop
    -- Without the address yet: its unsubscribe token is still on the guest's row.
    insert into public.project_access (project_id, user_id, share_link_id, role, created_at, password_ok_at)
    values (theirs.project_id, me, theirs.share_link_id, theirs.role, theirs.created_at, theirs.password_ok_at)
    on conflict (project_id, user_id) do nothing;
    select * into mine from public.project_access a where a.project_id = theirs.project_id and a.user_id = me for update;

    -- The one that works is kept, the account's when neither does. When both do they are the same: a project has one link.
    if exists (select 1 from public.share_links l where l.id = theirs.share_link_id and private.grant_is_live(theirs, l)) then
      kept := theirs;
      other := mine;
    else
      kept := mine;
      other := theirs;
    end if;
    -- An address belongs to its link, as in redeem_share_link. The account's own goes first.
    if other.share_link_id = kept.share_link_id and other.notify_email is not null
       and (kept.notify_email is null or other.user_id = me) then
      kept.notify_email := other.notify_email;
      kept.notify_since := other.notify_since;
      kept.notify_token := other.notify_token;
    end if;

    -- Sent ones too: email_claim_batch reads them so as not to tell the same person twice.
    update private.email_outbox o set recipient_access_user_id = me
    where o.project_id = theirs.project_id and o.recipient_access_user_id = guest;
    delete from private.email_outbox o using private.email_outbox same
    where o.project_id = theirs.project_id and o.recipient_access_user_id = me and o.kind = 'version_uploaded'
      and o.sent_at is null and (o.claimed_until is null or o.claimed_until < now())
      and same.project_id = o.project_id and same.recipient_access_user_id = me and same.kind = o.kind
      and same.version_id = o.version_id and same.id <> o.id
      -- Told, being told right now, or one of two still waiting.
      and case when same.sent_at is not null then same.last_error is null else same.claimed_until >= now() or same.id < o.id end;

    delete from public.project_access a where a.project_id = theirs.project_id and a.user_id = guest;
    update public.project_access a set
      share_link_id = kept.share_link_id, password_ok_at = kept.password_ok_at,
      notify_email = kept.notify_email, notify_since = kept.notify_since, notify_token = kept.notify_token
    where a.project_id = theirs.project_id and a.user_id = me;
  end loop;

  -- A client who never gave a name keeps the one they gave as a guest, so nobody asks again (#634).
  update auth.users u set raw_user_meta_data = coalesce(u.raw_user_meta_data, '{}') || jsonb_build_object('display_name', g.raw_user_meta_data ->> 'display_name')
  from auth.users g
  where u.id = me and g.id = guest
    and private.trim_ws(coalesce(u.raw_user_meta_data ->> 'display_name', '')) = ''
    and private.trim_ws(coalesce(g.raw_user_meta_data ->> 'display_name', '')) <> ''
    and not private.is_engineer();
  return true;
end;
$$;
revoke all on function public.finish_guest_handoff(text) from public, anon;
grant execute on function public.finish_guest_handoff(text) to authenticated;

comment on function public.finish_guest_handoff(text) is
  'An account hands back a guest''s one-time secret and takes over their comments, reviews, plays, downloads and access (with its address for updates and waiting emails), keeping the access that works. Stays the guest''s: a review with an approval the account also holds, and anything on the account''s own studio''s projects. False for a secret that is unknown, used or expired; 42501 for a guest. ADR 0034 points 14 and 15, #978. See docs/database.md.';
