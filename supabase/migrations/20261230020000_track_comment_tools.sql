-- Studio tools for a whole track's comments, on top of remove_version_comments.

create function public.remove_track_comments(p_track_id uuid)
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  n integer;
begin
  if not private.is_track_member(p_track_id) then
    raise exception 'Track not found or not allowed' using errcode = '42501';
  end if;
  select coalesce(sum(public.remove_version_comments(v.id)), 0) into n
  from public.versions v where v.track_id = p_track_id;
  return n;
end;
$$;
revoke all on function public.remove_track_comments(uuid) from public, anon;
grant execute on function public.remove_track_comments(uuid) to authenticated;
comment on function public.remove_track_comments(uuid) is
  'API: a studio member removes every comment on one track; returns how many. Anyone else gets 42501.';

create function public.edit_comment_body(p_comment_id uuid, p_body text)
returns public.comments
language plpgsql security definer set search_path = ''
as $$
declare
  c public.comments%rowtype;
begin
  update public.comments set body = p_body where id = p_comment_id returning * into c;
  return c;
end;
$$;
revoke all on function public.edit_comment_body(uuid, text) from public, anon;
grant execute on function public.edit_comment_body(uuid, text) to authenticated;
comment on function public.edit_comment_body(uuid, text) is
  'API: changes the text of one comment.';
