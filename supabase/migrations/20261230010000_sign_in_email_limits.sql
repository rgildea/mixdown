-- Our own limits on sign-in email (#976, ADR 0035 points 9 to 12).
--
-- Supabase Auth hands each sign-in email to our server (its Send Email hook), and the server asks this function before
-- it sends. Engineers and clients have separate daily allowances, so clients' emails can't use up the engineers' share.

-- One row per email let through. No foreign key to auth.users: Auth calls the hook inside its own transaction, which may
-- hold that user's row, and the key's lock on it would make the two wait for each other.
create table private.sign_in_emails (
  id              uuid primary key default gen_random_uuid(),
  engineer        boolean not null,
  recipient_email text not null,
  user_id         uuid not null,
  sent_at         timestamptz not null default now()
);
revoke all on private.sign_in_emails from public, anon, authenticated;
comment on table private.sign_in_emails is
  'One row per sign-in email let through; count_sign_in_email counts from it and deletes rows after a day (ADR 0035, #976).';

create function public.count_sign_in_email(p_key text, p_user_id uuid, p_email text)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v_email    text := lower(p_email);
  -- A studio makes an engineer. An invited one has it from the moment the account is made.
  v_engineer boolean := exists (select 1 from public.workspace_members m where m.user_id = p_user_id);
  v_total    int := case when v_engineer then 35 else 15 end; -- everyone together, per rolling 24 hours
  v_daily    int := case when v_engineer then 10 else 5 end;  -- one address (or one guest), per rolling 24 hours
  v_hourly   int := case when v_engineer then 5 else 3 end;   -- the same, per rolling hour
begin
  -- Callable by anyone, so without the key it neither counts nor says anything.
  if p_key is null or not exists (
    select 1 from vault.decrypted_secrets s
    where s.name = 'sign_in_email_key'
      and extensions.digest(s.decrypted_secret, 'sha256') = extensions.digest(p_key, 'sha256')
  ) then
    return null;
  end if;
  -- One at a time, so two requests can't both take the last place.
  perform pg_advisory_xact_lock(hashtext('mixdown.count_sign_in_email'));
  delete from private.sign_in_emails where sent_at <= now() - interval '24 hours';

  -- By address and by account: a guest who asks for several addresses is still one guest.
  if exists (
    select 1
    from (values ('email'), ('user')) as k(kind)
    cross join lateral (
      select count(*) as day, count(*) filter (where e.sent_at > now() - interval '1 hour') as hour
      from private.sign_in_emails e
      where case k.kind when 'email' then e.recipient_email = v_email else e.user_id = p_user_id end
    ) n
    where n.day >= v_daily or n.hour >= v_hourly
  ) then
    return 'address_limit';
  end if;
  if (select count(*) from private.sign_in_emails e where e.engineer = v_engineer) >= v_total then
    return 'total_limit';
  end if;

  insert into private.sign_in_emails (engineer, recipient_email, user_id) values (v_engineer, v_email, p_user_id);
  return 'send';
end;
$$;
comment on function public.count_sign_in_email(text, uuid, text) is
  'Counts a sign-in email and answers send, or refuses it: address_limit, total_limit. Null without the Vault key (ADR 0035, #976).';
revoke all on function public.count_sign_in_email(text, uuid, text) from public, anon, authenticated;
grant execute on function public.count_sign_in_email(text, uuid, text) to anon;
