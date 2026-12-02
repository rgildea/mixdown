-- #389: Turn off on the review link clears the caller's address on every grant of the project that has it (the
-- client's other devices), not just their own grant. ADR 0014 point 10.
create or replace function public.set_version_email(p_project_id uuid, p_email text)
returns text language plpgsql security definer set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  v   text := nullif(private.trim_ws(coalesce(p_email, '')), '');
begin
  if uid is null then
    raise exception 'Sign in required' using errcode = '42501';
  end if;
  if v is null then
    -- Every grant of the project with the caller's address (their other devices), as unsubscribe and Remove do:
    -- someone typing the same address on a private link is almost certainly the same person, and the worst case is a
    -- bandmate turning it off, which can be set again (Ryan, #389).
    update public.project_access o set notify_email = null, notify_since = null, notify_token = null
    from public.project_access t
    where t.project_id = p_project_id and t.user_id = uid
      and o.project_id = t.project_id and lower(o.notify_email) = lower(t.notify_email);
    return null;
  end if;
  if char_length(v) > 254 or v !~ '^[^@[:space:]<>,;"()]+@[^@[:space:]<>,;"()]+\.[^@[:space:]<>,;"()]+$' then
    raise exception 'Enter an email address like name@example.com' using errcode = '22023';
  end if;
  if not private.has_project_grant(p_project_id) then
    raise exception 'No access to this project' using errcode = '42501';
  end if;
  -- One opt-in at a time per project, so two can't both pass the count.
  perform pg_advisory_xact_lock(hashtext('mixdown.version_email:' || p_project_id::text));
  -- Different addresses: the same one on another grant (the client's other device) takes no new place.
  if (select count(distinct lower(a.notify_email)) from public.project_access a
      join public.share_links l on l.id = a.share_link_id and l.project_id = a.project_id
      where a.project_id = p_project_id and a.user_id <> uid and lower(a.notify_email) <> lower(v)
        and l.revoked_at is null and (l.expires_at is null or l.expires_at > now())) >= 5 then
    raise exception 'This project has reached its limit for email updates' using errcode = 'MX429';
  end if;
  update public.project_access
  set notify_email = v, notify_since = now(), notify_token = gen_random_uuid()
  where project_id = p_project_id and user_id = uid;
  return v;
end;
$$;
-- create or replace keeps the old comment, so set it again.
comment on function public.set_version_email(uuid, text) is
  'API: a client sets (live grant, valid address, under the project''s cap of 5 different addresses, fresh token) their own new-version email address, or clears it (always; on every grant of the project with that address, #389). 22023 bad address, 42501 no live grant, MX429 cap. ADR 0014 point 10, #262. See docs/database.md.';
