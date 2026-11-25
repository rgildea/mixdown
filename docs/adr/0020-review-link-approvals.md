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
- Any session with an active grant on the song (a share-link guest, `song_access`, ADR 0005) can approve, withdraw
  their own approval, or request changes. They give a display name first (the comment name, ADR 0005); it is
  **unverified**, and the record and UI say so.
- **No designated approver, no approver links, no roles for outside people.** The engineer says who should sign off
  in the link's message to the client (a later story); the record shows who did.
- **Studio members don't approve in their own session**, except by **recording an approval on the client's behalf**:
  an explicit confirm step where the member types the client's name and, optionally, how it arrived ("by email").
  The row stores the member as `recorded_by`, and the UI always shows "recorded by … for …" (was #178).
- A member can **withdraw** an approval at the client's request (logged as theirs), so a mistaken approval doesn't
  stick. The guest who approved can withdraw it too.
- Revoking the link ends the guests' access (ADR 0005); approvals already given stay in the record.

### Approving and requesting changes
- **Approve** opens a checklist of the tracks on the link, all ticked, each at its **current** version (#90). The
  client can untick tracks and add one note. Confirming writes one log row per ticked song, sharing a `batch_id`.
  Until projects exist (ADR 0017), a link covers one song, so the checklist has one row.
- Only the version the client saw can be approved: the function takes `(song_id, version_id)` pairs and refuses any
  pair whose version is no longer current, reading the current pointer `for update` (as in ADR 0015).
- An approval is a fact about a version: later uploads keep it and show the gap ("Approved v3 · v4 in review").
  Approving a newer version moves `songs.approved_version_id`; the log keeps both.
- **Request changes** is one overall note to the studio about the selected tracks (default: all), instead of
  approving. A track's request is **open** until a newer version of that track becomes current. Requesting changes
  doesn't remove an existing approval of an older version.
- Unresolved comments never block approval.

### Data
```sql
review_actions (id, batch_id, song_id → songs (on delete cascade), version_id,
                action check (action in ('approve','withdraw','request_changes')),
                note null,                  -- the optional approval note, or the change request (required for it)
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
  (`public.approve_versions(pairs, note)`, `public.request_changes(pairs, note)`, `public.withdraw_approval(song_id)`,
  `public.record_approval_for_client(pairs, client_name, note)`), each with `set search_path = ''`, execute revoked from
  `public`/`anon` and granted to `authenticated`, acting only for `auth.uid()`. No insert, update or delete grant for
  anyone; explicit `select` grants per ADR 0018's grant rule.
- Reads: members read every row of their songs. Guests read status and display names for songs they can access, and
  never `actor_id` or `recorded_by` of other people.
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
  #171 shrinks to studio emails; recording on the client's behalf (#178) moves into scope.
- **Anyone holding the link can approve.** A forwarded link can approve as "J." The controls are the record (name,
  time, version, hash, session), the studio email on every approval, and withdraw. Accepted: this matches how mixes
  are approved today (a text saying "sounds great").
- ADR 0012's Approver grant goes away: approve becomes a right of the share-link grant, and studio roles get "record
  for the client". ADR 0016's delete table names `review_actions` instead of the ADR 0015 tables.
- Project-level links depend on ADR 0017 (#89) and change ADR 0005's one-link-per-song rule there, not here.
- pgTAP proves: a guest with an active grant approves the current version; a stale or non-current version is refused;
  a guest of another song, a revoked guest and `anon` can't act; a member can't approve without the record path, and
  the record path stores `recorded_by`; withdraw works for the approving guest and for a member, and for no one else;
  direct writes to `review_actions` and `songs.approved_version_id` are refused; guests can't read other people's
  `actor_id`; deleting a song with actions succeeds. Each fails when its check is loosened. E2E keeps one tamper test:
  a guest calling `approve_versions` for a song they have no grant on is refused.
- **Deleting users:** `actor_id` and `recorded_by` are NO ACTION, as in ADR 0015, so an anonymous-user cleanup must
  skip accounts that appear in the log.

## Changelog
| Date | Change | Why |
|---|---|---|
| 2026-11-25 | Created (Proposed), superseding ADR 0015. | Approvals product review (Ryan, 2026-11-24/25): the designated-approver design was too narrow and heavy for how mixes are approved; approve with a track checklist chosen; supersede rather than amend 0015. |
