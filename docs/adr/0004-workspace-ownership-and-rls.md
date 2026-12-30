# 0004. Workspaces own the data; RLS enforces membership; signups are invite-only

- Status: Accepted (amended 2026-12-29: client accounts, ADR 0034)
- Date: 2026-11-19
- Decided by: Ryan (reviewed; original draft was per-user ownership with open signups)

## Context
The browser and Server Actions talk to Supabase with the anon key plus the user's session, so
authorization must live in Postgres. Today there is one engineer, but assistants, partner studios,
or selling to other engineers are plausible. Changing the ownership unit later means migrating
data and rewriting every policy, so we pick it now.

Supabase magic links create an account for any email by default, which would let strangers
upload to our R2 bucket at our expense.

## Decision
**Data is owned by a workspace (a studio). Users are members of workspaces.**

```sql
workspaces        (id, name, created_at)
workspace_members (workspace_id, user_id, role check (role in ('owner','member')), created_at,
                   primary key (workspace_id, user_id))
songs             (id, workspace_id → workspaces, created_by → auth.users, title, client_name, created_at)
mix_versions      (id, song_id → songs, version_number, object_key, original_filename,
                   mime_type, size_bytes, created_by, created_at, unique (song_id, version_number))
```

- RLS on every table. One helper, `private.is_member(workspace_id)`, a `security definer`
  `stable` function checking `workspace_members` for `(select auth.uid())`. Policies call it, which
  avoids recursive RLS on `workspace_members` and keeps policies one line each.
- `songs`: members can read and create; the only update is `current_version_id` (#90: column grant + an update
  policy on the row's own `workspace_id`). Renames and deletes wait for their stories (#137, #25). `mix_versions`: members of the song's workspace.
  `workspaces`/`workspace_members`: members can read; writes only via migrations or the
  dashboard in v1, except the studio name below.
- **Every user gets a personal workspace automatically**: an `after insert on auth.users`
  trigger creates it, unnamed, with that user as `owner` (until #80 it was named "<email>'s studio").
- **The studio name** (#80): `workspaces.name` is the name clients see, null until the owner types it on Profile
  (trimmed, 1 to 100 characters). Only the `owner` may change it (ADR 0012: studio settings), and only that column
  (`update (name)` grant + an update policy checking the caller's `owner` row). Clients never read `workspaces`: two
  `security definer` functions return only the name, `project_studio_name(project)` for a member or a guest with a
  live grant, and `share_link_studio_name(token)` for an active link's landing page (anon too; the token is the
  secret, as for redeeming). `share_link_active(token)` (#380) tells that page whether the link is live, which the
  name can't (an unnamed studio reads null too); anon too, for the same reason.
- **The project on the landing** (#701): `share_link_project(token)` returns the project's title and artist behind a
  live link (not revoked, not closed) **without a password**, so the landing can say what was shared; anon too, the
  token being the secret. A password link returns nothing until the password is typed: a password guards against a
  link travelling further than meant (ADR 0028), and the title of unreleased music is part of what it guards.
- v1 UI assumes one workspace per user (their first). Adding members, a workspace switcher, and
  role-based permissions go on the Later list. `role` exists now so no migration is needed later.
- R2 keys are prefixed by workspace: `{workspace_id}/{song_id}/v{n}-{uuid}.{ext}`.
- Indexes: `songs(workspace_id, created_at desc)`, `mix_versions(song_id)`, `workspace_members(user_id)`.
- **Invite-only, enforced in the database** (amended in #42): `private.invites` is an email allowlist.
  A `before insert or update` trigger on `auth.users` (`private.guard_auth_users`) allows anonymous
  users (share-link clients, ADR 0005), allows anyone else only if their email is invited, and lets an
  anonymous user become a permanent account only with an invited email. Supabase's global signup
  switch is therefore **on** (it also blocks anonymous sign-ins when off), and anonymous sign-ins are on.
  This **fails closed**: any project running the migrations is invite-only whatever the dashboard says.
- **Inviting someone = allowlisting AND creating their account in one step** (`npm run invite --
  [--remote] a@b.com`, `scripts/invite.mjs`). There is never an "invited but unregistered" email: the
  public `/auth/v1/signup` endpoint could otherwise let anyone who knows that address claim it first with
  their own password (found by the PR #50 review and confirmed live). `/signup` can't touch an existing
  account ("User already registered"). The login form never creates accounts (`shouldCreateUser: false`).
  Approvers (ADR 0015) are guests with a personal link, not accounts, so they don't touch the allowlist.
- **An anonymous user can become a permanent account in one way only: a client account (ADR 0034).** They type back a
  code sent to the address, and get no workspace and no password. The guard refuses every other way, and a
  second trigger checks at commit that the code was typed (#434). So "invite-only" is about engineers, and an engineer is someone with a row in
  `workspace_members`, not anyone who isn't anonymous. Permanent users can't change their email to an uninvited address.
- **The UI is not a security boundary.** Anyone can call the Supabase Auth API with the public anon key,
  including password signup, even though Mixdown only uses magic links. Every rule lives in the database.
- No service-role key in Week 1.

## Alternatives considered
- **Per-user ownership (`songs.owner_id`)**: about an hour less work now, but a painful migration
  if a second engineer ever joins. Rejected: workspaces are the one data-model choice that's
  expensive to retrofit.
- **Open signups:** each user would be isolated by RLS anyway, but costs and abuse are unbounded.
- **Global signup switch off** (original decision): simple, but blocks anonymous sign-ins (spike, #9).
- **`before_user_created` auth hook:** works, but it's configured in the dashboard, so a new project
  without it **fails open**. It also doesn't cover anonymous users adding an email (an update).
- **Inline membership subqueries in every policy:** works, but repetitive and prone to RLS recursion.

## Consequences
- Isolation test (spec §9) uses a second *invited* account, which gets its own workspace.
- Hosted rollout order matters: apply the migration **before** switching signups/anonymous on.
- Refused signups surface from GoTrue as a generic 500 ("Database error saving new user"). The login
  form shows the same "check your email" message regardless, but the raw API (and email timing) still
  reveals which emails have accounts, as it did before. Accepted: the user list is small and not secret. ADR 0034
  accepts the same for clients' addresses.
- Abuse of anonymous sign-ins (bots creating throwaway users) is rate-limited per IP; captcha is Later #23.
- `created_by` records who uploaded or created what, for future team features and audit.
- Every new table must have RLS and policies in the same migration that creates it.
- `security definer` functions live in a non-exposed `private` schema with `search_path` set.

## Changelog
| Date | Change | Why |
|---|---|---|
| 2026-11-19 | Drafted by AI: per-user ownership (`songs.owner_id`), open magic-link signups. | Initial plan. |
| 2026-11-19 | Reviewed: **workspaces own data**, users are members; **invite-only** signups (`52e185f`). | The ownership unit is costly to retrofit. Open signups would let strangers fill the R2 bucket. |
| 2026-11-19 | Implemented in #5 with narrower privileges than drafted: select/insert-only policies, `anon` revoked, and the workspace trigger skips anonymous users (PR #32). | Least privilege until edit/delete exists; anonymous share-link users must not get workspaces. |
| 2026-11-20 | **Invite-only moved from Supabase's global signup switch into the database:** `private.invites` allowlist + `guard_auth_users` trigger + service-role `invite_user()`; signups and anonymous sign-ins switched on; inviting = allowlisting, and invited people sign in normally (#42). | Week 2 spike: the global switch also blocks anonymous sign-ins (needed by ADR 0005). Ryan chose the DB allowlist over an auth hook because it fails closed. |
| 2026-11-20 | **Tightened before rollout:** inviting now creates the account in the same step (no invited-but-unregistered window); the login form never creates accounts; anonymous users can never become permanent; permanent users can't move to an uninvited email; API-level attack tests added (PR #50). | An independent review found, and a live probe confirmed, that allowlist-only invites let anyone pre-claim an invited address via the public `/signup` endpoint with a password. Supersedes the same-day "allowlist-only" choice. |
| 2026-11-22 | First update on `songs`: members may set `current_version_id` and nothing else (column-level grant, policy checks the row's own `workspace_id`); a version insert makes it current via an invoker trigger (#90, PR #158). | The current-version pointer (#90) needs a member write; least privilege keeps title/workspace/owner unchangeable until rename/delete have their own ADR (#133). |
| 2026-11-22 | Approver invites (ADR 0015) may allowlist before the account exists; safe because the guard trigger refuses passwords. Studio members can allowlist approver-kind emails; approvers get no workspace. | #95 spike: the app holds no service-role key (Ryan chose option A). PR #162. |
| 2026-11-23 | **Exception withdrawn** (never built): approvers became guests with a personal link (ADR 0015 amended), so the allowlist, `guard_auth_users` and `handle_new_user` stay as before. | Ryan in #85: keep everyone outside the studio login-free. PR #175. |
| 2026-12-01 | **Studio name (#80):** `workspaces.name` is now nullable and owner-editable (name column only); generated "<email>'s studio" names cleared and new studios start unnamed; clients read only the name through `project_studio_name` and `share_link_studio_name`. | Clients should see who sent a link (mockup A, approved by RG 2026-12-01). The generated name leaked the start of the engineer's email, so nothing shows until the owner types one. PR for #80. |
| 2026-12-03 | **`share_link_active(token)`** (anon, definer, stable): true for a link that exists and is neither revoked nor expired. | A revoked or expired link's landing page offered Listen and said "no longer active" only after the tap (#380). The token is the secret, so its holder learns nothing new. PR for #380. |
| 2026-12-10 | `share_link_active(token)` became **`share_link_state(token)`** (#608, ADR 0028 point 4): `live` or `closed` with the closing date, no row for an unknown or revoked token. Still anon, definer, stable, nothing else about the link. | The landing needs to tell a closed link from a revoked one ("This link closed on {date}"). |
| 2026-12-18 | **`share_link_project(token)`** (anon, definer, stable): the title and artist behind a live link without a password; nothing for an unknown, revoked, closed or password link. | The landing said who shared but not what, so a client with two links couldn't tell them apart (UI/UX review C1, #701). RG picked "only links without a password" (2026-12-18). |
| 2026-12-29 | **Client accounts:** an anonymous user may become permanent by confirming an address with an emailed code, with no workspace and no password; "engineer" means having a `workspace_members` row. Built in #434. | A client on two devices was two people. Spike #961, ADR 0034 (accepted by RG 2026-12-29). PR #975. |
| 2026-12-30 | **"Engineer" means having a studio, in the database and the app** (#1007): `private.is_engineer()` reads `workspace_members`, and `invite_user` gives an existing account without a studio one. The local stack and CI require a confirmed email before a session (`enable_confirmations`), as production does. | ADR 0034 points 2 and 23, the groundwork for client accounts (#434). Before, a public `/signup` for an unconfirmed account got a session locally, which production refuses. |
| 2026-12-30 | **The client-account exception is built** (#434): `guard_auth_users` lets a guest take only the address a code was sent to, and `client_account_confirmed` refuses at commit unless that transaction signed them in with the code. No password, phone or second address without a studio. | ADR 0034 points 3 and 4. The updates Supabase makes look the same with "Confirm email" off, so the guard alone can't tell a typed code from a sent one. PR for #434. |
