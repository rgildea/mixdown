# 0014. Notification email: an outbox in Postgres, sent over SMTP by the Next.js server

- Status: Accepted (version emails amendment, points 9 to 11, accepted 2026-12-02); files-ready email amendment,
  point 12, accepted 2026-12-07; "client says they've paid" amendment, point 13, accepted 2026-12-23; withdrawn
  approval amendment, point 14, accepted 2026-12-27; confirmed addresses, point 10, accepted 2026-12-29 (ADR 0034); one email for
  a review and its comments, point 15, accepted 2026-12-29
- Date: 2026-11-23
- Decided by: Ryan, 2026-11-23 (in the project chat; drafted by AI for #120)

## Context
Sprint 4 needs one notification: **email the studio when a client comments** (#116). Sprint 5 adds approval
emails to the studio (#171, ADR 0020; ADR 0015's receipts to a typed address were dropped with it), and settings with a daily digest
and unsubscribe links (#79). Constraints:

- **No service-role key in the app** (PROJECT.md; Ryan kept it out again in ADR 0015). The commenter is often an
  anonymous client whose session can't read the studio's emails, and must never be able to.
- **Nothing Vercel-only** (ADR 0002). Hosted email already goes through custom SMTP on Resend's free tier for auth
  mail (ADR 0009); locally Mailpit catches everything and E2E reads it through its API.
- A send must never slow or fail the comment (#116).
- Emails carry no audio link and nothing that opens the song without signing in (#116).
- The repo is public: no addresses in code or fixtures.

## Decision
**The database decides who gets what; the Next.js server only sends.**

1. **Outbox.** `private.email_outbox` (no grants to `anon` or `authenticated`): `id`, `kind` (`client_commented`
   and, since #171, `review_submitted` and `project_approved`: point 8), `project_id` and `submission_id` (FKs, `on
   delete cascade`, set on review rows only, by check), `recipient_user_id` *or* `recipient_email` (one of the two, by check; the email form was
   for ADR 0015's approver receipts and is unused since ADR 0020), `song_id` (FK, `on delete cascade`; comment rows only), `comment_id` (FK, `on delete cascade`: a deleted
   comment takes its pending mail with it; this relies on hard delete, ADR 0013), `created_at`, `sent_at`, `attempts`, `next_attempt_at`,
   `claimed_until` and `claim_id` (a lease, point 3), `last_error`. No comment text. Emails are also logged in
   `private.email_sends` (no grants to `anon` or `authenticated`): **one entry per email**, not per comment
   (`id`, recipient, song, project, kind, `claim_id`, `sent_at`, and for a files email `delivery_id` and `paid`, point 12;
   no foreign key to comments, songs, projects or deliveries, so deleting a song (ADR 0016) or a project
   neither fails on these entries nor removes them, nor resets the caps). Claim writes it when it hands out an email (point 3)
   and deletes entries older than 30 days on each run, so retention needs no schedule of its own. The caps below
   count from this log, so deleting comments or rows can't reset them.
2. **Trigger: one row per comment and recipient.** An `after insert` trigger on `comments` (definer,
   `search_path = ''`) runs when `author_is_studio` is false and adds one `client_commented` row per member of the
   song's workspace. It's in the comment's own transaction, so a comment never exists without its notification, and
   the commenter never sees who was notified. Rows are never merged at insert, so no comment can fall between two
   emails; grouping happens when sending (point 3).
3. **Worker functions, gated by a key.** `email_claim_batch(p_key text, p_limit int)` and
   `email_mark_sent(p_key, claim_id, id)` / `email_mark_failed(p_key, claim_id, id, send_id, error)` are definer functions callable by
   `authenticated` and `anon`, but they do nothing unless `p_key` matches the `email_worker_key` secret in Supabase
   Vault. After checking the key (so wrong-key calls never queue behind it), claim takes `pg_advisory_xact_lock` on one constant, so claims run one after another and each sees
   the leases and log entries the previous one committed (a claim is a few short queries, so one global lock costs
   little). It then filters out held rows (below) and rows with an active lease, then locks up to `p_limit` of the
   rest (`for update skip locked`, `attempts + 1` only on rows it returns, so held rows never use up attempts or fill
   a batch), sets `claimed_until = now() + 5 minutes` and a fresh `claim_id` on them, writes one `email_sends` entry per email, and returns
   them **grouped by recipient and song**, one email per group, with addresses (`auth.users.email`) and content read at send time: each
   comment's current text (an edited comment shows its new text; a deleted one has no row any more). Mark sent and
   mark failed take the ids claim returned, so a comment inserted while an email is being sent keeps its own unsent
   row for the next email. Because the row locks end when the claim call returns (each RPC is its own transaction),
   the lease and the log entry written at claim are what stop a second claim running at the same time (an
   overlapping drain run, or a manual drain call) from re-sending in-flight rows or getting past the caps. Mark failed clears the
   lease and sets `next_attempt_at = now() + 2^attempts minutes` (2, 4, 8, 16 minutes, so 5 attempts span about
   half an hour and ride out a short SMTP outage); claim skips rows before their `next_attempt_at`. Both marks act only on rows whose `claim_id` still matches, so a worker whose lease
   ran out can't mark or free rows a later claim now holds. The sender sets nodemailer's connection, greeting and
   socket timeouts to 60 seconds, and starts no send later than 4 minutes after its claim: rows it hasn't reached are
   left for their lease to expire and the next claim to take. The drain route's `maxDuration` is 240 seconds, so a
   worker never outlives its lease. Claim returns each group with its `email_sends` entry's `id`, and mark failed takes it as `send_id` and deletes
   only that entry (if its `claim_id` matches; deleting an already-deleted entry is a no-op, since mark failed runs once
   per row of the group), so an email that never went out doesn't use up the caps and the other emails of the same
   claim keep theirs; the
   backoff and the 5-attempt limit stop a failing address from being retried quickly. A lease that
   expires (the server died mid-send) frees its rows for the next claim. Claim also drops (marks sent without sending) rows whose recipient is **no longer a
   member** of the song's workspace. It **holds back** a recipient and song until the oldest row claim could send now
   (unsent, under the attempt limit, no active lease, past its `next_attempt_at`) is 10 minutes old: this is the
   **batching window**. Rows that gave up or are waiting out a backoff don't open it early. A client's first comment opens it, and everything they post
   before it closes goes out as one email, so one review session is one email, not five (Ryan, 2026-11-23). The next
   comment after a send opens a new window. Claim still also holds back a recipient and song **mailed in the last 10
   minutes** (counted from `email_sends`), so a group split by `p_limit`, a retried row or a row freed by an expired
   lease can't produce emails less than 10 minutes apart. It also holds back a
   recipient (user or typed email, so approver receipts are capped too) already sent 20 notification emails in the
   last 24 hours (a rolling window, so no time zone question),
   counted from `email_sends`; held rows go out in the next allowed email. **Total cap:** claim also holds back
   every row once `email_sends` has 50 entries in the last 24 hours (rolling), whoever they went to, so
   notifications can never use more than half of the free tier's 100 a day, however many members or approver
   addresses there are, and magic-link mail always has room while the account is shared (point 4). **Both caps are
   budgets, not a single check before the batch:** inside the advisory lock, claim ranks the sendable groups (oldest
   first) and returns at most `50 − (entries in the last 24 hours)` emails in total and at most
   `20 − (that recipient's entries)` per recipient, stopping when either budget runs out, so one call can never send
   past a cap whatever `p_limit` is. Concurrent claims can't either, because the lock makes each see the last one's
   entries. The window length is one constant in
   claim; per-user choices (5 or 10 minutes, instant, daily) come with notification preferences (#186, #79). So a client
   scripting comments through the API triggers at most 6 emails an hour per song per member, 20 a day per member, and
   50 a day in total.
   The key is a server-only env var `EMAIL_WORKER_KEY`, read only in `src/lib/email.ts` (`import "server-only"`), like
   the R2 credentials. Each environment stores its own key in Vault once, by hand (documented next to the
   email-template paste step).
4. **Sender.** `src/lib/email.ts` sends over **SMTP** with nodemailer: on hosted, **the existing Resend account
   that already sends auth mail** (ADR 0009) for now, with its own API key as the SMTP password so it can be revoked
   without touching sign-in mail; Mailpit's SMTP port locally (exposed in `supabase/config.toml`). The total cap
   (point 3) keeps notifications to 50 of the free tier's 100 a day. **Before the public beta (#146)**, notifications move to a second
   Resend account or the account moves to Resend's paid tier, so notifications can never use up the quota that
   magic-link sign-in mail needs. Templates are plain TypeScript functions returning text and simple
   HTML; every client-written value (comment text, author name, song title) is HTML-escaped, and links are built
   only from ids, never from user text.
5. **When it runs.** The window means nothing can be sent while the comment is being posted, so sending is
   **scheduled, not triggered by the post**: on production, **pg_cron runs every minute and calls
   `POST /api/email/drain` with pg_net**, passing the key from Vault (the drain URL is stored in Vault next to it) with an explicit 10-second
   `timeout_milliseconds`. The route first compares the request's key header with `EMAIL_WORKER_KEY` in constant time; a missing or wrong
   key gets 401 with no `after()` and no RPC, so unauthenticated calls never start a drain or queue on the lock. With
   the right key it answers 202 at once and drains in `after()` (`maxDuration` 240 s), so nothing
   depends on pg_net staying connected. pg_net's request and response tables hold the key header briefly. The `net` schema
   isn't exposed through the API, but Supabase's pg_net setup grants `anon` and `authenticated` usage on it and
   execute on `net.http_post` (for Database Webhooks, which we don't use). Those grants are made by `supabase_admin`, and migrations run as `postgres`, which can't revoke another role's grants ("grantor must be current user", found building #116). So nothing revokes them, and that is accepted (Ryan, 2026-11-24): the hand revoke on production did nothing, because the SQL Editor also runs as `postgres`. What keeps anyone from making the database send requests is that `net` isn't an API schema (anon and authenticated can't run SQL, only call exposed functions), and the only function of ours that calls pg_net, `private.email_drain_tick`, isn't executable by them. pgTAP asserts both: `email_drain_tick` has no execute for `anon` or `authenticated`; no function in any schema that either role can execute reaches pg_net, directly or by calling another function that does (trigger functions excepted: they can't be called directly); no trigger on any table runs a function that reaches pg_net (a trigger fires for whoever writes the row, also through a cascade such as comments → `private.email_outbox`, or an anonymous signup on `auth.users`); and `net` isn't in the authenticator role's `pgrst.db_schemas` where that setting exists (skipped otherwise). Locally the exposed schemas come from `supabase/config.toml` (a unit test checks `net` isn't there); on hosted they're a dashboard setting, so the production setup step checks them too. Whether the drain job's owner can
   still call `net.http_post` isn't left to a pgTAP privilege check (a superuser owner, PUBLIC or role membership
   could make it pass vacuously): the production setup step checks the outcome instead, that
   `cron.job_run_details` shows the drain job `succeeded` (the request was queued) and `net._http_response` has a
   `status_code = 202` row from after the Vault URL was stored (pg_net keeps responses only a few hours, so check soon), within a few minutes of
   storing the Vault URL and after any change to the extension. Table checks are added only if
   the local stack shows table grants. The
   grants stay (accepted), so the hosted setup step (next to the Vault paste) says to re-check that `net` isn't an
   exposed schema (dashboard and the role-setting query) and repeat the drain outcome check on production after any
   change to the extension or the API settings. A
   client's comment reaches the inbox 10 to 11 minutes after their first comment of the session. The same run
   retries failures and sends rows held by the daily cap once it allows. The comment Route Handler doesn't send at
   all, so posting is exactly as fast as today and can't fail on email. Rows give up after 5 attempts. Previews sit
   behind Vercel Deployment Protection, so the schedule targets production only. #79's daily digest uses the same
   route. The job is created by a migration and runs everywhere, but its command reads `email_drain_url` from Vault
   and does nothing when it's absent; only production stores it (by hand, with the key), so local stacks and any
   other project never call out. Hosted dev (Preview) therefore sends no notification email; that's expected. E2E backdates the rows and calls the drain route itself.
6. **Content.** Song title, then for each new comment its version, timecode, first 500 characters and author's display name, and a
   link to the song page, which needs the engineer's sign-in. No audio or share links, no recipient list.
7. **Unsubscribe (#79, shape only):** an HMAC-signed token per user and kind in each email, checked by a Route
   Handler that changes only that user's setting. No sign-in needed; a token can't touch anyone else.

### Activity diagram
One client comment, from the post to the engineer's inbox. Each lane is where the step runs.

```mermaid
flowchart TD
  subgraph App["Next.js: comment Route Handler"]
    A1([Client posts a comment]) --> A2["Insert into comments with the client's session"]
    A3(["Response returned; nothing is sent"])
  end

  subgraph DB1["Postgres: same transaction as the comment"]
    A2 --> T1{"author_is_studio?"}
    T1 -- "yes: no outbox rows" --> T3
    T1 -- no --> T2["After-insert trigger adds one email_outbox row per workspace member"]
    T2 --> T3["Commit: comment and outbox rows together"]
  end
  T3 --> A3

  subgraph Cron["Postgres: pg_cron, every minute"]
    C1([Tick]) --> C2{"email_drain_url in Vault?"}
    C2 -- "no (local, hosted dev)" --> C0([Do nothing])
    C2 -- "yes (production)" --> C3["pg_net POSTs /api/email/drain with the key, 10 s timeout"]
  end

  subgraph Drain["Next.js: drain Route Handler"]
    C3 --> D1{"Key matches EMAIL_WORKER_KEY?"}
    D1 -- no --> D0(["401, no RPC"])
    D1 -- yes --> D2["202 at once; the rest runs in after(), maxDuration 240 s"]
    D2 --> D3["RPC email_claim_batch(key, limit)"]
  end

  subgraph Claim["Postgres: email_claim_batch (definer)"]
    D3 --> K1{"Key matches the Vault secret?"}
    K1 -- no --> K0([Return nothing])
    K1 -- yes --> K2["pg_advisory_xact_lock: claims run one at a time"]
    K2 --> K3["Drop rows whose recipient left the workspace"]
    K3 --> K4["Hold back a recipient and song if the oldest sendable row is under 10 min old (window), they were mailed under 10 min ago (gap), the recipient had 20 emails in 24 h (cap), or 50 emails went out in 24 h in total (total cap)"]
    K4 --> K5["Rank groups oldest first; take groups only while the total budget (50 minus last 24 h) and that recipient's budget (20 minus theirs) last; lock up to p_limit of their rows: skip locked, past next_attempt_at, no active lease"]
    K5 --> K6["Set a 5-min lease and claim_id, attempts + 1; write one email_sends entry per recipient and song"]
    K6 --> K7["Return groups: address and each comment's current text"]
  end

  subgraph Send["Next.js: sender in src/lib/email.ts"]
    K7 --> S1{"More groups, and under 4 min since the claim?"}
    S1 -- no --> S9(["Stop; unsent groups wait for their lease to expire"])
    S1 -- yes --> S2["Render the template (HTML-escaped), send over SMTP: Resend on production, Mailpit locally"]
    S2 --> S3{"Sent?"}
    S3 -- yes --> M1["email_mark_sent(key, claim_id, ids)"]
    S3 -- no --> M2["email_mark_failed(key, claim_id, ids, send_id, error)"]
    M1 --> S1
    M2 --> S1
  end

  subgraph Mark["Postgres: mark functions, only if claim_id still matches"]
    M1 -.-> P1["Set sent_at on the rows"]
    M2 -.-> P2["Clear the lease, next_attempt_at = now + 2^attempts min, delete that group's email_sends entry; give up after 5 attempts"]
  end
```

### Tests
- pgTAP: `authenticated`, `anon` and an active grantee can't read or write `email_outbox` or `email_sends`; the worker functions
  return nothing with a wrong or missing key; a client comment adds one row per studio member and a studio comment
  adds none; claim groups a recipient's rows for one song into one email; a comment inserted after a claim stays
  unsent after mark sent; claim holds back a recipient and song until the oldest sendable row (as defined in point 3) is 10 minutes old (backdated
  `created_at`), then returns every row in the window as one email; it holds back a recipient at the daily cap, also after the sent comment is deleted; a second claim straight after the first returns none of its
  rows and holds back the same recipient and song while the first is unmarked; a grouped email of many comments
  counts once toward the daily cap; with 50 `email_sends` entries in the last 24 hours (to different recipients) claim
  returns nothing, and with 49 entries and three past-window emails waiting for different recipients it returns
  exactly one; a recipient with 19 entries and past-window emails waiting on two songs gets exactly one (both checked
  to fail with the budget limit removed); an expired lease frees its rows; a mark with a stale `claim_id` changes nothing; held rows keep their attempts and don't fill `p_limit`; a
  deleted comment leaves no row; a removed member's rows are dropped. Each fails when loosened.
- Concurrency, in pgTAP: a claim with the right key holds the advisory lock (`pg_locks`), and a wrong-key claim
  doesn't take it. Ordering, with dblink in a pgTAP file that commits its own fixtures and cleans up: session A claims
  with `p_limit = 1` over two past-window rows for the same recipient and song, inside an open transaction, so only
  one row is row-locked; session B's claim, sent asynchronously (`dblink_send_query`), is shown waiting on the
  advisory lock (`pg_locks` with `granted = false`); after A commits, B returns neither row, because only A's
  `email_sends` entry (the 10-minute gap) can hold back the row A didn't lock. Checked to fail with the lock moved
  after the `email_sends` reads, and without it.
- pgTAP: a row that just failed isn't claimable before its `next_attempt_at` and is after; a failed send leaves no
  `email_sends` entry; claim holds back a recipient and song mailed under 10 minutes ago even when the window of
  newer rows has closed; in a claim with several groups, one failed group deletes only its own entry and the
  others' gap and cap still apply; a row that gave up, a row waiting on its `next_attempt_at` and a leased row, each with a new comment, don't
  open the window early.
- E2E: a drain call with a missing or wrong key returns 401 and backdated rows stay unsent (Mailpit gets nothing);
  the same call with the right key sends them.
- Unit: the sender starts no send past its 4-minute deadline.
- Unit: a comment containing HTML renders escaped.
- E2E against Mailpit: a client posts three comments, the test backdates them past the window and calls the drain
  route, and the engineer's inbox has one email with all three, the right song and timecodes; it contains no `/s/` or
  R2 URL. Nothing arrives before the window closes.
- Unit: template rendering and the 500-character cut in `apps/web/unit/`.

### Review emails (#171, ADR 0020)
8. **One email per review.** A deferred constraint trigger on `review_submissions` runs at commit, after
   `submit_review` / `record_review_for_client` have written every action, and adds one `review_submitted` row per
   member of the project's studio, **except the member who recorded it** (#178). If that review **has an approval**
   and left every track with a mix approved on its current version (as `projectStatus`: tracks with no mix don't
   count), it adds one **`project_approved`** row per member instead (the recorder included), carrying that review's
   note and any change requests it also made ("approved wins"): one email, not two. "Every track approved" is sent
   **once per transition**: `private.project_approval_mail` holds the current versions it was last sent for (an
   atomic upsert); a new mix changes them, and a withdrawal that leaves a track unapproved deletes the entry, so it
   goes again only after a change. The trigger takes a per-project advisory lock before reading approval, so of two
   reviews committing at once the second sees the first's approvals: two reviews that approve the last tracks
   between them send it once, not zero or two times. Approval reached without a review (a member deletes the last
   unapproved track) sends nothing until a later review with an approval. Claim groups review rows by submission (one row, one email) with
   **no batching window and no 10-minute gap**, since a review is already one batch; the per-member and total caps
   still apply, and a member who left the studio is dropped. The email links to the project page (sign-in needed).

### Version emails (#286, #262)
9. **A new version emails the studio (#286).** An `after insert` trigger on `mix_versions` (definer,
   `search_path = ''`) adds one **`version_uploaded`** row per member of the project's studio, **except the member who
   uploaded it** (`created_by`, the same rule as a recorded review in point 8). It adds none when the project is
   archived (#136). The row names the project and the version (`version_id`, FK `on delete cascade`, so a version
   deleted before the email goes takes its line with it). The trigger runs when `finishUpload` inserts the row, that
   is when the file has reached storage, so a cancelled or failed upload never emails anyone. A track's first version
   counts: the email says "new track" instead of "v1". Making an older version current (#90), renaming a version (#131),
   reordering and deleting send nothing.
   **Grouping: one email per recipient and project.** Uploading an album is several versions over several minutes, so
   claim holds a recipient and project **until no new version has arrived for 10 minutes** (the newest sendable row is
   10 minutes old), **or an hour after the first one**, whichever comes first, then sends one email listing every
   track. This differs from comments (point 3), whose window opens at the first comment: a long album upload would
   otherwise be cut into two emails. The 10-minute gap since the last email to that recipient and project still
   applies. Claim drops rows whose project was archived meanwhile, whose recipient left the studio, or that are about
   a version a newer upload of the same track replaced (the email names the newest; making an older version current
   cancels nothing). A version email goes whole: if the rows left in a claim can't hold it, it waits for the next
   claim. Caps unchanged: 20 a day per recipient, 50 a day in total.
   **Content:** the project title, and for each track its title, the version's number and name, who uploaded it (display
   name), but not the time (the reader's time zone isn't known, and the mail app shows when it arrived); a link to the project page with that track selected (`/projects/{id}?song=`), which needs the
   engineer's sign-in. No audio or share links, as point 6.
10. **A new version emails a client who asked for it (#262).** Clients are anonymous (ADR 0005), so Mixdown only
    has an address a client chooses to give.
    - **Asked on the review link, optional.** "Email me when there's a new version" with one address field. Nothing
      else on the link depends on it, and it can be changed or turned off on the link at any time. Since point 12 the
      same address also gets the files-ready email.
    - **Stored on the client's grant.** `project_access` gets `notify_email` (nullable, trimmed, at most 254
      characters, a basic `x@y.z` check), `notify_since` and `notify_token` (a random uuid for the unsubscribe link).
      No direct writes (`project_access` keeps its select-only grant); three definer functions do it:
      `set_version_email(project_id, email)` (`authenticated`, which anonymous clients are) sets or clears the caller's
      own address with a fresh token; setting needs a live grant (`private.has_project_grant`), clearing never does;
      `remove_version_email(project_id, user_id)` (`authenticated`) clears a client's address for a member of that
      project's studio (`private.is_project_member`) and does nothing for anyone else;
      `unsubscribe_version_email(token)` (`anon` and `authenticated`, no session needed) clears the address whose
      token matches exactly, and a wrong token changes nothing.
      **One address is one subscription per project.** Each device that opens the link is its own anonymous user with
      its own grant, so one person can hold the same address on several grants. Unsubscribing (which proves the
      mailbox), the studio's Remove and turning it off on the review link clear it on every grant of the project with
      that address (case-insensitive). Someone typing the same address on a private link is almost certainly the same
      person; the worst case is a bandmate turning off a bandmate's emails, which they can set again (Ryan, #389). The cap counts different addresses. Claim sends one email per address and project: another grant's
      rows with the same address wait (the gap) while that email is in flight, and once it was sent, its rows for the
      versions that email listed are dropped; the rest still go. A failed send drops nothing.
      Accepted: at the cap, setting an address succeeds only if it's already one of the 5, so a link holder could test
      whether a guessed address is subscribed; and a client opening the link on a second device at the cap sees the
      limit message, not the field, though their own address would be accepted. Both need a full project and a
      link holder; revisit with #186. Also accepted (#389): anyone holding the link who knows or guesses a subscribed
      address can stop its emails by setting it and then turning it off, and its owner isn't told; they can set it
      again once they notice. Revisit with #186 too. And Change on the review link acts on that device only (the old
      address keeps its other devices until they change it, turn it off or unsubscribe).
      Two read-only definer functions serve the pages: `version_email_status(project_id)` gives the caller their own
      address and whether the project is at its cap (no row without a live grant), and
      `version_email_by_token(token)` gives the unsubscribe page the project title and address (no row for an unknown
      or used token).
      **At most 5 addresses per project** (on live grants), enforced in `set_version_email` after a per-project
      `pg_advisory_xact_lock` (as point 8), so two opt-ins at once can't both pass the count, and one link holder
      can't attach dozens of addresses with fresh anonymous sessions. The 6th is refused with SQLSTATE `MX429`, which
      the route turns into "This project has reached its limit for email updates." Members can read the addresses on their projects' grants
      (the existing `project_access` read policy), because the studio should know who gets its emails; the share card
      shows them, each with a Remove. A client never sees another client's address.
    - **Removed** when the client turns it off, clicks the unsubscribe link, the studio removes it, or the link is
      revoked (a trigger on `share_links` clears the addresses on that link's grants in the same transaction, so a
      revoked link never emails anyone). When `redeem_share_link` moves a grant to a different link, it clears the
      address too, so a new link starts again (as #230's settings). A link that **expires** keeps its addresses
      unsent (claim drops rows whose grant has no live link) until the studio revokes it or makes a new link, or the
      client unsubscribes; the privacy text says so. Deleting the project removes the grants and so the addresses.
    - **New addresses must be confirmed, from #865 on** (ADR 0034, points 19 to 21). The client types back a code sent to
      the address, which also gives them a client account. Someone with an account has already confirmed theirs and only
      ticks the box, which is off by default. Addresses given before #865 ships keep working until they are turned off.
    - **Until #865 ships, no confirmation email** (Ryan, 2026-12-02). Anyone holding the link could type someone else's
      address, but the link is already a secret the studio hands out, the only emails are new versions and
      files-ready emails (point 12) from that studio, each one carries a one-click unsubscribe, and the caps bound the
      volume. Accepted with point 12 (Ryan, 2026-12-07): a files email also names the files and their sizes and whether
      payment is outstanding, so whoever types an address on the link can have that sent to it.
    - **The same trigger** as point 9 adds one `version_uploaded` row per opted-in grant on a live link
      (`recipient_access` = the grant, by `project_id` and `user_id`, FK `on delete cascade`; exactly one of
      `recipient_user_id` and the grant is set, by check). Grouping, window, gap and drops are the same as point 9,
      plus: claim drops rows whose grant lost its address or its live link. The address is read **at send time**, so an
      unsubscribe or a change before the email goes takes effect. Per-recipient caps count by address. The send log
      (`email_sends`, kept 30 days for the caps) stores a client's address only as a SHA-256 of its lower-case form.
      **Client emails get a sub-budget:** at most 20 of the total cap of 50 a day go to client addresses, so client
      version emails can never starve the studio's own comment and review emails (the core loop).
    - **Content:** the project title (and studio name, #80), the tracks with a new version (title, number and name; no
      uploader name and no time, as point 9), and a link to the **review link** (`/s/{token}` of the live link), since that is the only way a
      client gets in. The client already holds it, so the email gives nothing new; forwarding the email is like
      forwarding the link today. No audio links.
    - **Unsubscribe.** Each client email has an unsubscribe link (`/unsubscribe/{notify_token}`): a **page** whose GET
      only shows an Unsubscribe button, and the button's Server Action clears the address. The `List-Unsubscribe`
      header points at a separate **Route Handler**, `/api/unsubscribe/{notify_token}`, that clears it on a mail app's
      RFC 8058 one-click POST and refuses GET (a page and a route can't share one URL). Nothing clears on a GET, so link scanners that open every link in an email (Outlook Safe Links, Mimecast) can't
      unsubscribe anyone. Both are outside the signed-in area (`src/proxy.ts`). Plus `List-Unsubscribe` and `List-Unsubscribe-Post` headers so mail apps
      show their own one-click button. A random stored token replaces point 7's HMAC shape for this kind: nothing new to
      sign or rotate, and the token dies with the address. Members' emails get unsubscribe with #79.
    - **Terms and privacy (#222)** say what is stored, why, and how it is removed, in the same PR as #262's build.
11. **Who is emailed about what.** One table, kept current with every new kind (Ryan, #186):

    | Action | Studio members | Clients who gave an address |
    |---|---|---|
    | A client comments (#116) | Every member, unless that client's review email covers it (#931, point 15) | No |
    | A client submits a review, or a member records one (#171, #178) | Every member except the recorder | No |
    | A review approves the last track (#171) | Every member | No |
    | An approval is withdrawn (#349) | Every member except one who withdrew it for the client, 10 minutes after | No |
    | A member uploads a version (#286, #262) | Every member except the uploader | Yes, on a live link |
    | A member releases files, or releases again (#456) | No | Yes, on a live link, 10 minutes after |
    | A member marks a delivery paid (#94, #456) | No | Yes, unless the release email had not gone yet |
    | A client says they've paid (#728) | Every member | No |
    | A member withdraws a delivery | No | No |
    | A member comments or replies (#266, later) | No | To be decided in #266 |

    **Switches.** Until notification preferences (#186, #79), the only switch is the client's own (turn it off on the
    link, or unsubscribe). Per-member switches by type and by project, and a studio switch per link ("don't email
    new versions to this link", #230's left-out option), come with #186, which decides where each switch lives.

    **Tests (version emails).** pgTAP: an upload adds one row per other member and per opted-in grant on a live link,
    none for the uploader, non-members, a client without an address or on a revoked link, or an archived project;
    claim holds a project while versions keep arriving, sends one email after 10 quiet minutes and at most an hour
    after the first, drops a superseded version and a grant that lost its address; with 20 client emails in the last
    24 hours, waiting client rows don't go but a member's comment email does. Addresses: a client can set and clear
    only their own, and can't set one without a live grant; a 6th address on a project is refused; a member of
    another studio can't remove an address; a token clears only its own grant and a wrong token changes nothing;
    revoking a link clears its addresses, and redeeming a new link clears the moved grant's. Each fails when its
    check is loosened. E2E against Mailpit: uploading two tracks emails the other member once, naming both; a client
    who opted in gets one email with the review link; a plain GET of its unsubscribe link leaves the address, and
    the button stops the next email; a GET to `/api/unsubscribe/{token}` is refused and leaves the address, a
    form-encoded `List-Unsubscribe=One-Click` POST with no cookies clears it, and the email's `List-Unsubscribe` header
    points at that `/api/` URL.

### Files-ready email (#456, ADR 0025)
**What it buys, what it costs.** A release (#103) is the moment the client has been waiting for, and today nothing
tells them: the studio sends the link again by hand (flow review #541, finding 13). This email tells every client who
already gave an address (point 10). It costs nothing new: the same outbox, Resend account and caps, inside the client
sub-budget (20 of the 50 a day); one outbox kind, two triggers and a template. **Recurring cost: $0.** It weakens no
guarantee: no new anonymous path, no new personal data, no download link in an email.

12. **A release emails the clients who asked for it (#456).**
    - **One opt-in for both.** The address a client gives on the review link (point 10) now covers new versions
      **and** delivered files: one field, one Turn off, one unsubscribe, the same 5-address cap. No second checkbox:
      both are the same studio's emails about the same project, and a client who wants to hear about new versions
      wants to hear their files are ready. The wording changes (mockup with #456), e.g. "Email me about new versions
      and when the files are ready", and the unsubscribe page says "Stop emails about {project}". Addresses given
      before this amendment get both without being asked again: production holds only test data (Ryan, 2026-11-26).
    - **Who.** One **`files_released`** row per opted-in grant on a live link (`recipient_access`, as point 10), with
      the delivery (`delivery_id`, FK `on delete cascade`). Added by an `after insert` trigger on `deliveries` (definer,
      `search_path = ''`), in `release_delivery`'s transaction, so a release never exists without its rows. Studio
      members get none: the member who released did it, and the others see it on the Delivery page (#584); a member
      email can come with #186's switches if one is wanted.
    - **A 10-minute hold, so a mistake costs no email.** Claim holds a `files_released` row until it is 10 minutes
      old (the same constant as the other windows), then sends it. It drops rows whose delivery is no longer active
      (withdrawn or replaced), so a withdraw inside the hold sends nothing and a quick re-release sends only the
      newest release's email, held 10 minutes from its own release. Address and delivery state are read at send time.
      Like a version row, a files row is dropped once its project is archived (#593).
    - **A re-release** (a fixed master, a swapped extra file) sends its own email once its hold ends. The subject says
      "Updated files" when an earlier files email for the project went to that address (checked against the address
      hash logged at send, as point 10's dedupe), so a client whose first email was dropped inside the hold isn't told
      about an update they never saw.
    - **An address added after a release** gets no email for it (the files are already on the page it is typed on),
      but **is emailed when the next release happens**, worded as a first release ("Your files … are ready"), since
      no earlier files email went to it. This holds after a withdraw too: whoever is opted in when the files go out
      again is emailed (Ryan, 2026-12-07).
    - **A withdraw sends nothing** (Ryan, 2026-12-07), and drops any row still held. The review link shows the files are gone (#583). A
      withdraw is usually followed by a corrected release, which emails; "your files were withdrawn" is a
      conversation the studio should have itself.
    - **Require payment.** An unpaid delivery still emails, saying the files are "ready once paid" (#583's locked
      copy), so the client knows payment is the next step. **Marking it paid (#94) emails again**, "ready to
      download": `mark_delivery_paid` adds a `files_released` row for the same delivery when it marks (not when it
      unmarks), with the same hold. Claim sends **one email per address and project** describing the active
      delivery as it is at send time, so a release marked paid inside its hold sends one "ready to download" email,
      not two. It drops a paid row whose delivery is unpaid again at send time (unmarked) or no longer active. More
      generally, **it drops any `files_released` row when an email already sent to that address** (by address hash,
      as point 10) **covered the same delivery in the same state** (ready once paid, or ready to download): so mark,
      unmark, mark sends once, and one person's address on two devices (two grants) gets one email per release
      even when their rows land in different claims. A re-release that starts paid (#94) says "ready to download".
      **Where the state lives:** when claim hands out a files email, it writes the delivery (`delivery_id`) and the
      state it describes (`paid`, true for "ready to download") on that email's `email_sends` entry, next to the
      address hash; the dedupe and the "Updated files" check read those entries. They last as long as the send log
      (30 days, point 1). Accepted (Ryan, 2026-12-07): after 30 days a repeat "ready to download" or a re-release
      worded as a first release can happen, which is harmless a month on.
    - **A delivery render is not a new version to the client.** A version marked as a delivery render
      (`delivers_for_version_id`, ADR 0025) isn't for review, so claim drops a client's `version_uploaded` row for it,
      read at send time (the mark can come minutes after the upload until #585 asks first). Members still get
      theirs. The client hears about the render in the files email when it is released. And a render **doesn't count
      as a newer upload** when claim drops a version email that a newer version replaced (point 9): the replacement
      check ignores versions with `delivers_for_version_id` set, so a v3 for review followed by a v4 render still
      emails about v3.
    - **Caps.** Unchanged: the client sub-budget (20 of 50 a day), 20 a day per address, and the 10-minute gap per
      address and project, which version and files emails share (no two emails about one project to one address
      less than 10 minutes apart). Groups go oldest first, as today.
    - **Content.** From the studio (#80, or "your engineer"). Subject "Your files for {project} are ready", "…are ready
      once paid" or "Updated files for {project} are ready". Body: how many files and their total size, each track's
      title and file name, then the extra files (#358) by name; no checksums. One button, **Open your files**, to the
      live review link (`/s/{token}`), whose landing takes a client with a grant to the files (#583). No download
      links: signed URLs expire and every download is checked and logged (ADR 0025, #360). Unpaid: "The files unlock
      once {studio} marks your payment as received"; no amounts and no payment details (Mixdown takes no money, ADR
      0025). Unsubscribe link and headers as point 10. HTML and plain text, every studio-written value escaped.
    - **The studio sees who gets it.** The Released panel (#584) shows how many addresses will be emailed (masked)
      and that it goes about 10 minutes after release, or "nobody asked for emails, so tell {client} yourself".

    **Tests (files email).** pgTAP: a release adds one row per opted-in grant on a live link and none for members,
    a client without an address or on a revoked or expired link; claim holds a row under 10 minutes old and sends it
    after; a withdraw or a re-release inside the hold drops the earlier delivery's row; a re-release after a sent
    email says updated, and one whose earlier email was dropped doesn't; an address opted in after a release gets
    nothing for it and a first-release email at the next release, also after a withdraw; two grants with the same
    address get one email per release, also when claimed separately; a release marked paid inside its hold, then
    unmarked and marked again, sends no second email (the sent entry's `delivery_id` and `paid` stop it); marking
    paid adds a row and unmarking
    doesn't; a release marked paid inside its hold sends one email; mark, unmark, mark sends one "ready to download";
    a paid row is dropped if the delivery is unpaid at send time; a version email and a files email to one address
    and project are 10 minutes apart; a client's `version_uploaded` row for a delivery render is dropped and a
    member's isn't; a pending client row for v3 survives an upload of v4 as a render; with 20 client emails in the last 24 hours, a files row waits. Each fails when its check is
    loosened. E2E against Mailpit: releasing to a client who opted in sends one email after the backdated hold, with
    the review link and the file names and no R2 URL; Require payment then mark paid sends "ready once paid", then
    "ready to download"; a withdraw inside the hold sends nothing. Unit: the three subjects and the unpaid line.

### "Client says they've paid" email (#728, ADR 0025)
13. **One email when a client says they've paid.** `claim_delivery_paid` adds one **`payment_claimed`** row per member
    of the project's studio, in the claim's own transaction, naming the delivery. A second press changes nothing, so it
    sends nothing, and a re-release that keeps the claim sends nothing either.
    - **No hold.** Like a review (point 8), one row is one email, sent on the next drain, about a minute later. There is
      nothing to batch, and the client can't take it back.
    - **Dropped at send time** when it no longer needs an answer: the project's active delivery has no unpaid claim any
      more (marked paid, cleared with Payment hasn't arrived, withdrawn or released free), or the member left the studio. An archived project still emails,
      as a client's comment does: the money is still owed.
    - **Content.** Subject: "{name} says they've paid for {project}", or "Your client says…" without a name. The body says
      the files are still locked, and to check that the money arrived and then mark the delivery paid. One button, to the
      Delivery page, which needs the engineer's sign-in; the email itself can't mark anything paid. No amount and no
      share link. The name and title are escaped (point 4).
    - **Caps and cost.** The same caps (20 a day per member, 50 in total). One claim per delivery, so a client can't
      flood the studio. Recurring cost: $0.
    - **Tests.** pgTAP: a claim adds one row per member; a second press and a re-release add none; a row is dropped once
      the delivery is paid or withdrawn. E2E against Mailpit: the client presses I've paid, the engineer gets one email,
      and its link opens the Delivery page.

### Withdrawn approval email (#349, ADR 0020)
**What it buys, what it costs.** Today a withdrawn approval changes the project page and tells nobody, so an engineer
who got "All tracks approved" may deliver or invoice on an approval that no longer stands. It costs one outbox kind, two
columns, a template and a rewrite of one trigger. **Recurring cost: $0.** No new personal data.

14. **A withdrawn approval emails the studio (#349).**
    - **Who.** One **`approval_withdrawn`** row per member of the project's studio, naming the withdrawal
      (`withdraw_action_id`, FK to `review_actions`, `on delete cascade`). A member who withdraws one for the client
      (#178) gets none, as with a recorded review (point 8), so a one-person studio hears only about its clients'
      own withdrawals. Clients get nothing.
    - **One email per recipient and project, 10 minutes after the first withdrawal,** as comments do (point 3): the
      window opens at the first one, everything withdrawn before it closes goes in the same email, and two of these
      emails about one project are at least 10 minutes apart. The same caps (20 a day per member, 50 in total).
    - **Changed their mind: nothing is sent.** Claim drops a withdrawal when the same client has a live approval on the
      same version again. "The same client" is the rule a review already uses to skip an approval it holds: the same
      person on the link, or for a recorded approval the same name. If other withdrawals are left, the email lists
      only those. Someone else's approval doesn't drop it.
    - **"No longer fully approved."** The email says so when the withdrawal ended a state "All tracks approved" was
      emailed for. The trigger notes that on the row (`ended_all_approved`): the withdrawal removed the project's
      `project_approval_mail` entry, and that entry was for the versions current now (if a newer mix had already ended
      it, the withdrawal didn't). Later withdrawals in the same window carry it too, so dropping the first one doesn't
      lose the line. Sending "All tracks approved" again clears it from the withdrawals still waiting: if a newer mix
      then ends that state, none of them did. Claim leaves the line out if every track is approved again by the time
      it sends.
    - **The trigger moves to commit and takes the lock.** `review_actions_forget_approval` becomes a **deferred
      constraint trigger**, renamed `review_actions_enqueue_withdrawal`, that takes the same per-project advisory lock
      as point 8 before it reads or deletes anything, then adds the rows. Today it runs at insert without the lock, so
      a withdrawal committing beside the review that approves the last track can leave the entry behind, and the next
      "All tracks approved" is never sent. With the lock, whichever commits second sees the other. If the review is
      first, the studio gets "All tracks approved", then this email.
    - **After a withdrawal and a new approval** the studio can get "All tracks approved" a second time, even when the
      withdrawal's own email was dropped. That is point 8's rule today (it goes again after a change), kept.
    - **Content.** The project; for each withdrawal the client's name, the track, the version, and which member
      withdrew it if one did; and one button, to the project page, which needs sign-in. No time of day, as point 9
      (the reader's time zone isn't known; the approval record has it). Names and titles are escaped (point 4).
      An archived project still emails, as a client's comment does.
    - **Tests.** pgTAP: a guest's withdrawal adds one row per member, a member's adds none for them; two within 10
      minutes make one email, and none goes before the window closes; approving the same version again drops that
      withdrawal and keeps the others, and another client's approval doesn't drop it; the "no longer fully approved"
      flag is set only when the emailed state was for the current versions; the caps hold. With dblink, as the
      claim-lock test: a withdrawal committing beside the final approval leaves no `project_approval_mail` entry, and
      approving again sends "All tracks approved". Each fails when its check is loosened. E2E against Mailpit: a
      guest withdraws, and the engineer gets one email.

### One email for a review and its comments (#931)
**What it buys, what it costs.** A client who comments on two tracks and then sends a review makes the studio's inbox
say it three times: the review at once, then ten minutes later one comment email per track. It costs one column, a few
lines in the review trigger and in claim, and a line in two templates. **Recurring cost: $0**, and fewer emails count
toward the caps. No new email kind and no new personal data.

15. **A review's email stands in for that reviewer's waiting comment emails (#931).** The review email stays short: it
    calls the studio back to the site, so it has counts and links, never the comments' words (Ryan, 2026-12-28).
    - **Which comments are covered.** When a client's review commits, `enqueue_review_email` marks the comment rows it
      covers, per recipient: unsent `client_commented` rows for an open, top-level comment that this client (the same
      person on the link) wrote on a version this review gives a verdict on. These are comments the review email
      counts.
    - **What still gets its own email:** a reply, a resolved comment, a comment on an older version, one on a track the
      review doesn't mention (so every comment, when the review is only a note), another person's comment, and any
      comment posted after the review. A review recorded by a member covers nothing: the client on the link didn't
      send it.
    - **Held, then dropped or let go.** A covered row names the review row it waits for (`covered_by`, FK to
      `email_outbox`, `on delete set null`), and claim never sends it while it does. Claim first settles these rows:
      once the review email was sent, they are dropped; once it gave up after its 5 attempts (about half an hour), they
      are let go and leave as an ordinary comment email. So a failing review email delays the comments, never loses
      them. Held rows don't open point 3's window for other people's comments.
    - **The count on approved tracks.** A review email's approved tracks now show their open comments and a link, as
      tracks with changes requested do (point 8), and nothing when there are none. "All tracks approved" shows it on
      every track it lists, since a track can be approved with notes left to do. As today, the count is every open
      comment on that version, whoever wrote it, read at send time.
    - **Unchanged:** the review email goes at once, so a comment posted a minute later is a second email ten minutes
      after it. A comment posted over ten minutes before the review may already have been emailed. Both accepted.
    - **Tests.** pgTAP: comments on an approved track and on one with changes requested, then a review of both, make one
      email per member, with both counts; each kind of comment in "What still gets its own email" is still emailed;
      when the review email gives up, the comments it covered are emailed; when a member recorded the review, they are
      emailed as usual. Each fails when its rule is loosened. E2E against Mailpit: a client comments on two tracks and
      sends a review, and the engineer gets one email, also after the window has passed.

## Alternatives considered
- **Drop the covered comment rows as soon as the review commits** (#931): no column, but a review email that then fails
  for good loses the comments too.
- **Put the comments' words in the review email** (#931): one email with everything, but a long review makes a long
  email, and the studio has to open the site to act on it anyway. Ryan chose counts and links.
- **Send a withdrawal at once** (next drain, about a minute), as a review: faster, but a client who withdraws several
  tracks sends several emails, and one who pressed it by mistake can't take it back. The studio waits 10 minutes.
- **Send directly in the Route Handler's `after()`** without an outbox: simplest, but the anonymous client's session
  can't read members' emails, so it would need the service-role key; a lost send is lost for good; and it can't
  batch a session.
- **Send the first comment at once in `after()`, then hold the song 10 minutes** (this ADR's first version): faster
  first email, but a five-comment session still sends two emails. Ryan chose batching from the first comment.
- **Supabase Edge Function triggered by a Database Webhook (pg_net):** keeps the service role inside Supabase and
  needs no key in the app, but adds a Deno runtime, a second deploy (`supabase functions deploy`) and its own local
  setup and CI steps. Worth revisiting if sends outgrow the Next.js server.
- **A transactional email API (Resend's HTTP API) instead of SMTP:** nicer errors, but locally it needs a fake API
  or a mode switch, while SMTP works with Mailpit unchanged. The sender module hides the choice, so it can change later.
- **A GitHub Actions schedule to call the drain route:** keeps the schedule in the repo, but runs at most every
  5 minutes, often late, and pauses after 60 days without repo activity, too slow for a 10-minute window.
- **A separate opt-in for delivered files** (a second checkbox): lets a client take one kind without the other, but
  both are the same studio's emails about one project, and two switches on the link means two things to explain.
  Rejected for one opt-in (#456).
- **Send the files email at once** (next drain, about a minute): faster, but a wrong release, withdrawn or replaced
  a minute later, would already have emailed the client. A 10-minute hold costs the client little on files they have
  waited days for.
- **Email the client on withdraw:** rejected; see point 12.
- **Download links in the files email:** one click fewer, but a signed URL expires (or must live for days), skips
  the payment and active-delivery checks and the download log, and works for anyone the email is forwarded to.

## Consequences
- Secrets, all server-only and documented in `apps/web/.env.example`:
  - `EMAIL_WORKER_KEY`: Vercel env (production; Preview only if someone drains hosted dev by hand) and Supabase
    Vault (production, with `email_drain_url` for pg_cron; local stacks get a dev key from the seed and no URL). Leaking it lets someone read pending notifications (addresses and
    comment text), so it is rotated like the R2 keys.
  - `SMTP_HOST` / `SMTP_USER` / `SMTP_PASS` / `EMAIL_FROM`: Vercel env only. For now they point at the same Resend
    account as Supabase's auth SMTP (ADR 0009), with a notifications-only API key as `SMTP_PASS`; Supabase keeps its
    own key. Moving to a second account before #146 changes only these values.
  - `UNSUBSCRIBE_SIGNING_KEY` (HMAC for #79's links): Vercel env only, added with #79.
- Notifications are at least once: a server that sends but dies before mark sent leaves the lease to expire, and
  the next claim sends again. Concurrent claims don't send the same row twice: the lease, plus the sender's 4-minute deadline inside it. Acceptable for alerts.
- Resend free tier: 100 emails/day, 3,000/month, shared by everything on the account. For now notifications
  **share the auth-mail account**: with one studio, grouping, the 10-minute window and the 20-a-day cap per member keep
  a scripted client well under 100 a day, and the **total cap of 50 a day** (point 3) guarantees it however many
  members or approver addresses there are, so sign-in mail always keeps at least 50. The cost is that a busy day
  delays notifications past the 50th until the rolling 24 hours allow them. So **before the public beta (#146)**
  notifications move to a separate Resend account (its own quota) or the account moves to the paid tier; #146's
  checklist tracks it. Many studios at once would need the paid tier or #79's digest either way.
- Every new email kind is a trigger (or a definer function) adding outbox rows plus a template; nothing else changes.
- The files-ready email (point 12) costs nothing new either: one email per opted-in address per release (and one
  more when a paid delivery is marked), inside the client sub-budget. The opt-in now means two kinds of email, so
  #222's terms and privacy text says so in #456's PR.
- Version emails (points 9 and 10) cost nothing new: same Resend account and caps. An album upload to a studio of three
  with three opted-in clients is six emails. Client addresses are the first personal data Mixdown keeps about
  clients, so #262 updates the terms and privacy page (#222).

## Changelog
| Date | Change | Why |
|---|---|---|
| 2026-11-23 | Created (Proposed). | Sprint 4 kickoff (#12): blocks #116; #171 and #79 follow in Sprint 5. |
| 2026-11-23 | One pending row per recipient and song plus a 10-minute gap; content read at send time, deleted comments left out; separate Resend account for notifications; full secrets list; drain targets production only. | Claude review on PR #182: an API-scripted client could exhaust the shared Resend quota and block sign-in mail. |
| 2026-11-23 | One row per comment and recipient, grouped at claim (no lost comments between claim and send); daily cap of 20 per member; non-members dropped at claim; HTML escaping; Decision point 4 says separate account. | Second Claude review on PR #182. |
| 2026-11-23 | Caps counted from an `email_sends` log that comment deletes can't touch; held rows filtered before the batch limit and never use attempts; typed-email recipients capped too. | Third Claude review on PR #182. |
| 2026-11-23 | Claimed rows get a 5-minute lease and claim writes the `email_sends` entry (one per email), so a concurrent claim can't re-send in-flight rows or get past the caps; `email_sends` grants and claim-run retention stated. | Fourth Claude review on PR #182: row locks end when the claim RPC returns. |
| 2026-11-23 | Claims serialised with an advisory lock; marks take the `claim_id` so a stale worker can't touch re-claimed rows; SMTP timeouts inside the lease; daily cap is a rolling 24 hours; `email_sends` grant tests. | Fifth Claude review on PR #182: simultaneous claims couldn't see each other's uncommitted entries. |
| 2026-11-23 | Sender stops starting sends 4 minutes after its claim, drain `maxDuration` 240 s; lock taken after the key check; lock test made deterministic (`pg_locks`). | Sixth Claude review on PR #182. |
| 2026-11-23 | Batching window: the first comment opens a 10-minute window and the session goes out as one email; sending moves from `after()` to a pg_cron + pg_net drain every minute (GitHub Actions schedule dropped). | Ryan: a listener's review session shouldn't send several emails (#186). |
| 2026-11-23 | Exponential retry backoff (`next_attempt_at`); failed sends don't count toward the caps; the 10-minute gap since the last email kept alongside the window; pg_cron job created everywhere, gated on a production-only Vault URL; lock ordering test with dblink. | Claude review of the batching change on PR #182. |
| 2026-11-23 | `email_sends` gets `id` and `claim_id`, mark failed deletes only its own group's entry; window counts only sendable rows; drain answers 202 and works in `after()`, pg_net timeout explicit; drain URL in production's Vault only (hosted dev sends none); lock ordering test uses an unlocked second row. | Second review of the batching change on PR #182. |
| 2026-11-23 | Drain route checks the key (401) before answering 202; pg_net grants to `anon`/`authenticated` revoked and tested; window test wording matches point 3. | Third review of the batching change on PR #182. |
| 2026-11-23 | pg_net revoke tests assert the schema usage and function privileges actually revoked; re-check step after extension changes. | Fourth review of the batching change on PR #182. |
| 2026-11-23 | pg_net revoke list matches the tests (all net http functions, PUBLIC if granted). | Fifth review of the batching change on PR #182. |
| 2026-11-23 | Positive check that the pg_cron job owner keeps `net.http_post`. | Sixth review of the batching change on PR #182. |
| 2026-11-23 | Positive job-owner check reads `cron.job` by name and has its own failing case. | Seventh review of the batching change on PR #182. |
| 2026-11-23 | Job-owner privilege check replaced by a production outcome check (cron run succeeded, 202). | Eighth review of the batching change on PR #182: a privilege check can pass vacuously. |
| 2026-11-23 | Outcome check names `net._http_response`; re-check sentence matches it. | Ninth review on PR #182. |
| 2026-11-23 | Activity diagram added (no change to the decision). | Ryan asked for one. |
| 2026-11-23 | `email_sends` has no foreign key to songs: a song delete neither fails on it nor resets the caps. | Claude review on PR #183 (ADR 0016's song delete). |
| 2026-11-23 | Accepted. Notifications use the existing Resend account (the auth-mail one, ADR 0009) with their own API key, for now; before the public beta (#146) they move to a second account or the paid tier. Point 4, Consequences and the secrets list updated. The 10-minute window, the cap of 20 a day, no email from hosted dev and #116 in Sprint 4 stand. | Ryan's review in the project chat: one studio can't come near the 100/day free quota, so a second account isn't needed yet; PR #196. |
| 2026-11-23 | Total cap: claim holds every row once 50 notifications went out in the last 24 hours, so the shared account always leaves room for sign-in mail; pgTAP case added. | Claude review on PR #196: per-recipient caps don't bound the total (5 recipients reach 100/day). Ryan chose a total cap of 50. |
| 2026-11-23 | Total and per-recipient caps are budgets claim spends inside the lock (at most `50 − sent` and `20 − sent` emails per call), not one check before the batch; pgTAP cases set up more waiting emails than the budget. | Second Claude review on PR #196: a claim starting at 49 could send up to `p_limit` emails past the cap. |
| 2026-11-23 | A migration can't revoke pg_net's grants to `anon`/`authenticated` (`supabase_admin` made them). Ryan chose to revoke them by hand on production (a `docs/development.md` step with a check query). Locally only `supabase_admin` can; as `postgres`, which the SQL Editor uses, the revoke does nothing. Until it holds, and as a second layer after, protection is no API path to `net` plus a non-executable drain tick, both tested. | Building #116: the revoke fails with "grantor must be current user". Ryan's decision in the #116 thread. |
| 2026-11-23 | Sender gives back groups it skips at its deadline, or whose comments were all deleted (`email_release`: lease cleared, attempt returned, `email_sends` entry deleted), so they don't spend the caps or start the gap. pg_net checks widened: any schema, calls through other functions, and `net` not an exposed schema (pgTAP, unit, production step). The dblink lock-ordering test is deferred to #203. | Claude review on PR #202. |
| 2026-11-23 | pg_net checks tightened: triggers on API-schema tables may not reach pg_net; the role-setting check skips where the setting doesn't exist; the hand revoke also covers `public`, and the drain outcome check is re-run after it. | Claude review on PR #202 (three low findings). |
| 2026-11-23 | The trigger check covers triggers on every table, not only API-schema ones (a client's comment cascades into `private`; anonymous signups fire `auth.users` triggers). | Claude review on PR #202. |
| 2026-11-24 | pg_net's grants to `anon`/`authenticated` stay, accepted: the hand revoke on production did nothing (the SQL Editor runs as `postgres`; `supabase_admin` made the grants). Protection is `net` not being an exposed schema (checked on production: no `pgrst.db_schemas` entry, dashboard) and no function or trigger clients can reach calling pg_net (pgTAP). The revoke step is removed from `docs/development.md`; the check queries stay. | Ryan ran the revoke on production: `anon` still has usage and execute. He accepted the current state (#116, PR #204). |
| 2026-11-25 | Approval emails go to the studio only (approved, changes requested, all tracks approved); no receipts to a typed address. `recipient_email` stays in the schema, unused. | ADR 0020 superseded ADR 0015 (approvals product review). |
| 2026-11-25 | Approval emails become one per submitted review (`review_submitted`) plus one `project_approved`, not one per song action; #171 adds the outbox columns they need in an amendment. | ADR 0020 moved to submitted reviews (Ryan); Claude review on PR #225. |
| 2026-11-27 | Built (#171): `review_submitted` and `project_approved` rows with `project_id` / `submission_id` (comment rows keep `song_id`), a deferred trigger on `review_submissions`, `project_approval_mail` for once per transition (a withdrawal resets it), no window or gap for review rows, no review email to the member who recorded it; point 8. | Approved #171 mockups (Ryan, 2026-11-27). |
| 2026-11-27 | Only a review with an approval can send "all approved"; tracks with no mix don't count (as `projectStatus`); a withdrawal resets the sent state only if it leaves a track unapproved; per-project lock in the trigger; the completing review's change requests go in the "all approved" email. | Claude review on PR #256 (3 medium, 1 low). |
| 2026-12-02 | Proposed: version emails. `version_uploaded` to members except the uploader (#286), grouped per recipient and project until 10 quiet minutes or an hour; optional client address on the review link, stored on the grant, unsubscribe by stored token, no confirmation email (#262); the who-gets-what table. | Sprint 9 kickoff: #286 and #262 share one amendment, accepted before their mockups; Ryan's notification map ask on #186. PR #385. |
| 2026-12-02 | Client addresses: at most 5 per project, a sub-budget of 20 of the 50 a day, named definer functions (set, studio remove, unsubscribe by token), set needs a live grant, redeem to a new link clears it, expired links keep addresses unsent, unsubscribe clears only on POST. | Claude review on PR #385. |
| 2026-12-02 | `set_version_email` counts under a per-project lock; unsubscribe page (Server Action) and one-click Route Handler at separate URLs; tests cover the one-click route. | Second and third Claude reviews on PR #385 (three lows). |
| 2026-12-02 | Version emails amendment Accepted, including no confirmation email for a client's address until the public beta (#146). | Ryan, in the project chat. PR #385. |
| 2026-12-02 | Version email: no upload time (RG, a departure from mockup 286-email); claim drops only a version a newer upload replaced, not one that stopped being current; a version group is never split by the claim's row limit. | Building #286, Claude review on PR #387. |
| 2026-12-02 | Client emails built (#262): read functions `version_email_status` and `version_email_by_token` for the review and unsubscribe pages, `MX429` for the cap, no upload time in the client email (as point 9). | Building #262. |
| 2026-12-02 | One address is one subscription per project: off, unsubscribe and Remove clear it on every grant with it, the cap counts different addresses, claim sends one email per address and project; `email_sends` keeps a hash of a client's address, not the address; addresses can't contain `<>,;"()`. | Claude review on PR #388 (one medium, two lows). |
| 2026-12-02 | Turning it off on the link clears only that grant (unsubscribe and Remove still clear every grant with the address); another grant's rows wait while the same address's email is in flight and are dropped only once it was sent and only if queued before it. Accepted: the at-cap address oracle and the second-device opt-in hidden at the cap. | Second Claude review on PR #388 (three lows). |
| 2026-12-02 | Same-address dedupe drops only rows for versions another grant's sent email to that address listed (not by time, and not on another address's send). Accepted: Turn off and Change act on one device. | Third Claude review on PR #388 (three lows). |
| 2026-12-02 | Dedupe checks the address an email went to (the hash logged at send time), not the other grant's address now. | Fourth Claude review on PR #388 (one low). |
| 2026-12-02 | Outbox rows record the `email_sends` entry of the email that claimed them (`send_id`), so the dedupe checks that exact email's address, not any email in the same claim. | Fifth Claude review on PR #388 (one low). |
| 2026-12-02 | Turn off on the review link clears the address on every grant of the project with it, as unsubscribe and Remove do (the same address on a private link is almost certainly the same person). Accepted: a link holder who knows a subscribed address can stop its emails unseen; revisit with #186. Change still acts on one device. | Ryan, in the project chat, #389. |
| 2026-12-07 | Proposed: files-ready email (point 12). `files_released` to opted-in clients 10 minutes after a release (none to members); one opt-in covers versions and files; a withdraw or re-release inside the hold drops the earlier email, a withdraw sends nothing; an unpaid delivery says "ready once paid" and marking it paid emails again; a client's version email for a delivery render is dropped; one email per address and project from the active delivery's state at send time. | #456 needs it before its mockup; flow review #541 (finding 13). PR #587 |
| 2026-12-07 | A render doesn't count as a newer upload when claim drops replaced version emails; any files row is dropped when the same address already got an email for the same delivery in the same state (two devices, one email); the no-confirmation reasoning covers files emails (accepted risk); an address added after a release is emailed at the next release, as a first release. | Claude review on PR #587 (three lows) and Ryan's change to call 3. PR #587 |
| 2026-12-07 | Files-ready email amendment (point 12) Accepted. | Ryan, in the #579 thread. PR #587 |
| 2026-12-07 | Files emails record `delivery_id` and `paid` on their `email_sends` entry for the dedupe and the "Updated files" check; their 30-day limit accepted. | Second Claude review on PR #587 (one low); Ryan said yes. PR #587 |
| 2026-12-08 | Point 1's `email_sends` column list names `project_id`, `delivery_id` and `paid` (no foreign keys). | Review low on PR #587, done with #456. PR #591 |
| 2026-12-08 | Point 12: a pending files email is dropped once its project is archived, as a version email is. The Delivery page's Released panel names only the addresses opted in by the release (or by Mark paid), and none while the project is archived. | Review lows on PR #591, #593. PR (this) |
| 2026-12-11 | Points 10 and 12: a client whose grant is locked by a new or changed link password (ADR 0028 point 10) gets no new-version or files emails: the queues and `email_claim_batch` check the grant with `grant_is_live`, so rows queued or due while they're locked are dropped, and later ones reach them once they type it. Their address is kept. | ADR 0028 point 6; #428. |
| 2026-12-23 | Proposed: point 13, one `payment_claimed` email per member when a client says they've paid, sent at once, dropped if the delivery is no longer waiting for an answer. | #728 (ADR 0025 amendment). |
| 2026-12-23 | Point 13 Accepted. | Ryan, on the #728 decision card. PR #943 |
| 2026-12-26 | Proposed: point 14, one `approval_withdrawn` email per member and project 10 minutes after an approval is withdrawn, none if the client approves the same version again first; the withdraw trigger moves to commit and takes point 8's per-project lock. | #349: the studio isn't told, and a withdrawal beside the final approval could suppress the next "All tracks approved". |
| 2026-12-27 | Point 14 Accepted. | Ryan, on the #349 decision card. PR #969 |
| 2026-12-27 | Point 14 clarified: "All tracks approved" going again clears the "no longer fully approved" flag on withdrawals still waiting. | Claude review of PR #969; Ryan asked for the fix |
| 2026-12-29 | Point 10: a new address for updates must be confirmed with a typed code, once #865 is built; addresses given earlier keep working. The codes are sent by Supabase Auth, so the caps in point 3 don't count them. | Settles what point 10 left for the public beta. Spike #961, ADR 0034 (accepted by RG 2026-12-29). PR #975. |
| 2026-12-29 | Proposed: point 15, a review's email covers that reviewer's waiting comment emails on the versions it gives a verdict on, held until it is sent and let go if it gives up; the review and "All tracks approved" emails count open comments on approved tracks too. | #931: on the production walkthrough (#918) one review sent three emails. |
| 2026-12-29 | Point 15 Accepted. | Ryan, on the #931 decision card. PR #981 |
