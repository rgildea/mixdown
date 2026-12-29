# 0005. Client access: share link → anonymous session → grant → RLS

- Status: Accepted (direction; amended 2026-12-29: client accounts, ADR 0034). Implementation details are settled in the
  Week 2 spec.
- Date: 2026-11-19
- Decided by: Ryan (reviewed; chosen over token-checking DB functions because client features will grow)

## Context
Clients (artists, labels) won't create accounts to hear a mix. The v1 loop needs a link that
lets them listen and comment with no signup. Later, clients will likely get more capabilities
(approve versions, see history, download) and possibly real accounts and roles. We want one
permission system that grows into that, not two.

## Decision
1. **`share_links`**: `(id, project_id, token, created_by, expires_at null, revoked_at null, created_at)`.
   The token is 192 bits of randomness, **stored as-is** so the engineer can re-copy the link later, and
   readable only by members of the project's studio (RLS). Members update only an **active** link, and only `revoked_at` and its settings (`client_message`, `clients_can_comment`, #230); a revoked link can't be updated at all. One **active**
   link per project (partial unique index); one link covers **every track of a project**, including tracks added
   after it was sent (ADR 0017, #20). It lives on the project page; a song page points to it.
2. The share page `/s/[token]` has **no side effects on load, for anyone**. Every visitor clicks
   **Listen**. If they have no session, the **browser** signs them in anonymously (a real `auth.uid()`, no
   email), so Supabase's per-IP anonymous limit counts each visitor's own IP. A Server Action then
   redeems the link for that session and goes to the client's project view `/review/[projectId]` (the old
   `/listen/[songId]` redirects there, to that track). The server never creates users. The click
   means link previews and cross-site requests can't sign anyone in or create grants. The page only
   **reads** the session to pick its copy: a studio member sees "This is your share link" (with a client
   preview and a link back to the project); any other signed-in account is told the mixes will be added to
   that account (its grant goes on the real user, which works across devices); anonymous visitors and
   previews (no cookies) see "No account needed".
3. One `security definer` function **`redeem_share_link(token)`** validates the token, upserts
   **`project_access (project_id, user_id, role, share_link_id, created_at)`** with `role = 'client'`, and returns
   the project id. It is the only way a grant is created: no one can write `project_access` directly.
4. Everything else (reading the song and versions, reading and adding comments) goes through
   **normal RLS**. `private.can_access_song(song_id)` = studio member (ADR 0004) **or**
   `private.has_project_grant(project_id)` on the song's project (a `project_access` grant whose link isn't revoked
   or expired), **checked live**: a track added to the project is readable at once, and revoking the link cuts off
   everyone who used it from every track. The `songs` and `projects` read policies check the row's own columns
   (`workspace_id`, `project_id`, `id`) instead of re-querying their own table (a re-query can't see a row inserted in
   the same statement, which broke `insert … returning`). Writes stay members-only.
5. **Comments** (#46): `comments (song_id, version_id, at_ms, body, author_user_id, author_name, created_at)`.
   Anyone who passes `can_access_song(song_id)` reads all comments on the song and adds their own (engineers too);
   no edits or deletes yet. Inserts may set only `song_id, version_id, at_ms, body, author_name` (column grants), so
   the author is always `auth.uid()` and `created_at` can't be backdated; a composite FK keeps the version on its
   song. `at_ms` null = a comment on the whole mix. Comments outlive their author's account (`author_user_id` is set
   null when the user is deleted, e.g. an anonymous-user cleanup). Everyone, engineers included, gives a display name on their
   first comment (saved in user metadata, pre-filled after), so an engineer's email is never shown to a client.
6. Audio for clients uses the same presigned R2 GET path (ADR 0003), issued after an RLS-checked read.
7. Live comments can use Supabase Realtime with RLS, since anonymous users are `authenticated`. Not in v1: the
   engineer refreshes to see new comments (first item on the Week 2 cut list).

## Alternatives considered
- **Token + per-capability `security definer` functions:** simplest in Week 2, but every new client
  feature becomes another function that re-checks the token, creating a parallel permission system
  next to RLS that drifts once clients have accounts.
- **Token validated in Next.js with the service-role key:** one bug exposes every workspace.
- **Client accounts from day one:** friction kills the "just click the link" experience.

## Consequences
- **Upgrade path (ADR 0034, built from #434):** an anonymous client can confirm an email with a typed code and become a
  client account with the same `auth.uid()`, keeping their grants and comments. It is offered, never required. Client roles extend `project_access.role`.
- Anonymous users accumulate in Auth and count as MAUs (fine at this scale). Add a captcha or rate
  limiting on anonymous sign-in before any public launch.
- Opening the link on a second device creates a second anonymous user, and the name is re-entered, unless the client
  has an account and signs in there (ADR 0034). What they did on that device as a guest then moves to the account.
- Revoking a link revokes access for everyone who redeemed it (`share_link_id` on the grant), and is
  **final** (a revoked link can't be updated at all, so `revoked_at` can't be cleared; since #230 the attempt changes no rows instead of raising an error). Signed audio URLs already issued (1 hour)
  and audio already downloaded keep working until they expire; the UI says so.
- Share URLs are built from the environment, never request headers: `NEXT_PUBLIC_SITE_URL` (production
  domain fallback on Vercel), except on Vercel preview builds, which use `VERCEL_URL` (that deployment's own
  URL, set by Vercel) so testers aren't sent to production. Selection: `src/lib/site-url-rules.ts`.
- Read policies call security-definer helpers per row; fine at this scale, revisit with set-based
  helpers if tables grow (Later issue).
- Anonymous sign-ins require Supabase's global signups **on**; invite-only is enforced in the database
  instead (ADR 0004, amended in #42). An anonymous user becomes permanent only as a client account (ADR 0034).
- **Per project since #20 (ADR 0017):** anyone holding a project's link hears every track in it, including later ones.
  An engineer who wants a client to hear only some tracks makes a separate project. Deleting a track leaves the link;
  deleting the project deletes it. Links sent before #20 kept their tokens: each moved to its song's single project.

## Changelog
| Date | Change | Why |
|---|---|---|
| 2026-11-19 | Drafted by AI as *Proposed*: share token + `security definer` functions per client capability. | Left for Ryan to decide. |
| 2026-11-19 | Reviewed and accepted as a **hybrid**: share link → anonymous session → `song_access` grant → plain RLS (`52e185f`). | Per-capability functions would become a second permission system once clients get more features or accounts. |
| 2026-11-20 | Spike result recorded: anonymous sign-ins don't work with global signups off; resolved by moving invite-only into the DB (ADR 0004). Design otherwise unchanged (#42). | The 15-minute check this ADR asked for found the conflict before any share-link code was written. |
| 2026-11-20 | Implemented (#43): **token stored in plain text** rather than hashed, readable only by studio members; one active link per song; only `revoked_at` updatable; grants count only while their link is active; studio members opening their own link get no client grant. | Ryan's call: engineers need to re-copy links, and these are streaming links, not bank details, so the hash-only/show-once UX wasn't worth it. A database leak would expose working links, which is accepted. |
| 2026-11-20 | Hardened after the PR #52 review: revoking is final (un-revoke refused); token format enforced (`^[A-Za-z0-9_-]{32,64}$`); grant check also matches link↔song; share URLs from `NEXT_PUBLIC_SITE_URL`; revoke text admits already-open audio lasts up to an hour; tests for grant privacy, cross-studio revoke, and versions cut off on revoke/expiry (#43). | Independent review found un-revoke possible (confirmed live) and several untested claims; no exploitable high/medium issue. |
| 2026-11-21 | Client page built (#44): a **click to listen** instead of signing in on page load; client view at `/listen/[songId]` (RLS-only, revoked → 404); anonymous users are not engineers (proxy and `getCurrentUser` send them to `/login`; no studio → 404, not 500). | Signing in on load would let link-preview bots create anonymous users and use up the rate limit. Engineer pages must never treat a share-link session as an engineer. |
| 2026-11-21 | Fixed after the bot review of PR #57: anonymous sign-in moved **from the server to the browser** (server-side calls all counted against one shared limit for Vercel's IP, and the action signed in before checking the token, so anyone could exhaust it); everyone clicks Listen (loading the page used to redeem for existing sessions, a write on GET). | The new review bot found it (#54); confirmed by reading the code. |
| 2026-11-21 | Share page copy depends on who is visiting (read-only): own link → "This is your share link" + preview + back to song (revoked → says so, no preview); other signed-in account → "Signed in as …, the mix will be added to this account"; anonymous/no session → "No account needed". A signed-in engineer's grant stays on their real account (no "listen as guest"). | Ryan: a real account shouldn't be told "no account needed". Grants on real accounts are simpler and work on every device. |
| 2026-11-21 | Comments built (#46): engineers can comment too; whole-mix comments (`at_ms` null); column-limited inserts; composite FK version↔song; display name for everyone (in user metadata, not a cookie); no Realtime yet. | Ryan's UX calls (a cleared timestamp makes a whole-mix comment); a name prompt for engineers keeps their email away from clients; Realtime was first on the cut list. |
| 2026-11-21 | Fixed after the bot review of PR #68: deleting a user keeps their comments (`on delete set null`, was cascade); the composer always shows the name it posts as, with Change name. | A cleanup job for anonymous users (anticipated in the E2E helpers) would have silently erased client feedback. |
| 2026-11-22 | Preview builds build share URLs from `VERCEL_URL` (the deployment's own URL) instead of `NEXT_PUBLIC_SITE_URL`; production and local unchanged; still nothing from request headers (#108). | A tester following a share link on a preview was sent to production. Ryan chose `VERCEL_URL` over a Host-header allowlist to keep this ADR's no-headers rule. Trade-off accepted: a link copied on a preview needs a Vercel login (Deployment Protection) and dies with that deployment, so client links are copied on production (as #108 already noted, clients can't open previews). |
| 2026-11-25 | Amended by ADR 0017: a link covers a project and grants the project (`project_access` replaces `song_access`), checked live through `songs.project_id`; existing links and grants repointed with tokens unchanged. The body is rewritten to the project model when #20 ships the migration. | Projects (#89, Ryan): ADR 0020 reviews a whole project, so one link per project, one kind of link. |
| 2026-11-26 | Body rewritten to the project model (#20): `share_links.project_id`, `project_access`, `has_project_grant`, `redeem_share_link` returns the project; client view `/review/[projectId]` (`/listen/[songId]` redirects); share panel on the project page. Migration: every link and grant moved with its token; where #199 had left several active links in one project, the oldest stays and the others are revoked, with their clients' grants moved onto it. This widens access: those clients now read every track of that album, including tracks they weren't sent; accepted by RG (production holds only his test data and is wiped before private beta). | ADR 0017 took effect with the #20 migration. Keeping the oldest link keeps the first one sent working; moving the grants means nobody who already opened a link loses the project. |
| 2026-12-01 | Each link has its own settings (#230): members may also update `client_message` and `clients_can_comment`, on an active link only. One update policy covers settings and revoking; a revoked link can't be updated, which keeps revoking final (an un-revoke now changes no rows rather than erroring). Clients read their link's settings through `review_link_settings`. | #230 (RG: each link gets its own note); ADR 0017 changelog. A second permissive update policy would have allowed un-revoking. |
| 2026-12-10 | **Closing date (#608, ADR 0028 points 1 to 7):** members may also update `expires_at` on a link that isn't revoked (column grant; same update policy), and a new or changed date must be in the future (`share_links_check_closing_date`, 22023). Once it passes the link closes for everyone, as the live checks already did; moving or clearing the date reopens the same link. Revoke stays final. | ADR 0028 (RG 2026-12-09); built in #608. |
| 2026-12-11 | **Password (#428, ADR 0028 points 8 to 13):** `redeem_share_link(link_token, link_password)` replaces the one-argument function (dropped) and returns `{project_id}` or `{refused}` instead of the id; a link with a password needs it, with 10 wrong guesses per 15 minutes per link. A grant is live only while its client typed the link's current password (`project_access.password_ok_at`), so every live check now goes through `private.grant_is_live`. Members set it only through `set_link_password`; `share_links.password_set_at` is nulled on insert. | ADR 0028 (RG 2026-12-09, Q3 B); built in #428. |
| 2026-12-29 | The upgrade path is decided: optional client accounts confirmed by a typed code; signing in on another device brings the client's access and that device's guest work together. | Spike #961, ADR 0034 (accepted by RG 2026-12-29). PR #975. |
