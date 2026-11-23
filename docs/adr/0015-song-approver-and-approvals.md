# 0015. One invited approver per song; approvals are a log plus one pointer

- Status: Accepted
- Date: 2026-11-22
- Decided by: Ryan (2026-11-22, in the #95 spike thread; product decisions from the #95 spike, `docs/spikes/2026-11-22-approval/`)

## Context
#93 needs "approve a version". The #95 spike settled the product rules: listeners aren't approvers; each song has
one approver (for a band, the point of contact), invited by email by the engineer, who signs in to approve; only the
current version (#90) can be approved; an approval survives later uploads and current changes; only the approver
can withdraw. Later, several approvers where any one may approve is likely; consensus is not planned.

Today the only non-anonymous users are studio members, created by `npm run invite` with the service-role key
(ADR 0004). Every new permanent user gets a personal workspace (`handle_new_user`). Share-link clients are anonymous
and hold `song_access` grants that live and die with the link (ADR 0005). The app holds no service-role key.

## Decision

### Tables
```sql
song_approvers (song_id → songs, user_id → auth.users, display_name, invited_by, invited_at,
                primary key (song_id, user_id))
-- unique (song_id) for now: one approver per song. Dropping it is the "many approvers" change.

approvals (id, song_id, version_id, user_id, display_name, action check (action in ('approve','withdraw')),
           file_sha256, created_at,
           foreign key (song_id, version_id) references mix_versions (song_id, id))
-- append-only: no update or delete grants for anyone.

songs.approved_version_id  -- nullable, composite FK to mix_versions (song_id, id), like current_version_id
mix_versions.sha256        -- hex, computed in the browser at upload (ADR 0010); nullable for old rows
```

- **Approver access is its own grant, not a `song_access` row.** `song_access` is tied to a share link and dies
  when the link is revoked; the approver keeps access until the engineer removes them. `private.can_access_song`
  gains "or is this song's approver".
- **Approve and withdraw are `security definer` functions** (`public.approve_current_version(song_id)`,
  `public.withdraw_approval(song_id)`), not policies: each checks the caller is the song's approver (and, for
  approve, that the target is `current_version_id`), writes the log row with the version's `sha256`, and sets or
  clears `songs.approved_version_id`. Members keep their column grant on `current_version_id` only; nobody gets a
  grant on `approved_version_id`.
- **Engineers can't approve.** A studio member who is also invited as approver is refused (no self-approval).

### Invites (amends ADR 0004)
ADR 0004 says inviting = allowlisting **and** creating the account in one step, because an allowlisted email with no
account could be pre-claimed through the public `/auth/v1/signup` with a password (PR #50). The app can't create
accounts without the service-role key. Two ways to keep that guarantee; **chosen: A** (Ryan, 2026-11-22).

- **A. Refuse password signups in the guard trigger.** Mixdown only uses magic links. `guard_auth_users` refuses any
  insert with a non-empty `encrypted_password` (and password changes on update). Then an allowlisted email can only
  become an account through a magic link sent to that inbox, so "invited but unregistered" is safe. The app invites
  with a definer function `public.invite_approver(song_id, email, display_name)` (members of the song's studio only)
  that allowlists the email as kind `approver` and records the `song_approvers` row, then calls
  `signInWithOtp({ email, shouldCreateUser: true })`, whose magic link is the invite email. No service-role key.
- **B. A server-only admin module** (`src/lib/supabase-admin.ts`, `import "server-only"`, like `r2.ts`) creates the
  account with the service-role key after an RLS-checked membership read. Keeps ADR 0004's rule as written but puts
  the service-role key on Vercel, which PROJECT.md rules out.

Either way:
- `private.invites` gains `kind check (kind in ('studio','approver'))`. **`handle_new_user` skips `approver`
  invites**: approvers get no workspace and can't upload. The login form keeps `shouldCreateUser: false`.
- After sign-in an approver lands on a list of the songs they approve, not `/songs`.
- A pending invite expires (e.g. 14 days); cancelling it removes the allowlist row if no account exists.

### Later (no work now)
- **Many approvers, any one may approve:** drop `unique (song_id)` on `song_approvers`; the pointer and log are unchanged.
- **Consensus:** would make `approved_version_id` a cached result of a rule over `approvals`. Not planned.
- How this fits the wider role matrix (#85): "approve" becomes a right a role can carry; `song_approvers` is its
  per-song grant.

## Alternatives considered
- **Any named share-link client can approve:** no setup, but in a band anyone could approve. Rejected by Ryan.
- **Personal approver link (no account):** cheap, but a forwarded link approves. Kept as a fallback if B-style
  sign-in proves too heavy for clients.
- **Code emailed to claim the band link:** more to build than either, no stronger record than sign-in.
- **`song_access.role = 'approver'`:** reuses a table but ties approver access to the share link's lifetime.
- **Only a pointer, no log:** loses the history (approved, withdrawn, re-approved) that the record needs.

## Consequences
- First non-studio permanent accounts. Tests must prove an approver can't create a workspace, upload, set current,
  see other songs, or approve a version that isn't current (pgTAP), and that password signup for an allowlisted
  email is refused through the raw Auth API (E2E, like `invites.spec.ts`). Confirm each test fails when its rule is
  loosened.
- Option A changes `guard_auth_users`; anything relying on passwords (none today) would break. Before accepting A,
  check on the local stack what GoTrue writes to `encrypted_password` for OTP-created users (expected empty).
- The SHA-256 is computed by the uploader's browser; it proves the approved file is the one uploaded, not who made it.
- Emails (approved, withdrawn, "ready for your approval") wait for the email ADR (#120).

## Changelog
| Date | Change | Why |
|---|---|---|
| 2026-11-22 | Drafted by AI from the #95 spike decisions. | #93 needs an approver model before it can be built. |
| 2026-11-22 | Invites: option A (refuse password signups in the guard trigger) chosen over B (service-role admin module). | Ryan: keeps the app free of the service-role key; Mixdown only uses magic links. |
| 2026-11-22 | Accepted. Changing the approver keeps the existing approval; the new approver approves from the current version on. | Ryan: an approval is a fact about a version. |
