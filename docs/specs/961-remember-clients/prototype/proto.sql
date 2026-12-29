-- PROTOTYPE for #961, ADR 0034. Throwaway: run on the local stack only, never as a migration. probe.mts tries it.
create or replace function private.guard_auth_users() returns trigger language plpgsql security definer set search_path='' as $$
declare proven boolean;
begin
  if tg_op='INSERT' then
    if new.is_anonymous or private.is_invited(new.email) then return new; end if;
    raise exception 'Mixdown is invite-only' using errcode='42501';
  end if;
  -- A guest's first address. This checks that a code was sent and leaves the rest to Supabase; the build must also check that this update is the confirming step.
  proven := old.email is null and coalesce(old.email_change,'')<>'' and coalesce(old.email_change_token_new,'')<>'';
  if old.is_anonymous and not new.is_anonymous and not proven then
    raise exception 'Confirm the address first' using errcode='42501'; end if;
  if new.email is distinct from old.email and not private.is_invited(new.email)
     and not (proven and not new.is_anonymous and lower(new.email)=lower(old.email_change)) then
    raise exception 'Mixdown is invite-only' using errcode='42501'; end if;
  -- Clients have no password: codes only.
  if coalesce(new.encrypted_password,'')<>'' and new.encrypted_password is distinct from old.encrypted_password
     and not exists (select 1 from public.workspace_members m where m.user_id=new.id) then
    raise exception 'Client accounts have no password' using errcode='42501'; end if;
  return new;
end $$;
create or replace function private.is_engineer() returns boolean language sql stable security definer set search_path='' as
$$ select exists(select 1 from public.workspace_members m where m.user_id=(select auth.uid())) $$;
create table if not exists private.guest_handoffs(secret_hash bytea primary key, guest_id uuid not null unique references auth.users on delete cascade, expires_at timestamptz not null);
create or replace function public.start_guest_handoff() returns text language plpgsql security definer set search_path='' as $$
declare s text := encode(extensions.gen_random_bytes(32),'hex'); uid uuid := auth.uid();
begin
  if not exists(select 1 from auth.users u where u.id=uid and u.is_anonymous) then raise exception 'Guests only' using errcode='42501'; end if;
  insert into private.guest_handoffs values (extensions.digest(s,'sha256'),uid,now()+interval '1 hour')
  on conflict (guest_id) do update set secret_hash=excluded.secret_hash, expires_at=excluded.expires_at;
  return s;
end $$;
create or replace function public.finish_guest_handoff(p_secret text) returns boolean language plpgsql security definer set search_path='' as $$
declare g uuid; me uuid := auth.uid(); mine uuid[];
begin
  if not exists(select 1 from auth.users u where u.id=me and not u.is_anonymous) then raise exception 'Sign in first' using errcode='42501'; end if;
  delete from private.guest_handoffs h where h.secret_hash=extensions.digest(p_secret,'sha256') and h.expires_at>now() returning h.guest_id into g;
  if g is null or not exists(select 1 from auth.users u where u.id=g and u.is_anonymous) then return false; end if;
  -- Never on a project of the account's own studio: an engineer's test in a private window stays a guest's.
  select coalesce(array_agg(a.project_id),'{}') into mine from public.project_access a where a.user_id=g and not private.is_project_member(a.project_id);
  update public.comments c set author_user_id=me from public.tracks t where t.id=c.track_id and t.project_id=any(mine) and c.author_user_id=g;
  update public.comments c set resolved_by=me from public.tracks t where t.id=c.track_id and t.project_id=any(mine) and c.resolved_by=g;
  -- A review that approves a version the account already approves stays the guest's.
  with moved as (update public.review_submissions s set actor_id=me where s.actor_id=g and s.recorded_by is null and s.project_id=any(mine)
     and not exists(select 1 from public.review_actions a join public.review_actions b on b.version_id=a.version_id and b.actor_id=me and b.action='approve' and b.recorded_by is null
        and not exists(select 1 from public.review_actions w where w.withdraws_action_id=b.id) where a.submission_id=s.id and a.action='approve') returning s.id)
  update public.review_actions a set actor_id=me where a.actor_id=g and (a.submission_id in (select id from moved)
     or a.withdraws_action_id in (select x.id from public.review_actions x where x.submission_id in (select id from moved)));
  insert into public.version_plays as p select v.version_id, me, v.heard_ms, v.first_played_at, v.last_played_at from public.version_plays v join public.versions x on x.id=v.version_id join public.tracks t on t.id=x.track_id where v.user_id=g and t.project_id=any(mine)
   on conflict (version_id,user_id) do update set heard_ms=p.heard_ms+excluded.heard_ms, first_played_at=least(p.first_played_at,excluded.first_played_at), last_played_at=greatest(p.last_played_at,excluded.last_played_at);
  -- Takes the guest's grant, which is wrong when that one is dead and the account's is live: the build must keep the live one. It must also carry notify_* and pending mail.
  insert into public.project_access as a (project_id,user_id,share_link_id,role,created_at,password_ok_at)
   select project_id,me,share_link_id,role,created_at,password_ok_at from public.project_access where user_id=g and project_id=any(mine)
   on conflict (project_id,user_id) do update set share_link_id=excluded.share_link_id, password_ok_at=excluded.password_ok_at;
  delete from public.version_plays v using public.versions x, public.tracks t where x.id=v.version_id and t.id=x.track_id and v.user_id=g and t.project_id=any(mine);
  delete from public.project_access where user_id=g and project_id=any(mine);
  return true;
end $$;
-- Delete my account: the approvals stay, with the name they were given under and no person behind it.
alter table public.review_submissions alter actor_id drop not null, drop constraint review_submissions_actor_id_fkey, add constraint review_submissions_actor_id_fkey foreign key(actor_id) references auth.users(id) on delete set null;
alter table public.review_actions alter actor_id drop not null, drop constraint review_actions_actor_id_fkey, add constraint review_actions_actor_id_fkey foreign key(actor_id) references auth.users(id) on delete set null;
create or replace function public.delete_client_account() returns void language plpgsql security definer set search_path='' as $$
begin
  if private.is_engineer() then raise exception 'Studios are deleted another way' using errcode='42501'; end if;
  delete from auth.users where id=auth.uid() and not is_anonymous;
end $$;
revoke all on function public.start_guest_handoff(), public.finish_guest_handoff(text), public.delete_client_account() from public, anon;
grant execute on function public.start_guest_handoff(), public.finish_guest_handoff(text), public.delete_client_account() to authenticated;
notify pgrst, 'reload schema';
