-- The review link's settings (#230, mockup A approved by RG 2026-12-01): a message to the client, and comments off.
--
-- * Both live on the share link, not the project: each link gets its own (RG, 2026-12-01). A new link often means a new
--   person, so revoking a link and making a new one starts again with no message and comments on.
-- * client_message: plain text the studio writes for the client, line breaks kept, 1 to 500 characters, null for none.
--   client_message_from is who wrote it, as display text (like comments.author_name), because clients can't read
--   profiles. Set by the share_links_stamp_client_message trigger, never by the caller.
-- * clients_can_comment: false turns comments off for the link's clients. Earlier comments stay visible but read only
--   (RG, 2026-12-01): a client can't add, edit, delete, resolve or reopen a comment while it's off. Studio members still
--   comment and moderate. Reviews are unchanged: submit_review's rule (a comment or the note, #292) still holds, so
--   with comments off the note is the way to say why.
-- * Writes: studio members, on an active link only (a column grant; the update policy now covers settings and revoking). Reads: members read
--   share_links as before; clients can't read share_links (the token is the studio's), so they get the settings of
--   their own grant's link through review_link_settings().

-- ---------------------------------------------------------------------------------------------------------------------
-- Columns
alter table public.share_links
  add column client_message      text check (client_message is null or (char_length(client_message) between 1 and 500
                                             and btrim(client_message, E' \t\r\n') <> '')),
  add column client_message_from text,
  add column clients_can_comment boolean not null default true;

comment on column public.share_links.client_message is
  'The studio''s message to the link''s clients, shown on the review page under the project title (#230). Plain text, 1 to 500 characters; null for none.';
comment on column public.share_links.client_message_from is
  'Who wrote client_message: the studio member''s profile name when they saved it, null when they had none or there is no message. Set by share_links_stamp_client_message. #230.';
comment on column public.share_links.clients_can_comment is
  'False turns comments off for the link''s clients: earlier comments stay, read only; studio members still comment (#230).';

grant update (client_message, clients_can_comment) on public.share_links to authenticated;

-- Members change an active link: its settings, or revoke it. One update policy replaces the revoke-only one, because
-- permissive policies are OR'ed separately for USING and WITH CHECK: a second policy would let a member select a revoked
-- row through one and pass the check of the other, un-revoking it. A revoked link can't be updated at all, so revoking
-- stays final and its settings stay as they were.
drop policy "members can revoke their projects' links" on public.share_links;
create policy "members can change their projects' active links"
  on public.share_links for update to authenticated
  using (private.is_project_member(project_id) and revoked_at is null)
  with check (private.is_project_member(project_id));

-- ---------------------------------------------------------------------------------------------------------------------
-- Who wrote the message. Insert is table-wide for members, so the trigger runs on insert too and overwrites whatever
-- was sent; an update that doesn't change the message keeps the old author.
create function private.stamp_client_message()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if new.client_message is null then
    new.client_message_from := null;
  elsif tg_op = 'INSERT' or new.client_message is distinct from old.client_message then
    new.client_message_from := (select p.display_name from public.profiles p where p.user_id = (select auth.uid()));
  else
    new.client_message_from := old.client_message_from;
  end if;
  return new;
end;
$$;
revoke all on function private.stamp_client_message() from public;

create trigger share_links_stamp_client_message
  before insert or update on public.share_links
  for each row execute function private.stamp_client_message();

comment on function private.stamp_client_message() is
  'Trigger function for share_links_stamp_client_message: sets client_message_from to the caller''s profile name when client_message changes (null with no message), keeping the old value otherwise; whatever the caller sent is overwritten. #230. See docs/database.md.';
comment on trigger share_links_stamp_client_message on public.share_links is
  'Stamps who wrote the message to the client (client_message_from). #230. See docs/database.md.';

-- ---------------------------------------------------------------------------------------------------------------------
-- What the review page shows: the settings of the caller's own grant's link while it is live, or for a studio member
-- the project's active link. No row for anyone else (or a member with no active link), so ids can't be probed.
create function public.review_link_settings(p_project_id uuid)
returns table (client_message text, client_message_from text, clients_can_comment boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select l.client_message, l.client_message_from, l.clients_can_comment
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
  'The review link''s settings (message, who wrote it, comments on) for the review page: the caller''s own live grant''s link, or the active link for a studio member; no row for anyone else. Never the token. #230. See docs/database.md.';

-- ---------------------------------------------------------------------------------------------------------------------
-- Who may comment: a member of the song's studio, or a guest whose grant's link is live and has comments on (as
-- has_project_grant, plus the switch). Reads songs, project_access and share_links, never comments, so the comments policies can use it (insert … returning works).
create function private.can_comment_on_song(sid uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.songs s
    where s.id = sid
      and (private.is_member(s.workspace_id)
           or exists (select 1
                      from public.project_access a
                      join public.share_links l on l.id = a.share_link_id and l.project_id = a.project_id
                      where a.project_id = s.project_id
                        and a.user_id = (select auth.uid())
                        and l.revoked_at is null
                        and (l.expires_at is null or l.expires_at > now())
                        and l.clients_can_comment))
  );
$$;
revoke all on function private.can_comment_on_song(uuid) from public;
grant execute on function private.can_comment_on_song(uuid) to authenticated;
comment on function private.can_comment_on_song(uuid) is
  'Policy helper: the caller is a member of the song''s workspace, or holds a grant on its project whose link is live and has clients_can_comment on. #230. See docs/database.md.';

drop policy "song members and active grantees comment as themselves" on public.comments;
create policy "song members and guests with comments on comment as themselves"
  on public.comments for insert to authenticated
  with check (private.can_comment_on_song(song_id) and author_user_id = (select auth.uid()));

-- The author's own changes need comments on too (read only while off); a studio member's don't.
create or replace function private.may_moderate_comment(c_song_id uuid, c_author uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select coalesce(c_author = (select auth.uid()) and private.can_comment_on_song(c_song_id), false)
      or private.is_song_member(c_song_id);
$$;
comment on function private.may_moderate_comment(uuid, uuid) is
  'The caller may delete, resolve or reopen a comment: its author while they may comment on the song (a live grant and comments on, #230), or a studio member. Never null. ADR 0013. See docs/database.md.';

create or replace function public.edit_comment(comment_id uuid, new_body text)
returns public.comments
language plpgsql security definer set search_path = ''
as $$
declare
  c public.comments%rowtype;
  trimmed text := btrim(coalesce(new_body, ''));
begin
  select * into c from public.comments where id = comment_id for update;
  if not found or c.author_user_id is null or c.author_user_id is distinct from (select auth.uid())
     or not private.can_comment_on_song(c.song_id) then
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
-- create or replace keeps the old comment, so it is written again (AGENTS.md).
comment on function public.edit_comment(uuid, text) is
  'API: the author changes a comment''s body and edited_at, while they may comment on the song (a studio member, or a live grant with comments on, #230). ADR 0013, #121. See docs/database.md.';
