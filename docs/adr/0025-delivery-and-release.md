# 0025. Delivery: a pinned release of files, and a per-project choice of what clients hear before it

- Status: Accepted ("The client says they've paid" amendment, #728, accepted 2026-12-23)
- Amended by: [ADR 0026](0026-audio-worker-in-the-app.md) (2026-12-05): the preview copy is made by a server worker, always AAC. The browser encoder, the MP3 fallback and `preview_codec` are dropped; the text below says so (#455).
- Date: 2026-12-03
- Decided by: Ryan (2026-12-03, answers to the nine questions in spike #357; drafted by AI)
- Spike: [#357](https://github.com/rgildea/mixdown/issues/357), write-up in `docs/specs/357-delivery/README.md`
- Amends (each with the story that builds it): ADR 0003 (preview copies, extra files, which object a client may have
  signed), ADR 0012 (the Download row), ADR 0014 (a "files are ready" email under the client opt-in), ADR 0016
  (deletes refused while an active delivery lists the file), ADR 0020 ("Delivery sends current versions"), ADR 0021
  (a lossy copy per version now, not "later")

## Context
Epic #228 needs a delivery step after approval, for the private beta (#145). Its principles (approvals product review,
2026-11-25): delivery is its own step, the engineer releases; free is an explicit choice, never an empty price field;
payment is opt-in per project; Mixdown takes no fee. The feature comparison (2026-12-03) adds: release the **approved**
version, not the current one, and name the file by its hash from the approval record (#235).

The hard part: since ADR 0021 every listener streams the original file. The playback route signs it for anyone with an
active grant, so a client can save the master whatever a download button says. A release gate, a payment gate (#94) or
a download switch (#427) is honour-system until clients stream something else. Lossless listening for clients is what
Sprint 7 built and what the listening story leans on.

## Decision
**Each project chooses what clients get before release: Listen only (lossless, no Download: friction, said plainly;
the default), Open (lossless, plus Download of the current version, opted into with a caution), or Preview until release (a lossy preview copy, no
Download; the only real lock). Require payment works on Listen only or Preview, never Open. A release is a pinned list
of files, one version per track (the approved one by default, another by the studio's choice) plus extra files, each
with its SHA-256, recorded as an append-only delivery that can be withdrawn or replaced, never edited.**

Details:
- **Client access setting:** `projects.client_access` (`listen` default | `open` | `preview`), set by a definer
  function (`set_client_access`, #427), members only. It replaces #427's per-link switch: delivery is per project, and every link reaches the same
  files (ADR 0017). Defaulting to `listen` changes #92: clients download before release only when the studio opts in.
  `client_access` and `payment_required` aren't backfilled: existing projects are pre-beta test data (Ryan, 2026-12-03),
  so they take the column defaults. `first_shared_at` is backfilled from each project's oldest link, so a project shared
  before #427 reads as answered ("No") rather than a draft (Ryan, 2026-12-06).
- **Set up when the project is first shared, not when it's created** (Ryan, 2026-12-03): projects start by dropping
  files, so the questions come in the share card the first time the studio shares, and stay editable there.
  1. **"Get paid before files go out?"** No preselected answer in the card (stored as `projects.payment_required
     boolean not null default false`, the intent; the release dialog starts from it). It doesn't change what clients hear.
  2. **"What do clients hear?"** Full quality, whatever the first answer (#849), or the lower-quality preview: both
     always shown. Full quality with Get paid carries one line saying the stream can still be saved.
  3. **"Allow downloads before release?"** Default no; yes shows a caution. The switch is disabled whenever
     question 1 is Yes (Require payment never pairs with Open), with a quiet hint that turning off "Get paid" allows
     downloads (copy settled in #427's mockup); hidden while clients hear the preview.

  The answers map onto the three values: lossless with downloads = `open`, lossless without = `listen`, preview =
  `preview`. The database refuses the pair `payment_required` with `open` (a check constraint). A project that has never
  had a share link is a draft: `projects.first_shared_at` is set by a trigger when its first link is inserted, by any
  path (the raw API included), and never cleared, so revoking every link doesn't make it a draft again. Members have no
  update grant on `projects.first_shared_at`, `payment_required` or `client_access`, so the trigger function is
  `security definer` (pinned `search_path`, fills only a null), and one definer function (members only) writes
  `payment_required` and `client_access` together, so the check never sees half a change. pgTAP proves a member's link
  insert sets `first_shared_at` and a member's direct update of these columns is refused. This feeds the project stages of "whose turn" (#229:
  draft, in review, changes requested, approved, delivered).
- **Client preview:** one per version, AAC-LC in MP4 at 192 kbit/s, for every upload. Made on the server by the audio
  worker (ADR 0026, #455) from the original after it is saved; no MP3 fallback and no browser encoder. A version over
  3 hours gets none, so on a Preview project clients don't get it (ADR 0026, point 8). Columns
  `preview_object_key`, `preview_size_bytes`, `preview_sha256` on `versions` (all or none; key in the version's own
  folder, `….preview.m4a`; set once, written only by the worker's key-gated `audio_finish_preview`). ffmpeg writes the
  encoder delay as an edit list, so the preview's timeline lines up with the original's and a switch at the same spot
  (#159) holds (tested within 10 ms). Screens say "preview", never "preview copy" (Ryan, 2026-12-05).
  Loudness matching is unchanged: the copy plays through the same `GainNode` with the original's measured gain.
- **The lock never falls back to the master:** setting `preview` is refused while any current version lacks a copy; on
  a `preview` project a version without a copy plays for members only, and a client asking for it gets `none`, never
  `original`. pgTAP: a client on a `preview` project asking for a version without `preview_object_key` gets `none`.
- **Which object signs:** a definer function `private.client_audio(version_id)` returns, for the caller, `original`
  (the original, or an AIFF's FLAC copy, as now), `preview`, or `none`. Members always get `original`. Clients get
  `original` on `open` and `listen` projects and for versions in the active, paid-or-free delivery; `preview`
  otherwise. Playback and download routes sign only what it returns. A client **download** additionally needs either
  `open` (the current version, #92), or the version in the active delivery **with the delivery free or paid**: a
  delivered version downloads through the same definer function as every delivery item (below), so there is one gate.
  While a delivery is active, #92's route also goes through that function when the current version is in it, so every
  download of a delivered file is logged, whatever the mode. Streaming stays as the mode says: on `listen`, an unpaid client still
  streams lossless, which is what Listen only means. The rule lives in Postgres (ADR 0023). pgTAP: a client on a
  `listen` project with an active, required, unpaid delivery gets no download of a delivered version.
- **Delivery:** `delivery_files` (extras: any type, up to 2 GB each, 20 GB per project (the files in its list), replaced
  not versioned (a file of the same name replaces it), downloaded only, `Content-Disposition: attachment`, uploaded with
  one PUT that retries by itself, ADR 0003, to `{workspace_id}/{project_id}/files/{uuid}`; Remove, or a same-name upload,
  on a file the active delivery lists takes it out of the list and the next release and keeps it for that delivery,
  deleting it once no active delivery lists it, #358), `deliveries` (payment `free` |
  `required` chosen explicitly, no default; `released_by/at`, `paid_at`, `paid_marked_by` (each mark and unmark logged in `delivery_payments`; a release that
  replaces a paid delivery and requires payment starts paid, #94), `withdrawn_at/by`,
  `replaced_by`; one active per project by a partial unique index), `delivery_items` (a `kind`, `version` or `file`, and
  the matching reference: required at release, `on delete set null` afterwards, never the other kind's; the file name, size and SHA-256 copied at release; and, when it stands for a different approved
  version, that version's id (`on delete set null`) with its name and SHA-256 copied too, so the record keeps both
  hashes whatever is deleted later). Writes only through definer functions (`release_delivery`, `withdraw_delivery`, `mark_delivery_paid`; the
  render mark through `mark_delivery_render`). An item copies the approved version's id, number, name and SHA-256
  whenever its track has a counting approval, also when that is the delivered version itself.
- **Which versions (amends ADR 0020):** each track defaults to its newest version with a counting approval, else its
  current version. The studio can deliver another version instead, at release (any version of the track) or at upload
  (`versions.delivers_for_version_id`, `on delete set null`, marks a new version as the delivery render of an approved one: a re-render for
  crossfades or gapless albums, new tags, a conversion); a marked version is that track's default. The record shows the
  approved file and the delivered file, both by hash. Unapproved tracks warn, never block. A delivery render doesn't
  become the current version: Upload vN on an approved track asks first, and a version saved as a render never becomes
  current, not even briefly (#585); marking the current version through the API gives "current" back to the version it
  stands for (#103).
- **Require payment, in the database:** `release_delivery` with payment `required` refuses on an `open` project (built
  with `client_access` in #427; #103 ships without it), and
  `set_client_access` refuses `open` while the active delivery is required and not yet paid; the check constraint
  above refuses `open` while `payment_required` is set. On `listen` the UI says
  plainly that clients hear full quality before paying. pgTAP covers all three refusals.
- **The client says they've paid (#728):** while the active delivery is waiting for payment, a client can press
  **I've paid**. It tells the studio and unlocks nothing: Mark as paid stays the only step that opens the downloads.
  - **What is stored:** `deliveries.payment_claimed_at`, and `payment_claimed_name`, the client's display name copied as
    the download log does (null if they never gave one). No amount, method or reference. A check allows a claim only on
    a `required` delivery that isn't paid.
  - **Who writes it:** only `claim_delivery_paid(p_delivery_id)` (definer), for a caller with a live grant on the
    project. A studio member is refused (42501), so is a withdrawn or replaced delivery (MX410) and a free one (22023).
    It locks the project row, as `mark_delivery_paid` does. One claim per delivery, whoever presses: a second press, by
    the same client or another one, changes nothing, and so does a press after the studio marked it paid.
  - **Who reads it:** members read the delivery's row. A client gets only the time, through `client_delivery`, so
    everyone on the link sees that the studio was told and nobody is asked to press again.
  - **When it ends:** Mark as paid clears it. So does **Payment hasn't arrived** (Ryan, 2026-12-23): a member clears the
    claim (`clear_payment_claim`), the delivery waits for the client again, and they can press I've paid later. It sends
    the client nothing, and the words beside it say so: missing money is a conversation the studio has itself. If the studio later marks the delivery unpaid, it waits for payment with
    no claim, and the client can press again. Releasing again with Require payment keeps the claim, as it keeps paid:
    a client who paid shouldn't have to say it twice. A withdraw ends it, and the next release starts without one.
  - **No undo and no confirm step:** a mistaken press costs the studio one email and a look at their account.
  - **The locks don't read it.** `client_audio`, `version_audio`, `download_delivery_item`, `set_client_access` and the
    `locked` state are unchanged. pgTAP, through the API roles: after a claim, a client still gets MX402 on a download
    and the preview on a Preview project; a client can't claim another project's delivery, or through a revoked,
    closed or locked link; no role can write the columns directly.
- **Deletes (amends ADR 0016):** deleting a track, version or delivery file that the active delivery lists is refused
  by a `before delete` trigger on each of those tables. **Deleting a project with an active delivery is refused by a
  `before delete` trigger on `projects` itself**, which fires before any cascade, so the order in which Postgres runs
  the project's cascades (tracks, versions, deliveries) can't matter; projects are deleted by a plain RLS delete today,
  so only a trigger holds against the raw API. The dialogs check first, so they can say "Withdraw or replace the
  delivery first". Once the delivery is withdrawn or replaced:
  - deleting a track, version or delivery file goes ahead as today; the `delivery_items` rows stay, with `version_id`
    or `delivery_file_id` set null and the copied names and hashes, so the record still says what was delivered;
  - deleting the project deletes its deliveries, items and download log with it (`on delete cascade`), like
    everything else in the project (ADR 0016's hard delete).

  pgTAP: with an active delivery, deleting a delivered version, its track, and its project (through the raw API as a
  member) are each refused; after withdraw, the version delete succeeds and the item keeps its name and hash, and the
  project delete succeeds and removes the deliveries.
- **After release:** a new upload changes nothing in the delivery. Releasing again makes a new delivery that replaces
  the active one. Withdrawing stops new downloads at once; the record keeps both events.
- **Downloads of delivery items** (delivered versions included) are signed only after a definer function checks the delivery is active (and paid if
  required) and writes a `delivery_downloads` row (caller, display name, item, time), so the delivery log (#360) needs
  no other write path. The payment check holds clients only: the studio's members download their own files whatever
  the payment. The log keeps one row per person and file per minute, so a retry or a loop can't inflate it.
- **Email:** one "files are ready" email per release to the addresses clients opted in with (#262), whose opt-in is
  widened to "new versions and delivered files" (ADR 0014 point 12: sent 10 minutes after release, nothing on
  withdraw, again when a paid delivery is marked paid).
- **Zip (#384):** built in the browser from presigned GETs, stored entries, ZIP64; per-file downloads on phones.
- **Archived projects** may later move their audio, previews and extras to R2 Infrequent Access (a later story).

## Alternatives considered
- **Social gate only (lossless for everyone, release as a convenience):** $0 and keeps lossless everywhere, but no
  studio could keep the master back. Kept as the Open and Listen only modes.
- **Preview for every client on every project until release:** a real lock everywhere, but every client loses lossless
  listening, which most studios never asked to trade.
- **Preview until approval, lossless after:** approval would unlock the master, against "approval doesn't release
  files" (#228).
- **A lossless copy of every file:** the same audio in another file; it hides the original's name, tags and hash, and
  stops nothing.
- **DRM (Widevine, FairPlay, PlayReady):** more friction, but decoded audio can still be captured on the listener's
  machine; encrypted media can't pass through Web Audio, so loudness matching breaks; it needs segmented streaming
  (rejected in ADR 0021), a paid licence service and Apple approval for FairPlay (Ryan agreed: no DRM, 2026-12-03).
- **"I've paid" unlocks the files by itself, or after a few days without an answer (#728):** the lock would then hold
  only for clients who are honest about paying.
- **A table of claims, one row per press (#728):** a history nobody has asked for. One fact on the delivery answers
  "were we told?".
- **A 16-bit/44.1 lossless preview, an audible watermark, or 30-second clips:** CD quality is a releasable master; the
  other two get in the way of judging a mix.
- **Require payment forcing Preview** (the first draft): an honest lock, but Ryan expects paid studios on Listen only
  by default; Listen only plus a plain callout is the friction other tools sell.
- **A Cloudflare Worker for zips:** a deployed service with its own monthly cost (a Workers paid plan is $5/month) for
  what browsers already do at beta scale.

## Consequences
- Lossless listening stays the default. A studio that locks a project trades its clients' listening quality on that
  project, until release, knowingly.
- A preview copy doesn't stop a client recording the music; it keeps the master-quality file back. The UI says so.
- A claim makes it the studio's turn (#229) until they answer it: Mark as paid, or Payment hasn't arrived. (#728)
- "I've paid" is what somebody with the link said, not proof. Anyone the link was forwarded to can press it, so the
  words say "says they've paid", never "paid". (#728)
- The privacy notice (`/terms`) lists the claim, so #728 bumps `TERMS_VERSION` and engineers accept once more (ADR 0032).
- Every upload makes a client preview on the server: some seconds after the upload, while the row says it is being
  made; Preview clients can play the version once it exists. The engineer can close the tab once the original is up.
- The same copy can later serve the "data saver" switch for weak connections (ADR 0021).
- Extra files upload with ADR 0003's single PUT (up to 5 GiB in R2), which retries a failed upload from zero by
  itself (#21). Resumable multipart uploads were weighed and rejected (ADR 0003, 2026-12-05).
- **Recurring cost:** R2 storage, $0.015/GB-month; the first 10 GB per account each month are free, and the figures
  here are gross, before that. Previews ~7 MB per 5-minute version (~$0.11/month per 1,000 versions); extra files
  about $0.17/month for an album with stems (~11 GB). Class A/B operations stay within the free monthly allowances at
  beta scale. The server worker (ADR 0026) adds no fixed fee on Vercel Pro: about $0.0003 of compute per five-minute
  upload (about $0.03 a month per 100 uploads).
- #92's download stays as the Open mode. #427 folds into the setting. #103, #358, #359, #384, #94, #360 and #21 are
  rewritten from this ADR.

## Changelog
| Date | Change | Why |
|---|---|---|
| 2026-12-03 | Created (Proposed) from spike #357. | Epic #228 needs a release step that is honest about what it locks (feature comparison, gap 1, options B and C). |
| 2026-12-03 | Added: deletes of delivered versions refused while the delivery is active (amends ADR 0016); no preview copy means `none`, never the original; Require payment and Preview enforced by the functions; costs stated gross. | Claude review of PR #450 (2 medium, 2 low). |
| 2026-12-03 | Accepted with Ryan's answers: option C, Open by default (Listen only later for studios with a payment account), 192 kbit/s, MP3 fallback, previews on a server if #451's cost fits #143, approved by default with studio overrides at release or upload (`delivers_for_version_id`), resumable uploads (#21) for extras, Infrequent Access for archived projects later; Require payment allowed on Listen only or Preview; project deletes refused while a delivery is active, by trigger; DRM and lossless copies recorded as rejected. | Ryan's answers in the #357 thread; the project-delete gap was a low on the second Claude review of PR #450. PR #450 |
| 2026-12-03 | Delivered-version downloads need the delivery free or paid and go through the delivery-item function; the project-delete refusal is a trigger on `projects`; a project delete after withdraw removes its deliveries; the approved version's name and hash are copied onto the item; `delivers_for_version_id` and `approved_version_id` are `on delete set null`. | Third Claude review of PR #450 (2 medium, 1 low), after Require payment was allowed on Listen only. PR #450 |
| 2026-12-03 | `delivery_items` keeps a `kind` so its reference can go null after a delete without breaking the check; #92's route logs downloads of a delivered current version too. | Fourth Claude review of PR #450 (1 medium, 1 low). PR #450 |
| 2026-12-03 | Default is Listen only (downloads before release are opt-in), not Open; the choice is made as two questions the first time a project is shared ("Get paid before files go out?", "Allow downloads before release?"), stored as `client_access` and `payment_required`; downloads are hidden while clients hear the preview; an unshared project is a draft (#229). | Ryan reframed the settings as a setup flow and agreed to Listen only by default (#357 thread). PR #450 |
| 2026-12-03 | Existing projects keep `open` when `client_access` lands; `payment_required` is not null (default false) and can't pair with `open` (check constraint; the downloads question hides when it's Yes); draft = no link ever, from `first_shared_at` set by a share-link trigger. | Fifth Claude review on PR #450: two mediums (backfill, payment with Open) and a low (draft vs links made by the raw API). PR #450 |
| 2026-12-03 | No backfill (existing projects are test data); the downloads switch is disabled, with a hint, while Get paid is Yes; the `first_shared_at` trigger and the `payment_required`/`client_access` writer are security definer. | Ryan's answer to the fifth review, and the sixth review's two lows. PR #450 |
| 2026-12-05 | Extra files upload with a single PUT that retries by itself, not resumably: resumable multipart uploads rejected (ADR 0003 amendment). | #529: R2 has no full-object SHA-256 for multipart; Ryan kept the storage-checked hash. PR #546 |
| 2026-12-05 | Built the release (#103): `deliveries`, `delivery_items` (kind `version` only until #358), `release_delivery`, `withdraw_delivery`, `mark_delivery_render` (marking the current version gives "current" back to the version it stands for), deletes refused with MX423; items numbered afresh (track positions can tie). `release_delivery` refusing Require payment on an `open` project moves to #427, with `client_access`. Marking paid (`mark_delivery_paid`) stays with #94. | Ryan, 2026-12-05: build #103 before #427, whose preview wording and Preview mode wait on other work. PR #560 |
| 2026-12-05 | Built the client's view (#359): `client_delivery`, `download_delivery_item` (MX410 withdrawn or replaced, MX402 unpaid), `delivery_item_for_version` so the player's Download of a delivered version goes the same way. Studio members are never held by Require payment (their downloads are still logged); the log copies the downloader's name and keeps one row per person and file per minute. Delivered versions streaming lossless on a Preview project moves to #427, with `client_access`. | Ryan, 2026-12-05 (card on #359); Claude review of PR #563 (player Download bypass, log names, log flooding). PR #563 |
| 2026-12-05 | Marked as amended by ADR 0026: the preview copy is made on the server by ffmpeg (AAC-LC, 192 kbit/s) for every upload; no browser encode, no MP3 fallback, no `preview_codec`. Body edits land with #455. | Spike #556: the browser encode failed on an iPhone and can't run in Firefox or on Linux. PR #558 |
| 2026-12-05 | The preview is made by the server's audio worker, always AAC at 192 kbit/s: the MP3 fallback, the browser encoder and `preview_codec` are dropped; the cost line becomes the worker's per-upload compute. | ADR 0026 (spike #556), accepted by Ryan. PR (this one) |
| 2026-12-06 | Built the client access setting (#427): `client_access`, `payment_required`, `first_shared_at` (trigger `share_links_mark_first_shared`), `set_client_access` (MX402 Open while unpaid, MX424 Preview while a current version has no preview), `private.client_audio` with `public.version_audio` returning the keys the pages and routes sign (a client on Preview without a preview gets 409, never the original), `release_delivery` refusing Require payment on Open (MX402). Released free versions stream lossless on a Preview project. Screens say "lower-quality preview". `first_shared_at` backfilled from each project's oldest link. | #427 builds the setting with the parts moved from #103 and #359; the backfill fixes a review low (Ryan OK). PR #567 |
| 2026-12-06 | Built extra files (#358): `delivery_files`, `add_delivery_file` (caps MX413), `remove_delivery_file`, `take_removed_delivery_files`; a file the active delivery lists is never deleted (MX423 trigger): Remove and a same-name upload set `removed_at`, and it goes once no active delivery lists it. Releases list the files after the tracks. | Ryan, 2026-12-06 (card): swapping stems on Release again shouldn't need a withdraw. PR #568 |
| 2026-12-07 | Built marking paid (#94): `paid_at`/`paid_marked_by` written only by `mark_delivery_paid` (members; MX410 withdrawn or replaced, 22023 free), every mark and unmark logged in `delivery_payments`; paid unlocks wherever free did (`client_delivery`, `download_delivery_item`, `version_audio`, `client_audio`, `set_client_access`); a release that replaces a paid delivery and requires payment starts paid. | Ryan, 2026-12-07: pulled #94 into Sprint 12 and approved the mockups with "paid carries over" (a fixed master shouldn't re-lock a client who paid). PR #571 |
| 2026-12-07 | Email bullet points at ADR 0014 point 12 (no change to this decision). | The files-ready email amendment (#579). PR #587 |
| 2026-12-08 | A delivery render is declared before it uploads (#585): Upload vN on an approved track asks "the file to deliver instead of vM" or "a new mix for review"; `finishUpload` saves `delivers_for_version_id` with the version and `versions_make_current` skips it, so it never becomes current. The question after the upload and its `markDeliveryRender` action went; `mark_delivery_render` stays for the API. | Flow review #541 finding 1 (approved by Ryan 2026-12-07): the track flipped into review and back, and a client could see it in between. PR #599 |
| 2026-12-21 | Clients hear full quality by default even when the studio gets paid first; the preview is a visible second choice ("What do clients hear?"), and the caution box became one quiet line. Existing projects keep their settings. | #849: RG found it wrong to lead with full quality and then default paid projects to the preview. Accepted cost: before paying, a client could save what the player streams. RG accepted it on 2026-12-21. PR #850 |
| 2026-12-23 | Proposed: a client can say they've paid (`payment_claimed_at`, `payment_claimed_name`, `claim_delivery_paid`); it tells the studio and unlocks nothing, Mark as paid clears it, a re-release that requires payment keeps it. | #728, pulled into Sprint 20 by Ryan so the "whose turn" design (#229) can rely on it. |
| 2026-12-23 | "The client says they've paid" Accepted, with Payment hasn't arrived (`clear_payment_claim`) added: it clears the claim without emailing the client. | Ryan, on the #728 decision card: without it, a claim whose money never came stayed the studio's turn. PR #943 |
