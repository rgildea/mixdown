# 0011. Engineer profiles and a server-derived Studio badge

- Status: Accepted
- Date: 2026-11-21

## Context
Since #46, a comment's `author_name` is free text from the caller. Engineers pick a name the first time they
comment (kept in Supabase user metadata) so their email is never shown to a client. Two problems:

- Anyone holding a share link (links get forwarded) can post as "R.G." and other viewers can't tell it from a
  real studio comment (#69). That matters once approvals (Week 3) depend on who said what.
- Engineers can't set their name up front; they're asked mid-comment (#70).

User metadata is writable by its user through the public Auth API (`PUT /user`), has no length rules, and the
database can't easily constrain it, so it's a poor source for a name the database will vouch for.

## Decision
1. **`public.profiles`** holds an engineer's display name: one row per non-anonymous user, `user_id` primary
   key, `display_name` 1–80 characters (trimmed). RLS: a user reads, creates and updates only their own row,
   and anonymous share-link users can't have one (`private.is_engineer()`: the caller has a studio, ADR 0034 point 2).
   Only `display_name` is writable. The migration copies names engineers already saved in user metadata.
   Clients (anonymous) keep their name in user metadata, as before.
2. **`comments.author_is_studio`**, a stored boolean set by a `BEFORE INSERT` trigger: true only when the
   comment's author is a member of the song's workspace. Nobody can write it (it isn't in the insert grant and
   the trigger overwrites it). For studio comments the trigger also sets `author_name` from the author's
   profile when they have one, so an engineer always posts under their profile name. The UI shows a
   **Studio** tag from this column, never from `author_name`. Existing comments are backfilled.
3. A `/profile` page for engineers edits the name. The composer uses it as the default; an engineer without a
   profile is asked once and the name is saved to the profile.

## Alternatives considered
- `security invoker` view computing membership per read (the idea in #69): costs a lookup per row on every
  read, and the badge would vanish from old comments if the engineer later left the workspace. A stored
  column records who the author was when they wrote it.
- Keep the name in user metadata: user-writable through the Auth API with no constraints; a table gets CHECKs,
  RLS and pgTAP tests like everything else.
- Let workspace members read each other's profiles: not needed yet, because comments copy the name at insert.
  Add a policy when a "team" view needs it (#19).

## Consequences
- The badge is trustworthy: pgTAP proves a client can't get it, even by sending the engineer's name.
- Renaming in the profile doesn't rewrite old comments (they keep the name they were posted with).
- A client can still *type* an engineer's name, but their comment has no Studio tag.
- On hosted, this migration needs the comments migration (`20261121153058`) applied first.

## Changelog
| Date | Change | Why |
|---|---|---|
| 2026-11-21 | Created. | #69 (name spoofing found in the PR #68 review) and #70. |
| 2026-11-21 | Accepted by the tech lead. | Reviewed in PR #98. |
| 2026-12-30 | `private.is_engineer()` asks for a studio, no longer for an account that isn't anonymous (#1007). | Client accounts have no studio (ADR 0034 point 2). |
