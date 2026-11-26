-- SHA-256 of each uploaded mix (#170), computed in the engineer's browser at upload, next to the peaks and loudness
-- (ADR 0010). The approval record quotes it (ADR 0020: review_actions.file_sha256): it proves the approved file is
-- the uploaded one, not who made it. Nullable: versions uploaded before this change stay null (no backfill), and
-- so does any upload whose browser couldn't hash the file. Written once at insert by a member, like the peaks:
-- mix_versions still has no UPDATE policy. Reads use the existing mix_versions policy.

alter table public.mix_versions
  add column sha256 text
    constraint mix_versions_sha256_format check (sha256 ~ '^[0-9a-f]{64}$');

comment on column public.mix_versions.sha256 is 'SHA-256 of the uploaded file, 64 lowercase hex, hashed in the browser at upload (#170).';
