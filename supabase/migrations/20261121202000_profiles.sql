-- Engineer profiles (ADR 0011, issue #70).
--
-- * One row per engineer (non-anonymous user) holding the display name clients see on their comments, so an
--   engineer's email is never shown. Anonymous share-link clients can't have a profile: their name stays in
--   user metadata, as in #46.
-- * A user reads, creates and updates only their own row. Only display_name is writable; user_id always takes
--   its default (the caller). No deletes in v1 (the row goes when the account does).

-- True when the caller is a real (non-anonymous) account. Reads auth.users rather than the JWT's is_anonymous
-- claim, so it can't be wrong about a stale token. SECURITY DEFINER: authenticated can't read auth.users.
create function private.is_engineer()
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from auth.users u where u.id = (select auth.uid()) and not u.is_anonymous);
$$;
revoke all on function private.is_engineer() from public;
grant execute on function private.is_engineer() to authenticated;

create table public.profiles (
  user_id      uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  display_name text not null check (display_name = btrim(display_name) and char_length(display_name) between 1 and 80),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

alter table public.profiles enable row level security;
revoke all on public.profiles from anon;
revoke insert, update, delete, truncate on public.profiles from authenticated;
grant insert (display_name), update (display_name) on public.profiles to authenticated;

create policy "engineers read their own profile"
  on public.profiles for select to authenticated
  using (user_id = (select auth.uid()));

create policy "engineers create their own profile"
  on public.profiles for insert to authenticated
  with check (user_id = (select auth.uid()) and private.is_engineer());

create policy "engineers update their own profile"
  on public.profiles for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()) and private.is_engineer());

create function private.touch_updated_at()
returns trigger language plpgsql set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;
revoke all on function private.touch_updated_at() from public;

create trigger profiles_touch_updated_at
  before update on public.profiles
  for each row execute function private.touch_updated_at();

-- Engineers who already commented picked a name (saved in user metadata, #46): start their profile with it.
insert into public.profiles (user_id, display_name)
select u.id, btrim(left(btrim(u.raw_user_meta_data ->> 'display_name'), 80))
from auth.users u
where not u.is_anonymous and char_length(btrim(coalesce(u.raw_user_meta_data ->> 'display_name', ''))) > 0
on conflict do nothing;

comment on table public.profiles is 'An engineer''s display name, shown to clients instead of their email (ADR 0011, #70).';
