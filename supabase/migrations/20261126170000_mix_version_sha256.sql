-- SHA-256 of each uploaded mix (#170). The browser hashes the file before the upload, the hash is signed into the
-- presigned PUT, and storage refuses bytes that don't match; finishUpload saves storage's own checksum (ADR 0020
-- changelog, 2026-11-26). The approval record will quote it (review_actions.file_sha256, #250): it proves the approved file is
-- the stored one, not who made it. Scope: that holds for rows written by finishUpload. A member calling the API
-- directly can still insert a row with any well-formed hash (as with object_key and size_bytes): the database can't
-- check R2, and a definer function wouldn't help, since without a service-role key (PROJECT.md) members could call
-- it too. So the hash is the studio's storage-checked claim, not proof against the studio itself (ADR 0020 changelog).
-- Nullable: versions uploaded before this change stay null (no backfill). Written once at insert by a member, like the peaks:
-- mix_versions still has no UPDATE policy. Reads use the existing mix_versions policy.

alter table public.mix_versions
  add column sha256 text
    constraint mix_versions_sha256_format check (sha256 ~ '^[0-9a-f]{64}$');

comment on column public.mix_versions.sha256 is 'SHA-256 of the uploaded file, 64 lowercase hex: signed into the upload URL and checked by storage when written by finishUpload (#170).';
