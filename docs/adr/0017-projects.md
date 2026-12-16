# 0017. Projects: every song belongs to one project; review links and grants are per project

- Status: Accepted
- Date: 2026-11-25
- Decided by: Ryan, 2026-11-25 (all nine recommendations in the #89 thread; drafted by AI)

## Context
Songs are loose today: each song is shared with its own link (ADR 0005), and a band sending an EP gets one link per
track. ADR 0020 moved reviews to the **project**: a client reviews the whole release in one submission, and a single
is a project with one track. That needs a project to exist, an access path for it, and an answer to what happens to
the per-song links already sent.

#89 started as "albums and playlists". A competitor's model (every upload lives in a project, a single or an album,
with an optional artist; Ryan, 2026-11-23) answers most of its questions with one concept. Playlists (a song in many
groups) have no job yet that projects don't do, and would make "who can see this song" depend on several groupings.

## Decision
**Every song belongs to exactly one project. A single is a one-track project. Share links and listener grants move
from songs to projects, and access is checked live through the song's project.** No playlists.

### Projects
```sql
projects (id, workspace_id → workspaces (on delete cascade),
          title       text not null (1..200 chars),
          artist      text null (≤ 200),         -- optional, shown to clients
          created_by  → auth.users, created_at,
          unique (id, workspace_id))             -- target of the composite FK below
project_studio_notes (project_id primary key, workspace_id,   -- members only: guests get no rows
          client_name text null (≤ 200),         -- moved here from songs; engineer-side from now on
          foreign key (project_id, workspace_id) references projects (id, workspace_id) on delete cascade)
songs.project_id  not null,
  foreign key (project_id, workspace_id) references projects (id, workspace_id) on delete cascade
songs.position    int not null                   -- track order within the project
```
- **Single or album is derived, not stored:** 1 track = single, 2 or more = album, 0 = empty. A stored kind (EP,
  score) can be added later if the label matters.
- **`client_name` moves to the project's studio notes** (`project_studio_notes`, one row per project) and is dropped
  from `songs`. It lives in its own table because RLS hides rows, not columns: on `projects` every guest with the link
  could read it through the raw API, and once the form calls it engineer-side, engineers will type things they don't
  mean to show (who pays, a manager's name). The table's policies are `is_member(workspace_id)` for select, insert
  and update, reading the row's own `workspace_id`, never `projects`. Grants: `select, insert` and `update (client_name)`
  only, to `authenticated` and `service_role`; no delete (the row goes by cascade). **The row is created with its
  project** by an `after insert` trigger on `projects` (`security definer`, `set search_path = ''`), since supabase-js
  has no transactions and two inserts could leave a project without notes; readers still left-join, so a missing row
  reads as no client name. Other engineer-only project fields join it later.
  It moves off the song because the client reviews the project, and one project with four client names makes no sense.
- **Artist** is optional free text on the project, shown to clients. No artist table.
- **Splitting today's field:** the new-song form labels `client_name` "Client / artist" and the guest listen page shows
  it under the title, so existing values are what clients already see. The backfill copies each song's `client_name`
  into **both** the project's `artist` and its studio notes' `client_name`, so the client page keeps its line and the engineer keeps the
  label; the engineer can clear either. From #199 the form has two fields, Artist (shown to clients) and Client
  (engineer-side), and the client view shows `artist` only.
- **Track order:** `position`, new tracks go to the end (max + 1); ties sort by `created_at`. A `before insert` trigger
  on `songs` (`security invoker`) always sets it, whatever the insert names, so the raw API can't put a track first;
  the column's default (0) is only a placeholder for the generated types. Reordering (#261) goes through `reorder_tracks` (ADR 0016), not a column grant.
  Not unique, so two uploads at once can't fail on it.
- **The composite FK keeps a song in its own workspace's project** at the database level: a song can't point at
  another workspace's project even through the raw API, because the FK requires the same `workspace_id`, and the
  songs insert policy already requires membership of that workspace.
- **Backfill:** one project per existing song: title = song title, `artist` and the studio notes' `client_name` both
  copied from the song's `client_name`, `position` 1, `created_by` and `created_at` from the song.

### Who can see and change a project
- **Members** of the workspace read, create, rename and delete its projects (`private.is_member(workspace_id)`, the
  row's own column, ADR 0004). Every studio role, like songs (ADR 0012).
- **Writes:** insert policy `is_member(workspace_id) and created_by = auth.uid()`; `grant update (title, artist)`
  only, so `workspace_id` and `created_by` can't change (an empty project can't be moved to another
  workspace through the raw API); delete policy as below. No writes for guests or `anon`, and no direct writes to
  `project_access` for anyone (grants come only from redeeming a link, as in ADR 0005).
- **Guests** with an active grant on a project (below) read that project's title, artist and track list, and nothing
  from any other project. They never read `client_name`: `project_studio_notes` returns
  no rows to them.
- Projects RLS: `is_member(workspace_id) or private.has_project_grant(id)`. The helper reads `project_access` and
  `share_links`, never `projects`, so `insert … returning` works (`supabase/AGENTS.md` gotcha).
- **Between #199 and #20 (links still per song):** guests read a project through a song they could access
  (`private.has_song_grant_in_project`, reading `songs`, not `projects`). #20 dropped that path for `has_project_grant`.

### Links and grants (amends ADR 0005)
```sql
share_links.project_id   -- replaces song_id; one active link per project (partial unique index)
project_access (project_id, user_id, role, share_link_id, created_at)   -- replaces song_access
```
- A link covers **a project**, and redeeming it grants the **project**. `private.has_active_grant` becomes
  `has_project_grant(project_id)`, and `private.can_access_song(song_id)` = member, or a grant on the song's project.
  The songs read policy checks the row's own `project_id` (`is_member(workspace_id) or has_project_grant(project_id)`).
- **Checked live, not copied at redeem:** a track added to a project is visible at once to everyone holding its link
  ("the new track is up" needs no new link), and a track moved out (later) disappears for them. Revoking the link
  cuts off every track, as ADR 0005 already does for one.
- **One kind of link** (ADR 0020): song links are not kept beside project links. The migration (#20) repoints each
  existing link and grant at its song's new single project. **Tokens don't change, so every link already sent keeps
  working**. One active link per project holds for every song's own single; a project #199 left with several active
  song links (an album built before #20) keeps the oldest, and the others are revoked with their clients' grants moved
  onto it, so nobody who already opened a link loses access.
- Deleting a track leaves the project's link; deleting the project deletes it (cascade).
- Everything else in ADR 0005 stands: no side effects on load, the Listen click, browser-side anonymous sign-in,
  stored tokens, final revoke, members get no grant on their own link, `role = 'client'`.
- **ADR 0020's "access to the project"** is `has_project_grant(project_id)`, and "an active grant on every song in the
  verdicts" is satisfied by that grant once every song belongs to the project, which `submit_review` already checks.

### Deleting (amends ADR 0016)
- **Empty projects are allowed** (create the project first, then add files, #189). Deleting a project's last song
  leaves the empty project.
- **Deleting a project deletes all its songs**, through the same path as a song: a delete policy with **the same
  check as deleting a song** (`is_member(workspace_id)` today; it moves to `'delete_songs'` together with the songs
  policy at #19, ADR 0012), because the cascade to songs bypasses the songs delete policy; the
  typed-title confirm (with the counts of tracks, versions, comments and active links), database first, then R2. The
  handler reads the project's song ids through RLS, deletes the project `returning workspace_id, id`, then deletes
  `{workspace_id}/{song_id}/` for each song. A song added between the read and the delete leaves orphans for the
  sweep (#134), never a reachable song. Links, grants and review submissions cascade with the project.
- R2 keys stay per song (`{workspace_id}/{song_id}/…`, ADR 0003); nothing moves in storage.

### Moving a song (later)
- Not in #199. When built, it's an update of `songs.project_id` by a member (column grant), within the workspace (the
  composite FK). Access follows the project: guests of the old project lose the track, guests of the new one gain it.

### Order of work
- **#199** adds `projects`, `songs.project_id` and `position`, moves `client_name` into `project_studio_notes`, and
  replaces the song list with **Projects** (one row per project, the engineer's home; `/songs` redirects there), a
  project page (tracks, Edit details, Delete project), a **New project** form (title, artist, client, an optional first
  track that makes a single in one form) and **Add a track** from the project page. Links stay per song in #199, untouched.
- **#20** repoints links and grants at projects (the migration above) and builds the client's project view; the
  share page's redirect goes to the project view. ADR 0005's body is rewritten to the project model in that PR.
- **#93** (Submit review) builds on both.

## Alternatives considered
- **Albums plus playlists (#89's sketch):** a playlist puts a song in many groups, so access and approval would depend
  on which grouping a link came from, and nothing needs it yet. Stays an open idea.
- **Songs optional in a project (loose songs allowed):** two shapes everywhere (song list, links, reviews), and ADR 0020
  reviews projects. A one-track project costs one row.
- **A stored kind (single, EP, album):** the engineer has to keep it in step with the track count. Derived until a
  label needs it.
- **Per-song grants copied at redeem time:** keeps `can_access_song` as is, but a new track needs a new link, and
  removing a track from a project leaves old grants on it.
- **Keep song links next to project links:** existing links keep their exact shape, but two kinds of link and two
  access paths, against ADR 0020's one kind of link.
- **`client_name` stays on the song:** no migration, but a project could show several client names.

## Consequences
- One access path for guests: link → project grant → RLS through the song's project. Sending a new track is
  uploading it to the project.
- Anyone holding a project link sees every track in the project, including ones uploaded later. An engineer who
  wants a client to hear only some tracks makes a separate project. Hiding a draft track is a later option.
- `client_name` disappears from `songs`: the song list, song page and new-song form read it from the project's studio notes, and the
  listen page shows the project's `artist` instead (#199).
- ADR 0012's listener grant becomes a grant on a project (its "Scope" bullet is amended here). ADR 0016 gains the
  project delete. ADR 0020's access rule is now concrete.
- pgTAP proves (each fails when its rule is loosened): members read and write only their workspace's projects; another
  workspace and `anon` see none; guests and `anon` can't insert, update or delete a project, and no one can insert
  `project_access` directly (ids captured as the owner, so the test proves the refusal, not an empty match); a member
  can't change `workspace_id` or `created_by`; for `project_studio_notes`: a project guest and a member of another
  workspace each get 0 rows, `anon` gets permission denied, another workspace's member can't insert or update A's notes
  (ids captured as A's owner), a member can't change `project_id` or `workspace_id`, creating a project creates its
  notes row, and `insert … returning` on projects still works with the trigger; a song can't point at another workspace's project;
  until #20, a song guest reads its own song's project and no other; `insert … returning` on projects and
  songs still works; a guest of project A reads A's title, artist and tracks and none of project B; a track added to A
  after redeem is readable by A's guest; revoking A's link cuts off every track; a member gets no grant on their own
  link; existing links and grants survive the #20 migration (a pre-migration grant still reads its song).
- E2E keeps one tamper test per story: #199 adds a song to another workspace's project through the raw API; #20 reads a
  song outside the guest's project.
- Every new table needs explicit grants (`20261124180000_explicit_table_grants.sql`).

## Changelog
| Date | Change | Why |
|---|---|---|
| 2026-11-25 | Created (Proposed). | Ryan agreed all nine recommendations in the #89 thread: one project per song, derived kind, artist and `client_name` on the project, `position`, live project grants, links repointed to projects with tokens kept, empty projects allowed and project delete cascades, moving songs later, guests see only their project. |
| 2026-11-25 | `client_name` is shown to clients today: the backfill copies it into both `artist` and `client_name`, and the client view shows `artist`; guest read path for projects during #199 (through a granted song); project delete uses the song-delete check and moves to `'delete_songs'` with it at #19; projects write rules (insert policy, column update grant, no guest writes) and their pgTAP cases. | Claude review on PR #236 (2 medium, 1 low). |
| 2026-11-25 | `client_name` moves to a members-only `project_studio_notes` table instead of a `projects` column. | Claude review on PR #236 (medium): RLS can't hide a column, so a field labelled engineer-side would be readable by every guest through the raw API. |
| 2026-11-25 | `project_studio_notes`: row created by a trigger on project insert, column grants (`update (client_name)` only, no delete), pgTAP cases for other workspaces, `anon` and writes. | Claude review on PR #236 (1 medium, 1 low). |
| 2026-11-26 | Accepted. #199 replaces the song list with a Projects home and adds tracks from the project page (no project choice on a new-song form); `position` is set by an insert trigger, never by the caller. | Ryan approved the #199 mockups ("Songs page goes away", 2026-11-26); building #199 showed an insert could name its own position. PR for #199. |
| 2026-11-26 | #20 built: links and grants moved to projects; the client's project view is `/review/[projectId]` (mockup A2: player on top, track sheet beneath, then comments). A project left by #199 with several active song links keeps the oldest and revokes the others, moving their clients' grants onto it (which widens those clients to every track of the album; accepted by RG, production holds only test data). Deleting a track no longer revokes a link. | Building #20: one active link per project needed a rule for albums made between #199 and #20; the link now belongs to the project. |
| 2026-11-28 | Track reorder is `reorder_tracks` (ADR 0016), not an update grant. | ADR 0016 Sprint 6 amendment (epic #263). |
| 2026-12-01 | The review link's settings (#230) live on each share link: `client_message` (with `client_message_from`, stamped by a trigger) and `clients_can_comment`. A new link starts with no message and comments on. Members change an active link through a column grant and one update policy (settings or revoke; a revoked link can't be updated). Clients read their own link's settings through `review_link_settings`. | RG: each link gets its own note, since a new link often means a new person (the mockup had said they carry over). Mockup A approved by RG 2026-12-01. |
| 2026-12-15 | Pointer: the rule now lives in `supabase/AGENTS.md`. | #708: rules moved to nested AGENTS.md files (#707). |
