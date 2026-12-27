-- Ryan's account on every preview branch (ADR 0018, #757), so he signs in to a preview with a magic link and runs no
-- script. The address comes from the Vault secret `preview_invite_email` (config.toml, `[db.vault]`): public repo, so it
-- is never written here. Invite and account are made in one step, like `npm run invite` (ADR 0004).
-- Production never runs seed files. The local stack and CI have no secret, so nobody is invited there;
-- e2e/invites.spec.ts runs this file with a made-up address and signs that account in.
do $$
declare
  address text := (select lower(btrim(decrypted_secret)) from vault.decrypted_secrets where name = 'preview_invite_email');
begin
  if address is null then
    raise notice 'No preview_invite_email secret: nobody is invited.';
    return;
  end if;
  perform public.invite_user(address);
  -- Confirmed, so /signup can't claim it. Supabase Auth can't read an account whose token columns are null.
  insert into auth.users (instance_id, id, aud, role, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
    created_at, updated_at, confirmation_token, recovery_token, email_change, email_change_token_new)
  values ('00000000-0000-0000-0000-000000000000', gen_random_uuid(), 'authenticated', 'authenticated', address, now(),
    '{"provider": "email", "providers": ["email"]}', '{}', now(), now(), '', '', '', '');
end $$;
