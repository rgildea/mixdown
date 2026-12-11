# 0028. A review link can have a password and a closing date, both checked by the database

- Status: Accepted
- Date: 2026-12-09
- Decided by: Ryan, 2026-12-09 (Q1 A, Q2 A, Q3 B, Q4 A; drafted by AI)
- Story: #606 (this ADR), built in #608 (closing date) and #428 (password). Refs #605, #538, #23.
- Amends (each in the story that builds it): ADR 0005 (points 1 to 4: what a member may set on a link, what redeeming
  checks, and what makes a grant live), ADR 0014 points 10 and 12 (no email while a client's grant isn't live).

## Value and cost, first
**What it buys:** a studio sharing unreleased music can (1) stop a link working after a date it picks, without
revoking it, and (2) make a forwarded or leaked link useless to anyone who wasn't also told the password. Both are
wanted before the private beta (#145, RG 2026-12-03); three competitors offer passwords, two only on paid plans
(gap 3 in `docs/research/2026-12-feature-gap-comparison.md`).

What a password does **not** buy: protection from guessing the link. The token is already 192 random bits; nobody
guesses it. A password protects only against the link travelling further than the studio meant (a forwarded email,
a screenshot, a pasted Slack message). This ADR says so on purpose, so the build doesn't oversell it in the UI.

**What it costs (every recurring cost):**
- **Supabase:** two small private tables, a grant column, a few functions, `pgcrypto` (already installed: `extensions.digest` is in
  use). On the Pro plan Mixdown already pays for: **$0 more**.
- **Vercel, R2, email:** no new route, storage or email. **$0**.
- **No new service, add-on or key.**

**What it costs the guarantees we have:** none weakened. An expired link already counts as "not live" in every check
(`has_project_grant`, the email queues, `share_link_active`); this ADR lets the studio set the date. The one wider
change: "live" also comes to mean "has typed the link's current password" (point 10), so the dozen places that spell
out "live" today move into one helper first.

## Context
- `share_links.expires_at` exists since #43 and is already checked live everywhere a link must be "live" (not revoked,
  not expired): `redeem_share_link`, `has_project_grant` (so every RLS read a client makes), `can_comment_on_track`,
  `review_link_settings`, `share_link_active`, the version and files email queues and `email_claim_batch`
  (about a dozen places, `docs/database.md`). Nothing sets it: members have no update grant on the column.
- A client's access is a `project_access` grant made once by `redeem_share_link`, then checked live (ADR 0005). The
  grant is what "remembers" a client: the same browser comes back straight in; a new device is a new anonymous user
  and redeems again. Revoke (#380) ends every grant through the link, for good.
- The client emails (#262 new version, #456 files ready) link to `/s/{token}`; a session that already holds a grant
  lands straight on the project (`share_link_granted_project`, #583), any other session sees the landing.
- Anonymous users cost nothing to make: Supabase limits anonymous sign-ins per IP (default 30 an hour), and #23
  (captcha) is still `later`. So **a limit per user does nothing against guessing**: a script makes a new user per
  guess. A guess limit has to be per link.
- Rules that must hold against the raw API live in Postgres (ADR 0023). Members can update `share_links` through the
  API, and insert is table-wide for members.

## Decision
**The closing date is `share_links.expires_at`, set by the studio, and when it passes the link closes for everyone,
like a revoke the studio can undo by moving the date. The password is checked by `redeem_share_link` against a bcrypt
hash only the database can read, and a grant is live only while its client has typed the link's current password, so
adding or changing one asks everyone already in to type it. Wrong guesses are capped per link in the database.**

### Closing date (#608)
1. **Members set, change and clear `expires_at`** on a link that isn't revoked (column grant added to the existing
   "members can change their projects' active links" policy). An expired link is still the project's one active link,
   so the studio can reopen it by moving the date or clearing it; revoke stays final.
2. **A new date must be in the future** (a `before insert or update` guard on `share_links`, 22023), so the raw API
   can't use it as a backdated revoke. The guard checks only when the date is set or changed
   (`tg_op = 'INSERT' or new.expires_at is distinct from old.expires_at`): revoking a link whose date has passed, or
   editing its message, carries the old past date and must still work. A date set at insert must also be in the
   future. Clearing it is always allowed. No upper limit.
3. **Stored as a moment** (`timestamptz`). The studio picks a day; the app stores the end of that day in the studio's
   own time zone (as the browser reports it) and shows it to the client in theirs. The exact picker is #538's.
4. **When it passes, the link closes for everyone**: new opens and clients who already opened it, exactly as the
   checks above already do (Q1). The client sees a "This link closed on {date}" page, not the revoke one:
   `share_link_active` becomes `share_link_state(token)` returning `live`, `password`, `closed` or null (unknown and
   revoked stay alike, so the landing never confirms a token existed). `/review/[projectId]` has no token, so for a
   caller with no live grant it asks `my_link_state(p_project_id)` (definer): for the caller's own grant whose link is
   not revoked but closed or behind a password they haven't typed (point 10), it returns that link's token, and the
   page redirects to `/s/{token}`, which shows the closed page or the password field. Nothing for a revoked link or
   anyone else (the page stays a 404). The token goes only to a session that already redeemed it. Audio URLs already
   signed play for up to an hour, as after a revoke.
5. **Released files close with it** (Q2): `client_delivery` and `download_delivery_item` already require a live grant.
   The Share dialog warns when the date falls while a delivery is out; moving the date reopens the files.
6. **Emails** (ADR 0014 points 10 and 12): nothing is sent to a client while their grant isn't live: link closed (the
   queues already drop rows of a non-live link) or a password they haven't typed yet (point 10, through the same
   helper). Their address is kept, so reopening, or typing the password, resumes them from then on: emails for what
   happened while the grant wasn't live are dropped, not held. No "link closing
   soon" email (a later idea, not this ADR).
7. **Clients see the date** before it passes: `review_link_settings` also returns `expires_at`, so the review page can
   say "Open until {date}" (wording is #538's).

### Password (#428)
8. **Stored as a bcrypt hash** (`extensions.crypt(p, extensions.gen_salt('bf', 10))`) in
   `private.share_link_passwords (share_link_id primary key references share_links on delete cascade, hash, set_at)`,
   with no grants (Q4). Members read only whether a link has one: `share_links.password_set_at`, written only by
   `set_link_password`: members have no update grant on it, and because insert on `share_links` is table-wide, a
   `before insert` trigger sets it to null whatever the caller sent (as `stamp_client_message` does for
   `client_message_from`), so the raw API can't make a link look protected when it isn't. The studio can't read a
   password back; if they forget it they set a new one, and every client types the new one once (point 10).
9. **Set, changed or cleared only through `set_link_password(p_link_id, p_password)`** (definer, `authenticated`): a
   member of the link's project, on a link that isn't revoked; `null` or empty clears it. Each set writes a new
   `password_set_at = now()`; clearing sets it null. Rules: 6 to 64 characters,
   at most 72 bytes (bcrypt reads no further), no whitespace at either end, case-sensitive (22023). Also offered when
   the link is created, so a link can be password-protected before anyone has the URL.
10. **A grant is live only while its client has typed the link's current password** (Q3, RG 2026-12-09). Each grant
    stores `project_access.password_ok_at`, the link's `password_set_at` it was redeemed or re-entered under (no
    member or client write grant). A grant is live when its link isn't revoked, isn't expired, and has no password
    (`password_set_at is null`) or the grant's `password_ok_at` equals it. So adding a password, or changing it, asks
    every client already in to type it on their next visit (their email links land on the prompt too); removing it
    lets everyone back in; a client who typed the current one never sees the prompt again on that browser. Their
    comments, reviews and email address stay; emails for what happens while they're
    locked out are dropped, and later ones reach them (point 6). **Built first in #428:** the dozen places
    that spell out "live" today (`has_project_grant`, `can_comment_on_track`, `review_link_settings`, the review
    functions, `set_version_email`, `version_email_status`, both email queues, `email_claim_batch`,
    `share_link_granted_project`, `client_delivery` and the download functions) move into one helper,
    `private.grant_is_live(project_access, share_links)`, with no change in behaviour, then the password condition is
    added there once.
11. **Redeeming checks it:** `redeem_share_link(link_token, link_password default null)` replaces the one-argument
    function, which is **dropped** in the same migration (left in place it would let anyone skip the password).
    For a link with a password and a caller who isn't a studio member, a missing or wrong password creates no grant
    and lifts no locked one; a right one creates the grant, or sets an existing grant's `password_ok_at`.
    It **returns a status instead of raising** (`{project_id}`, or `{refused: 'password' | 'wait', retry_after}`), so
    the logged wrong guess commits. Studio members opening their own link are never asked (they get no grant).
    `share_link_state` returns `password` so the landing shows the field beside Listen before redeeming, but the
    landing first calls `share_link_granted_project(token)` (live through `grant_is_live`): a caller whose own grant
    on this link is live gets Open with no field, so a client who typed the current password isn't asked again from
    an email link. The anonymous
    sign-in still happens in the browser on the click (ADR 0005 point 2); the password goes with that same click.
12. **Wrong guesses are capped per link, in the database:** each wrong guess is a row in
    `private.share_link_guesses (share_link_id, at)` (no grants). After **10 wrong guesses in 15 minutes** the link
    refuses every password try (right or wrong) until the oldest of them is 15 minutes old (`wait`, with the time
    left), under an advisory lock per link so guesses sent at once can't all slip through (as
    `download_delivery_item` does). **Order inside redeem:** signed in; then the link is live by date and not revoked;
    then a studio member returns the project (no grant, nothing logged); then a link with no password, or a caller
    whose grant on this link (`share_link_id = link.id`) already holds the current password, goes through without a
    guess; a null or empty password on a protected link returns `{refused: 'password'}` with no lock, no hash and no
    logged guess (only a typed password counts, so clients asked again after a change can't trip the lock by tapping
    Listen); only then take the lock, count the
    last 15 minutes' guesses (refuse with `wait` before any hashing), and only then run `crypt()`. So a refused try
    costs no bcrypt, and a member's own click never logs a guess. Rows older than a day are deleted on insert. A right answer doesn't clear the
    count. At 10 per 15 minutes a guesser gets under 1,000 tries a day: years for a random 6-character password,
    minutes for a dictionary word, which the studio's field hint should say plainly.
13. **The password never travels in an email or a URL**, and never appears in logs: the Server Action passes it to the
    function and drops it.

### What the studio sees
14. The Share button's "shared" state (#542, green dot) means **the link is live**; a closed link shows the button as
    not shared, and the Share dialog says "Closed on {date}" with the date to change. A password changes nothing on
    the button; the dialog shows "Password on" with Change and Remove. Layout and wording are #538's mockups.

## Alternatives considered
- **Closing date ends only new opens (Q1 option B):** clients already in keep listening after the date. It needs a
  second meaning of "live" (live for redeeming, live for reading) in the dozen checks, and it makes the date weak: the
  people most likely to pass audio around are already in. Rejected for cost and value.
- **Released files stay downloadable after the date (Q2 option B):** kinder to a client who paid and came back late,
  but it needs a "files-only" grant state checked separately by `client_delivery`, `download_delivery_item` and
  `version_audio`. The studio can reopen by moving the date. Could come later if beta studios ask.
- **A password gates only new opens; clients already in stay in (Q3 option A, recommended in the draft):** no change
  to the live checks, and Revoke plus a new link cuts people off. Rejected by RG (2026-12-09): a studio adding a
  password to a link it already sent expects everyone to need it, and Revoke also clears clients' email opt-ins.
- **Password stored in plain text, readable by members (Q4 option B)**, like the token (ADR 0005, RG 2026-11-20:
  engineers re-copy links). Lets the studio look a forgotten password up. Rejected because people reuse passwords;
  setting a new one costs each client one more prompt.
- **A guess limit per user or per IP:** a script makes a new anonymous user per guess, and the database never sees an
  IP. Per link is the only limit that holds; Supabase's per-IP limit on anonymous sign-ins still slows a single
  machine, and #23 (captcha) can add more before the public beta.
- **Checking the password in the Server Action:** the action is a public endpoint and the raw API reaches
  `redeem_share_link` directly (ADR 0023). The check must be inside the function that makes the grant.
- **Supabase Auth for clients with the password as their credential:** means client accounts, out of scope (#434).

## Consequences
- **Easier:** the closing date is mostly UI: the database already treats an expired link as closed everywhere.
- **Harder:** the landing needs a third state (password) and a fourth page (closed); `redeem_share_link` changes
  signature, so the Server Action and the E2E tamper helpers that call it change with it. The live checks move into
  one helper before the password condition joins them (point 10): a refactor with no behaviour change, which the
  existing pgTAP and E2E tests must keep green on their own before the password lands.
- **Someone holding the token can lock the link's password prompt for 15 minutes at a time** by guessing wrong.
  Clients who already typed the current password are unaffected; a new client, or one asked again after a change,
  waits, or the studio revokes and makes a new link.
  Accepted: the token holder is already the person the password is keeping out.
- **Tests:** pgTAP for the date guard (past refused, clear allowed, revoked refused, revoking or editing a link
  whose date has passed still works), redeem with and without the password, the old signature gone, the guess cap
  (the 11th try refused even when right, guesses commit, a member's click logs nothing), a grant locked by a password
  change (no reads, no comments, no email) and unlocked by the right password, an empty or null password logging no
  guess, a grant on another link not counting as holding the current password, the landing showing Open (no field)
  to a caller whose grant is live, removing the password letting it
  back, `my_link_state` (own closed or locked grant only, nothing when revoked), that a member can't read
  `private.share_link_passwords`, and that a member insert with `password_set_at` set is stored as null. One E2E
  tamper test each against the raw API: a past date set through PostgREST, and a redeem without the password.
- **Docs:** `docs/database.md` rows for the guard, `set_link_password`, `share_link_state`, `my_link_state`,
  `grant_is_live` and the new `redeem_share_link`; "Where does this rule live?" gains the two rules; `database_rules.test.sql` lists the new
  trigger and functions.
- The password is a speed bump, not encryption: once in, the audio is signed URLs like any other client's.

## Questions decided (RG, 2026-12-09; picks in bold)
| # | Question | Options |
|---|---|---|
| Q1 | Does the closing date end access for clients who already opened the link? | **A: yes, everyone (as revoke; already how the checks work)** · B: only new opens |
| Q2 | After the date, can a client still download released files? | **A: no, everything closes; moving the date reopens** · B: files stay downloadable |
| Q3 | Setting or changing a password: does it lock out clients already in? | A: no, it gates new opens; Revoke cuts people off · **B: yes, they type it on their next visit** |
| Q4 | Can the studio read the password back later? | **A: no, a hash; set a new one if forgotten** · B: yes, stored readable like the token |

Smaller defaults, as drafted: 6 to 64 characters; 10 wrong guesses per 15 minutes per link;
the date closes at the end of the chosen day in the studio's time zone; no "closing soon" email.

## Changelog
| Date | Change | Why |
|---|---|---|
| 2026-12-09 | Drafted by AI as *Proposed*, with Q1 to Q4 for Ryan. | #606, first story of Sprint 14 (epic #605). |
| 2026-12-09 | Point 8: `password_set_at` is nulled on insert by a trigger. | Claude review of PR #612 (medium): insert on `share_links` is table-wide, so the raw API could mark a link protected with no password. |
| 2026-12-09 | Point 2: the date guard checks only a set or changed date. Point 4: `my_link_state` sends a review-page visitor with a closed or locked grant to the link's landing. Point 12: the order of checks in redeem. | Claude review of PR #612 (three lows), fixed with the decision. |
| 2026-12-09 | **Accepted** with Q1 A, Q2 A, Q4 A as recommended and **Q3 B**: a grant is live only while its client has typed the link's current password (point 10, `password_ok_at`, one `grant_is_live` helper). | RG: a studio adding a password to a link it already sent expects everyone to need it. |
| 2026-12-09 | Points 6 and 10: emails during a lockout are dropped, not held. Point 11: the landing skips the field for a caller with a live grant. Point 12: an empty password logs no guess; the current-password grant must be on this link. | Claude review of PR #612 (three lows on the accepted text), fixed at RG's "Fix them". |
| 2026-12-10 | Points 1 to 7 and 14 built in #608. `share_link_state` returns the closing date beside the state (the closed page says when), as a row: no row stands for "null" (unknown or revoked). `my_link_state` returns the token as point 4 says; #428 adds `password` to both. The studio's day is stored as the next local midnight. | Build details the ADR left open. |
| 2026-12-11 | Points 8 to 13 built in #428 (`20261211010000_grant_is_live` first, no behaviour change, then `20261211020000_link_password`). `set_link_password` stamps `clock_timestamp()` (two sets in one transaction must differ) and returns it; `retry_after` is the moment the next try counts (the landing shows whole minutes). The password row sits in today's Share dialog once the link exists, like the Closes row (design freeze), not in the pre-link form. `redeem_share_link` refuses a read-only call (PostgREST `GET /rpc`, 25006) first: it could log no guess and its failing statement told right from wrong. | Build details the ADR left open; the read-only refusal from the Claude review of PR #642 (medium). |
