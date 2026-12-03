-- Drop the version-name trigger (#375, ADR 0023 S2). The app names every version at upload (`versionNameFromFile` in
-- src/lib/version-rules.ts) and the `mix_versions_name_length` CHECK refuses a blank or untrimmed name, so the trigger
-- only re-implemented JavaScript's `trim()` in SQL to fill a blank. A raw-API insert without a name is now refused
-- (23514) instead of named; only members can insert (Ryan OK'd that change, 2026-12-02).

drop trigger if exists mix_versions_default_name on public.mix_versions;
drop function if exists private.default_version_name();
