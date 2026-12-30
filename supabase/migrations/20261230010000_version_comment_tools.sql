-- Studio tools for a version's comments.

create function public.remove_version_comments(p_version_id uuid)
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  n integer;
begin
  delete from public.comments where version_id = p_version_id;
  get diagnostics n = row_count;
  return n;
end;
$$;
revoke all on function public.remove_version_comments(uuid) from public, anon;
grant execute on function public.remove_version_comments(uuid) to authenticated;
comment on function public.remove_version_comments(uuid) is
  'API: removes every comment on one version; returns how many.';
