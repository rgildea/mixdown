-- Comment edit, delete and resolve (ADR 0013; issues #121, #122, #115).
--
-- * Still no direct update or delete grant on comments: every change goes through one of the four security definer
--   functions below. Each checks the caller's right itself, changes only its own columns, and returns the row.
-- * Rights (ADR 0013): the author edits (while they can still access the song); the author or any studio member
--   deletes, resolves and reopens. Another client on the song, a revoked client and other studios can do nothing.
-- * One error for "no such comment" and "not allowed" (42501), so ids can't be probed.
-- * edited_at and resolved_at come from the database clock, never the browser.
-- * resolved_by_name is display text, like author_name: clients can't read the studio's profiles, and the list
--   says "Resolved by R.G." to everyone (ADR 0013 changelog, 2026-11-23).

alter table public.comments
  add column edited_at        timestamptz,
  add column resolved_at      timestamptz,
  add column resolved_by      uuid references auth.users (id) on delete set null,
  add column resolved_by_name text check (resolved_by_name is null or char_length(btrim(resolved_by_name)) between 1 and 80),
  -- An open comment has no resolver. (A resolved one may lose resolved_by when that account is deleted.)
  add constraint comments_resolver_only_when_resolved
    check (resolved_at is not null or (resolved_by is null and resolved_by_name is null));

comment on column public.comments.edited_at is 'Set by edit_comment() when the author changes the text (#121).';
comment on column public.comments.resolved_at is 'Set by resolve_comment(), cleared by reopen_comment() (#115).';
comment on column public.comments.resolved_by is 'Who resolved it; null when open (or their account was deleted).';
comment on column public.comments.resolved_by_name is
  'The resolver''s display name at the time: the studio member''s profile name, or the author''s comment name.';

-- The caller may delete, resolve or reopen this comment: its author while they can access the song, or a studio
-- member. Takes the locked row's columns, so it never looks comments up again. Never null: an author whose account
-- was deleted (null) must give false, not null, or `if not …` in the callers would let everyone through.
create function private.may_moderate_comment(c_song_id uuid, c_author uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select coalesce(c_author = (select auth.uid()) and private.can_access_song(c_song_id), false)
      or private.is_song_member(c_song_id);
$$;
revoke all on function private.may_moderate_comment(uuid, uuid) from public;

-- ---------------------------------------------------------------------------------------------
-- edit_comment: the author only (with access). Changes body and edited_at.
-- ---------------------------------------------------------------------------------------------
create function public.edit_comment(comment_id uuid, new_body text)
returns public.comments
language plpgsql security definer set search_path = ''
as $$
declare
  c public.comments%rowtype;
  trimmed text := btrim(coalesce(new_body, ''));
begin
  select * into c from public.comments where id = comment_id for update;
  if not found or c.author_user_id is null or c.author_user_id is distinct from (select auth.uid())
     or not private.can_access_song(c.song_id) then
    raise exception 'Comment not found or not allowed' using errcode = '42501';
  end if;
  if char_length(trimmed) not between 1 and 2000 then
    raise exception 'A comment is 1 to 2000 characters' using errcode = '23514';
  end if;
  -- Saving the same text isn't an edit.
  if trimmed = c.body then
    return c;
  end if;
  update public.comments set body = trimmed, edited_at = now() where id = comment_id returning * into c;
  return c;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- delete_comment: the author (with access) or a studio member. Hard delete (ADR 0013).
-- ---------------------------------------------------------------------------------------------
create function public.delete_comment(comment_id uuid)
returns public.comments
language plpgsql security definer set search_path = ''
as $$
declare
  c public.comments%rowtype;
begin
  select * into c from public.comments where id = comment_id for update;
  if not found or not private.may_moderate_comment(c.song_id, c.author_user_id) then
    raise exception 'Comment not found or not allowed' using errcode = '42501';
  end if;
  delete from public.comments where id = comment_id;
  return c;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- resolve_comment / reopen_comment: the author (with access) or a studio member.
-- ---------------------------------------------------------------------------------------------
create function public.resolve_comment(comment_id uuid)
returns public.comments
language plpgsql security definer set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  c public.comments%rowtype;
  name text;
begin
  select * into c from public.comments where id = comment_id for update;
  if not found or not private.may_moderate_comment(c.song_id, c.author_user_id) then
    raise exception 'Comment not found or not allowed' using errcode = '42501';
  end if;
  -- Already resolved: keep who resolved it first.
  if c.resolved_at is not null then
    return c;
  end if;
  -- A studio member resolves under their profile name (as they comment, ADR 0011); the author under the name on
  -- the comment. A member without a profile yet shows as "Studio".
  if private.is_song_member(c.song_id) then
    select p.display_name into name from public.profiles p where p.user_id = uid;
    name := coalesce(name, case when c.author_user_id = uid then c.author_name end, 'Studio');
  else
    name := c.author_name;
  end if;
  update public.comments set resolved_at = now(), resolved_by = uid, resolved_by_name = name
  where id = comment_id returning * into c;
  return c;
end;
$$;

create function public.reopen_comment(comment_id uuid)
returns public.comments
language plpgsql security definer set search_path = ''
as $$
declare
  c public.comments%rowtype;
begin
  select * into c from public.comments where id = comment_id for update;
  if not found or not private.may_moderate_comment(c.song_id, c.author_user_id) then
    raise exception 'Comment not found or not allowed' using errcode = '42501';
  end if;
  update public.comments set resolved_at = null, resolved_by = null, resolved_by_name = null
  where id = comment_id returning * into c;
  return c;
end;
$$;

-- Supabase grants execute on new public functions to anon directly, so revoke from anon as well as public.
revoke all on function public.edit_comment(uuid, text), public.delete_comment(uuid),
  public.resolve_comment(uuid), public.reopen_comment(uuid) from public, anon;
grant execute on function public.edit_comment(uuid, text), public.delete_comment(uuid),
  public.resolve_comment(uuid), public.reopen_comment(uuid) to authenticated;
