-- SHA-256 of each uploaded mix (#170). The browser hashes the file before the upload, the hash is signed into the
-- presigned PUT, and storage refuses bytes that don't match; finishUpload saves storage's own checksum (ADR 0020
-- changelog, 2026-11-26). The approval record quotes it (review_actions.file_sha256): it proves the approved file is
-- the stored one, not who made it. Nullable: versions uploaded before this change stay null (no backfill). Written once at insert by a member, like the peaks:
-- mix_versions still has no UPDATE policy. Reads use the existing mix_versions policy.

alter table public.mix_versions
  add column sha256 text
    constraint mix_versions_sha256_format check (sha256 ~ '^[0-9a-f]{64}$');

comment on column public.mix_versions.sha256 is 'SHA-256 of the uploaded file, 64 lowercase hex, hashed in the browser at upload (#170).';
