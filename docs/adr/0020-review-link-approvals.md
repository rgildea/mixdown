# 0020. Approvals on the review link: anyone with the link submits a review (approve or request changes per track)

- Status: Accepted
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

- Feedback that trickles in one action at a time (an email per tap, notes over several days) is hard to act on.
  Ryan wants a client's feedback to arrive as **one batch** the engineer can work through (2026-11-25).

The positioning was rewritten with this ADR (`docs/positioning.md`). The comparison of models is the Claude Doc
"Approvals: checklist vs review rounds" (2026-11-25).

## Decision
**One kind of link. Anyone who opens it can listen, comment, and submit a review, with no sign-in. A review covers the
whole project: a verdict per track (Approve, Request changes, or none) and an optional overall note, submitted together
and recorded per song version. What should change is said in comments, the one channel for feedback.** Comments still
post live (ADR 0013); only the verdicts and the note wait for Submit.

### Comments carry the feedback; the review is the decision
- **Comments are the only place to say what should change** (#292). They are timed (or untimed, for the whole mix),
  tied to a version, and resolvable, so open comments on a track's current version are the engineer's fix list. A
  review adds no second kind of note per track.
- **Request changes must say why, when it is submitted:** a `request_changes` verdict needs at least one comment by
  the caller (`comments.author_user_id = auth.uid()`, resolved or not) on that track's current version. The overall
  note doesn't count (#637, RG 2026-12-10: one note covering every request read as convoluted). Otherwise the whole
  submission is refused (22023). The same rule applies to `record_review_for_client`, where the caller is the member
  recording it (their comments on that version; the client's note doesn't count).
- **One switch for comments and reviews** (#639, RG 2026-12-10: a link with comments off but reviews on made little
  sense). With the link's switch (`share_links.clients_can_comment`, #230) off, its clients only listen (and download,
  if the share settings allow): no comments, no review, no withdrawing an approval (`can_review_project` in
  `submit_review` and `withdraw_approval`). Members still record a review for the client.
- **The rule is checked at submit only.** Comments stay editable and deletable (ADR 0013), so a reason can later
  disappear (the author or a member deletes the comment, or a cleanup nulls an anonymous author). That is accepted:
  the request stays open, and the studio sees the track with "Changes requested" and no open comments, which reads as
  "ask the client". Locking comments behind an open request, or copying them onto the review row, would bring back a
  second copy of the feedback, which this change removes.
- **Counts:** the review sheet shows how many comments the reviewer has left on each track's current version; the
  studio's sheet and the review email show each track's **open comments**: unresolved comments by anyone on the
  track's current version (#292's mockups).

### Who can act
- Any session with an active grant on the song (a share-link guest, `song_access`, ADR 0005) **that is not a member
  of the song's studio** can submit a review and withdraw their own approvals. The guest functions refuse a
  caller for whom `private.is_member(workspace)` is true even if they hold a grant (for example someone who redeemed a
  link and later joined the studio, #19). They give a display name first (the comment name, ADR 0005); it is
  **unverified**, and the record and UI say so.
- **No designated approver, no approver links, no roles for outside people.** The engineer says who should sign off
  in the link's message to the client (a later story); the record shows who did.
- **Studio members don't approve in their own session**, except by **recording a review on the client's behalf**:
  an explicit confirm step where the member types the client's name and, optionally, how it arrived ("by email").
  The row stores the member as `recorded_by`, and the UI always shows "recorded by … for …" (was #178).
- A member can **withdraw** any approval on their studio's songs at the client's request (logged as theirs), so a
  mistaken approval doesn't stick. A guest can withdraw only approvals they made.
- Revoking the link ends the guests' access (ADR 0005); approvals already given stay in the record.

### Submitting a review
- The project review page lists the project's tracks, each at its **current** version (#90). For each, the reviewer
  picks **Approve**, **Request changes**, or nothing (the default); any number of tracks can get a verdict in one
  review. **Approve all** is a shortcut that sets every track to Approve (Request changes included), with an Undo that
  restores the picks it replaced, changeable before submitting. One **overall note** on the project as a whole is
  optional; a track marked Request changes needs a comment from the reviewer on it (above). Verdicts and note stay in the page (kept in the browser so a reload doesn't lose them) until the reviewer
  presses **Submit review**; nothing is sent before. Layout is decided in #93's mockups.
- The confirm step summarises the review ("Approve 3, request changes on 1") and names tracks already approved by
  someone else ("Track 2 is already approved by J.; your approval is recorded as also approved").
- Submit writes one `review_submissions` row and one `review_actions` row per track with a verdict, in one transaction.
  A review with no verdicts and no note is refused. A person can submit again later; each submission is its own row.
- **Who may submit to a project:** the caller must have access to `project_id` itself (as ADR 0017 and #20 define it for
  a project link: a project grant, `has_project_grant(project_id)`; members are refused, as above, and use `record_review_for_client`; until #20, an active grant on at least one of the project's songs), an active grant on **every**
  song in the verdicts, and every `song_id` must belong to `project_id`; otherwise the whole submission is refused.
  This covers a note-only review, which names no song. The member check (`private.is_member`) is on the project's
  workspace. `record_review_for_client` requires membership of that same workspace.
- Built **after** projects and project review links (ADR 0017, #199, #20): the UI is project-first, and only the data is
  per song. No song-level approval UI is built first. A single is a project with one track.
- Only the version the reviewer saw can be approved: the function takes `(song_id, version_id, verdict)` triples and
  refuses the whole submission if any version is no longer current, reading the current pointer `for update` (as in
  ADR 0015), so the reviewer reloads and sees the new version.

### What counts
- An approval is a fact about a version. **A track is approved only when its current version is approved**
  (Ryan, 2026-11-25): uploading v4 after v3 was approved puts the track back **in review**, shown as
  "Approved v3 · v4 in review". Delivery sends each track's **approved** version by default (the newest with a counting approval), or a delivery render the studio marked for it, never simply the current one; any other version can be picked at release (ADR 0025, #103).
- **One approval counts per track version** (Ryan, 2026-11-25): the status is authoritative, so several approvals
  never add up to a vote. A version's **counting approval** is its earliest approval with no withdraw row. Any later
  approval of that same version is kept as its own row and shown in the record as **"also approved"**; nothing is
  dropped. If the counting approval is withdrawn, the earliest remaining one takes its place.
- **Status reads the current version, not the pointer:** a track is approved exactly when its **current** version
  (`songs.current_version_id`) has a counting approval, computed from the log by the read function. Changing the
  current version writes no log row and needs no recompute: approve v3, approve v4, make v3 current → approved (v3).
- **Withdraw names its target:** `withdraw_approval(action_id)` takes the id of one `approve` row and writes a
  `withdraw` row pointing at it (`withdraws_action_id`). An approval counts while it has no withdraw row.
- **Newest approved version:** the **newest** version (highest version number, #113) that has a counting approval, or
  null if none does. It feeds labels like "Approved v3 · v4 in review" and is never used to decide status.
  `project_review_status` computes it from the log on every read; nothing stores it (until #374 it was a cache,
  `songs.approved_version_id`, that every log writer had to recompute). Examples: A approves v3, B approves v4, B
  withdraws → back to v3 (A's). A then B approve v4 → A counts, B is "also approved"; A withdraws → B counts, still v4.
  Every function that writes the log still locks the song row (`select … from songs where id = … for update`) first.
- **Request changes** on a track is open while the version it named is the track's **current** version (the same rule
  as approval, so a version switch never leaves a stale request open); the reason is in the comments and the review's
  note. If the current version has both a counting approval and an open request (two reviewers disagree), the
  status is **Approved**, because the approval is authoritative, with the request shown beside it ("Approved · changes
  requested by K.") so the engineer sees the disagreement. Requesting changes
  doesn't remove an existing approval of an older version. **Every request is its own row**: reviewers never
  overwrite each other's requests, and all of them stay in the record (#235).
- A project is **approved** when every track's current version has a counting approval. The status is the same
  however that happened; the record (#235) shows each submission, so "K. approved all 4" and "J. approved 2, K.
  approved 2" are told apart there, not in the status.
- **No rounds now.** Submissions are not numbered against an agreed count and nothing is tied to money; a "Round 3
  of 3" counter is a later story if a real client run shows the need.
- Unresolved comments never block approval.

### Data
```sql
review_submissions (id, project_id → projects (on delete cascade),
                    note null,              -- the optional overall note, on the project as a whole
                    actor_id → auth.users, display_name,
                    recorded_by null → auth.users,   -- set when a member records the review for the client
                    created_at)
review_actions (id, submission_id null → review_submissions (on delete cascade),  -- null on withdraw rows only (check)
                song_id → songs (on delete cascade), version_id,
                action check (action in ('approve','withdraw','request_changes')),
                withdraws_action_id null → review_actions,  -- set on withdraw rows only (check), unique
                actor_id → auth.users,      -- the session that acted (guest or member)
                display_name,               -- typed by the guest, or the client's name typed by the member
                recorded_by null → auth.users,  -- set only when a member records or withdraws for the client
                file_sha256 null,           -- the version's hash at the time, copied by a trigger (#250)
                created_at,
                foreign key (song_id, version_id) references mix_versions (song_id, id))  -- NO ACTION, as ADR 0015
mix_versions.sha256         -- hex; hashed in the browser before upload, signed into the upload URL and checked by storage when written by finishUpload (#170)
```
- `review_submissions` and `review_actions` are **append-only** and written only by `security definer` functions
  (`public.submit_review(project_id, verdicts, note)`, `public.withdraw_approval(action_id)`,
  `public.record_review_for_client(project_id, verdicts, note, client_name, arrived_via)`), each with `set search_path = ''`, execute revoked from
  `public`/`anon` and granted to `authenticated`, acting only for `auth.uid()`. No insert, update or delete grant for
  anyone; explicit `select` grants per ADR 0018's grant rule.
- Reads: `select` is granted to `authenticated`, but the only RLS policy on both tables is **members of the
  studio**, so guests get no rows from the table (RLS filters rows, not columns, so a guest policy would expose
  `actor_id` and `recorded_by`). Guests read status, display names, notes and their own action ids through a definer
  function (`public.project_review_status(project_id)`, one row per track; was `song_review_status(song_id)`; since #292 each open change request comes back as its name and recorder, with no note) that never returns `actor_id` or `recorded_by`: who recorded a review shows to guests only as "the studio" (members see the recorder's display name, and the live approvals' ids to withdraw one, #178). Like the write
  functions it sets `search_path = ''`, has execute revoked from `public`/`anon`, and returns nothing unless
  `private.can_access_song(song_id)` holds for `auth.uid()` (a member, or a guest with an active grant), so a revoked
  guest sees nothing, as ADR 0005 requires. The approval record (#235) is a second guest read path,
  `public.project_approval_record(project_id)`, with the same hardening and access check: every approval and change
  request with its withdrawal, names, recorder labels and file hashes. Overall notes in it follow one rule (RG,
  2026-12-02): studio members see every note; a guest sees only the notes of their own reviews (their own session's
  `actor_id`, never one a member recorded), because the field is written as a "Note to the studio". A guest whose
  session changes (cleared cookies, another device) no longer sees their earlier notes. pgTAP proves a guest
  selecting the table directly gets zero rows, and that this fails if a guest select policy is added.
- Song status (In review, Changes requested, Approved, Approved · changes requested, Approved vN · vM in review; the read
  function returns the open requests next to the status) and the project's stage and
  "whose turn" are **derived** from the log, the current pointer and comments by a read function or view, not stored.
  The dashboard that shows them is its own story.

### Emails (ADR 0014)
- The studio gets **one email per submitted review** ("J.: 3 approved, 1 needs changes", with the note and, per
  change request, the track's open comment count and a link), and a
  distinct one when **every track on the project is approved** ("All 5 tracks approved"). Built in #171 (ADR 0014 point 8): the review that
  approves the last track sends only the "all approved" email; it goes once per transition (again after a new mix or a
  withdrawal); a review a member records isn't emailed to that member. There are no receipts to a typed address, because guests give no email.
- "A new version is ready" emails to clients and per-link options (password, close on a date, comments off, no
  version emails, the message to the client) are later stories.

## Alternatives considered
- **ADR 0015, one designated approver per song through a personal first-claim link:** protects against a forwarded
  link but encodes one decision rule, needs a second access path next to `song_access`, receipts to an unverified
  address and a long trust model, and gives an EP five approver links. Superseded.
- **Actions as they happen (an Approve or Request changes button, one email each):** simplest, but feedback trickles in
  and the engineer can't tell when a client is done. Was this ADR's first draft.
- **A checklist of tracks to approve at once:** replaced by per-track verdicts inside the review, which also carry
  change requests. Ryan chose the checklist on 2026-11-25, then the review.
- **"Approve this track" or "Approve all", as one competitor does:** two buttons, but approving 3 of 4 tracks takes
  three separate actions, and it doesn't batch feedback.
- **Review rounds with draft comments and a counted limit ("Round 3 of 3"):** the strongest forcing function, but it
  changes how comments work (drafts until submit, ADR 0013), is a bigger build, and is another tool's core feature,
  where a half-done version loses. Submitted reviews keep the door open: rounds can be added on top later.
- **Consensus or decision-maker rules (#157):** a band's politics differ from band to band; recording who approved
  is enough for now. #157 stays a `later` design question.

## Consequences
- Much less to build than ADR 0015: no `approver_links`, `song_approvers`, `/a/[token]`, first-claim logic, approver
  preview function or receipts. #169 is closed; #93 is rewritten to this ADR (submit a review) and absorbs #172 (request changes);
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
- pgTAP proves: a guest with an active grant submits a review approving the current version; a submission with any
  stale or non-current version is refused whole; a note-only review on a project the caller can't access, a verdict for a
  song of another project, and a granted song passed with a foreign `project_id` are refused; approve v3, approve v4,
  make v3 current → the track is approved and the newest approved version is v4; approve v3, request changes on v4, make v3 current → approved,
  with no open request; with v4 current, A approves v4 and B requests changes on v4 (and in the other order) →
  Approved, with B's request still reported open; a request_changes verdict with no comment by the caller on that version (with or without an overall note), and an empty review, are refused (a comment by someone else, or on another version,
  doesn't count; the caller's resolved comment does);
  deleting that comment after submit leaves the request open (checked at submit only);
  a guest of another song, a revoked guest and `anon` can't act; a member can't submit a review without the record path, and
  the record path stores `recorded_by`; withdraw of a named approval works for the guest who made it and for a member, and for no one else; with the link's
  switch off a guest can't submit any review or withdraw (#639); with two
  approvals of one version, the earlier counts and withdrawing it promotes the later one, and withdrawing the newer of two versions' approvals moves the
  newest approved version back; a member who also holds a `song_access` grant can't use the guest functions;
  direct writes to `review_submissions` and `review_actions` are refused; guests can't read other people's
  `actor_id`; `project_review_status` returns nothing to a guest of another song or a revoked guest (fails when its access check
  is removed), raises permission denied (42501) for `anon` (proves execute is revoked), and never returns `actor_id`
  or `recorded_by`; deleting a song with actions succeeds. Each fails when its check is loosened. E2E keeps one tamper test:
  a guest calling `submit_review` with a song they have no grant on is refused.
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
| 2026-11-25 | Approve and request changes become one **submitted review** over the project (a verdict per track, Approve all shortcut, one note, live comments), replacing the checklist; `review_submissions`, `submit_review` and `record_review_for_client` replace `batch_id`, `approve_versions`, `request_changes` and `record_approval_for_client`; a track is approved only when its current version is; one email per review; no rounds now. | Ryan chose "Submit review" (2026-11-25) after comparing actions, rounds and a middle path: batched feedback without racing a competitor on rounds (PR #225). |
| 2026-11-25 | `submit_review` authorization: access to the project, a grant on every song in the verdicts, and every verdict's song belongs to the project, else refused (covers note-only reviews); status reads the current version's counting approval, and `songs.approved_version_id` is only a display cache of the newest approved version; pgTAP cases added; ADR 0014 amended for one email per review. | Claude review on PR #225 (2 medium, 1 low). |
| 2026-11-25 | A change request is open while the version it named is current (as approval); when the current version has both, Approved wins and the request shows beside it. | Claude review on PR #225 (2 low). |
| 2026-11-25 | Status list adds "Approved · changes requested"; pgTAP case for an approval and a request on the same current version. | Claude review on PR #225 (1 low). |
| 2026-11-25 | "Access to the project" is a project grant (ADR 0017); Ryan confirmed Approved wins when the current version has both an approval and a change request. | ADR 0017 (#89); Ryan in the approvals thread. |
| 2026-11-26 | Built (#93): the read function is `project_review_status(project_id)`, one row per track, so a review page makes one call; `submit_review` takes the display name as an argument; `file_sha256` stays null until #170; stale versions raise SQLSTATE `MX409`; `record_review_for_client` and studio emails stay in #178 and #171. | Building #93 (PR for #93). |
| 2026-11-26 | A change request carries its own **track note** (`review_actions.note`, required on `request_changes` rows only) and the overall note becomes optional; Approve all also overrides Request changes, with Undo; `project_review_status` returns each open request's note. How the studio sees track notes is decided in #93's mockups. | Ryan's review of the built sheet (option Y, 2026-11-26): a note per track reads as a to-do list for the studio. |
| 2026-11-26 | `mix_versions.sha256` is storage-verified when written by `finishUpload`: the browser hashes the file before the upload, the hash is signed into the presigned PUT (`x-amz-checksum-sha256`), storage refuses bytes that don't match, and `finishUpload` saves storage's checksum (HeadObject) only if it equals the signed one. A reused upload URL can only rewrite the same bytes. Scope: a member calling the API directly can still insert any well-formed hash (as with `object_key`), so in a dispute it is the studio's storage-checked claim, not proof against the studio; closing that would need a server-only writer (a service-role key), which PROJECT.md rules out. `submit_review` copies it into `review_actions.file_sha256` in #250; rows before that keep null. | Claude review on PR #245 (1 medium): a browser-supplied hash, or a file swapped through the still-valid URL, would let the record quote a hash of a different file. Ryan chose storage verification (2026-11-26, PR #245). |
| 2026-11-27 | `review_actions.file_sha256` is filled by a BEFORE INSERT trigger from `mix_versions.sha256`, for every writer (`submit_review`, `withdraw_approval`, later `record_review_for_client`); a value a writer passes is overwritten. Rows written before it, and versions uploaded before #170, keep null. | #250: the record must quote the hash the upload stored (#170, PR #245); a trigger covers every writer without copying function bodies (PR for #250). |
| 2026-11-27 | Built (#178, mockup A): `record_review_for_client(project_id, verdicts, note, client_name, arrived_via)` takes the same verdicts as `submit_review`, needs membership of the project's studio (no grant), stores `recorded_by` on the submission and every action, and doesn't re-add the same client's live recorded approval. New `review_submissions.arrived_via` (`email`, `text`, `call`, `in_person`; only on recorded reviews). `project_review_status` adds `approved_recorder` and a `recorder` per change request (the recorder's display name for members, "the studio" for guests, never `recorded_by`) and, for members only, `live_approvals` (ids and names) for the studio's Withdraw. | #178: RG picked the full review (A) over approvals only (B) on 2026-11-27; guests must see that a review was recorded, not by whom (PR for #178). |
| 2026-11-27 | Built (#171): one email per review, or one "all approved" email when the review approves the last track (once per transition, again after a new mix or a withdrawal); no review email to the member who recorded it. | Approved #171 mockups (Ryan, 2026-11-27). |
| 2026-11-29 | Track notes removed: comments are the one channel for what should change, and a review is the verdict per track plus the optional overall note. `review_actions.note` is dropped (no data migration: production holds test data). A Request changes verdict needs a comment by the caller on that track's current version, or the overall note, checked at submit only (a comment deleted later can leave a request with no reason; accepted). `project_review_status` returns each open request's name and recorder, with no note. Open comments = unresolved comments by anyone on the current version; emails show each change request's open comment count instead of its note. | Ryan (2026-11-28): track notes with times duplicated comments; reviewers couldn't tell which to use, and the engineer's fix list was split, only half of it resolvable. Reverses the 2026-11-26 track-note row (option Y). #292. |
| 2026-12-02 | `project_approval_record` added as a guest read path; overall notes in it: members see all, a guest only their own. | #235 approval record; RG chose "own notes only" (PR #382 review). |
| 2026-12-03 | The newest approved version is computed by `project_review_status` on read; `songs.approved_version_id` and `recompute_approved_version` are dropped. Status rules unchanged. | ADR 0023 S3 (#374): a stored copy every writer had to remember to recompute, read by one function. |
| 2026-12-05 | Delivery sends the approved version (or its marked delivery render) by default, not the current one. | ADR 0025, built in #103. PR #560 |
| 2026-12-10 | Request changes needs the reviewer's own comment on that track's current version; the overall note no longer stands in for it, except for a guest whose link has comments off. Same for recorded reviews (the member's comment). A review with nothing picked and no note says "Approve or request changes on at least one track, or add an overall note." (single: without "on at least one track"). | RG, 2026-12-10 (#637): one overall note covering every request was convoluted for clients; picked "Comment on that track" by card. PR #638. |
| 2026-12-13 | One switch for comments and reviews: with a link's switch off its clients can't submit a review or withdraw an approval (`can_review_project`), and the comments-off exception of 2026-12-10 is gone, so the overall note never stands in for a comment. Members still record reviews for the client. Existing links with comments off became listen-only. | #639 (RG 2026-12-10: comments off but reviews on made little sense). PR #657 |
| 2026-12-15 | Status line corrected to Accepted. | Ryan accepted it in PR #225; the file and index still said Proposed (rule audit R4, #705). |
| 2026-12-24 | `project_review_status` also returns the caller's own latest verdict on the newest version they reviewed, up to the current one (`my_last_verdict`, `my_last_version_number`, `my_last_verdict_at`). Same function and access check; only the caller's own rows, never one recorded for them. | #927: a returning client is told which track has a new mix, and guests read reviews only through this function. |
