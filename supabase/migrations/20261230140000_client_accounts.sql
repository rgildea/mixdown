-- Client accounts (#434, ADR 0034 points 1, 3, 4 and 24): a guest becomes permanent by typing a code we emailed them,
-- keeps their user id, gets no studio and no password, and can delete the account.

-- ---------------------------------------------------------------------------------------------------------------------
-- The guard's one exception. Supabase confirms an address in several updates of the row: first is_anonymous, then email.
-- Each is let through only while a code sent to that address waits on the row. That a code was sent doesn't prove it was
-- typed: check_client_confirmed, below, asks for that at the end of the transaction.
create or replace function private.guard_auth_users()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  -- A guest's first address, with a code out for it.
  code_sent boolean;
begin
  if tg_op = 'INSERT' then
    if new.is_anonymous or private.is_invited(new.email) then
      return new;
    end if;
    raise exception 'Mixdown is invite-only' using errcode = '42501';
  end if;

  -- UPDATE. Ordinary updates (metadata such as a display name, session refreshes) pass through.
  code_sent := coalesce(old.email, '') = '' and coalesce(old.email_change, '') <> '' and coalesce(old.email_change_token_new, '') <> '';
  if old.is_anonymous and not new.is_anonymous and not code_sent then
    raise exception 'Mixdown is invite-only' using errcode = '42501';
  end if;
  if new.email is distinct from old.email
     -- The address the code went to, and only on a guest who is becoming permanent.
     and not (code_sent and not new.is_anonymous and lower(new.email) = lower(old.email_change))
     -- An account can't move to an uninvited address, and a guest can't take even an invited one this way.
     and (coalesce(old.email, '') = '' or not private.is_invited(new.email)) then
    raise exception 'Mixdown is invite-only' using errcode = '42501';
  end if;

  -- No studio: a client or a guest. Codes only, and one address for good.
  if not exists (select 1 from public.workspace_members m where m.user_id = new.id) then
    if coalesce(new.encrypted_password, '') <> '' and new.encrypted_password is distinct from old.encrypted_password then
      raise exception 'Client accounts have no password' using errcode = '42501';
    end if;
    if coalesce(old.email, '') <> ''
       and (new.email is distinct from old.email
            or (coalesce(new.email_change, '') <> '' and new.email_change is distinct from old.email_change)) then
      raise exception 'A client account keeps its address' using errcode = '42501';
    end if;
    if coalesce(new.phone, '') <> '' and new.phone is distinct from old.phone then
      raise exception 'Client accounts have no phone number' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

comment on function private.guard_auth_users() is
  'Trigger function for guard_auth_users: invite-only. Refuses (42501) a new account whose email isn''t invited, and an account moving to an uninvited address. A guest becomes permanent only with the address a code was sent to (check_client_confirmed then asks that it was typed). Without a studio: no password, no phone, no change of address. ADR 0004, ADR 0034 points 3 and 4, #434. See docs/database.md.';

-- Was the code typed? With "Confirm email" off, Supabase runs the same updates for anyone who asks, code or not. The one
-- difference is that a typed code also signs the guest in: the same transaction records a sign-in by one-time code. That
-- comes after the updates, so this waits for the commit. If Supabase ever changes this, registering is refused.
create function private.check_client_confirmed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (
       select 1
       from auth.mfa_amr_claims c
       join auth.sessions s on s.id = c.session_id
       where s.user_id = new.id and c.authentication_method = 'otp' and c.xmin = pg_current_xact_id()::xid
     )
     or not exists (select 1 from auth.users u where u.id = new.id and u.email <> '' and u.email_confirmed_at is not null) then
    raise exception 'Type the code to confirm the address' using errcode = '42501';
  end if;
  return null;
end;
$$;
revoke all on function private.check_client_confirmed() from public;

comment on function private.check_client_confirmed() is
  'Trigger function for client_account_confirmed, at commit: refuses (42501) a guest becoming permanent unless the same transaction signed them in with a one-time code. ADR 0034 point 3, #434. See docs/database.md.';

create constraint trigger client_account_confirmed
  after update on auth.users
  deferrable initially deferred
  for each row when (old.is_anonymous and not new.is_anonymous)
  execute function private.check_client_confirmed();

-- ---------------------------------------------------------------------------------------------------------------------
-- Delete account: approvals stay, under the name they were given with and with no person behind them (point 24).
alter table public.review_submissions
  alter actor_id drop not null,
  drop constraint review_submissions_actor_id_fkey,
  add constraint review_submissions_actor_id_fkey foreign key (actor_id) references auth.users (id) on delete set null;
alter table public.review_actions
  alter actor_id drop not null,
  drop constraint review_actions_actor_id_fkey,
  add constraint review_actions_actor_id_fkey foreign key (actor_id) references auth.users (id) on delete set null;
comment on column public.review_submissions.actor_id is
  'Who sent it, or the member who recorded it. Null once a client deleted their account (ADR 0034 point 24).';
comment on column public.review_actions.actor_id is
  'Who gave the verdict or withdrew it, or the member who recorded it. Null once a client deleted their account (ADR 0034 point 24).';

-- As before, except that nobody owns an approval whose client is gone: with `=`, a null actor_id made the whole check
-- null, and any guest on the link would have passed it.
create or replace function public.withdraw_approval(p_action_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid    uuid := (select auth.uid());
  a      public.review_actions%rowtype;
  s      public.tracks%rowtype;
  member boolean;
  wid    uuid;
begin
  if uid is null then
    raise exception 'Sign in required' using errcode = '42501';
  end if;
  select * into a from public.review_actions where id = p_action_id;
  if not found then
    raise exception 'No such approval' using errcode = '42501';
  end if;
  select * into s from public.tracks where id = a.track_id for update;
  member := private.is_member(s.workspace_id);
  if not (member or (a.actor_id is not distinct from uid and a.recorded_by is null and private.has_project_grant(s.project_id))) then
    raise exception 'Only the person who approved, or the studio, can withdraw it' using errcode = '42501';
  end if;
  if not member and not private.can_review_project(s.project_id) then
    raise exception 'Comments and reviews are off for this link' using errcode = '42501';
  end if;
  if a.action <> 'approve' or exists (select 1 from public.review_actions w where w.withdraws_action_id = a.id) then
    raise exception 'That approval is already withdrawn' using errcode = '22023';
  end if;

  insert into public.review_actions (track_id, version_id, action, withdraws_action_id, actor_id, display_name, recorded_by)
  values (a.track_id, a.version_id, 'withdraw', a.id, uid,
          -- profiles.display_name only trims spaces (its own check); trim it here so this table's check holds.
          case when member then coalesce(nullif(private.trim_ws((select p.display_name from public.profiles p
                                                                 where p.user_id = uid)), ''), 'Studio')
               else a.display_name end,
          case when member then uid end)
  returning id into wid;

  return wid;
end;
$$;

create function public.delete_client_account()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
begin
  -- Locked against an invite making a studio meanwhile (invite_user locks the same row).
  perform 1 from auth.users u where u.id = uid and not u.is_anonymous for update;
  if not found or private.is_engineer() then
    raise exception 'Only a client account can be deleted here' using errcode = '42501';
  end if;
  -- The row keeps counting toward the clients' daily share of sign-in email, without the address.
  update private.sign_in_emails set recipient_email = '' where user_id = uid;
  -- Supabase's log of sign-ins names the address too.
  delete from auth.audit_log_entries where payload ->> 'actor_id' = uid::text;
  -- Takes the sessions, the access to projects and the plays with it; comments and reviews keep their name.
  delete from auth.users where id = uid;
end;
$$;
revoke all on function public.delete_client_account() from public, anon;
grant execute on function public.delete_client_account() to authenticated;

comment on function public.delete_client_account() is
  'A client deletes their own account: the user, the address, access and plays go; comments and reviews stay under their name with no user. Refuses (42501) guests and engineers. ADR 0034 point 24, #434. See docs/database.md.';
