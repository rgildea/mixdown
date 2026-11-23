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
approver_invites (id, song_id → songs, email, display_name, invited_by, created_at, expires_at,
                  cancelled_at null, accepted_at null)
-- a pending approver, keyed by the email the engineer typed (unverified). Gives no read access.

song_approvers (song_id → songs, user_id → auth.users, display_name, invite_id → approver_invites, joined_at,
                primary key (song_id, user_id))
-- created only when the invitee signs in (accept_approver_invites below).
-- unique (song_id) for now: one approver per song. Dropping it is the "many approvers" change.

approvals (id, song_id → songs (on delete cascade), version_id null, user_id null, approver_email, display_name,
           action check (action in ('approve','withdraw','approver_invited','approver_invite_cancelled',
                                    'approver_joined','approver_removed')),
           file_sha256 null, actor_id, created_at,
           foreign key (song_id, version_id) references mix_versions (song_id, id),  -- NO ACTION, see Deleting
           check ((action in ('approve','withdraw')) = (version_id is not null)),
           check ((action in ('approve','withdraw','approver_joined','approver_removed')) = (user_id is not null)))
-- append-only and written ONLY by the definer functions below: no insert, update or delete grant
-- for anon or authenticated. song_approvers has no direct write grant either.

songs.approved_version_id  -- nullable, composite FK to mix_versions (song_id, id), like current_version_id
mix_versions.sha256        -- hex, computed in the browser at upload (ADR 0010); nullable for old rows
```

- **Approver access is its own grant, not a `song_access` row.** `song_access` is tied to a share link and dies
  when the link is revoked; the approver keeps access until the engineer removes them. A helper
  `private.is_song_approver(song_id)` (checks `song_approvers` only, never `songs`, per the same-table RLS gotcha) is
  added to every read path a share-link client has: the `songs` select policy (which calls `has_active_grant`
  directly, not `can_access_song`), `private.can_access_song` (`mix_versions`, `comments`), and the comment insert
  policy. pgTAP proves an approver can read the song, its versions and comments, and a removed approver can't.
- **Approve and withdraw are `security definer` functions** (`public.approve_version(song_id, version_id)`,
  `public.withdraw_approval(song_id)`), not policies. Approve takes the version the approver saw and refuses unless
  the caller is the song's approver and `version_id` is still `current_version_id`, read with `select … for update`
  so a concurrent upload or "make current" can't slip in between (the UI then says "A new version is current. Listen
  to it first."). Withdraw succeeds only for the user on the latest `approve` row, only while they are still the song's
  approver, and only while that approval is the song's approved version. A removed approver can't withdraw. Each writes the log row (with the version's `sha256`) and sets or clears
  `songs.approved_version_id`. Members keep their column grant on `current_version_id` only; nobody gets a
  grant on `approved_version_id`.
- **Approver changes go through definer functions too**, each writing its log row in the same transaction;
  `actor_id` records who did it:
  - `invite_approver` (below) creates an `approver_invites` row and logs `approver_invited` with the email **as
    typed** (unverified). It replaces any pending invite for the song, logging `approver_invite_cancelled` for it.
    Emails are stored `lower(btrim(...))`, like `private.invites`.
  - `public.accept_approver_invites()`, called by `/auth/callback` after every non-anonymous sign-in, binds nothing for anonymous callers or users with `email_confirmed_at` null (checked in the function, since
    any session can call it), otherwise each pending, unexpired, uncancelled invite whose email matches the caller's `auth.users` email: it creates the
    `song_approvers` row (replacing a previous approver, which logs `approver_removed`), sets `accepted_at`, and logs
    `approver_joined` with the **verified** email from `auth.users`. It's idempotent.
  - `public.remove_approver(song_id)` and `public.cancel_approver_invite(song_id)` (members of the song's studio)
    log `approver_removed` / `approver_invite_cancelled`. Expiry has no job: `accept_approver_invites` filters on
    `expires_at`, and `invite_approver` / `cancel_approver_invite` clean up lazily.
- **Engineers can't approve.** A studio member who is also invited as approver is refused (no self-approval).
- **Trust model.** The engineer chooses the approver, so an engineer could invite a second address they control. The
  control is the record, not a lock: every approver invite, join and removal is logged in `approvals`. Join,
  approve and withdraw rows store the approver's verified email (copied from `auth.users` inside the function, not
  the engineer-typed display name); invite rows store the typed email and are marked unverified, and the UI marks an approval by someone who is no longer the approver ("approved by R.S., former
  approver"). A new approver can't withdraw an approval they didn't make, and the engineer can't clear it:
  a wrong approval stays until a newer version is approved, marked as a former approver's.
- **Who reads the log.** Studio members read every column, including `approver_email`. Share-link listeners and the
  approver read the song's status and display names only, through a definer function, never the email (pgTAP).

### Invites (amends ADR 0004)
ADR 0004 says inviting = allowlisting **and** creating the account in one step, because an allowlisted email with no
account could be pre-claimed through the public `/auth/v1/signup` with a password (PR #50). The app can't create
accounts without the service-role key. Two ways to keep that guarantee; **chosen: A** (Ryan, 2026-11-22).

- **A. Refuse password signups in the guard trigger.** Mixdown only uses magic links. `guard_auth_users` refuses any
  insert with a non-empty `encrypted_password` (and password changes on update). Then an allowlisted email can only
  become an account through a magic link sent to that inbox, so "invited but unregistered" is safe. The app invites
  with a definer function `public.invite_approver(song_id, email, display_name)` (members of the song's studio only)
  that allowlists the email as kind `approver` and records the pending `approver_invites` row, then calls
  `signInWithOtp({ email, shouldCreateUser: true })`, whose magic link is the invite email. No service-role key.
  This widens who can allowlist: any member of a studio can now mint a permanent (approver-kind) account, which used
  to be service-role only. Accepted for the private beta; rate limits and abuse controls belong to #146.
- **B. A server-only admin module** (`src/lib/supabase-admin.ts`, `import "server-only"`, like `r2.ts`) creates the
  account with the service-role key after an RLS-checked membership read. Keeps ADR 0004's rule as written but puts
  the service-role key on Vercel, which PROJECT.md rules out.

Either way:
- `private.invites` gains `kind check (kind in ('studio','approver'))`. **`handle_new_user` skips `approver`
  invites**: approvers get no workspace and can't upload. One email has one kind, and `studio` wins: inviting an
  existing approver to a studio (`npm run invite`) upgrades the row to `studio` and creates the missing workspace;
  inviting an existing studio user as approver leaves the kind alone (and self-approval is still refused). The login form keeps `shouldCreateUser: false`.
- After sign-in an approver lands on a list of the songs they approve, not `/songs`.
- **One cleanup rule:** when an invite is cancelled, replaced or found expired, and no other pending, unexpired invite
  (any studio) uses the email, delete its allowlist row **only if** no account uses the email, or the only account is
  an unconfirmed approver-kind one (`email_confirmed_at is null`, no `song_approvers` rows), which is deleted with it.
  A row of kind `studio`, or one belonging to a confirmed account, is never deleted. Lazy cleanup only touches the
  song being changed, so an expired invite on an untouched song leaves its rows behind; they grant nothing and that
  is accepted. Deleting from `auth.users` from a definer function must be verified on hosted (owner
  `supabase_auth_admin`, and `identities` / `one_time_tokens` cleaned up); if it isn't allowed, cancel keeps both the
  unconfirmed account and its allowlist row (kind `approver`): the invitee can at most become a confirmed approver
  with no songs, and their magic link stays usable until it expires. `invite_approver`, `cancel_approver_invite` and
  `accept_approver_invites` take `pg_advisory_xact_lock(hashtext(email))` first, so two studios' calls for one email
  can't interleave. pgTAP: cancelling an invite for a confirmed user's or a
  studio member's email keeps their allowlist row and kind; cancelling one of two pending invites for the same email keeps the allowlist row.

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
- pgTAP also proves: a pending invite gives no read access; binding happens only for the matching email, never for
  an expired or cancelled invite, and writes `approver_joined`. And: a direct insert into `approvals` or `song_approvers` as an approver or a member is refused;
  `remove_approver` writes its log row; a removed approver's `withdraw_approval` is refused; a listener can't read
  `approver_email`. Each fails when its grant or check is loosened.
- First non-studio permanent accounts. Tests must prove an approver can't create a workspace, upload, set current,
  see other songs, or approve a version that isn't current (pgTAP), and that password signup for an allowlisted
  email is refused through the raw Auth API (E2E, like `invites.spec.ts`). Confirm each test fails when its rule is
  loosened.
- Option A changes `guard_auth_users`; anything relying on passwords (none today) would break. **Acceptance of A is
  conditional** on the first story verifying, on the local stack, what GoTrue writes to `encrypted_password` for
  OTP- and admin-created users (expected empty), and whether `/otp` with `create_user` inserts the `auth.users` row at request time
  (the cleanup rule above covers both cases), with raw-API E2E tests that password signup on an allowlisted
  approver email and setting a password via `PUT /user` are refused. With `enable_confirmations = false`, this
  refusal is the only thing preventing the PR #50 pre-claim. If the check fails, this ADR changes before the story ships.
- **Deleting users:** `approvals.user_id` and `actor_id` reference `auth.users` with NO ACTION, so an account that
  appears in the log can't be deleted; account deletion (none planned) must decide the log's retention first.
- **Deleting:** the log follows its song (cascade); song delete is #25/#133, which decides retention. A version
  referenced by the log can't be deleted directly (NO ACTION, not RESTRICT, so the song cascade still works; pgTAP:
  deleting a song with an approval succeeds); version delete (#134) must account for that.
- The SHA-256 is computed by the uploader's browser; it proves the approved file is the one uploaded, not who made it.
- Emails (approved, withdrawn, "ready for your approval") wait for the email ADR (#120).

## Changelog
| Date | Change | Why |
|---|---|---|
| 2026-11-22 | Drafted by AI from the #95 spike decisions. | #93 needs an approver model before it can be built. |
| 2026-11-22 | Invites: option A (refuse password signups in the guard trigger) chosen over B (service-role admin module). | Ryan: keeps the app free of the service-role key; Mixdown only uses magic links. |
| 2026-11-22 | Accepted. Changing the approver keeps the existing approval; the new approver approves from the current version on. | Ryan: an approval is a fact about a version. |
| 2026-11-22 | Approve takes the version id and locks the current pointer; withdraw only by the approver who approved; approver invites/removals logged and the trust model stated; approver read paths named; invite kind conflicts defined; option A's precondition made a story acceptance criterion. | Claude review on PR #162 (findings 1, 2, 4, 5). |
| 2026-11-22 | Log written only by definer functions (`remove_approver` added); event rows have no version (FK on song, check); verified email stored, members-only; removed approvers can't withdraw. | Second Claude review on PR #162. |
| 2026-11-22 | Pending approvers live in `approver_invites`; `accept_approver_invites` binds on sign-in and logs `approver_joined` with the verified email; delete behaviour of the log stated. | Third Claude review on PR #162: a first-time invitee has no `auth.users` row when invited. |
| 2026-11-22 | Spec gaps closed: nullable `user_id` with check, `approver_invite_cancelled`, accept refuses anonymous/unconfirmed callers, normalized emails, lazy expiry, NO ACTION on the version FK, OTP account-creation timing added to story 1's check. | Fourth Claude review on PR #162 (lows). |
| 2026-11-22 | Single invite cleanup rule (respects other studios' pending invites); user FKs on the log are NO ACTION. | Fifth Claude review on PR #162 (lows). |
| 2026-11-23 | Cleanup never deletes the allowlist row of a confirmed account or a `studio` row; deleting unconfirmed accounts from a definer function must be verified on hosted. | Sixth Claude review on PR #162 (one studio could delete another studio's user's allowlist row). |
| 2026-11-23 | Fallback keeps the allowlist row when the account can't be deleted; per-email advisory lock on invite/cancel/accept. | Seventh Claude review on PR #162 (lows). |
