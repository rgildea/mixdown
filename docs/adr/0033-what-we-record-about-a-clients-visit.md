# 0033. What we record about a client's visit: when a link was first and last opened, and how much of each version was heard

- Status: Accepted (RG, 2026-12-23)
- Date: 2026-12-23
- Stories: #727 (link opened, builds points 1 to 6) and #454 (what was played, builds points 7 to 10)

**Value:** the studio can answer "did they even look?" without asking the client, and later "did they hear the version
they approved?". **Cost:** two small tables, two functions, one small write per visit and one every so often while
playing. No new service: $0. Every engineer accepts the Terms once more per story, because the privacy notice changes.

## Context
- A project says it was shared when a link exists. Copying a link isn't sending it, so the studio can't tell a client who
  is thinking from a client who never got it.
- A client is an anonymous session with a grant on the project (`project_access`, ADR 0005). The grant's `created_at`
  already shows when a session first tapped Listen, but nothing shows a return visit, and the studio never sees either.
- Clients come back by bookmark or email link straight to `/review/{projectId}`, without tapping Listen again.
- `/s/{token}` has no side effects on load, so link previews and mail scanners change nothing (ADR 0005 point 2).
- We tell clients "We store as little as we can" (`TERMS_SHORT`), so each fact here has to earn its place.

## Decision
**Two facts and no history. Per link: when a client first and last opened it. Per client and version: how much they
heard. Clients write them only through functions that check their live grant, only the studio reads them, and they are
kept as long as the project's link or version they describe.**

### Link opened (#727)
1. **"Opened" means the review page appeared in a client's browser.** Seeing the landing page, a link preview, or a
   password not yet typed doesn't count. The browser reports it once the page is showing. The server doesn't write it
   while rendering, because Next.js can render a page nobody looks at.
2. **`public.share_link_opens`**: `share_link_id` (primary key, deleted with the link), `first_opened_at`,
   `last_opened_at`. One row per link: no visit count, no name, session, IP address or device.
3. **Written only by `record_link_open(p_project_id)`** (security definer). It finds the caller's own grant and uses
   `private.grant_is_live`, so a revoked link, a closed link or a password not typed records nothing. The times come
   from the database. A studio member records nothing. Nobody has insert, update or delete on the table.
4. **Read only by the studio:** RLS shows the row to members of the project's workspace. A client reads nothing, not
   even their own link's row.
5. **The header shows it only while the link is live:** "Not opened yet", or "Opened" with the latest time. A new link
   starts at "Not opened yet".
6. **Links already out are filled in from their grants,** so a link a client has used doesn't say "Not opened yet". The
   earliest and latest `created_at` among the link's non-member grants become the first and last times, never earlier
   than the link itself. The latest time may be too old until that client's next visit.

### Version played (#454)
7. **`public.version_plays`**: `version_id`, `user_id` (primary key together), `heard_ms`, `first_played_at`,
   `last_played_at`. One running total per client session and version: not which parts were heard, and not each play.
   #454 decides how much counts as "Played" and how often the browser saves.
8. **Same rules as above:** written only through a function, for the caller's own session, on a version their live grant
   covers; read only by the studio. Studio members' own plays are not stored. (#454 says "logged but never shown", but
   data nobody sees isn't worth keeping.)
9. **A review keeps its own copy.** When a client submits a review, each verdict stores how much of that version they had
   heard by then. The caution reads that copy, so it can't change later when plays are added or deleted. Reviews sent
   before #454, and reviews the studio records for a client, store nothing and show no caution.
10. **It is a prompt, not proof.** The browser reports the total, so someone could fake it, and a client may listen on
    another device or to a downloaded file. It never blocks a review, and the wording says "check with your client".

### For both
11. **Kept with what it describes, with no expiry date.** Opens go when the link does (when its project is deleted).
    Plays go with their version, or with the client's anonymous account. A verdict's copy stays with the approval
    record. A revoked link's row stays with the project but isn't shown.
12. **The client is told in two places.** The privacy notice (`/terms`) lists what is recorded and who sees it, and one
    line in the review page's footer says "The studio can see when this link was opened." #454 adds "and what was
    played". Each change bumps `TERMS_VERSION` (ADR 0032).

## Alternatives considered
- **Per client instead of per link** (a last-visit time on `project_access`): it would show that two people opened the
  link, but one person on a phone and a laptop also looks like two. It stores more about each person for a question #727
  leaves out of scope.
- **Two columns on `share_links`:** members can insert into that table directly, so a trigger would have to stop made-up
  times. A separate table with no write grants is simpler to prove.
- **Record it in `redeem_share_link`:** it runs only on the Listen tap, so return visits would be missed.
- **An event per visit or play:** it answers questions nobody has asked, grows without limit, and is the tracking we
  tell clients we don't do.
- **Delete after a fixed time, such as 90 days:** an old project would go back to "Not opened yet", which is false, and
  it needs a scheduled job.
- **An analytics service:** sends client behaviour to another company and can't be protected by RLS.

## Consequences
- "Opened" says that somebody with the link opened it, not that the client did. A forwarded link counts, and so does an
  engineer testing their link in a private window. The wording must not name the client.
- A browser that blocks the request leaves "Not opened yet" on a link that was opened. A comment or review still shows
  the client was there.
- The whose-turn work (#229) reads the same row and stores nothing more.
- pgTAP proves through the API roles that a client can write only their own link's row and read nothing, that a member
  records nothing, and that a revoked, closed or locked link records nothing.

## Changelog
| Date | Change | Why |
|---|---|---|
| 2026-12-23 | Created. | #727, covering #454 too (RG, 2026-12-16: one record for both). |
| 2026-12-23 | Accepted by the tech lead. | Decision card on PR #939. |
