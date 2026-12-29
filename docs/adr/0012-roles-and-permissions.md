# 0012. Roles: studio roles for members, per-song grants for everyone else

- Status: Accepted (amended 2026-11-25: approve moves to the share-link listener, ADR 0020; 2026-12-29: client accounts,
  ADR 0034)
- Date: 2026-11-23
- Decided by: Ryan (2026-11-23, in the #85 thread, point by point; drafted by AI)

## Context
Approval (#93), download (#92), payment gating (#94), member invites (#19) and the members screens (#88) all depend on
who may do what. Today:

- `workspace_members.role` is `owner` or `member` (ADR 0004), but **no policy or app code reads it**: every studio
  right is `private.is_member(workspace_id)`. Every studio has exactly one person, its `owner`; no `member` rows exist.
  (Since #80 one policy reads it: only the `owner` may set the studio name, the matrix's "studio settings" row until
  `admin` exists.)
- Share-link clients are anonymous users with a `song_access` grant, `role = 'client'` (only value), which lives and
  dies with the link (ADR 0005). They listen and comment, and give a name before commenting.
- Approval: ADR 0015 (one approver per song through a personal link) was **superseded by ADR 0020** on 2026-11-25:
  anyone with the share link can approve or request changes, and studio members can only record an approval on the
  client's behalf.

Ryan's brainstorm in #85 listed five roles (Owner, Full access, Collaborator, Approver, Commenter) in one table. The
competitive analysis (#86, agreed 2026-11-21) found that review tools give clients rights through the link, not
per-person roles, and recommended keeping workspace roles to owner + member for v1.

## Decision
**Two kinds of access, kept apart.** People who work *in* the studio hold a **studio role** on the workspace. People
the studio works *for* (artists, labels, band members) hold a **grant on a song**. No one is both through one row,
and outside people never get a studio role.

### The matrix
| Right | Owner | Admin ("Full access") | Member ("Collaborator") | Listener (share link) |
|---|---|---|---|---|
| Listen, see versions | ✓ | ✓ | ✓ | ✓ (that song) |
| Comment | ✓ | ✓ | ✓ | ✓ |
| Approve, request changes, withdraw own approval (ADR 0020) | ✗ | ✗ | ✗ | ✓ |
| Record an approval for the client, withdraw at their request (ADR 0020) | ✓ | ✓ | ✓ | ✗ |
| Download | ✓ | ✓ | ✓ | if the link allows (#92) |
| Upload, set current, rename, name versions, reorder tracks and versions, archive a project (ADR 0016) | ✓ | ✓ | ✓ | ✗ |
| Delete a version (ADR 0016; same check as deleting a song, `'delete_songs'` at #19) | ✓ | ✓ | ✓ | ✗ |
| Delete a song (ADR 0016; becomes `'delete_songs'` at #19) | ✓ | ✓ | ✓ | ✗ |
| Delete a project and its songs (ADR 0017; same check as deleting a song, `'delete_songs'` at #19) | ✓ | ✓ | ✓ | ✗ |
| Share links | ✓ | ✓ | ✓ | ✗ |
| Invite/remove members, studio settings | ✓ | ✓ | ✗ | ✗ |
| Make someone admin, or demote an admin | ✓ | ✗ | ✗ | ✗ |
| Remove an admin, transfer ownership, billing/payouts, delete studio | ✓ | ✗ | ✗ | ✗ |

Changes from the brainstorm: **Approve is ✗ for studio roles in their own name**; members record an approval on the
client's behalf instead, always shown as "recorded by … for …" (ADR 0020, was #178). **Commenter** and **Approver** are
both the share-link listener, not roles (ADR 0020). A member opening their own link in a private window can still approve anonymously as a guest; the log and the
studio email catch that, they don't prevent it (ADR 0020).

### Studio roles
- `workspace_members.role` values: `owner`, `admin`, `member`. **`admin` is added by the first story that lets a
  studio have a second person (#19)**, not now: until then there is nothing that tells `admin` and `member` apart.
- **Exactly one owner per workspace.** A partial unique index on `(workspace_id) where role = 'owner'` stops a second
  owner, and a **deferred constraint trigger** on `workspace_members` (`deferrable initially deferred`) checks at commit
  that every workspace that still exists has exactly one owner (it fires `after insert or update or delete` and checks
  both the old and the new `workspace_id`). So the owner can't leave or be demoted without a
  transfer, and deleting an owner's account (no feature does this today) is refused while their studio exists, but
  deleting the studio itself cascades fine. Transfer is one definer function that demotes the old owner, then
  promotes the new one (in that order, for the unique index), in one transaction; it needs no bypass flag.
- **Admins manage `member` rows only.** Adding or removing a member is `'manage_members'`; granting or revoking
  `admin`, and removing an admin, is `'owner_only'`. Otherwise an admin could demote another admin and then remove them.
- Roles are **workspace-wide**. No per-song or per-album restriction for members: someone who shouldn't see a song
  shouldn't be in that studio.

### Outside people (per-song grants)
- **Listener** = a share-link grant (`song_access`, ADR 0005): listen, comment, approve or request changes (ADR 0020).
  **No one outside the studio needs a login** (Ryan, 2026-11-23). Turning a guest into a client account is
  opt-in (ADR 0034). A client account is still a listener: it has the same rights on a project as a guest, no studio
  role and no studio. What it adds is being the same person on every device.
- **Download** is a per-link switch (`share_links.allow_download`, default off) that gives the file as uploaded; it applies
  to everyone on that link. Approval unlocking download is #103.
  Being allowed to download and having paid are **separate checks**: #94 adds a payment gate on top of the right,
  it doesn't replace it.
- **No per-link roles on the share link** (no "listen-only" link). Anyone holding it can approve; the record shows
  who (ADR 0020).
- **Scope:** per project (ADR 0017): a link is a grant on a project that reaches all its songs, checked live, so
  tracks added later are included; `private.can_access_song` checks the song's project. Per song until #20 ships.

### Enforcement
- **One function holds the studio matrix:** `private.has_studio_right(ws uuid, studio_right text)`, `security definer`,
  `stable`, `set search_path = ''`, execute revoked from `public` and `anon` and granted to `authenticated` (like
  `private.is_member`), a `case` over the **caller's own** role (no user id parameter). Anonymous share-link users run
  as `authenticated` and can call it; they hold no membership, so every right is false. Policies and definer functions call it with a named right (`'upload'`,
  `'share'`, `'manage_members'`, `'owner_only'`). The matrix lives in SQL, not in a table, so it can only change by
  migration. Unknown rights return false (fail closed).
- **Song-level access stays as it is:** the `songs` select policy (its own `workspace_id` check or
  `has_active_grant`) and `private.can_access_song(song_id)` (versions, comments) for reading and commenting; ADR 0020's
  definer functions for approving. Download (#92) gets
  `private.can_download(song_id)`.
- **No refactor now.** Today every studio right equals `is_member`, so swapping helpers changes nothing and risks
  regressions. The story that adds `admin` (#19) introduces `has_studio_right` and moves the existing member policies
  onto it in the same migration, with the matrix tests below.
- The UI hides what a role can't do, but every rule is in the database (ADR 0004).

### Migration
- Existing rows: every `owner` stays `owner`; there are no `member` rows. If any appear before #19, they keep today's
  rights (all studio rights except the owner/admin rows of the matrix). `song_access.role = 'client'` stays as is
  and isn't widened: download is a link switch, and approving goes through ADR 0020's functions.

## pgTAP test plan
One file, `supabase/tests/database/roles_matrix.test.sql`, added with #19 (and extended by #92/#94). Personas, each
a real `auth.users` row set via `request.jwt.claims`: owner, admin, member, a member of another studio, a listener with
an active grant, a listener whose link was revoked, and an anonymous user with no grant.

- Rows of the matrix above, one check per cell, driven from a `values (persona, right, expected)` list so the file
  reads like the table. **Every write cell checks the resulting state**, read back as `postgres` with target ids
  captured beforehand: an RLS-filtered update or delete affects 0 rows and raises nothing, so `lives_ok` alone would
  pass for a denied right. Allowed cells assert the row changed; denied cells assert it didn't. `throws_ok` with a
  specific SQLSTATE only for definer functions and inserts refused by `with check`, which do raise.
- Owner: a second owner row is refused; transfer leaves exactly one owner; deleting the owner row, the owner leaving,
  a direct `update … set role = 'member'` on the owner row as the owner, or deleting the owner's account are refused;
  the owner deleting the studio succeeds and removes its members; moving the owner row to another workspace is
  refused. pgTAP files roll back and never commit, so each refusal case runs inside a savepoint with
  `set constraints … immediate`, asserts `throws_ok` with the trigger's SQLSTATE, and checks the owner row is
  unchanged. The transfer case stays deferred: call transfer, then `set constraints … immediate` as `lives_ok`
  (which fires the pending check), then assert exactly one owner, the new one. The loosening check also drops the
  trigger and records that these cases fail.
- An admin can't remove the owner or another admin, demote another admin, promote a member, or demote the owner; a
  member can't change any role, including their own.
- `has_studio_right` with an unknown right returns false; an anonymous grantee gets false for every right.
- **Loosening check:** before merging, change one `case` branch (e.g. give `member` `'manage_members'`) and one
  policy (drop the `has_studio_right` call) locally and record in the PR that the matrix test fails for each.

E2E (`apps/web/e2e/`) keeps one tamper test per new rule: a member calling the member-management function through
the API is refused.

## Alternatives considered
- **All five brainstorm roles as workspace roles:** puts clients in the studio's member table, gives them the
  personal-workspace and invite path of engineers, and makes "approve one song" impossible without per-song scoping.
- **A `role_rights` table:** editable data that needs its own RLS, and a wrong row silently grants a right.
  The `case` function changes only by migration.
- **Role checks written into each policy:** no single place to read the matrix; easy to miss one when a role is added.
- **Build `admin` and the helper now:** no feature distinguishes the roles yet, so it's untestable in the product.

## Consequences
- #19 (invite members) owns (and its tests include a listener who becomes a member losing approve in their own name): `admin` in the check, the one-owner index, `has_studio_right`, moving member policies
  onto it, transfer ownership, and `roles_matrix.test.sql`. Its UI needs a mockup (`needs-design`).
- #92 owns `share_links.allow_download`, `can_download`, and whether approval unlocks download (#103).
- #94 adds payment on top of the download right; per-album gating waits for #89.
- #89 decides album scope and adds the album path to `can_access_song`.
- Nothing ships from this ADR alone: no migration, no code.
- ADR 0015 is amended in the same PR (guest approver link; its "Later" bullet now says approve is a per-song grant,
  never a studio right), and ADR 0004's approver exception is withdrawn.

## Changelog
| Date | Change | Why |
|---|---|---|
| 2026-11-23 | Drafted by AI for #85 from the brainstorm, ADR 0015 and the #86 analysis. | Approval, download and payment need a role model first. |
| 2026-11-23 | Only the owner grants or revokes admin; the owner row changes only by transfer (none-left refused); write tests check state, not just "no error"; helper hardening; both read paths named. | Claude review on PR #175. |
| 2026-11-23 | One-owner rule is a deferred commit-time check instead of a trigger with a transfer exception. | Second Claude review on PR #175: the trigger would have blocked deleting a studio (cascade) and needed a bypass flag. |
| 2026-11-23 | Owner tests force the deferred check immediate; the check covers old and new workspace. | Third Claude review on PR #175. |
| 2026-11-23 | Approvers are guests with a personal link (ADR 0015 amended); no one outside the studio needs a login; approver email transactional-only, conversion opt-in. Transfer test stays deferred. | Ryan in the #85 thread; fourth Claude review (low). |
| 2026-11-23 | Studio roles and the owner-only list confirmed; admins may invite and remove members. | Ryan in the #85 thread ("yes and yes"). |
| 2026-11-23 | Download: `allow_download` off by default per share link and gives the file as uploaded; approval unlocking download stays #103; compressed-only is a possible #92 option. | Ryan in the #85 thread ("agreed"). |
| 2026-11-23 | Accepted. Scope stays per song; album grants decided in #89. | Ryan in the #85 thread ("that's fine"). |
| 2026-11-23 | Approve ✗ note says plainly that a member's own session is refused but an anonymous self-claim is caught by the log and receipt, not prevented; #19 tests an approver who becomes a member losing approve. | Claude review on PR #175 (ADR 0015 amendment). |
| 2026-11-23 | "Delete a song" row added (all studio roles, a `'delete_songs'` right from #19). | ADR 0016 (#133), PR #183. |
| 2026-11-25 | Approver column removed: approve and request changes are rights of the share-link listener, and studio roles may record an approval for the client (ADR 0020 supersedes 0015). Personas and #19/#92 notes updated. | Approvals product review (Ryan, 2026-11-24/25). |
| 2026-11-25 | Matrix note says plainly that a member can still approve anonymously through their own link (caught, not prevented). | Claude review on PR #225 (low). |
| 2026-11-25 | Listener scope is the project, not the song (ADR 0017). | Projects decided in #89 (Ryan). |
| 2026-11-25 | "Delete a project" row: same right as deleting a song, since the cascade deletes its songs. | Claude review on PR #236. |
| 2026-11-28 | Organising rows: naming versions, reordering and archiving join upload's row; "Delete a version" row with the song-delete right. | ADR 0016 Sprint 6 amendment (epic #263). |
| 2026-12-01 | First reader of `role`: the studio name's update policy allows the `owner` only ("studio settings" row; `admin` joins it at #19). | #80 needs a studio setting; the matrix already said who. PR for #80. |
| 2026-12-29 | A client account is a listener with the same rights as a guest, and holds no studio role. The matrix doesn't change. | Spike #961, ADR 0034 (accepted by RG 2026-12-29). PR #975. |
