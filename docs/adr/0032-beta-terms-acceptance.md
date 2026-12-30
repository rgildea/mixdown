# 0032. Engineers accept the beta Terms at first sign-in: one row per version accepted, written only by a definer function

- Status: Accepted (RG, 2026-12-20)
- Date: 2026-12-20
- Story: #734 (design: mockup B from #537)

**Value:** before the first invite (#145), we can show which version of the beta Terms each engineer agreed to and
when, and a changed Terms version asks everyone again. **Cost:** one small table, one function, one extra read on
studio pages. $0.

## Context
The beta Terms and privacy notice (`/terms`, #222) carry a version (`TERMS_VERSION`, today `beta-2`), but nobody
accepts them: an invited engineer lands on `/projects` straight from the sign-in link. #734 asks that an engineer
accept the current version before reaching their projects, that the database keep the version and the time, and
that an engineer can't write another engineer's acceptance or backdate their own, also through the raw API (ADR 0023).
Clients on a review link accept nothing (out of scope; #434). The step itself is mockup B of #537: optional name and
studio name above the Terms' short version, and one **Agree and continue**; a version bump shows the Terms only.

## Decision
1. **`public.terms_acceptances`**: `user_id` (references `auth.users`, deleted with the account), `version` (text),
   `accepted_at` (timestamptz, `now()`); primary key `(user_id, version)`, so each version is accepted once and
   older acceptances stay as history.
2. **Reads:** RLS lets a user read only their own rows. Anonymous users (review-link clients) read nothing.
3. **Writes only through `public.accept_terms(p_version text)`**, security definer, granted to `authenticated`.
   It refuses clients (`private.is_engineer()`: no studio, ADR 0034 point 2), refuses a `p_version` that isn't the current version
   (`private.terms_version()`), and inserts `(auth.uid(), p_version, now())`; accepting again is a no-op that keeps
   the first time. Nobody has insert, update or delete on the table, so the user and the time always come from the
   database: no one can write another user's row, a version that doesn't exist, or an earlier time.
   The app sends the version it showed, so a page left open across a bump can't record the new version for text the
   engineer never saw: it gets an error and the step reloads with the new text.
4. **The current version lives in two places, checked equal:** `TERMS_VERSION` in `src/lib/terms.ts` (what `/terms`
   and the step show) and `private.terms_version()` in SQL. A parity test (`parity/`, #780) fails when they differ.
   Bumping the Terms is one PR: the text, `TERMS_VERSION`/`TERMS_UPDATED`, and a migration that replaces
   `private.terms_version()`. Nobody has accepted the new version yet, so everyone is asked again on their next page.
5. **The gate is the app:** `getCurrentWorkspace()`, which every studio page (`/projects/…`, `/profile`) already calls,
   also reads the user's acceptance of `TERMS_VERSION` and redirects to `/welcome` when there is none. `/welcome`
   (the `/login` shell) shows mockup B when the user has no acceptance at all, and the "The beta terms changed"
   screen when they accepted an older version. Its Server Action saves the name to `profiles` and the studio name to
   `workspaces` through their existing writes (both optional, owner-only for the studio name as today), then calls
   `accept_terms`, then opens their projects.

## Alternatives considered
- **Columns on `profiles`** (`terms_version`, `terms_accepted_at`): no history, and `profiles` is user-writable by
  column grant, so the time would need a trigger to be trustworthy. A separate table with no write grants is simpler
  to prove.
- **Direct insert with a column grant** (the ADR 0011 pattern), the time from a default: the version can't be
  checked against the current one without a trigger, because the user can't execute `private` functions in a
  `CHECK`. One function says the rule in one place.
- **The version only in SQL, read by the app:** `/terms` is a public, static page; reading the version from the
  database there adds a query to a page that needs none. The parity test keeps the two copies honest.
- **Refuse studio writes in Postgres (RLS) until the Terms are accepted:** every studio policy would grow a check,
  for a rule that isn't about who may see whose data. The Terms bind by use as well ("By using Mixdown… you agree");
  the record is what this story needs. Revisit with the full Terms (#146) if a lawyer asks for a hard block.

## Consequences
- The record is trustworthy: pgTAP proves, through the API roles, that an engineer can't insert, update or delete a
  row, can't accept for someone else or with an old or made-up version, and that a client can't accept at all.
- Deleting an account deletes its acceptances. Fine for the beta (#738 wipes production anyway); the full Terms
  (#146) decide retention.
- Studio pages make one more small read per request (cached per request with the workspace).
- An engineer who uses the raw API without opening a studio page isn't stopped; the Terms still cover them by use.
- RG's own account is asked once after this deploys.

## Changelog
| Date | Change | Why |
|---|---|---|
| 2026-12-20 | Created. | #734 (first sign-in Terms step, mockup B of #537). |
| 2026-12-20 | Accepted by the tech lead. | Decision card on PR #827. |
| 2026-12-20 | After agreeing, the step opens Projects instead of the page the engineer was going to. | Built in PR #827: `getCurrentWorkspace()` doesn't know the page's path, and carrying it would mean a header set in the proxy for one redirect. A first sign-in lands on Projects anyway. |
| 2026-12-30 | `accept_terms` refuses anyone without a studio, a client account included, not only anonymous users (#1007). | `private.is_engineer()` asks for a studio (ADR 0034 point 2). |
