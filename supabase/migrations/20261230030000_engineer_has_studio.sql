-- An engineer is someone with a studio, not anyone with an account (#1007, ADR 0034 points 2 and 23).
--
-- Groundwork for client accounts (#434), which are permanent accounts without a studio. Today every account has one, so
-- nothing changes for anyone here yet. No row is touched.

-- ---------------------------------------------------------------------------------------------------------------------
-- The profile policies and accept_terms() ask this. SECURITY DEFINER as before: the answer can't depend on a policy.
create or replace function private.is_engineer()
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.workspace_members m where m.user_id = (select auth.uid()));
$$;

comment on function private.is_engineer() is
  'Policy helper: the caller has a studio (a workspace_members row). A guest or a client account does not. ADR 0034 point 2, #1007. See docs/database.md.';

-- ---------------------------------------------------------------------------------------------------------------------
-- One way to make a studio, for a new account and for an account invited later.
create function private.create_studio(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  new_workspace_id uuid;
begin
  insert into public.workspaces (name)
  values (null)
  returning id into new_workspace_id;

  insert into public.workspace_members (workspace_id, user_id, role)
  values (new_workspace_id, p_user_id, 'owner');
end;
$$;

revoke all on function private.create_studio(uuid) from public;

comment on function private.create_studio(uuid) is
  'Makes a studio for a user: a workspace, unnamed until they set a studio name (#80), and their owner row. Called by handle_new_user and invite_user. ADR 0004, ADR 0034 point 23, #1007. See docs/database.md.';

create or replace function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not new.is_anonymous then
    perform private.create_studio(new.id);
  end if;
  return new;
end;
$$;

comment on function private.handle_new_user() is
  'Trigger function for on_auth_user_created: a new non-anonymous user gets a studio of their own (create_studio). ADR 0004. See docs/database.md.';

-- ---------------------------------------------------------------------------------------------------------------------
-- Inviting an address whose account has no studio gives it one: on_auth_user_created fires only for a new account.
create or replace function public.invite_user(email text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  address text := lower(btrim(invite_user.email));
  account_id uuid;
begin
  if address is null or address !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'Not an email address: %', invite_user.email using errcode = '22023';
  end if;
  insert into private.invites (email) values (address) on conflict do nothing;

  -- Locked, so two invites at once can't both find no studio and make two.
  select u.id into account_id from auth.users u where u.email = address for update;
  if account_id is not null
     and not exists (select 1 from public.workspace_members m where m.user_id = account_id) then
    perform private.create_studio(account_id);
  end if;
end;
$$;

comment on function public.invite_user(text) is
  'Service role only: allowlists an email (scripts/invite.mjs then creates the account), and gives an account that already has this email a studio if it has none. ADR 0004, ADR 0034 point 23, #1007. See docs/database.md.';
