# 0025. Delivery: a pinned release of files, and a per-project choice of what clients hear before it

- Status: Proposed
- Date: 2026-12-03
- Decided by: not yet (drafted by AI from spike #357 for Ryan to decide; open questions in the spike)
- Spike: [#357](https://github.com/rgildea/mixdown/issues/357), write-up in `docs/specs/357-delivery/README.md`
- Amends, if accepted: ADR 0003 (preview copies, extra files, which object a client may have signed), ADR 0012
  (the Download row), ADR 0016 (deletes refused while an active delivery lists the version), ADR 0014 (a "files are ready" email under the client opt-in), ADR 0020 ("Delivery sends current
  versions"), ADR 0021 (a lossy copy per version now, not "later")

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
**Each project chooses what clients get before release: Open (lossless, Download of the current version, today),
Listen only (lossless, no Download, honour-system and said so), or Preview until release (a lossy preview copy, no
Download; the only real lock). Require payment forces Preview. A release is a pinned list of files, one chosen version
per track (approved by default) plus extra files, each with its SHA-256, recorded as an append-only delivery that can
be withdrawn or replaced, never edited.**

Details:
- **Client access setting:** `projects.client_access` (`open` default | `listen` | `preview`), set by a definer
  function, members only. It replaces #427's per-link switch: delivery is per project, and every link reaches the same
  files (ADR 0017).
- **Preview copy:** made at every upload in the engineer's browser Worker, AAC-LC in MP4 via WebCodecs at 192 kbit/s
  (bit rate pending Ryan), with a WASM MP3 encoder as the fallback where AAC encoding is missing (Firefox, desktop
  Linux). Columns `preview_object_key`, `preview_size_bytes`, `preview_sha256`, `preview_codec` on `versions` (all or
  none; key in the version's own folder, `….preview.m4a` / `.mp3`). The copy's timeline must line up with the
  original's (encoder delay written as an edit list, or offset by the player) so a switch at the same spot (#159) holds.
  Setting `preview` is refused while any current version lacks a copy. On a `preview` project, inserting a version
  without a copy is refused (whatever the browser or a raw API call sends), and a client asking for any version with
  no copy (an older one, say) gets `none`, never `original`: the lock never falls back to the master. pgTAP: a client
  on a `preview` project asking for a version without `preview_object_key` gets `none`.
- **Which object signs:** a definer function `private.client_audio(version_id)` returns, for the caller, `original`
  (the original, or an AIFF's FLAC copy, as now), `preview`, or `none`. Members always get `original`. Clients get
  `original` on `open` and `listen` projects and for versions in the active, paid-or-free delivery; `preview`
  otherwise. Playback and download routes sign only what it returns; download additionally needs `open`, or the
  version in the active delivery. The rule lives in Postgres (ADR 0023).
- **Delivery:** `delivery_files` (extras: any type, up to 2 GB each, 20 GB per project, replaced not versioned,
  downloaded only, `Content-Disposition: attachment`), `deliveries` (payment `free` | `required` chosen explicitly, no
  default; `released_by/at`, `paid_at`, `paid_marked_by`, `withdrawn_at/by`, `replaced_by`; one active per project by a
  partial unique index), `delivery_items` (exactly one of a version or a delivery file, with file name, size and SHA-256
  copied at release). Writes only through definer functions (`release_delivery`, `withdraw_delivery`,
  `mark_delivery_paid`).
- **Which versions:** each track defaults to its newest version with a counting approval (ADR 0020), else its current
  version; the studio can pick any version or leave a track out. Unapproved picks warn, never block.
- **Require payment and Preview, in the database:** `release_delivery` with payment `required` refuses unless the
  project is on `preview`, and `set_client_access` refuses to leave `preview` while the active delivery is required and
  not yet paid. Otherwise "Ready once paid" could sit over a lossless stream. pgTAP covers both refusals.
- **Deletes (amends ADR 0016):** deleting a track or version that the active delivery lists is refused by the delete
  functions and policies, and the dialog says why ("Withdraw or replace the delivery first"). Once that delivery is
  withdrawn or replaced, the delete goes ahead as today; its `delivery_items` keep their rows with `version_id` set
  null and the copied file name, size and SHA-256, so the record still says what was delivered. Extra files follow the
  same rule. pgTAP: deleting a delivered version is refused while its delivery is active, and allowed after withdraw,
  leaving the item's name and hash.
- **After release:** a new upload changes nothing in the delivery. Releasing again makes a new delivery that replaces
  the active one. Withdrawing stops new downloads at once; the record keeps both events.
- **Downloads of delivery items** are signed only after a definer function checks the delivery is active (and paid if
  required) and writes a `delivery_downloads` row (caller, display name, item, time), so the delivery log (#360) needs
  no other write path.
- **Email:** one "files are ready" email per release to the addresses clients opted in with (#262), once that opt-in's
  wording covers delivered files (ADR 0014 amendment with the email story).
- **Zip (#384):** built in the browser from presigned GETs, stored entries, ZIP64; per-file downloads on phones.

## Alternatives considered
- **Social gate only (lossless for everyone, release as a convenience):** $0 and keeps lossless everywhere, but
  "Require payment" would promise a lock that isn't there. Kept as the Open and Listen only modes.
- **Preview for every client on every project until release:** a real lock everywhere, but every client loses lossless
  listening, which most studios never asked to trade.
- **Preview until approval, lossless after:** approval would unlock the master, against "approval doesn't release
  files" (#228).
- **A 16-bit/44.1 lossless preview, an audible watermark, or 30-second clips:** CD quality is a releasable master; the
  other two get in the way of judging a mix.
- **Server-side encoding (#63) or a Cloudflare Worker for zips:** a deployed service with its own monthly cost (a
  Workers paid plan is $5/month) for what browsers already do at beta scale.

## Consequences
- Lossless listening stays the default. A studio that locks a project trades its clients' listening quality on that
  project, until release, knowingly.
- A preview copy doesn't stop a client recording the music; it keeps the master-quality file back. The UI says so.
- Every upload encodes a second copy: a few seconds on a desktop, longer on a phone (the AIFF encode ran at 3.7 MB/s on
  an iPhone); the upload row shows it.
- The same copy can later serve the "data saver" switch for weak connections (ADR 0021).
- **Recurring cost:** R2 storage only, $0.015/GB-month; the first 10 GB per account each month are free, and the
  figures here are gross, before that. Previews ~7 MB per 5-minute version (~$0.11/month per 1,000 versions); extra
  files about $0.17/month for an album with stems (~11 GB). Class A/B operations stay within the free monthly allowances at beta scale. No new service.
- #92's download stays as the Open mode. #427 folds into the setting. #103, #358, #359, #384, #94 and #360 are rewritten
  from this ADR once it's accepted.

## Changelog
| Date | Change | Why |
|---|---|---|
| 2026-12-03 | Created (Proposed) from spike #357. | Epic #228 needs a release step that is honest about what it locks (feature comparison, gap 1, options B and C). |
| 2026-12-03 | Added: deletes of delivered versions refused while the delivery is active (amends ADR 0016); no preview copy means `none`, never the original; Require payment and Preview enforced by the functions; costs stated gross. | Claude review of PR #450 (2 medium, 2 low). |
