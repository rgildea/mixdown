-- Studio badge on comments (ADR 0011, issue #69).
--
-- author_name is free text, so anyone holding a share link could post as the engineer. author_is_studio is
-- decided by the database at insert: true only when the author is a member of the song's workspace. Nobody
-- can write it (it isn't in the insert grant, and the trigger overwrites it), and the UI's Studio tag reads
-- only this column, never author_name. A studio comment also takes the author's profile name, when they have
-- a profile, so an engineer always posts under their profile name.

alter table public.comments add column author_is_studio boolean not null default false;
comment on column public.comments.author_is_studio is
  'Set by the database: the author was a member of the song''s workspace when they posted (ADR 0011, #69).';

-- Is this user a member of the song's workspace? Takes the author explicitly (not auth.uid()), so it is
-- right for any insert. SECURITY DEFINER: reads songs/workspace_members/profiles past their RLS.
create function private.stamp_comment_author()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  profile_name text;
begin
  new.author_is_studio := new.author_user_id is not null and exists (
    select 1
    from public.songs s
    join public.workspace_members m on m.workspace_id = s.workspace_id
    where s.id = new.song_id and m.user_id = new.author_user_id
  );
  if new.author_is_studio then
    select p.display_name into profile_name from public.profiles p where p.user_id = new.author_user_id;
    if profile_name is not null then
      new.author_name := profile_name;
    end if;
  end if;
  return new;
end;
$$;
revoke all on function private.stamp_comment_author() from public;

create trigger comments_stamp_author
  before insert on public.comments
  for each row execute function private.stamp_comment_author();

-- Existing comments: mark the ones engineers wrote on their own studio's songs.
update public.comments c set author_is_studio = true
where exists (
  select 1
  from public.songs s
  join public.workspace_members m on m.workspace_id = s.workspace_id
  where s.id = c.song_id and m.user_id = c.author_user_id
);
