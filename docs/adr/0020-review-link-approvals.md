# 0020. Approvals on the review link: anyone with the link approves or requests changes, with a track checklist

- Status: Proposed
- Date: 2026-11-25
- Decided by: Ryan (direction, 2026-11-24/25, in the approvals product review; drafted by AI). Supersedes ADR 0015.

## Context
ADR 0015 gave each song one designated approver through a personal link that bound to the first browser that opened
it, with its own tables, six definer functions, receipts to a typed email and a trust model to explain. None of it
was built (#169 never started). In a product review before Sprint 5, Ryan found it too narrow, too heavy and aimed at
the wrong problem:

- In practice an engineer asks for **one point of contact**, but a band decides by **consensus with its own politics**
  (often the singer or songwriter has the final say). Software that encodes either rule gets in the way; the
  engineer's message to the client and the record of who approved are enough.
- What clients do is listen, comment, and then either **approve** or send **one overall note** ("the mix is there,
  but the vocals are buried in three places, see comments"). Approval can carry a note too.
- Bands approve **a release**, not five separate links: approval and review links belong at the **project** level
  (ADR 0017, #89), with the client flipping through the tracks.
- The part that matters to the engineer is knowing when everything is approved and what to do next (the direction
  doc's "whose turn" model), not stopping a forwarded link from approving.

The positioning was rewritten with this ADR (`docs/positioning.md`).

## Decision
**One kind of link. Anyone who opens it can listen, comment, approve or request changes, with no sign-in. Approve is
one action over a checklist of the project's tracks, recorded per song version.**

### Who can act
- Any session with an active grant on the song (a share-link guest, `song_access`, ADR 0005) **that is not a member
  of the song's studio** can approve, withdraw their own approval, or request changes. The guest functions refuse a
  caller for whom `private.is_member(workspace)` is true even if they hold a grant (for example someone who redeemed a
  link and later joined the studio, #19). They give a display name first (the comment name, ADR 0005); it is
  **unverified**, and the record and UI say so.
- **No designated approver, no approver links, no roles for outside people.** The engineer says who should sign off
  in the link's message to the client (a later story); the record shows who did.
- **Studio members don't approve in their own session**, except by **recording an approval on the client's behalf**:
  an explicit confirm step where the member types the client's name and, optionally, how it arrived ("by email").
  The row stores the member as `recorded_by`, and the UI always shows "recorded by … for …" (was #178).
- A member can **withdraw** any approval on their studio's songs at the client's request (logged as theirs), so a
  mistaken approval doesn't stick. A guest can withdraw only approvals they made.
- Revoking the link ends the guests' access (ADR 0005); approvals already given stay in the record.

### Approving and requesting changes
- **Approve** opens a checklist of the tracks on the link, all ticked, each at its **current** version (#90). The
  client can untick tracks and add one note. Confirming writes one log row per ticked song, sharing a `batch_id`.
  A track whose current version is already approved shows "Approved by J." in the list, and the confirm step says
  so before the client confirms ("Tracks 1 and 2 are already approved by J.; your approval counts for 3 and 4").
  Approvals are built **after** projects and project review links (ADR 0017, #199, #20): the UI is project-first
  (one link, the project's tracks), and only the data is per song. No song-level approval UI is built first.
- Only the version the client saw can be approved: the function takes `(song_id, version_id)` pairs and refuses any
  pair whose version is no longer current, reading the current pointer `for update` (as in ADR 0015).
- An approval is a fact about a version: later uploads keep it and show the gap ("Approved v3 · v4 in review").
  **One approval counts per track version** (Ryan, 2026-11-25): the status is authoritative, so several approvals
  never add up to a vote. The **counting approval** of a song is the earliest approval, with no withdraw row, of the
  newest version that has one. Any later approval of that same version is kept as its own row and shown in the
  record as **"also approved"**; nothing is dropped. If the counting approval is withdrawn, the earliest remaining
  one takes its place.
- **Withdraw names its target:** `withdraw_approval(action_id)` takes the id of one `approve` row and writes a
  `withdraw` row pointing at it (`withdraws_action_id`). An approval counts while it has no withdraw row.
- **Pointer rule:** `songs.approved_version_id` is the version of the song's **counting approval**, or null if
  none does. Every function that writes the log first locks the song row (`select … from songs where id = … for
  update`), then reads the log and recomputes the pointer in the same transaction, so it is a cache of the log,
  never set any other way. Examples: A approves v3, B approves v4, B withdraws → back to v3 (A counts). A then B
  approve v4 → A counts, B is "also approved"; A withdraws → B counts, still v4.
- **Request changes** is one overall note to the studio about the selected tracks (default: all), instead of
  approving. A track's request is **open** until a newer version of that track becomes current. Requesting changes
  doesn't remove an existing approval of an older version. **Every request is its own row**: reviewers never
  overwrite each other's requests, and all of them stay in the record (#235).
- A project is **approved** when every track's current version has a counting approval. The status is the same
  however that happened; the record (#235) shows who approved each track and which approvals were made together
  (`batch_id`), so "K. approved all 4" and "J. approved 2, K. approved 2" are told apart there, not in the status.
- Unresolved comments never block approval.

### Data
```sql
review_actions (id, batch_id, song_id → songs (on delete cascade), version_id,
                action check (action in ('approve','withdraw','request_changes')),
                note null,                  -- the optional approval note, or the change request (required for it)
                withdraws_action_id null → review_actions,  -- set on withdraw rows only (check), unique
                actor_id → auth.users,      -- the session that acted (guest or member)
                display_name,               -- typed by the guest, or the client's name typed by the member
                recorded_by null → auth.users,  -- set only when a member records or withdraws for the client
                file_sha256 null,           -- the version's hash at the time (#170)
                created_at,
                foreign key (song_id, version_id) references mix_versions (song_id, id))  -- NO ACTION, as ADR 0015
songs.approved_version_id   -- nullable, composite FK to mix_versions (song_id, id); written only by the functions
mix_versions.sha256         -- hex, computed in the browser at upload (#170, unchanged from ADR 0015)
```
- `review_actions` is **append-only** and written only by `security definer` functions
  (`public.approve_versions(pairs, note)`, `public.request_changes(pairs, note)`, `public.withdraw_approval(action_id)`,
  `public.record_approval_for_client(pairs, client_name, note)`), each with `set search_path = ''`, execute revoked from
  `public`/`anon` and granted to `authenticated`, acting only for `auth.uid()`. No insert, update or delete grant for
  anyone; explicit `select` grants per ADR 0018's grant rule.
- Reads: `select` is granted to `authenticated`, but the only RLS policy on `review_actions` is **members of the song's
  studio**, so guests get no rows from the table (RLS filters rows, not columns, so a guest policy would expose
  `actor_id` and `recorded_by`). Guests read status, display names, notes and their own action ids through a definer
  function (`public.song_review_status(song_id)`) that never returns `actor_id` or `recorded_by`. Like the write
  functions it sets `search_path = ''`, has execute revoked from `public`/`anon`, and returns nothing unless
  `private.can_access_song(song_id)` holds for `auth.uid()` (a member, or a guest with an active grant), so a revoked
  guest sees nothing, as ADR 0005 requires. pgTAP proves a guest
  selecting the table directly gets zero rows, and that this fails if a guest select policy is added.
- Song status (In review, Changes requested, Approved, Approved vN · vM in review) and the project's stage and
  "whose turn" are **derived** from the log, the current pointer and comments by a read function or view, not stored.
  The dashboard that shows them is its own story.

### Emails (ADR 0014)
- The studio is emailed on approve, on request changes, and once when **every track on the project is approved**
  ("All 5 tracks approved"). There are no receipts to a typed address, because guests give no email.
- "A new version is ready" emails to clients and per-link options (password, close on a date, comments off, no
  version emails, the message to the client) are later stories.

## Alternatives considered
- **ADR 0015, one designated approver per song through a personal first-claim link:** protects against a forwarded
  link but encodes one decision rule, needs a second access path next to `song_access`, receipts to an unverified
  address and a long trust model, and gives an EP five approver links. Superseded.
- **One approval for the whole project, no per-track choice:** simplest, but clients often sign off songs one at a
  time, and versions live on songs. Ryan chose the checklist (2026-11-25).
- **An Approve button on each track:** matches how engineers think, but turns "the EP is approved" into five clicks
  and makes the final approval easy to miss. The checklist covers both: approve some now, the rest later.
- **Consensus or decision-maker rules (#157):** a band's politics differ from band to band; recording who approved
  is enough for now. #157 stays a `later` design question.

## Consequences
- Much less to build than ADR 0015: no `approver_links`, `song_approvers`, `/a/[token]`, first-claim logic, approver
  preview function or receipts. #169 is closed; #93 is rewritten to this ADR and absorbs #172 (request changes);
  #171 shrinks to studio emails; recording on the client's behalf (#178) moves into Sprint 5 as a stretch; #93 doesn't build it.
- **Anyone holding the link can approve.** A forwarded link can approve as "J." The controls are the record (name,
  time, version, hash, session), withdraw, and, once #171 ships, the studio email on every approval. **Until #171
  ships, the record and withdraw are the only controls**, and the engineer sees approvals only by opening Mixdown;
  the first real client run-through (#223) should wait for #171. Accepted: this matches how mixes are approved today
  (a text saying "sounds great").
- **Members aren't prevented from approving anonymously.** A member can open their own link in a private window, get
  an anonymous session and approve as "Client" with no `recorded_by`. Nothing stops that short of verifying guests;
  the record (session, time) and the studio email are the only signals. The record path is for honest use, not a lock.
- ADR 0012's Approver grant goes away: approve becomes a right of the share-link grant, and studio roles get "record
  for the client". ADR 0016's delete table names `review_actions` instead of the ADR 0015 tables.
- Project-level links depend on ADR 0017 (#89) and change ADR 0005's one-link-per-song rule there, not here.
- pgTAP proves: a guest with an active grant approves the current version; a stale or non-current version is refused;
  a guest of another song, a revoked guest and `anon` can't act; a member can't approve without the record path, and
  the record path stores `recorded_by`; withdraw of a named approval works for the guest who made it and for a member, and for no one else; with two
  approvals of one version, the earlier counts and withdrawing it promotes the later one, and withdrawing the newer of two versions' approvals moves the
  pointer back; a member who also holds a `song_access` grant can't use the guest functions;
  direct writes to `review_actions` and `songs.approved_version_id` are refused; guests can't read other people's
  `actor_id`; `song_review_status` returns nothing to a guest of another song or a revoked guest (fails when its access check
  is removed), raises permission denied (42501) for `anon` (proves execute is revoked), and never returns `actor_id`
  or `recorded_by`; deleting a song with actions succeeds. Each fails when its check is loosened. E2E keeps one tamper test:
  a guest calling `approve_versions` for a song they have no grant on is refused.
- **Deleting users:** `actor_id` and `recorded_by` are NO ACTION, as in ADR 0015, so an anonymous-user cleanup must
  skip accounts that appear in the log.

## Changelog
| Date | Change | Why |
|---|---|---|
| 2026-11-25 | Created (Proposed), superseding ADR 0015. | Approvals product review (Ryan, 2026-11-24/25): the designated-approver design was too narrow and heavy for how mixes are approved; approve with a track checklist chosen; supersede rather than amend 0015. |
| 2026-11-25 | Withdraw targets one approval (`withdraw_approval(action_id)`, `withdraws_action_id`); pointer = latest approval that still counts, recomputed by every write; guests read through a definer function only (members-only RLS on the table); guest functions refuse studio members holding a grant; until #171 the record and withdraw are the only controls, and #223 should wait for it; members approving anonymously is caught, not prevented. | Claude review on PR #225 (3 medium, 2 low). |
| 2026-11-25 | `song_review_status` access check, hardening and pgTAP cases; every log writer locks the song row before recomputing the pointer; #178 is a Sprint 5 stretch, not part of #93. | Second Claude review on PR #225 (1 medium, 2 low). |
| 2026-11-25 | pgTAP: `anon` calling `song_review_status` expects permission denied, not an empty result. | Third Claude review on PR #225 (1 low). |
| 2026-11-25 | Approvals are built after projects and project review links; no song-level approval UI first. | Ryan: approvals are per project by default, so the UI shouldn't centre on songs (PR #225). |
| 2026-11-25 | One approval counts per track version (the earliest, not withdrawn); later approvals are kept as "also approved" and step in on withdraw; already-approved tracks are named in the checklist; every change request is its own row; project approved = every track has a counting approval. | Ryan: several approvals per track leak band politics and blur what approval means; dropping later approvals loses the truth (PR #225). |
