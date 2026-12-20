-- One rule for "trimmed" text (#785). The app trims every name, title, comment and note with JavaScript's trim(), and
-- the database is the boundary (ADR 0023), so every CHECK and function that says "trimmed" now strips exactly that set:
--
--   [ \t\n\v\f\r\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]
--
-- (tab, line tab, form feed, space, no-break space and the other Unicode spaces, the line terminators and the byte
-- order mark), the class versions_name_length (#131) and workspaces_name_check (#80) already listed. Before this, three
-- other rules were in use: btrim() (spaces only, so "\n\n" was a comment, a title or a name), btrim(x, ' \t\r\n') for
-- the link's client message, and private.trim_ws with \s (locale-dependent, and it keeps U+00A0 and U+FEFF).
--
-- The class is written out in each CHECK rather than called from a function: a CHECK on a table users write directly
-- runs with the writer's rights, so a function in it would need an execute grant for every role that writes (the snag
-- #80 hit). private.trim_ws lists the same class for the functions that trim before they check.
--
-- Rows: the app has always trimmed with trim() before saving, so no row it wrote breaks the new rules. A row that does
-- (written through the raw API) makes this migration fail, on purpose: look at it rather than let a quiet fix change it.

-- ---------------------------------------------------------------------------------------------------------------------
-- The function the review, comment and email functions trim with.
create or replace function private.trim_ws(t text)
returns text language sql immutable set search_path = ''
as $$
  select regexp_replace(t,
    '^[ \t\n\v\f\r\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+|[ \t\n\v\f\r\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+$',
    '', 'g')
$$;
comment on function private.trim_ws(text) is
  'Trims exactly what JavaScript''s trim() strips (Unicode spaces, line terminators, U+FEFF), the one "trimmed" rule of every CHECK and function. ADR 0020, #93; #785. See docs/database.md.';

-- ---------------------------------------------------------------------------------------------------------------------
-- Comments: 1 to 2000 (body) or 1 to 80 (names) characters once trimmed; the stored text may keep its ends.
alter table public.comments drop constraint comments_body_check;
alter table public.comments add constraint comments_body_check check (char_length(regexp_replace(body,
  '^[ \t\n\v\f\r\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+|[ \t\n\v\f\r\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+$',
  '', 'g')) between 1 and 2000);
alter table public.comments drop constraint comments_author_name_check;
alter table public.comments add constraint comments_author_name_check check (char_length(regexp_replace(author_name,
  '^[ \t\n\v\f\r\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+|[ \t\n\v\f\r\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+$',
  '', 'g')) between 1 and 80);
alter table public.comments drop constraint comments_resolved_by_name_check;
alter table public.comments add constraint comments_resolved_by_name_check check (resolved_by_name is null
  or char_length(regexp_replace(resolved_by_name,
  '^[ \t\n\v\f\r\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+|[ \t\n\v\f\r\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+$',
  '', 'g')) between 1 and 80);

-- Project and track titles: 1 to 200 characters once trimmed.
alter table public.projects drop constraint projects_title_check;
alter table public.projects add constraint projects_title_check check (char_length(regexp_replace(title,
  '^[ \t\n\v\f\r\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+|[ \t\n\v\f\r\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+$',
  '', 'g')) between 1 and 200);
alter table public.tracks drop constraint tracks_title_check;
alter table public.tracks add constraint tracks_title_check check (char_length(regexp_replace(title,
  '^[ \t\n\v\f\r\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+|[ \t\n\v\f\r\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+$',
  '', 'g')) between 1 and 200);

-- Stored already trimmed: the profile name and the review tables' names and note (no whitespace at either end, the
-- shape of versions_name_length).
alter table public.profiles drop constraint profiles_display_name_check;
alter table public.profiles add constraint profiles_display_name_check check (char_length(display_name) between 1 and 80
  and display_name !~ '^[ \t\n\v\f\r\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]'
  and display_name !~ '[ \t\n\v\f\r\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]$');
alter table public.review_submissions drop constraint review_submissions_display_name_check;
alter table public.review_submissions add constraint review_submissions_display_name_check check (
  char_length(display_name) between 1 and 80
  and display_name !~ '^[ \t\n\v\f\r\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]'
  and display_name !~ '[ \t\n\v\f\r\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]$');
alter table public.review_submissions drop constraint review_submissions_note_check;
alter table public.review_submissions add constraint review_submissions_note_check check (note is null
  or (char_length(note) between 1 and 5000
      and note !~ '^[ \t\n\v\f\r\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]'
      and note !~ '[ \t\n\v\f\r\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]$'));
alter table public.review_actions drop constraint review_actions_display_name_check;
alter table public.review_actions add constraint review_actions_display_name_check check (
  char_length(display_name) between 1 and 80
  and display_name !~ '^[ \t\n\v\f\r\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]'
  and display_name !~ '[ \t\n\v\f\r\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]$');

-- The link's message to the client: 1 to 500 characters with something besides whitespace.
alter table public.share_links drop constraint share_links_client_message_check;
alter table public.share_links add constraint share_links_client_message_check check (client_message is null
  or (char_length(client_message) between 1 and 500
      and client_message ~ '[^ \t\n\v\f\r\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]'));

-- ---------------------------------------------------------------------------------------------------------------------
-- edit_comment trimmed with btrim(): the same body as 20261203050000_rename_tracks_versions.sql with private.trim_ws.
create or replace function public.edit_comment(comment_id uuid, new_body text)
returns public.comments
language plpgsql security definer set search_path = ''
as $$
declare
  c public.comments%rowtype;
  trimmed text := private.trim_ws(coalesce(new_body, ''));
begin
  select * into c from public.comments where id = comment_id for update;
  if not found or c.author_user_id is null or c.author_user_id is distinct from (select auth.uid())
     or not private.can_comment_on_track(c.track_id) then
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
comment on function public.edit_comment(uuid, text) is
  'API: the author changes a comment''s body (trimmed by private.trim_ws, #785) and edited_at, while they may comment on the track (a studio member, or a live grant with comments on, #230). ADR 0013, #121. See docs/database.md.';
