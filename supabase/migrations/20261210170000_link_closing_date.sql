-- A review link's closing date (#608, ADR 0028 points 1 to 7). share_links.expires_at exists since #43 and every
-- "live" check already reads it; this lets members set it, guards it, and gives the link pages what they need to say
-- "This link closed on {date}" and "Open until {date}".

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. Members set, change and clear the date on a link that isn't revoked: the existing update policy ("members can
-- change their projects' active links", revoked_at is null) covers the row; this adds the column. An expired link is
-- still the project's one active link, so moving or clearing the date reopens it; revoke stays final.
grant update (expires_at) on public.share_links to authenticated;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. A new date must be in the future, so the raw API can't use it as a backdated revoke. Checked only when the date is
-- set or changed: revoking a link whose date has passed, or editing its message, carries the old date and must work.
-- Clearing it is always allowed. No upper limit.
create function private.check_link_closing_date()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.expires_at is not null
     and (tg_op = 'INSERT' or new.expires_at is distinct from old.expires_at)
     and new.expires_at <= now() then
    raise exception 'A closing date must be in the future' using errcode = '22023';
  end if;
  return new;
end;
$$;
revoke all on function private.check_link_closing_date() from public;

create trigger share_links_check_closing_date
  before insert or update on public.share_links
  for each row execute function private.check_link_closing_date();

comment on function private.check_link_closing_date() is
  'Trigger function for share_links_check_closing_date: refuses (22023) a closing date (expires_at) that isn''t in the future, only when it is set or changed, so revoking or editing a link whose date has passed still works; clearing is always allowed. ADR 0028 point 2, #608. See docs/database.md.';
comment on trigger share_links_check_closing_date on public.share_links is
  'A new or changed closing date must be in the future (ADR 0028 point 2, #608). See docs/database.md.';

-- ---------------------------------------------------------------------------------------------------------------------
-- 4. The landing's state: share_link_active (#380) becomes share_link_state. `live` or `closed`, with the date, for a
-- link that isn't revoked; no row for an unknown or revoked token (alike, so the landing never confirms a token
-- existed). #428 adds `password`. Callable without a session: the token is the secret, and the date is what its holder
-- would be told anyway. No side effects.
drop function public.share_link_active(text);

create function public.share_link_state(link_token text)
returns table (state text, expires_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select case when l.expires_at is null or l.expires_at > now() then 'live' else 'closed' end, l.expires_at
  from public.share_links l
  where l.token = link_token
    and l.revoked_at is null;
$$;
revoke all on function public.share_link_state(text) from public;
grant execute on function public.share_link_state(text) to anon, authenticated;
comment on function public.share_link_state(text) is
  'The /s/ landing''s state for a token before redeeming (anon too): live or closed, with the closing date; no row for an unknown or revoked link. Nothing else about the link. ADR 0028 point 4, #608 (was share_link_active, #380). See docs/database.md.';

-- /review/{id} has no token: for a caller whose own grant's link has closed (not revoked), the token, so the page can
-- send them to /s/{token} and its closed page. Nothing for a revoked link, a live one (the page shows) or anyone else
-- (the page stays a 404). The token goes only to a session that already redeemed it. #428 adds "behind a password they
-- haven't typed".
create function public.my_link_state(p_project_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select l.token
  from public.project_access a
  join public.share_links l on l.id = a.share_link_id
  where a.project_id = p_project_id
    and a.user_id = (select auth.uid())
    and l.revoked_at is null
    and l.expires_at is not null
    and l.expires_at <= now()
  limit 1;
$$;
revoke all on function public.my_link_state(uuid) from public, anon;
grant execute on function public.my_link_state(uuid) to authenticated;
comment on function public.my_link_state(uuid) is
  'For the review page: the token of the caller''s own grant''s link on this project when that link has closed (not revoked), so the page can redirect to its closed landing; null for anyone else. ADR 0028 point 4, #608. See docs/database.md.';

-- ---------------------------------------------------------------------------------------------------------------------
-- 7. Clients see the date before it passes ("Open until {date}"): review_link_settings also returns expires_at. A new
-- column in the result means drop and create (which loses the comment and grants: both re-made here).
drop function public.review_link_settings(uuid);
create function public.review_link_settings(p_project_id uuid)
returns table (client_message text, client_message_from text, clients_can_comment boolean, expires_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select l.client_message, l.client_message_from, l.clients_can_comment, l.expires_at
  from public.share_links l
  where l.project_id = p_project_id
    and l.revoked_at is null
    and (l.expires_at is null or l.expires_at > now())
    and (private.is_project_member(p_project_id)
         or exists (select 1 from public.project_access a
                    where a.project_id = p_project_id and a.user_id = (select auth.uid()) and a.share_link_id = l.id));
$$;
revoke all on function public.review_link_settings(uuid) from public, anon;
grant execute on function public.review_link_settings(uuid) to authenticated;
comment on function public.review_link_settings(uuid) is
  'The review link''s settings (message, who wrote it, comments on, closing date) for the review page: the caller''s own live grant''s link, or the active link for a studio member; no row for anyone else. Never the token. #230, #608. See docs/database.md.';
