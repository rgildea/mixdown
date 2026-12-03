# 0013. Comment changes: edit, delete and resolve through definer functions

- Status: Accepted
- Date: 2026-11-23
- Decided by: Ryan, 2026-11-23 (in the project chat; drafted by AI for #119)

## Context
Comments (ADR 0005, #46) are insert-only today: `authenticated` holds an `insert` grant on five columns and no
`update` or `delete` grant, and the policies check `private.can_access_song(song_id)`. Sprint 4 adds three changes
(#121 edit, #122 delete, #115 resolve), with rights Ryan set at the Week 3 kickoff (2026-11-22):

| Action | Author (with access) | Studio member | Another client on the song | Revoked client | Other workspace |
|---|---|---|---|---|---|
| Edit text | ✓ | ✗ (never edits a client's words) | ✗ | ✗ | ✗ |
| Delete | ✓ | ✓ (moderation) | ✗ | ✗ | ✗ |
| Resolve / reopen | ✓ | ✓ | ✗ | ✗ | ✗ |

"Author with access" means `author_user_id = auth.uid()` **and** `can_access_song(song_id)`: an engineer on their own
studio's song, or a client whose share grant is still active. An approver (ADR 0015, Sprint 5) is a grantee and
follows the same author rules. "Studio member" means any studio role (ADR 0012: owner, admin and member all have
it); today that is `private.is_song_member(song_id)`.

Where the app **shows** Resolve is narrower than these rights (#249, a display rule only): a client sees it on their
own comment only on a version other than the current one, where it means "fixed in a later version"; on the current
version nobody has acted on the note yet. The studio sees it on every comment, and Reopen shows wherever the author or
the studio may act. The functions still let the author resolve anywhere.

Postgres can't express this table with grants plus policies alone. Column grants apply to every `authenticated`
user, so "the author may change `body`, members may change `resolved_at`" would need one update grant covering
both, and one `using` clause can't tell which columns a statement touches.

## Decision
**No direct `update` or `delete` grant on `comments`.** Every change goes through a `security definer` function
that checks the caller's right itself, changes only its own columns, and returns the changed row:

| Function | Allowed when | Changes |
|---|---|---|
| `edit_comment(comment_id, body)` | caller is the author and `can_access_song` | `body`, `edited_at = now()` |
| `delete_comment(comment_id)` | (author and `can_access_song`) or `is_song_member` | deletes the row |
| `resolve_comment(comment_id)` / `reopen_comment(comment_id)` | (author and `can_access_song`) or `is_song_member` | `resolved_at`, `resolved_by`, `resolved_by_name` (set / cleared) |

- **New columns:** `edited_at timestamptz`, `resolved_at timestamptz`, `resolved_by uuid` (references
  `auth.users`, `on delete set null`) and `resolved_by_name text` (display text, like `author_name`: the member's
  profile name, else the comment's `author_name` when the author resolves, else "Studio"), all null by default and
  written only by these functions. A check keeps `resolved_by` and `resolved_by_name` null whenever `resolved_at` is
  null. The name is stored because clients can't read the studio's profiles, and the list says "Resolved by R.G."
  to everyone (mockup A).
- **Function rules:** they live in `public` (PostgREST RPC), `set search_path = ''`, `revoke all … from public, anon`
  (Supabase grants execute on new public functions to `anon` directly, as `redeem_share_link` and ADR 0015 handle),
  `grant execute … to authenticated`; each
  locks the row (`select … for update`) before checking it; the body check is the same as the table's (1–2000
  characters after trimming), so the table's own check stays the last line of defence. Two no-ops: saving the same text (after trimming) changes nothing and doesn't set
  `edited_at`, and resolving a comment that is already resolved keeps its first resolver. Errors are one
  `insufficient_privilege` (42501) for "no such comment or not allowed", so a caller can't probe which comment ids exist.
- **Nothing else changes:** `song_id`, `version_id`, `at_ms`, `author_name`, `author_user_id`, `author_is_studio`
  and `created_at` can't be changed by anyone. Moving a timecode is delete and re-post (#121 out of scope).
- **Delete is hard** (no trash, no placeholder; #122), for now. A comment whose author's account was deleted
  (`author_user_id` null) can no longer be edited, but members can still delete or resolve it.
- **Song and version deletes:** today comments cascade with their song and their version (`comments.sql`). Whether
  that changes is decided in #133 (ADR 0016, accepted 2026-11-23: song delete keeps the cascade, version
  delete would be refused for a version with comments).
- **Server Actions that refresh the page (ADR 0022, #394):** `changeComment` (edit, resolve, reopen) and
  `deleteComment` in `app/comment-actions.ts`, each checking the session (Next checks the Origin), then calling the
  function with the user's session. The UI shows controls only where the matrix allows, but the functions are the
  boundary. (Until #394 these were Route Handlers, `PATCH` and `DELETE /api/comments/[id]`, per #72.)
- **Later roles:** when #19 introduces `private.has_studio_right(ws, right)` (ADR 0012), delete and resolve switch
  from `is_song_member` to a `'moderate_comments'` right held by all three studio roles, with no change in behaviour.

### pgTAP matrix (one file, `comment_changes.test.sql`)
Personas: author client (active grant), author client after revoke, other client on the same song, studio member,
member of another workspace, the engineer as author of their own comment, and a caller with no session (`anon`: no
execute privilege on any of the four). When ADR 0015's `is_song_approver` ships (#169), the file gains "approver as
author", "revoked approver as author" and "approver on someone else's comment". For each function: the allowed personas
succeed and the others get 42501 with the row unchanged; direct `update` and `delete` on `comments` are refused for
everyone; `edit_comment` can't change any column but `body` and `edited_at`; `resolved_by` is the caller. Each test
is checked to FAIL when its rule is loosened (e.g. dropping the `can_access_song` part lets a revoked client edit).

## Alternatives considered
- **One update policy plus a `BEFORE UPDATE` trigger** that compares old and new columns against who is changing
  them (the Studio-badge trigger pattern, ADR 0011). Works, but the update grant must cover `body` and the resolve
  columns for everyone, so the trigger becomes the real policy and every future column has to be added to it;
  delete would still need its own policy. Two mechanisms to test instead of one.
- **Column grants and policies only:** can't separate author rights from studio rights (above).
- **Soft delete (`deleted_at`):** every read policy and query would need to filter it, and #122 has no placeholder
  or undo to show. Can be added later if moderation needs a record.
- **Studio may edit clients' comments** (fix typos): rejected; the engineer must never change a client's words.

## Consequences
- One pattern (definer function, like ADR 0015's `approve_version`) for every comment change; easy to test as a matrix.
- The functions bypass RLS, so their own checks are the policy: the pgTAP file must cover every persona, and a
  reviewer must read each function's `where` clause.
- Realtime or polling isn't affected: changes are ordinary row updates and deletes.
- `edited_at` and `resolved_at` come from the database clock, never the browser.

## Changelog
| Date | Change | Why |
|---|---|---|
| 2026-11-23 | Created (Proposed). | Sprint 4 kickoff (#12): blocks #121, #122, #115. |
| 2026-11-23 | Execute revoked from `anon` too; song/version delete described as today's behaviour plus #133's proposal; `anon` and approver personas in the pgTAP matrix. | Claude review on PR #181. |
| 2026-11-23 | Accepted. Ryan confirmed: (1) hard delete is OK for now; (2) other clients on the same song can't resolve comments, for now; (3) a comment whose author's account was deleted stays uneditable, and the studio can still delete or resolve it. Song/version delete bullet now points to ADR 0016 as accepted. | Ryan's review in the project chat; PR #195. |
| 2026-11-23 | Added `resolved_by_name` (set by `resolve_comment`, cleared by `reopen_comment`). Resolving an already-resolved comment keeps the first resolver; saving unchanged text isn't an edit. | Building #115: the approved mockup shows "Resolved by R.G." to clients, who can't read profiles. PR #197. |
| 2026-11-28 | Display rule: a client is offered Resolve on their own comment only on a non-current version; the studio on any comment. Rights unchanged (`resolve_comment` still lets the author resolve anywhere). | #249 (Ryan's rule and answers on the issue). |
| 2026-12-01 | Comments off (#230): while a share link's `clients_can_comment` is false, its clients can't add, edit, delete, resolve or reopen comments (`can_comment_on_song` in the insert policy, `edit_comment` and `may_moderate_comment`); earlier comments stay readable. Studio members are unaffected. | RG decided earlier comments stay visible and read only (#230, 2026-12-01). |
| 2026-12-03 | The changes go through Server Actions that refresh the page (`changeComment`, `deleteComment`) instead of Route Handlers. | ADR 0022 reversed #72; #394, PR #407. |
