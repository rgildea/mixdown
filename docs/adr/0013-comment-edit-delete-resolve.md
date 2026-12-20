# 0013. Comment changes: edit, delete and resolve through definer functions

- Status: Accepted
- Date: 2026-11-23
- Decided by: Ryan, 2026-11-23 (in the project chat; drafted by AI for #119)
- Amended 2026-12-09: range comments (#607, for #139), in "Range comments" below. Decided by Ryan 2026-12-09
  (Q1 A, Q2 A, Q3 A; drafted by AI).
- Amended 2026-12-20: replies (#266), in "Replies" below. Decided by Ryan 2026-12-20 (Q1 A, Q2 A; drafted by AI).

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

## Range comments (#139): Accepted 2026-12-09
A comment can pin to a stretch of the mix ("0:42–0:58, vocals too loud in the whole chorus"), not only to one point
or to the whole mix.

### Value and cost, first
**What it buys:** a client can say "this whole chorus" once instead of leaving three point comments, and the studio
sees exactly which stretch they meant, shaded on the waveform. Pre-private-beta (#145, RG 2026-12-03); Soneam,
Mixrounds and Pibox offer it, and it is one of the few gaps in our comment model (`docs/research/2026-12-feature-gap-comparison.md`).

**What it costs (every recurring cost):** one nullable `int` column, one check and one small trigger on `comments`,
and one more key in the comment email's JSON. No new table, route, service, key or storage. **$0 more** on every
service.

**What it costs the guarantees we have:** none weakened. Every rule above (who may edit, delete, resolve; what nobody
may change) holds unchanged; the new column joins the "nobody can change it" list. One rule gets stricter: Q2 adds a
database check that a comment's time is inside its version, which point comments don't have today.

### Decision
1. **Data: an optional `end_ms` next to `at_ms`.** `at_ms` stays the start (so every query, sort, pin and email that
   reads it keeps working); `end_ms int` is null for a point or whole-mix comment. A table check:
   `end_ms is null or (at_ms is not null and end_ms >= at_ms + 1000 and end_ms <= 24 * 60 * 60 * 1000)` (the 1000
   is Q1; 24 h is `at_ms`'s existing bound). `authenticated`
   gets `insert (end_ms)` beside its other insert columns; no update grant, as before.
2. **Minimum length (Q1): 1 second.** A drag shorter than that is a point comment at the drag's start, decided in the
   browser before posting; the database refuses a shorter range from anyone who skips the app. The browser clamps
   both ends to the stored duration first (point 3), then applies the 1 s rule, so a drag over the last second that
   ends past `duration_ms` becomes a point rather than a refused 0.98 s range.
3. **Inside the mix (Q2):** a `before insert` trigger, `comments_within_version`, refuses (23514, `check_violation`) a
   comment whose `at_ms` or `end_ms` is past its version's `duration_ms`. It is `security invoker`: it reads the
   version through the caller's own RLS, so a caller who can't see the version finds no duration, the trigger lets
   the row through, and the insert policy refuses it as today (42501). A definer trigger would answer 23514 before
   RLS runs and tell a stranger how long a version is. A version with no stored duration (no waveform, ADR 0010)
   has nothing to check against and keeps only the 24 h bound; the app offers no drag there, since there is no
   waveform to drag on. The browser clamps **every** time it posts, a point's as well as a drag's ends, to the
   stored `duration_ms`, not to the `<audio>` element's duration: they can differ by a few to tens of ms (AAC
   priming, the preview transcode, ADR 0026), and a point draft today takes `audio.currentTime`, which can run past
   `duration_ms` at the very end of a mix. So the app never posts a time the trigger refuses. A point posted from
   the last frame becomes a point at `duration_ms`.
4. **A range is fixed once posted (Q3)**, like `at_ms`: `edit_comment` still changes only `body`. Moving or
   shortening a range is delete and re-post, as moving a timecode is today (#121 out of scope).
5. **Where the rules live (ADR 0023):** the check and the trigger above are the rules; the browser mirrors them as
   pure functions in `src/lib/comment-rules.ts` (from a drag to a range or a point; clamping a time to the stored
   duration, for points and ranges alike; a range's bounds against a duration; formatting `0:42–0:58`), unit-tested
   for every edge case #139 lists, plus a time at the duration ±1 ms and a null duration.
6. **How it saves:** through the `postComment` Server Action (ADR 0022, #394), which gains `endMs`, checked by
   `checkComment` like `atMs`; the insert is the same RLS-checked insert. Not the Route Handler #139's notes name:
   that path was removed in #394. 23514 from the trigger becomes "That time is past the end of the mix." (it can be a point or a range).
7. **Comments across versions (#102):** a range belongs to its version, as a point does. In All versions it shows
   its range timecode beside its version tag; the waveform shades only the playing version's ranges, as it pins
   only that version's points. Nothing is carried to a newer version (out of scope).
8. **Resolve, edit, delete:** unchanged. A resolved range is shown the way a resolved pin is.
9. **Order:** by start (`at_ms`), then oldest first, as today; a range and a point at the same start keep the
   order they were posted in. No new index (the `(version_id, at_ms, created_at)` one still fits).
10. **Emails (#116, ADR 0014):** the comment group's JSON gains `end_ms` (`email_claim_batch`), and the email shows
    the range as one timecode chip, `0:42–0:58`, where it shows `1:23` today ("commented at 0:42–0:58" in the
    text part). A function change: `docs/database.md`, its `comment on` and `database_rules.test.sql` move with it.

**What the design pass decides, not this ADR:** how a range looks on the waveform and in the list, the touch and
keyboard way to set one (set start, set end, per #46's rules), and what clicking it does beyond playing from the
start (#539, Client review flow).

### Questions Ryan decided (2026-12-09: A for all three)
- **Q1. Shortest range.** A: **1 s (recommended)**: timecodes show whole seconds (`formatTimecode`), so anything
  shorter could read `0:42–0:42`; a 1 s stretch is also about the shortest a listener means on purpose. B: 500 ms
  (#139's example), with tenths of a second shown on short ranges only.
- **Q2. Times past the end of the mix.** A: **the database refuses them (recommended)**, for ranges and points, via
  the trigger in point 3; #139's Done when already asks the server to reject a range past the duration, and a
  point past the end is the same mistake. B: only the 24 h bound in the database; the app clamps drags, and a
  hand-made API call can store a time past the end (shown at the end of the waveform).
- **Q3. Editing a range.** A: **fixed once posted (recommended)**, like a point's time today; editing changes the
  text only. B: `edit_comment` can also move, shorten or clear the range (new arguments, more pgTAP cases, and the
  edit form needs a way to set a range).

### pgTAP
Added to the comments tests: a range with `end_ms` below `at_ms + 1000`, `end_ms` without `at_ms`, and `end_ms`
past the version's duration are refused for a client and a member; a range exactly 1 s long and one ending exactly
at the duration are accepted; a version with no duration accepts any range under 24 h; a caller with no access gets
42501, not 23514; `edit_comment` leaves `end_ms` alone. Each is checked to fail when its rule is loosened.
`comments_within_version` joins the trigger lists (`database_rules.test.sql`, `docs/database.md`).

### Out of scope
Looping the range (#548), carrying ranges to the next version, DAW marker export, overlapping-range layout beyond
simple stacking.

## Replies (#266): Accepted 2026-12-20
Anyone who can comment on a track can reply to a top-level comment, so a question and its answer stay together
("Is the vocal too loud at 1:23?" then "Pulled it down 1 dB in v3"). Today a studio answer posts as a new comment at
the playhead (0:00 in the #627 walk), not under the comment it answers.

The rules come from Ryan's comment on #266 (2026-12-16) and the design he approved from spike #537 (2026-12-19,
`docs/specs/537-invite-flow/README.md`, section 4). This section settles what they need from the database.

### Value and cost, first
**What it buys:** a conversation per note instead of loose pins, and the studio's answer sits where the client
looks for it. Six of the eight closest tools have replies, the widest gap in our comment model
(`docs/research/2026-12-feature-gap-comparison.md`); RG pulled it into Sprint 18 so it lands before the first invites.

**What it costs (every recurring cost):** two nullable columns (`parent_id`, `deleted_at`), two checks, one small
trigger, one new function (Resolve all) and changes to `delete_comment`, `resolve_comment`,
`reopen_comment`, `email_claim_batch` and `email_review_payload`. No new table, route, service, key or storage.
**$0 more** on every service.

**What it costs the guarantees we have:** none weakened. One rule changes shape: delete stays hard, except that a
top-level comment with replies keeps an empty placeholder row (point 5) so its replies keep their place.

### Decision
1. **Data: an optional `parent_id` on `comments`.** Null for a top-level comment; set for a reply, pointing at the
   top-level comment it answers. A composite foreign key `(track_id, version_id, parent_id)` references
   `comments (track_id, version_id, id)` (a new unique key on those three), so a reply is always on its parent's
   track and version with no lookup; `on delete cascade` (a parent row only goes when it has no replies, point 5,
   or with its track). `authenticated` gets `insert (parent_id)` beside its other insert columns; nobody can change
   it after (no update grant, as before). One index on `parent_id`.
2. **One level.** A `before insert` trigger, `comments_reply_to_top_level`, refuses (23514) a reply whose parent is
   itself a reply, or whose parent was deleted (point 5). It is `security invoker` like `comments_within_version`:
   it reads the parent through the caller's own RLS, so a caller who can't see the track finds nothing, passes, and
   the insert policy refuses them (42501) without learning whether the comment exists. A "Reply" on a reply in the
   app posts to the same thread (its parent), so the refusal only meets hand-made API calls.
3. **A reply has no time.** A table check: `parent_id is null or (at_ms is null and end_ms is null)`. It sits under
   its parent's pin; one pin per thread, the parent's. The reply box has no timestamp pill and seeking never adds
   one (#46's rule).
4. **Only the top-level comment resolves.** A check: `parent_id is null or resolved_at is null`. `resolve_comment`
   and `reopen_comment` refuse a reply with the same 42501 as "not allowed", so nothing new can be probed. Who may
   resolve is unchanged: the comment's author (while they may comment) or a studio member; nobody else on the link
   gets the control (RG 2026-12-16). Resolve covers the whole thread.
   - **A reply on a resolved thread doesn't reopen it.** The app marks a reply posted after the parent's
     `resolved_at` as **New**; the studio can Reopen. Nothing is stored for it.
   - **Author confirms (display rule, extends #249):** once a studio member has replied, the comment's author sees
     Resolve on their own comment on any version, with a short invitation ("Happy with the answer? Mark it
     resolved."). Without a studio reply, #249 stands (a client sees Resolve on their own comment only on a version
     other than the current one). Rights don't change: the function already lets the author resolve anywhere. A
     resolved comment is not a verdict: approving and requesting changes stay with the review (#292).
5. **Deleting a parent with replies keeps the thread.** `delete_comment` on a top-level comment that has replies
   doesn't delete the row: it sets `deleted_at = now()`, clears `body` (the words are gone from the API, not only
   from the page) and `author_user_id` (so it no longer counts as its author's comment anywhere, a Request changes
   included, and nobody can edit it), and drops the comment's pending emails. The list shows "Comment deleted" at its time, with its
   replies, and it takes no new replies (point 2). A top-level comment without replies, and every reply, is still a
   hard delete. When the last reply under a deleted parent is deleted, the parent row goes in the same call, so no
   empty placeholder is left behind. Columns: `deleted_at timestamptz`, written only by `delete_comment`; `body`
   loses `not null`, and a check keeps `body is null` exactly when `deleted_at` is set, and `deleted_at` only on a
   top-level comment. `edit_comment` refuses a deleted comment (42501), since it has no author. Who may delete is unchanged for top-level
   comments: the author (while they may comment) or a studio member.
6. **A reply is edited or deleted by its author only** (Q1, RG 2026-12-16), while they may comment on the track. A
   studio member can't delete a client's reply; they still delete top-level comments, and revoking the link removes
   a client who misbehaves. `delete_comment` checks `parent_id`: a reply takes the author branch only.
7. **Each reply shows its writer's side** (Studio or Client) beside the name, from `author_is_studio`, which
   `comments_stamp_author` already sets on every row. No new column.
8. **Counts and emails count threads, not replies.** "Open comments" (the player, the Projects list, the review
   email's open count in `email_review_payload`) counts open top-level comments that aren't deleted. A client's
   reply sends the studio the same comment email a comment does (`comments_enqueue_email` is unchanged); the
   group's JSON in `email_claim_batch` gains `reply_to` (the parent's `author_name` and `at_ms`), and the email
   shows "Reply to J.M. at 1:23" where a comment shows its timecode chip. A studio reply sends the client nothing
   (clients have no notification settings yet; out of scope).
9. **A Request changes still needs the caller's own comment on that version** (#637); a reply on that version
   counts, as it is their words about that version. `write_review` doesn't change.
10. **Comments across versions (#102):** a thread belongs to its parent's version; All versions shows it under the
    parent with its version tag. Nothing is carried to a newer version. Comments off for a link (#230): a reply is a
    comment, so `can_comment_on_track` covers it in the insert policy and the functions, unchanged.
11. **Resolve all (Q2):** `resolve_version_comments(version_id)`: a studio member only, in one
    transaction, resolves every open, not deleted top-level comment on that version (as `resolve_comment` would,
    keeping each first resolver) and returns how many. Definer, same rules as the four functions above; anyone else
    gets 42501. The app shows it for the studio above a version's open comments.
12. **How it saves:** through the existing Server Actions (ADR 0022): `postComment` gains `parentId` (checked by
    `checkComment`: a reply carries no time); `deleteComment` and `changeComment` are unchanged in shape. Where the
    rules live (ADR 0023): the checks, the trigger and the functions are the rules; `src/lib/comment-rules.ts`
    mirrors them as pure functions (thread grouping, which reply is New, when the author sees Resolve, open counts),
    unit-tested.

### Questions Ryan decided (2026-12-20: A for both)
- **Q1. Who may delete a reply.** A: **its author only (recommended)**, as you wrote on #266 (2026-12-16); the
  approved frames showed a studio Delete on a client's reply, which the build would drop. The studio still deletes
  top-level comments, and revoking the link removes a client who misbehaves. B: the author or a studio member, like
  every other comment today (ADR 0013's moderation right) and as the frames show.
- **Q2. Resolve all.** A: **rides in #266 (recommended)**: one member-only function (point 11) and one button for
  the studio on a version's open comments; small, and the thread work already touches resolve. B: split off as its
  own later story, so #266 ships replies only.

### pgTAP
Added to the comments tests, each checked to fail when its rule is loosened: a reply by a client and by a member is
accepted; a reply to a reply, a reply to a deleted parent, a reply on another version or track, and a reply with
`at_ms` or `end_ms` are refused; a caller with no access gets 42501, not 23514; `resolve_comment` and
`reopen_comment` refuse a reply; deleting a parent with replies keeps the row with `body` null, `deleted_at` set and
its pending emails gone; deleting a parent without replies, and any reply, removes the row; deleting the last reply of
a deleted parent removes the parent too; `edit_comment` refuses a deleted comment; a studio member can't delete a client's reply (Q1);
`resolve_version_comments` for a member, refused for a client and a stranger, skipping replies and deleted
parents. `comments_reply_to_top_level` joins the trigger lists (`database_rules.test.sql`, `docs/database.md`).

### Out of scope
Replies to replies, mentions, reactions, attachments, flagging comments, studio-only notes, carrying threads across
versions (#102, #192), an email to the client when the studio replies, collapsing long threads (the #537 frames show
threads open; a long thread can collapse later if one appears).

## Alternatives considered
- **One update policy plus a `BEFORE UPDATE` trigger** that compares old and new columns against who is changing
  them (the Studio-badge trigger pattern, ADR 0011). Works, but the update grant must cover `body` and the resolve
  columns for everyone, so the trigger becomes the real policy and every future column has to be added to it;
  delete would still need its own policy. Two mechanisms to test instead of one.
- **Column grants and policies only:** can't separate author rights from studio rights (above).
- **Soft delete (`deleted_at`):** every read policy and query would need to filter it, and #122 has no placeholder
  or undo to show. Can be added later if moderation needs a record.
- **Studio may edit clients' comments** (fix typos): rejected; the engineer must never change a client's words.
- **A range as a Postgres `int4range` column, or a `duration_ms` instead of `end_ms`** (range comments): an
  `int4range` would replace `at_ms`, so every reader of `at_ms` (sort, pins, emails, counts) changes for no gain; a
  duration makes "inside the mix" a sum in every check. `end_ms` beside `at_ms` changes nothing that exists.
- **Replies in their own table** (replies): every read, count, email and policy would join two tables, and the Studio
  badge, comments-off and edit rules would be copied. A `parent_id` on `comments` reuses all of them.
- **Cascade the replies away with a deleted parent, or soft delete everywhere** (replies): cascading erases the
  studio's answer when a client tidies up; soft delete on every row means every read filters it. Only a parent with
  replies needs a placeholder.
- **"Inside the mix" in the insert policy instead of a trigger** (range comments): a refusal there is 42501, which
  the app reads as "you can't comment any more" and would show for a range one second too long. The trigger's
  23514 says what is wrong.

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
| 2026-12-09 | Range comments section added (Proposed): `end_ms`, 1 s minimum, a trigger keeping times inside the version, ranges fixed once posted, emails show the range. Q1 to Q3 open for Ryan. | #607 for #139 (Sprint 14, epic #605), PR #613. |
| 2026-12-09 | Range comments Accepted: Q1 A (1 s minimum), Q2 A (the database refuses times past the version's end, points included), Q3 A (a range is fixed once posted). | Ryan, "A for all" in the project thread; PR #613. |
| 2026-12-09 | The browser clamps point times to the stored `duration_ms` too, not only drags (a point taken at the very end of an AAC preview could otherwise be refused); the 23514 message fits a point or a range. | Claude review on PR #613 (medium). |
| 2026-12-09 | Order stated: clamp a drag's ends to the duration first, then apply the 1 s minimum. | Claude review on PR #613 (low; Ryan: fix). |
| 2026-12-20 | Replies section added (Proposed): `parent_id` one level deep, no time on a reply, only the top-level comment resolves, a parent with replies kept as "Comment deleted", author confirms, counts and emails per thread. Q1 (who deletes a reply) and Q2 (Resolve all here or later) open for Ryan. | #266 (Sprint 18, epic #799), from RG's rules on #266 and the #537 design. |
| 2026-12-20 | Replies Accepted: Q1 A (a reply is deleted by its author only), Q2 A (Resolve all ships in #266). | Ryan, decision card in the project thread; PR #826. |
| 2026-12-20 | Building: a deleted parent also loses `author_user_id`, so it never counts as its author's comment (a Request changes needs one, #637) and `edit_comment` refuses it with no change of its own. | #266, PR #826. |
