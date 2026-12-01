-- The review link's settings (#230, mockup A approved by RG 2026-12-01): a message to the client, and comments off.
--
-- * Both live on the project, not on share_links: they belong to the project's one link (ADR 0017) and carry over when
--   the link is revoked and a new one made, which a column on the project does without copying anything.
-- * client_message: plain text the studio writes for the client, line breaks kept, 1 to 500 characters, null for none.
--   client_message_from is who wrote it, as display text (like comments.author_name), because clients can't read
--   profiles. Set by the projects_stamp_client_message trigger, never by the caller.
-- * clients_can_comment: false turns comments off for the link's clients. Earlier comments stay visible but read only
--   (RG, 2026-12-01): a client can't add, edit, delete, resolve or reopen a comment while it's off. Studio members still
--   comment and moderate. Reviews are unchanged: submit_review's rule (a comment or the note, #292) still holds, so
--   with comments off the note is the way to say why.
-- * Writes: studio members, through the existing "members can edit their workspace's projects" policy and a column
--   grant on the two settings. Guests read them through the projects select policy they already have.

-- ---------------------------------------------------------------------------------------------------------------------
-- Columns
alter table public.projects
  add column client_message      text check (client_message is null or (char_length(client_message) between 1 and 500
                                             and btrim(client_message, E' \t\r\n') <> '')),
  add column client_message_from text,
  add column clients_can_comment boolean not null default true;

comment on column public.projects.client_message is
  'The studio''s message to the client, shown on the review page under the project title (#230). Plain text, 1 to 500 characters; null for none.';
comment on column public.projects.client_message_from is
  'Who wrote client_message: the studio member''s profile name when they saved it, null when they had none or there is no message. Set by projects_stamp_client_message. #230.';
comment on column public.projects.clients_can_comment is
  'False turns comments off for the link''s clients: earlier comments stay, read only; studio members still comment (#230).';

grant update (client_message, clients_can_comment) on public.projects to authenticated;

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

create trigger projects_stamp_client_message
  before insert or update on public.projects
  for each row execute function private.stamp_client_message();

comment on function private.stamp_client_message() is
  'Trigger function for projects_stamp_client_message: sets client_message_from to the caller''s profile name when client_message changes (null with no message), keeping the old value otherwise; whatever the caller sent is overwritten. #230. See docs/database.md.';
comment on trigger projects_stamp_client_message on public.projects is
  'Stamps who wrote the message to the client (client_message_from). #230. See docs/database.md.';

-- ---------------------------------------------------------------------------------------------------------------------
-- Who may comment: a member of the song's studio, or a guest with a live grant while the project's comments are on.
-- Reads songs and projects, never comments, so the comments policies can use it (insert … returning works).
create function private.can_comment_on_song(sid uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1
    from public.songs s
    join public.projects p on p.id = s.project_id
    where s.id = sid
      and (private.is_member(s.workspace_id) or (p.clients_can_comment and private.has_project_grant(s.project_id)))
  );
$$;
revoke all on function private.can_comment_on_song(uuid) from public;
grant execute on function private.can_comment_on_song(uuid) to authenticated;
comment on function private.can_comment_on_song(uuid) is
  'Policy helper: the caller is a member of the song''s workspace, or holds a live grant on its project while clients_can_comment is on. #230. See docs/database.md.';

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
