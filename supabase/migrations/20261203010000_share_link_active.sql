-- Whether a share link is live, for its landing page (#380). Before this, /s/{token} could only ask
-- share_link_studio_name, which returns null for a dead link AND for a live link whose studio has no name, so the page
-- offered Listen on a revoked or expired link and said "no longer active" only after the tap.
--
-- Callable without a session (anon), like share_link_studio_name and redeem_share_link: the token is the secret, so
-- saying whether it's live reveals nothing its holder couldn't learn by tapping Listen. No side effects: the page must
-- never redeem or sign anyone in on load (ADR 0005).

create function public.share_link_active(link_token text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.share_links l
    where l.token = link_token
      and l.revoked_at is null
      and (l.expires_at is null or l.expires_at > now())
  );
$$;

revoke all on function public.share_link_active(text) from public;
grant execute on function public.share_link_active(text) to anon, authenticated;
comment on function public.share_link_active(text) is
  'True when a share link with this token exists and is neither revoked nor expired, for the /s/ landing page before redeeming (anon too); reveals nothing else. #380. See docs/database.md.';
