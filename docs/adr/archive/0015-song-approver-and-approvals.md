# 0015. One approver per song, through a personal approver link; approvals are a log plus one pointer

- Status: Superseded by [0020](../0020-review-link-approvals.md) (2026-11-25; never built). Was: Accepted, amended 2026-11-23
- Date: 2026-11-22
- Decided by: Ryan (2026-11-22, in the #95 spike thread; amended 2026-11-23 in the #85 roles thread)

## Context
#93 needs "approve a version". The #95 spike settled the product rules: listeners aren't approvers; each song has
one approver (for a band, the point of contact), chosen by the engineer; only the current version (#90) can be
approved; an approval survives later uploads and current changes; only the approver can withdraw. Later, several
approvers where any one may approve is likely; consensus is not planned.

The first version of this ADR had the approver sign in by email (an invite that allowlists their address, then a
magic link). In #85 Ryan chose to keep **everyone outside the studio login-free**: some stakeholders just want to
click, listen, approve and move on. Sign-in also needed the riskiest part of this ADR: allowlisting before an
account exists, refusing passwords in `guard_auth_users`, invite kinds, cleanup of unconfirmed accounts. A personal
link reuses the share-link pattern (ADR 0005) instead and leaves invite-only (ADR 0004) untouched.

Share-link clients are anonymous users with `song_access` grants that live and die with the link (ADR 0005). The app
holds no service-role key.

## Decision

### Tables
```sql
approver_links (id, song_id → songs, token, email, display_name, created_by, created_at,
                revoked_at null, claimed_by null → auth.users, claimed_at null)
-- a personal approver link. token: 192 random bits, same format and storage as share_links.token, readable only
-- by members of the song's studio. email + display_name: typed by the engineer (unverified), normalized
-- lower(btrim(email)), read only by studio members. One active (unrevoked) link per song (partial unique index).
-- Only revoked_at is updatable by members, and revoking is final (like share links).

song_approvers (song_id → songs, user_id → auth.users, approver_link_id → approver_links, display_name, joined_at,
                primary key (song_id, user_id))
-- created only by claim_approver_link (below). unique (song_id) for now: one approver per song.
-- Dropping it is the "many approvers" change.

approvals (id, song_id → songs (on delete cascade), version_id null, user_id null, approver_link_id null,
           approver_email, display_name,
           action check (action in ('approve','withdraw','approver_link_created','approver_link_revoked',
                                    'approver_joined')),
           file_sha256 null, actor_id, created_at,
           foreign key (song_id, version_id) references mix_versions (song_id, id),  -- NO ACTION, see Deleting
           check ((action in ('approve','withdraw')) = (version_id is not null)),
           check ((action in ('approve','withdraw','approver_joined')) = (user_id is not null)))
-- append-only and written ONLY by the definer functions below: no insert, update or delete grant
-- for anon or authenticated. song_approvers has no direct write grant either.

songs.approved_version_id  -- nullable, composite FK to mix_versions (song_id, id), like current_version_id
mix_versions.sha256        -- hex, computed in the browser at upload (ADR 0010); nullable for old rows
```

### Becoming the approver
- The engineer creates the link with `public.create_approver_link(song_id, email, display_name)` (members of the
  song's studio only). It revokes any active link for the song first (which ends that approver's grant, below) and
  logs `approver_link_created` with the typed email. The engineer copies the link and sends it themselves; once
  the email ADR (#120) lands, Mixdown can also send it to the typed address.
- `/a/[token]` behaves like the share page (ADR 0005): **no side effects on load**. The visitor clicks **Open**; with
  no session the browser signs in anonymously; then `public.claim_approver_link(token)` (definer) runs:
  - the link must exist, be unrevoked, and belong to an existing song; studio members of that song are refused
    (no self-approval);
  - **the first caller claims it**, atomically: `update approver_links set claimed_by = auth.uid(), claimed_at = now()
    where token = … and claimed_by is null and revoked_at is null returning …`, then a `song_approvers` row and
    `approver_joined` (which records whether the claimer is anonymous). Two concurrent claims can't both win, with
    or without `unique (song_id)`.
    The same user calling again is a no-op. **Any other user is refused** ("This approver link was already opened
    on another device or browser. Ask the engineer for a new one."). That keeps a forwarded link from approving
    once the approver has opened it;
  - a signed-in account (e.g. an engineer from another studio) claims with that account, like ADR 0005.
- Before Open, a visitor with **no session** sees generic copy only ("A mix is waiting for your approval"), like
  `/s/[token]`, so link-preview bots learn nothing about the song. Only with a session does the page call
  `public.approver_link_preview(token)` (definer, read-only, `authenticated` only): the link state (unclaimed, claimed
  by you, claimed elsewhere, revoked), plus the song title and engineer-typed `display_name` **only** when the link is
  unclaimed and unrevoked or claimed by the caller (anyone with the token can get an anonymous session, so a revoked
  or forwarded link must not reveal the song). Never the email or token. pgTAP: `anon` can't execute it; it never
  returns the email or token; another session gets a null title and `display_name` for a revoked or claimed link.
- The approver gives a display name before approving (pre-filled from the engineer's `display_name`, saved like the
  comment name, ADR 0005), and then goes to `/listen/[songId]`, which also shows them Approve.
- **Removing or changing the approver = revoking the link** (`public.revoke_approver_link(song_id)`, members only).
  Revoking deletes the `song_approvers` row and logs `approver_link_revoked`. A new approver needs a new link.
  Lost cookies or a new device also need a new link; accepted, since the engineer can reissue in one click.

### Access and approving
- **Approver access is its own grant, not a `song_access` row.** `song_access` is tied to the share link; the
  approver keeps access until their link is revoked. A helper `private.is_song_approver(song_id)` (checks
  `song_approvers` joined to an unrevoked `approver_links` row, never `songs`, per the same-table RLS gotcha) is
  added to every read path a share-link client has: the `songs` select policy (which calls `has_active_grant`
  directly, not `can_access_song`), `private.can_access_song` (`mix_versions`, `comments`), and the comment insert
  policy. pgTAP proves an approver can read the song, its versions and comments, and a revoked approver can't.
- **Approve and withdraw are `security definer` functions** (`public.approve_version(song_id, version_id)`,
  `public.withdraw_approval(song_id)`), not policies. Approve takes the version the approver saw and refuses unless
  the caller is the song's approver and `version_id` is still `current_version_id`, read with `select … for update`
  so a concurrent upload or "make current" can't slip in between (the UI then says "A new version is current. Listen
  to it first."). Withdraw succeeds only for the user on the latest `approve` row, only while they are still the
  song's approver, and only while that approval is the song's approved version. A revoked approver can't withdraw.
  Each writes the log row (with the version's `sha256`, the link id, the link's email and the typed display name)
  and sets or clears `songs.approved_version_id`. Members keep their column grant on `current_version_id` only;
  nobody gets a grant on `approved_version_id`.
- **Definer functions** (`create_approver_link`, `claim_approver_link`, `approver_link_preview`,
  `revoke_approver_link`, `approve_version`, `withdraw_approval`) use `set search_path = ''`, have execute revoked
  from `public` and `anon` and granted to `authenticated` (anonymous users run as `authenticated`), and act only for
  `auth.uid()`.
- **Engineers can't approve, in their own session.** `claim_approver_link` refuses members of the song's studio,
  and `approve_version` and `withdraw_approval` refuse them too, so an approver who later joins the studio (#19)
  can't approve its mixes. This does **not** stop a member who holds the token from claiming it in a private
  window as an anonymous user; nothing can, short of verifying the approver. The control for that is the record
  (below) and, from #171, the receipt to the typed address.
- **Trust model.** Whoever opens the link first is the approver; nothing verifies who that is. The control is the
  record, not a lock: every link creation, claim, revocation, approval and withdrawal is logged with the link, the
  engineer-typed email (marked unverified), the approver's typed name, time, version and SHA-256. Once emails exist
  (#171), a **receipt goes to the link's email** on approve and withdraw ("R.S. approved v3 of …"), with a "This
  wasn't me" link that tells the engineer, so a misused link is noticed by the real approver. The engineer chooses
  the address, so the receipt proves nothing against the engineer; it protects the engineer and the approver from a
  forwarded link. What the log can show: the link, the typed email and name, and the claimer's user id and whether it
  was anonymous; not who was at the keyboard. **Before #171 ships, the studio's own log is the only control**; #171
  should ship before approval is used with real clients (private beta, #145). A new approver can't withdraw an approval they didn't make, and the engineer can't clear it: a
  wrong approval stays until a newer version is approved, marked as a former approver's.
- **Who reads the log.** Studio members read every column, including `approver_email`. Share-link listeners and the
  approver read the song's status and display names only, through a definer function, never the email (pgTAP).

### Approver contact data
- The typed email is the studio's contact for **transactional** messages about that song only (the link, receipts,
  "v4 is ready for your approval"). Mixdown does not use it for its own marketing.
- Conversion to an account is **opt-in**: an approver may later choose to create an account (e.g. "keep your
  approvals in one place"), which needs a "client accounts" ADR (ADR 0004 blocks anonymous users becoming permanent
  today). Consent wording and the privacy policy for this data are checked in the public beta epic (#146).
- **Consent pattern:** the terms of service and privacy notice may be accepted shrink-wrap ("By opening this link
  you agree to …" on the Open button). Marketing consent may not: GDPR and CASL need it separate, active and
  unbundled. So the approve screen has **one unticked "Email me about Mixdown" checkbox**, never required to approve.
  A tick is stored with its time and wording version (`marketing_consents (user_id, email, wording_version,
  created_at, withdrawn_at)`, built with the first marketing email, not now); unsubscribing sets `withdrawn_at`.
  Wording confirmed in #146's legal review.

### Later (no work now)
- **Record an approval on the client's behalf (#178):** soften "engineers can't approve" to a confirm step for a
  client who approved by email or in person. Its own log action (`actor_id` = the member), always labelled
  "recorded by … for …", withdrawable by the approver. Needs an amendment here when planned (Ryan, 2026-11-23).
- **Require sign-in for this song:** an option for engineers who want a verified approver; it would bring back an
  email-verified path, with its own ADR 0004 change.
- **Many approvers, any one may approve:** drop `unique (song_id)` on `song_approvers`, one active link per
  approver; the pointer and log are unchanged.
- **Consensus:** would make `approved_version_id` a cached result of a rule over `approvals`. Not planned.
- Approve is a per-song grant, never a studio role right (ADR 0012).

## Alternatives considered
- **Email sign-in for approvers (this ADR's first decision):** an approval tied to a verified inbox and one
  identity across devices, but the approver waits for an email, and the app must allowlist before the account
  exists, which needed `guard_auth_users` to refuse passwords, invite kinds and cleanup of unconfirmed accounts.
  Replaced on 2026-11-23 (Ryan: keep outside people login-free). Kept as the "require sign-in" option above.
- **Any named share-link client can approve:** no setup, but in a band anyone could approve. Rejected by Ryan.
- **Approver link without first-claim binding:** simpler, but a forwarded link would keep approving forever.
- **Code emailed to claim the band link:** more to build than either, no stronger record than the receipt.
- **`song_access.role = 'approver'`:** reuses a table but ties approver access to the share link's lifetime.
- **Only a pointer, no log:** loses the history (approved, withdrawn, re-approved) that the record needs.

## Consequences
- pgTAP also proves: an unclaimed or revoked link gives no read access; a second user can't claim a claimed link;
  a studio member can't claim their own song's link; an approver who is then added to the studio can't approve or
  withdraw; `approver_link_preview` never returns the email or token, and gives another session a null title and
  `display_name` for a revoked or claimed link; claiming writes `approver_joined`; a direct insert into
  `approvals` or `song_approvers` as an approver or a member is refused; `revoke_approver_link` writes its log row
  and ends access; a revoked approver's `withdraw_approval` is refused; a listener can't read `approver_email` or
  an approver link's token. Each fails when its grant or check is loosened. E2E keeps one tamper test: claiming a
  claimed link from a second browser through the API is refused.
- An approver can't create a workspace, upload, set current, see other songs, or approve a version that isn't
  current (pgTAP).
- ADR 0004 is unchanged: no allowlisting from the app, no change to `guard_auth_users`, no `invites.kind`.
- **Deleting users:** `approvals.user_id` and `actor_id` reference `auth.users` with NO ACTION, so an account (an
  anonymous one included) that appears in the log can't be deleted; any anonymous-user cleanup job must skip them,
  and account deletion must decide the log's retention first.
- **Deleting:** the log follows its song (cascade; ADR 0016 keeps that for song delete, #25). A version
  referenced by the log can't be deleted directly (NO ACTION, not RESTRICT, so the song cascade still works; pgTAP:
  deleting a song with an approval succeeds); version delete (#138, ADR 0016) relies on that.
- The SHA-256 is computed by the uploader's browser; it proves the approved file is the one uploaded, not who made it.
- Emails (the link, receipts, "ready for your approval") wait for the email ADR (#120).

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
| 2026-11-23 | **Approvers are guests with a personal approver link** (first opener claims it; revoking ends access), not email sign-in. Invites section, ADR 0004 exception, `approver_invites`, `invites.kind` and the password refusal removed; receipts to the typed email planned (#171); typed email is transactional-only, account conversion opt-in; ToS shrink-wrap, marketing by a separate unticked checkbox. | Ryan in #85: keep everyone outside the studio login-free ("click, listen, approve, move on"). The sign-in path was the riskiest part of this ADR. Nothing had been built (#169 not started). PR #175. |
| 2026-11-23 | Members refused in approve/withdraw too; atomic claim; preview function; definer hardening; trust model says plainly that a member can claim their own link anonymously and that #171 receipts should precede real clients. | Claude review on PR #175. |
| 2026-11-23 | No-session visitors to `/a/[token]` get generic copy; the preview needs a session. | Second Claude review on PR #175: an `anon` preview would show unreleased song titles to link unfurlers. |
| 2026-11-23 | Later: recording an approval on the client's behalf (#178). | Ryan: blocking members is right for now, but clients often approve outside Mixdown. |
| 2026-11-23 | Preview returns the title only for an open link or its own claimer; revoked and claimed-elsewhere get the state alone. | Claude review on PR #175 (low): a revoked or forwarded link would still reveal the song. |
| 2026-11-23 | Deleting bullet points at ADR 0016 (song delete keeps the cascade) and #138 for version delete (was #134, the orphan sweep). | ADR 0016 (#133), PR #183 review. |
| 2026-11-25 | **Superseded by ADR 0020** (anyone with the review link approves or requests changes, track checklist, recorded per song version). Body kept as it was for the record; nothing here was built. | Approvals product review (Ryan, 2026-11-24/25): one designated approver per song was too narrow and heavy for how mixes are approved. |
