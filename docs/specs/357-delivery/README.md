# Spike: delivery and release (#357)

- Date: 2026-12-03 (Sprint 10, alongside epic #354). Docs only: no app code or schema changed.
- Epic: #228 (Delivery). Feeds #103, #358, #359, #384, #427, #360, #94.
- Decision draft: [ADR 0025](../../adr/0025-delivery-and-release.md) (Proposed). Ryan decides; every recommendation below
  is an option, not a change.
- Words: this doc uses the new names from ADR 0024 (**track**, **version**). Today's code still says `songs` and
  `mix_versions` until #352 lands.

## The short version

1. **Release can only be enforced if clients hear a different file until release.** Every listener streams the
   original today (ADR 0021), so a lock on downloads alone is a hidden button. The recommendation is a **per-project
   choice of what clients get before release**, three settings in one control:
   - **Open** (today): lossless stream, and Download of the current version (#92).
   - **Listen only**: lossless stream, no Download. Honour-system, said plainly in the UI. This is #427's switch.
   - **Preview until release**: clients stream a lossy preview copy, no Download, until the studio releases the files
     (and, with Require payment, marks them paid). The studio always hears lossless. This is the only real lock.

   Lossless listening, which Sprint 7 built, stays the default. A studio that wants a lock pays for it in its clients'
   listening quality on that one project, and only until release. **Require payment turns Preview on**, because a paid
   gate over a lossless stream would be a promise we can't keep.
2. **A delivery is a pinned list of files**: one version per track (the **approved** version by default, any version
   by choice) plus extra files, each named by its SHA-256. Free download or Require payment is one visible choice
   with no default. Release writes a record row; nothing in a delivery follows later uploads.
3. **Extra files**: any type, up to 2 GB each and 20 GB per project, downloaded only (never played or previewed in
   the app), replaced rather than versioned. Storage at $0.015/GB-month past R2's free 10 GB: a typical album delivery
   with stems is ~11 GB, about **$0.17 a month** for as long as it's kept.
4. **Release can be withdrawn** (stops new downloads; the record keeps it). A new upload after release changes nothing
   until the studio releases again, which makes a second delivery that replaces the first.
5. **"Files are ready" email** goes to the addresses clients already opted in with (#262), if the opt-in wording is
   widened from "new versions" to "new versions and delivered files" (an ADR 0014 amendment).
6. **Later layers fit**: download events are written by the same function that approves signing, so the delivery log
   (#360) is a read of existing rows, and "mark as paid" (#94) is two columns on the delivery.

**New recurring cost:** R2 storage only, gross figures (the first 10 GB a month are free). Preview copies are ~7 MB
per 5-minute version at 192 kbit/s (~$0.11/month per 1,000 versions); extra files as above. No new service, no compute bill: browsers encode, as for the AIFF
copy. Class A writes ($4.50 per million past 1 million a month free) and Class B reads ($0.36 per million past 10
million free) stay far inside the free allowances at beta scale. Prices from Cloudflare's R2 pricing page, read
2026-12-03.

## 1. Is release enforceable?

**No, not today.** Since ADR 0021 the playback route signs the original (or an AIFF's lossless FLAC copy) for anyone
whose grant is active. A client can save that URL's bytes; it's the same file the Download button gives. So "released
after approval", "Require payment" and #427's download switch are honour-system until clients stream something else.

### Options

| | What clients hear before release | What a lock means | Cost | Fits Sprint 7's lossless listening? |
|---|---|---|---|---|
| **A. Social gate only** | The original, lossless (today) | Nothing technical: release is a convenience (one place, a zip, the record), and the UI says so | $0 | Fully |
| **B. Preview for every client until release** | A lossy copy on every project, always, until release | Real: the master-quality file can't be fetched before release | Preview copy per version (storage, encode time at upload) | No: clients lose lossless on every project until release |
| **C. Per-project choice (recommended)** | Open, Listen only, or Preview until release, chosen per project; Require payment forces Preview | Real where the studio asks for it; honest where it doesn't | Same as B, but only felt on held projects | Yes by default; the studio trades it away knowingly |
| D. Preview until the client approves, then lossless | A preview until approval | Approval unlocks the master, before release or payment | As B | Partly |

D was the "something in between" in #357. It fails the principle that approval doesn't release files (#228): a
client could approve to unlock the master. Lower-resolution lossless (16-bit/44.1 FLAC) was ruled out too: CD quality
is a releasable master for most clients. An audible watermark or a 30-second clip would get in the way of judging the
mix.

**Why C:** most studios on a free beta won't lock anything; their clients keep lossless listening, and Mixdown's
listening story holds. The studio that wants paid-before-files (the "mark as paid" case from the comparison) gets a
lock that is real. One control replaces both #427's switch and a separate "hold" setting.

**What a preview copy does not stop:** a client can still record or save the preview. It removes the master-quality
original, not the music. The copy says so to the studio: "Clients hear a preview until you release the files."

### The preview copy

- **Made at every upload, in the engineer's browser**, beside the AIFF copy (ADR 0021), so turning Preview on later
  needs no backfill and the same file can later be the "data saver" copy for weak connections (ADR 0021, "later").
  Prod data is test data and is wiped before the private beta, so versions uploaded before the story need no backfill
  either; turning Preview on is refused while any current version lacks a copy. On a Preview project an upload without
  a copy is refused, and a client asking for any version with no copy gets nothing, never the original: the lock
  never falls back to the master.
- **Format: AAC-LC in MP4 (M4A)**, the only lossy format that played through the `GainNode` on the iPhone in the #156
  probe. Encoded with WebCodecs `AudioEncoder` (`mp4a.40.2`) and muxed in the Worker with a small MIT muxer.
  **Gap:** MDN says AAC encoding isn't available in Firefox on any platform or in any browser on desktop Linux
  (checked 2026-12-03). Options for those uploads, for the story to settle:
  - a WASM MP3 encoder (LAME, LGPL, loaded as its own Worker file) as a fallback, MP3 playing everywhere;
  - or upload without a preview, and that version blocks Preview until it's re-uploaded from Chrome or Safari.
  Recommendation: the WASM MP3 fallback, so every browser that can upload makes a copy.
- **Bit rate:** 192 kbit/s recommended (good enough to judge balance and level; clearly not the master). Ryan to pick
  (open question 3).
- **Alignment:** AAC and MP3 add encoder delay (~2,112 samples for AAC). Version switching at the same spot (#159) and
  the future gapless play (#432) need the copy's timeline to line up with the original's; the muxer must write the
  edit list (or the player must offset). A test in the story proves a switch lands within 10 ms.
- **Loudness matching** keeps using the original's measured LUFS (ADR 0010); the copy's level is within a fraction of
  a dB.
- **Storage:** 192 kbit/s × 5 minutes ≈ 7 MB; 1,000 versions ≈ 7 GB, about $0.11 a month gross. One extra Class A PUT per upload.

### Where the rule lives

Per ADR 0023, the database decides, not the app: a definer function, `private.client_audio(version_id)`, returns which
object the caller may have signed for a version: the original (or AIFF copy), the preview, or none. The playback route
and the download route sign only what it returns. RLS still decides whether the version is visible at all. The bucket
stays private and the routes stay the only signers (ADR 0003).

## 2. What is a deliverable?

- **Tracks:** one version per track, **the approved version by default** (the newest version with a counting
  approval, ADR 0020), else the current one. The studio can pick any version or leave a track out. The release dialog
  warns, never blocks, when a picked version isn't the approved one or a track isn't approved ("Track 3: v5 isn't
  approved; v4 is"). This amends ADR 0020's "Delivery sends current versions".
- **Each file is named by its SHA-256**, copied onto the delivery item at release, so the record can say "approved
  `a3f9…`, delivered `a3f9…`" (option C in the comparison).
- **The original, byte for byte, under its original file name** (#92 decision 4). Never the AIFF's FLAC copy or the
  preview.
- **Extra files (#358):** stems, artwork, PDFs, DDP images, an invoice, any file.
  - **Any type.** They're never played, previewed or shown inline; they download from R2 with `Content-Disposition:
    attachment`, from R2's own domain, so an HTML or SVG file can't run on ours. Stored as
    `application/octet-stream` unless the extension maps to a known type.
  - **Up to 2 GB each** (one presigned PUT, as for audio; R2's single-PUT limit is about 5 GB, to confirm in the story;
    a DDP image is ~700 MB, a stem ~50–500 MB). Multipart upload (ADR 0003's "revisit") only if real deliveries need
    bigger files. **20 GB per project** in total, so one mistake can't run up storage.
  - **Replaced, not versioned:** an extra file belongs to the project's delivery draft; removing it deletes the
    object, adding a new one adds a row. A released delivery keeps its own copy of each item's name and hash, and its
    objects aren't deleted while a delivery that lists them is active.
  - Uploads join the app-wide upload queue (ADR 0022, #351) with their own row type.
- **Storage cost, stated per month**, gross ($0.015/GB-month; the first 10 GB per account each month are free, so
  the first few deliveries cost nothing; egress free):

  | Delivery | Size | Per month while kept |
  |---|---|---|
  | Single: 1 master + artwork + PDF | ~0.1 GB | under $0.01 |
  | EP: 5 masters + stems (5 × 400 MB) | ~2.3 GB | ~$0.03 |
  | Album: 10 masters + stems (10 × 1 GB) + DDP | ~11 GB | ~$0.17 |
  | 20 albums kept for a year | ~220 GB | ~$3.30 ($3.15 after the free 10 GB) |

  Masters and versions are already stored; only extras and previews are new. Files are kept until the project is
  deleted. A "remove extras N days after release" setting is a later story if storage grows.

## 3. What release changes

| Who | Before release | After release (active, and paid if Require payment) |
|---|---|---|
| Studio | Everything, lossless; Download any version | Same; sees what was released and what changed since |
| Client, project **Open** | Lossless stream; Download the current version (#92) | Plus the delivery: each released file and Download all (#384) |
| Client, **Listen only** | Lossless stream; no Download | The delivery as above |
| Client, **Preview until release** | Preview stream; no Download | Released versions stream lossless; other versions stay on preview; the delivery as above |
| Client, Require payment, not yet marked paid | Preview stream; the delivery listed as "Ready once paid" | — |

- **Withdraw:** the studio can withdraw a release (a mistake, the wrong file). New downloads stop at once; download links
  already handed out last their 5 minutes, and a stream already playing its hour. The record keeps the release and the withdrawal. Files already downloaded
  can't be recalled; the dialog says so.
- **A new version after release** changes nothing in the delivery: it's pinned. The studio sees "v5 is newer than the
  delivered v4" and can **release again**, which makes a new delivery that replaces the first (one active delivery per
  project; earlier ones stay in the record).
- **Require payment needs Preview, in the database:** releasing with Require payment is refused unless the project is
  on Preview, and leaving Preview is refused while a required delivery is unpaid.
- **Deleting a delivered track or version** (ADR 0016) is refused while the active delivery lists it ("Withdraw or
  replace the delivery first"). After that it deletes as today, and the delivery's item keeps the file name, size and
  SHA-256 it copied at release, so the record still says what was delivered.
- **Release needs no approval** but warns about unapproved tracks (above). Engineers deliver after approvals by phone;
  "record a review" (ADR 0020) covers the record.
- **The download switch #427 folds into this** as the Open / Listen only setting. Its open question (default for a
  new link) becomes open question 2 below. The setting is per project, not per link: delivery is per project and every
  link reaches the same files (ADR 0017).

## 4. Telling the client

- The #262 opt-in stores a client's address on their grant, worded for new versions (ADR 0014, points 9 to 11).
  Recommendation: widen the opt-in to "new versions and delivered files" (one checkbox, same caps, same unsubscribe),
  and send **one "files are ready" email per release** to those addresses, with the review link. Needs an ADR 0014
  amendment and a mockup of the changed opt-in wording.
- With no opted-in address, the studio copies the link from the release dialog and sends it themselves.
- The email counts in the client sub-budget (20 of the 50 a day).

## 5. Later layers (sketched only)

- **Delivery log (#360):** every signed download of a delivery item goes through a definer function that checks the
  delivery is active (and paid) and writes a `delivery_downloads` row (who, display name as typed, which item, when)
  before the route signs. The row says "a link was handed out", not "the download finished"; the log says so. The
  approval record (#235) then reads one history from first mix to final files (option C).
- **Mark as paid (#94):** `deliveries.payment` (`free` | `required`), with `paid_at` and `paid_marked_by`. The studio
  marks it paid by hand; the client's files unlock. Unmarking is allowed and logged.
- **A payment provider (#361)** would set the same `paid_at` from a webhook; nothing else changes. Mixdown takes no fee.

## Data sketch (for the ADR; built by the stories)

```sql
projects.client_access text not null default 'open'
  check (client_access in ('open', 'listen', 'preview'))     -- before release

versions.preview_object_key, preview_size_bytes, preview_sha256, preview_codec   -- all or none

delivery_files (id, project_id, object_key, filename, size_bytes, mime_type, sha256, added_by, created_at)

deliveries (id, project_id, payment check (payment in ('free','required')),
            released_by, released_at, paid_at null, paid_marked_by null,
            withdrawn_at null, withdrawn_by null,
            replaced_by null → deliveries)                    -- one active per project (partial unique index)

delivery_items (id, delivery_id, version_id null, delivery_file_id null,  -- exactly one (check)
                filename, size_bytes, sha256)                             -- copied at release

delivery_downloads (id, delivery_item_id, actor_id, display_name, signed_at)   -- #360, written on sign
```

All writes through definer functions (`release_delivery`, `withdraw_delivery`, `mark_delivery_paid`,
`set_client_access`), membership checked with `has_studio_right(…, 'share')` once #19 adds it (`is_member` until then).
pgTAP tests per rule, each proved to fail when loosened.

## Proposed story rewrites (applied to #228's issues after Ryan decides)

In build order. Every one changes what users see, so each needs an approved mockup first.

| # | Story | Mockup needs |
|---|---|---|
| new | **Preview copy at upload** (AAC in the Worker, MP3 WASM fallback, alignment test). No UI except the upload step | Upload row while the preview encodes (phone too) |
| #427 → | **Before release, clients can: Open / Listen only / Preview** on the project's link settings; DB function decides which file signs | The setting in the share card; the client player in each mode, both themes, phone |
| #103 | **Release files**: pick versions (approved by default), Free download or Require payment, release, withdraw, release again | Release dialog (with warnings), released state on the project page, "newer than delivered" line |
| #358 | **Extra files** on the delivery draft (any type, 2 GB each, 20 GB per project) | Drop zone and list in the release dialog, over-cap error |
| #359 | **Client delivery view**: released files, Download, "Ready once paid", withdrawn | Client view in each state, phone |
| #384 | **Download all as one zip** (browser-built, stored, ZIP64) | Download all button and progress; phone fallback (per-file list) |
| new | **"Files are ready" email** + widened opt-in (ADR 0014 amendment) | Email (HTML and plain) and the opt-in wording |
| #94 | **Mark as paid** by hand | Paid toggle, client "Ready once paid" |
| #360 | **Delivery log** joined to the approval record | Rows on the record page and its print view |

#92's download stays as shipped and becomes the "Open" mode.

### #384's zip, in brief
Build it in the browser from presigned GETs (ADR 0003: nothing through Next.js), entries **stored** (audio barely
compresses), ZIP64 past 4 GB, streamed to disk: the File System Access API in Chromium, a service-worker stream
elsewhere. Phones get the per-file list instead of a zip. A CRC32 per file is needed in the zip header; computing it
while streaming costs CPU in the client's browser, so the story can store it at upload beside the SHA-256. A
Cloudflare Worker zipping next to R2 was considered: it adds a deployed service and its CPU limits (the paid plan is
$5/month), for no gain at beta scale. A prebuilt zip in R2 doubles storage.

## Open questions for Ryan (each with a recommendation)

1. **Client access before release: options A, B or C (section 1)?** Recommend **C**, the per-project setting with
   three modes, Require payment forcing Preview.
2. **Default for a new project: Open or Listen only?** Recommend **Open** (today's behaviour; #92 just shipped). Listen
   only is one click for studios that want it.
3. **Preview bit rate: 128, 192 or 256 kbit/s?** Recommend **192**: fine for judging a mix, clearly not the master
   (256 kbit/s AAC is what some stores sell).
4. **Firefox and Linux uploads, which can't encode AAC: WASM MP3 fallback or no preview?** Recommend the **MP3
   fallback**, so Preview works whatever browser the engineer uploads from.
5. **Default version per track: approved, else current?** Recommend **yes**, with a warning (not a block) on anything
   unapproved. This amends ADR 0020's "Delivery sends current versions".
6. **Extra files: any type, 2 GB each, 20 GB per project, kept until the project is deleted?** Recommend **yes**; an
   auto-cleanup setting only if storage grows.
7. **Withdraw a release: allowed?** Recommend **yes**, logged, with a plain note that downloaded files can't be
   recalled.
8. **"Files are ready" email: widen the #262 opt-in to cover delivered files?** Recommend **yes** (ADR 0014
   amendment), one email per release.
9. **Story order (table above), and which sprint?** Recommend the preview copy and the access setting first (they
   settle #427 before the private beta, as Ryan wanted), then #103, #358, #359; #384, the email, #94 and #360 after.
   Sprint set at the Sprint 10 review.

## Sources
- Code on `main` at `2894544`: `api/mixes/[versionId]/download/route.ts` (current-version download, no switch),
  `api/mixes/[versionId]/playback/route.ts`, `src/lib/r2.ts`.
- ADRs 0003, 0012, 0014, 0017, 0020, 0021, 0023, 0024; spike `docs/spikes/2026-11-28-playback/` (iPhone results).
- `docs/research/2026-12-feature-gap-comparison.md` (gap 1, options B and C).
- [Cloudflare R2 pricing](https://developers.cloudflare.com/r2/pricing/) (read 2026-12-03: $0.015/GB-month, 10 GB,
  1M Class A and 10M Class B free per month, egress free).
- [MDN, WebCodecs codec selection](https://developer.mozilla.org/en-US/docs/Web/API/WebCodecs_API/Codec_selection)
  and [caniuse AudioEncoder](https://caniuse.com/mdn-api_audioencoder) (read 2026-12-03: AAC encoding missing in
  Firefox and on desktop Linux; Safari 26+ encodes AAC).
