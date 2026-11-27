-- Each review action records its version's file hash (#250, ADR 0020: review_actions.file_sha256).
-- mix_versions.sha256 is checked by storage at upload (#170, ADR 0020 changelog 2026-11-26). Copied by a BEFORE INSERT
-- trigger, not passed by the writers, so every writer of review_actions gets it the same way: submit_review and
-- withdraw_approval today, record_review_for_client (#178) later, and no caller can put in a value of its own (the table
-- has no insert grant; only those definer functions write it). Versions uploaded before #170 have no hash, so their
-- actions keep null, as do rows written before this migration (append-only, no backfill).
-- SECURITY INVOKER: it runs as the definer function that inserts the row.

create function private.review_action_file_sha256()
returns trigger language plpgsql set search_path = ''
as $$
begin
  new.file_sha256 := (select v.sha256 from public.mix_versions v where v.id = new.version_id);
  return new;
end;
$$;
revoke all on function private.review_action_file_sha256() from public, anon, authenticated;

create trigger review_actions_file_sha256
  before insert on public.review_actions
  for each row execute function private.review_action_file_sha256();

comment on column public.review_actions.file_sha256 is
  'The version''s storage-checked SHA-256 (mix_versions.sha256, #170) when the action was written; null for versions uploaded before #170.';
