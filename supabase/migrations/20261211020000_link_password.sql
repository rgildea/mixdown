-- A review link's password (#428, ADR 0028 points 8 to 13). The studio sets it through set_link_password; only a bcrypt
-- hash is stored, where no user can read it. A grant is live only while its client has typed the link's current
-- password (point 10, in grant_is_live), so adding or changing one asks everyone already in to type it on their next
-- visit, and removing it lets them back. redeem_share_link takes the password, refuses without it, and caps wrong
-- guesses per link (10 in 15 minutes).

-- ---------------------------------------------------------------------------------------------------------------------
-- 8. The hash, and what members may see of it.
create table private.share_link_passwords (
  share_link_id uuid primary key references public.share_links (id) on delete cascade,
  hash          text not null,
  set_at        timestamptz not null
);
alter table private.share_link_passwords enable row level security;
revoke all on private.share_link_passwords from public, anon, authenticated;
comment on table private.share_link_passwords is
  'A review link''s password as a bcrypt hash (one row per protected link). No grants: only set_link_password writes it and only redeem_share_link reads it. ADR 0028 point 8, #428.';

-- Members see only whether a link has a password, and since when. Written only by set_link_password: members have no
-- update grant on it, and insert is table-wide, so share_links_clear_password_set_at nulls it on insert.
alter table public.share_links add column password_set_at timestamptz;
comment on column public.share_links.password_set_at is
  'When the link''s current password was set; null = no password. Written only by set_link_password (ADR 0028 point 8, #428).';

create function private.clear_password_set_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.password_set_at := null;
  return new;
end;
$$;
revoke all on function private.clear_password_set_at() from public;
create trigger share_links_clear_password_set_at
  before insert on public.share_links
  for each row execute function private.clear_password_set_at();
comment on function private.clear_password_set_at() is
  'Trigger function for share_links_clear_password_set_at: a new link never says it has a password, whatever the insert sent; only set_link_password sets one. ADR 0028 point 8, #428. See docs/database.md.';
comment on trigger share_links_clear_password_set_at on public.share_links is
  'A new link starts with no password: password_set_at is nulled on insert (ADR 0028 point 8, #428). See docs/database.md.';

-- 10. Each grant remembers which password its client typed: the link's password_set_at at the time. No write grant for
-- anyone (project_access has none); redeem_share_link writes it.
alter table public.project_access add column password_ok_at timestamptz;
comment on column public.project_access.password_ok_at is
  'The link''s password_set_at when this client last typed its password; the grant is live only while it equals the link''s (or the link has none). Written only by redeem_share_link. ADR 0028 point 10, #428.';

-- 12. Wrong guesses, per link. No grants.
create table private.share_link_guesses (
  share_link_id uuid not null references public.share_links (id) on delete cascade,
  at            timestamptz not null default now()
);
create index share_link_guesses_link_at on private.share_link_guesses (share_link_id, at);
alter table private.share_link_guesses enable row level security;
revoke all on private.share_link_guesses from public, anon, authenticated;
comment on table private.share_link_guesses is
  'One row per wrong password typed on a link, for the cap of 10 per 15 minutes per link; rows older than a day are deleted on insert. No grants. ADR 0028 point 12, #428.';

-- ---------------------------------------------------------------------------------------------------------------------
-- 10. The password joins the one definition of a live grant.
create or replace function private.grant_is_live(a public.project_access, l public.share_links)
returns boolean
language sql
stable
set search_path = ''
as $$
  select l.id = a.share_link_id
     and l.revoked_at is null
     and (l.expires_at is null or l.expires_at > now())
     and (l.password_set_at is null or a.password_ok_at is not distinct from l.password_set_at);
$$;
comment on function private.grant_is_live(public.project_access, public.share_links) is
  'Is this client grant live through this link: the grant''s own link, not revoked, not past its closing date, and either no password or the client typed the current one (password_ok_at = password_set_at). The one place the rule is spelled out; every check of a client''s grant calls it. ADR 0028 point 10, #428. See docs/database.md.';

-- ---------------------------------------------------------------------------------------------------------------------
-- 9. Set, change or clear a link's password.
create function public.set_link_password(p_link_id uuid, p_password text)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  link public.share_links%rowtype;
  at   timestamptz;
begin
  select * into link from public.share_links where id = p_link_id for update;
  if not found or (select auth.uid()) is null or not private.is_project_member(link.project_id) then
    raise exception 'Link not found' using errcode = '42501';
  end if;
  if link.revoked_at is not null then
    raise exception 'This link was revoked' using errcode = '22023';
  end if;

  if p_password is null or p_password = '' then
    delete from private.share_link_passwords where share_link_id = link.id;
    update public.share_links set password_set_at = null where id = link.id;
    return null;
  end if;

  if char_length(p_password) < 6 or char_length(p_password) > 64 then
    raise exception 'A password is 6 to 64 characters' using errcode = '22023';
  end if;
  if octet_length(p_password) > 72 then
    raise exception 'That password is too long' using errcode = '22023';
  end if;
  if p_password ~ '^[[:space:]]' or p_password ~ '[[:space:]]$' then
    raise exception 'A password can''t start or end with a space' using errcode = '22023';
  end if;

  -- clock_timestamp, not now(): each set must differ from the last, even within one transaction.
  at := clock_timestamp();
  insert into private.share_link_passwords (share_link_id, hash, set_at)
  values (link.id, extensions.crypt(p_password, extensions.gen_salt('bf', 10)), at)
  on conflict (share_link_id) do update set hash = excluded.hash, set_at = excluded.set_at;
  update public.share_links set password_set_at = at where id = link.id;
  return at;
end;
$$;
revoke all on function public.set_link_password(uuid, text) from public, anon;
grant execute on function public.set_link_password(uuid, text) to authenticated;
comment on function public.set_link_password(uuid, text) is
  'A studio member sets, changes or clears (null or empty) the password of their project''s link that isn''t revoked (42501, 22023). 6 to 64 characters, at most 72 bytes, no whitespace at either end (22023). Stores a bcrypt hash and a new password_set_at, so every client already in types it again. Returns the new password_set_at, null when cleared. ADR 0028 point 9, #428. See docs/database.md.';

-- ---------------------------------------------------------------------------------------------------------------------
-- 11 and 12. Redeeming checks the password. The one-argument version is dropped: left in place it would skip it.
drop function public.redeem_share_link(text);

create function public.redeem_share_link(link_token text, link_password text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid     uuid := (select auth.uid());
  link    public.share_links%rowtype;
  mine    public.project_access%rowtype;
  oldest  timestamptz;
  stored  text;
begin
  if uid is null then
    raise exception 'Sign in required' using errcode = '42501';
  end if;
  -- A read-only call (PostgREST runs GET /rpc read-only) could never log a wrong guess, and the statement it then failed
  -- at would tell a right password from a wrong one: refuse it before anything else, the same way for every input.
  if current_setting('transaction_read_only') = 'on' then
    raise exception 'Redeem a link with POST' using errcode = '25006';
  end if;

  select * into link
  from public.share_links l
  where l.token = link_token
    and l.revoked_at is null
    and (l.expires_at is null or l.expires_at > now());
  if not found then
    return null;
  end if;

  -- Studio members already have access: no grant, no password, nothing logged.
  if private.is_project_member(link.project_id) then
    return jsonb_build_object('project_id', link.project_id);
  end if;

  if link.password_set_at is not null then
    -- A client whose grant on THIS link already holds the current password goes straight through.
    select * into mine from public.project_access a
    where a.project_id = link.project_id and a.user_id = uid and a.share_link_id = link.id;
    if not found or mine.password_ok_at is distinct from link.password_set_at then
      -- Only a typed password counts: no lock, no hash, no logged guess for an empty one.
      if link_password is null or link_password = '' then
        return jsonb_build_object('refused', 'password');
      end if;
      perform pg_advisory_xact_lock(hashtextextended('share_link_guess:' || link.id::text, 0));
      select min(g.at) into oldest
      from (select g.at from private.share_link_guesses g
            where g.share_link_id = link.id and g.at > now() - interval '15 minutes'
            order by g.at desc limit 10) g
      having count(*) >= 10;
      if oldest is not null then
        return jsonb_build_object('refused', 'wait', 'retry_after', oldest + interval '15 minutes');
      end if;
      select p.hash into stored from private.share_link_passwords p where p.share_link_id = link.id;
      if stored is null or extensions.crypt(link_password, stored) <> stored then
        delete from private.share_link_guesses where share_link_id = link.id and at < now() - interval '1 day';
        insert into private.share_link_guesses (share_link_id) values (link.id);
        return jsonb_build_object('refused', 'password');
      end if;
    end if;
  end if;

  insert into public.project_access (project_id, user_id, share_link_id, password_ok_at)
  values (link.project_id, uid, link.id, link.password_set_at)
  on conflict (project_id, user_id) do update set
    share_link_id  = excluded.share_link_id,
    password_ok_at = excluded.password_ok_at,
    notify_email  = case when project_access.share_link_id = excluded.share_link_id then project_access.notify_email end,
    notify_since  = case when project_access.share_link_id = excluded.share_link_id then project_access.notify_since end,
    notify_token  = case when project_access.share_link_id = excluded.share_link_id then project_access.notify_token end;

  return jsonb_build_object('project_id', link.project_id);
end;
$$;
revoke all on function public.redeem_share_link(text, text) from public, anon;
grant execute on function public.redeem_share_link(text, text) to authenticated;
comment on function public.redeem_share_link(text, text) is
  'The only way a client grant is created (ADR 0005). For a live link: a studio member gets {project_id} and no grant; a link with a password needs it (or the caller''s grant on this link already holds the current one), else {refused: password}; after 10 wrong guesses in 15 minutes on the link every try gets {refused: wait, retry_after}, checked under a lock before any hashing; a read-only call (GET) is refused first (25006), so it can neither skip the count nor tell right from wrong; a right one inserts or moves the caller''s grant with the password it typed and returns {project_id}. Null for an unknown, revoked or closed link. Moving a grant to another link clears its new-version email (#262). ADR 0028 points 11 and 12, #428. See docs/database.md.';

-- ---------------------------------------------------------------------------------------------------------------------
-- The landing's state gains `password`: an open link with one shows the field beside Listen.
create or replace function public.share_link_state(link_token text)
returns table (state text, expires_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select case when l.expires_at is not null and l.expires_at <= now() then 'closed'
              when l.password_set_at is not null then 'password'
              else 'live' end,
         l.expires_at
  from public.share_links l
  where l.token = link_token
    and l.revoked_at is null;
$$;
comment on function public.share_link_state(text) is
  'The /s/ landing''s state for a token before redeeming (anon too): live, password (open, with a password) or closed, with the closing date; no row for an unknown or revoked link. Nothing else about the link. ADR 0028 points 4 and 11, #608, #428 (was share_link_active, #380). See docs/database.md.';

comment on function public.my_link_state(uuid) is
  'For the review page: the token of the caller''s own grant''s link on this project when that link isn''t revoked but the grant isn''t live (closed, or a password they haven''t typed), so the page can redirect to its landing; null for anyone else. ADR 0028 points 4 and 10, #608, #428. See docs/database.md.';
