# #352 Rename ADR draft (2026-12-01)
- **Asked (RG, Sprint 9 kickoff):** draft the ADR for renaming `songs` / `mix_versions` / routes to match the screens;
  status Proposed, no code renames (built in Sprint 10).
- **Proposed:** ADR 0024: `songs` → `tracks`, `mix_versions` → `versions`, `song_id` → `track_id`, `?song=` →
  `?track=`, `/api/songs` → `/api/tracks`; two PRs (database, then code and URLs), last in Sprint 10 after the other
  Simplify stories; no compatibility views, no redirects; a pgTAP guard against old names in the catalog.
- **Found:** renames follow Postgres objects (grants, policies, FKs stay attached) but function bodies are text and
  must be re-created; renaming a parameter means drop and create, which loses grants and comments.
- **Decided:** RG accepted ADR 0024 as recommended (`versions`, no redirects, two PRs), 2026-12-01.
- **Not verified:** nothing built; the footprint counts are from `grep` over the types and migrations.
