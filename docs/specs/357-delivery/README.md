# Spike: delivery and release (#357)

- Date: 2026-12-03 (Sprint 10, alongside epic #354). Docs only: no app code or schema changed.
- Epic: #228 (Delivery). Feeds #103, #358, #359, #384, #427, #360, #94, and new stories (below).
- Decision: [ADR 0025](../../adr/0025-delivery-and-release.md). Ryan answered the nine open questions on 2026-12-03
  (last section); the sections below are written to those answers.
- Words: this doc uses the new names from ADR 0024 (**track**, **version**). The database uses them since #352 PR 1;
  routes and code identifiers follow in PR 2.

## The short version

1. **Only a lower-quality preview keeps the master back.** Every listener streams the original today (ADR 0021), so a
   lock on downloads alone is a hidden button. A lossless copy (a FLAC of a WAV) holds the same audio, so it hides the
   file, not the sound. DRM adds friction but any lossless playback can be recorded bit for bit on the listener's
   machine, and encrypted media can't pass through Web Audio, which loudness matching needs (Ryan agreed: no DRM). So
   each project chooses **what clients get before release**, three settings in one control:
   - **Listen only** (the default): lossless stream, no Download. Friction, not a lock, and the UI says so plainly.
   - **Open** (opt-in, with a caution): lossless stream, and Download of the current version (#92, today's behaviour).
   - The two are #427's switch.
   - **Preview until release**: clients stream a lossy preview copy, no Download, until the studio releases the files
     (and, with Require payment, marks them paid). The studio always hears lossless. This is the only real lock.

   **Require payment** sits on top of Listen only (friction, with a plain callout that clients hear full quality) or
   Preview (a real lock), never Open, whose Download button would hand out the files.
2. **A delivery is a pinned list of files**: one version per track (the **approved** version by default; the studio
   can deliver another version instead, at release or when uploading a delivery render) plus extra files, each named
   by its SHA-256. Free download or Require payment is one visible choice with no default. Nothing in a delivery
   follows later uploads.
3. **Extra files**: any type, up to 2 GB each and 20 GB per project, downloaded only, replaced rather than versioned,
   uploaded with **resumable uploads** (#21, now needed before #358; superseded 2026-12-05: single PUT with automatic
   retry, ADR 0003). A typical album delivery with stems is ~11 GB,
   about **$0.17 a month** while kept.
4. **Release can be withdrawn** (stops new downloads; the record keeps it). A new upload after release changes nothing
   until the studio releases again, which makes a second delivery that replaces the first.
5. **"Files are ready" email** goes to the addresses clients opted in with (#262), with the opt-in widened to "new
   versions and delivered files" (an ADR 0014 amendment).
6. **Later layers fit**: download events are written by the same function that approves signing, so the delivery log
   (#360) is a read of existing rows, and "mark as paid" (#94) is two columns on the delivery.

**New recurring cost:** R2 storage, gross figures (the first 10 GB a month are free): previews ~7 MB per 5-minute
version at 192 kbit/s (~$0.11/month per 1,000 versions), extra files as in section 2. Class A writes ($4.50 per million
past 1 million a month free) and Class B reads ($0.36 per million past 10 million free) stay far inside the free
allowances at beta scale. **If previews move to a server worker (#451), that worker is a new monthly cost**, to be
priced per studio and weighed in the subscriptions model (#143) before it's adopted. Prices from Cloudflare's R2 pages,
read 2026-12-03.

## 1. Is release enforceable?

**No, not today.** Since ADR 0021 the playback route signs the original (or an AIFF's lossless FLAC copy) for anyone
whose grant is active. A client can save that URL's bytes; it's the same file the Download button gives. So "released
after approval", "Require payment" and #427's download switch are honour-system until clients stream something else.

### Options

| | What clients hear before release | What a lock means | Cost | Fits Sprint 7's lossless listening? |
|---|---|---|---|---|
| A. Social gate only | The original, lossless (today) | Nothing technical: release is a convenience (one place, a zip, the record), and the UI says so | $0 | Fully |
| B. Preview for every client until release | A lossy copy on every project, always, until release | Real: the master-quality file can't be fetched before release | Preview copy per version (storage, encode time) | No: clients lose lossless on every project until release |
| **C. Per-project choice (chosen)** | Open, Listen only, or Preview until release, chosen per project | Real where the studio picks Preview; friction, said plainly, on Listen only | Same as B, but only felt on held projects | Yes by default; the studio trades it away knowingly |
| D. Preview until the client approves, then lossless | A preview until approval | Approval unlocks the master, before release or payment | As B | Partly |

D was the "something in between" in #357. It fails the principle that approval doesn't release files (#228): a
client could approve to unlock the master. Ruled out too:
- **A lossless copy for every file** (like the AIFF's FLAC copy): the same audio in another file. It hides the
  original's name, tags and hash, and stops nothing.
- **Lower-resolution lossless (16-bit/44.1 FLAC):** CD quality is a releasable master for most clients.
- **DRM (Widevine, FairPlay, PlayReady):** encrypts the stream, but the decoded audio can still be captured on the
  listener's machine; encrypted media can't go through Web Audio, so loudness matching breaks; it needs segmented
  streaming (rejected in ADR 0021), a licence server (a paid service) and, for FairPlay, Apple approval.
- **An audible watermark or 30-second clips:** they get in the way of judging the mix.

How a competitor combines lossless listening with a payment lock is research story #453 (later).

**What a preview copy does not stop:** a client can still record or save the preview. It removes the master-quality
original, not the music. The UI says so to the studio: "Clients hear a preview until you release the files."

### The preview copy

- **Made for every upload**, so turning Preview on later needs no backfill and the same file can later be the "data
  saver" copy for weak connections (ADR 0021, "later"). Prod data is test data and is wiped before the private beta,
  so versions uploaded before the story need no backfill either.
- **Where it's made:** on a **server worker (#451)** if its cost per studio fits the subscription model (#143); Ryan:
  "if it's worth the cost, it's an easy decision to go with server". A server encoder is one code path for every
  browser, spares phones a second encode and handles encoder delay itself. Until #451 is priced and accepted, or if
  it isn't, the **engineer's browser** makes it in the upload Worker, beside the AIFF copy (ADR 0021), at $0.
- **Format: AAC-LC in MP4 (M4A) at 192 kbit/s**, the only lossy format that played through the `GainNode` on the
  iPhone in the #156 probe. In the browser: WebCodecs `AudioEncoder` (`mp4a.40.2`), muxed in the Worker with a small
  MIT muxer. MDN says AAC encoding isn't available in Firefox on any platform or in any browser on desktop Linux
  (checked 2026-12-03), so those uploads use a **WASM MP3 encoder** (LAME, LGPL, loaded as its own Worker file) at
  the same bit rate; MP3 plays everywhere.
- **The lock never falls back to the master:** turning Preview on is refused while any current version lacks a copy;
  on a Preview project an upload without a copy is refused (a server-made copy arrives after the upload, so until it
  does that version plays for the studio only); a client asking for any version with no copy gets nothing.
- **Alignment:** AAC and MP3 add encoder delay (~2,112 samples for AAC). Version switching at the same spot (#159) and
  the future gapless play (#432) need the copy's timeline to line up with the original's; the muxer must write the
  edit list (or the player must offset). A test in the story proves a switch lands within 10 ms.
- **Loudness matching is unchanged:** the preview plays through the same audio element and `GainNode`, with each
  version's gain from the loudness and peak measured on the original (ADR 0010); AAC moves the level by a fraction of
  a dB.
- **Storage:** 192 kbit/s × 5 minutes ≈ 7 MB; 1,000 versions ≈ 7 GB, about $0.11 a month gross. One extra Class A PUT
  per upload.

### Where the rule lives

Per ADR 0023, the database decides, not the app: a definer function, `private.client_audio(version_id)`, returns which
object the caller may have signed for a version: the original (or AIFF copy), the preview, or none. The playback route
and the download route sign only what it returns. RLS still decides whether the version is visible at all. The bucket
stays private and the routes stay the only signers (ADR 0003).

## 2. What is a deliverable?

- **Tracks: the approved version by default, the studio's choice otherwise** (Ryan). Two ways of working:
  - **The mix is the release candidate:** approval promotes that exact file to the deliverable. The release dialog
    picks each track's newest version with a counting approval (ADR 0020).
  - **The studio re-renders after approval:** for an album with crossfades or gapless transitions, where one approved
    track and its neighbour both need a new render; or for changes that aren't the mix (file names, tags, sample rate
    or bit depth). Managing what clients expect from those changes is the engineer's job, not Mixdown's.
  - So the studio can deliver another version in two places: **at release** (any version of the track, e.g. a newer
    one than the approved), or **at upload**, by marking a new version of an approved track as the delivery render
    of that approval ("Deliver this instead of approved v3"). A marked version is the track's default in the release
    dialog.
  - Either way the record shows both: "approved v3 `a3f9…`, delivered v4 `7c21…` (chosen by the studio)". The dialog
    warns, never blocks, when a track isn't approved at all.
  - For #103 and its mockup to settle: whether a delivery render becomes the current version (which would put the
    track back "in review", ADR 0020). Recommendation: it doesn't; it's shown only in the delivery and the record.
  - This amends ADR 0020's "Delivery sends current versions".
- **Each file is named by its SHA-256**, copied onto the delivery item at release, so the record can say "approved
  `a3f9…`, delivered `a3f9…`" (option C in the comparison).
- **The original, byte for byte, under its original file name** (#92 decision 4). Never the AIFF's FLAC copy or the
  preview.
- **Extra files (#358):** stems, artwork, PDFs, DDP images, an invoice, any file.
  - **Any type.** They're never played, previewed or shown inline; they download from R2 with `Content-Disposition:
    attachment`, from R2's own domain, so an HTML or SVG file can't run on ours. Stored as
    `application/octet-stream` unless the extension maps to a known type.
  - **Up to 2 GB each, 20 GB per project** in total, so one mistake can't run up storage. A DDP image is ~700 MB, a
    stem ~50–500 MB.
  - (Superseded 2026-12-05, ADR 0003: Ryan kept single PUT with automatic retry; multipart would lose the
    storage-checked SHA-256.) **Resumable uploads are a must** for files this size (Ryan): #21 (S3 multipart with presigned parts) moves from
    `later` to a dependency of #358, and audio uploads get it too. R2 takes up to 5 GiB in one PUT and 4.995 TiB in
    up to 10,000 multipart parts (limits page, read 2026-12-03), so 2 GB is a product cap, not R2's.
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
  deleted.
- **Archived projects in cheaper storage** (Ryan): R2's Infrequent Access class costs $0.01/GB-month instead of
  $0.015, but charges $0.01 per GB read, keeps a 30-day minimum, has no free tier, and doubles operation prices ($9.00
  per million Class A, $0.90 per million Class B). Moving an archived project's audio and extras there saves about a
  third of their storage: ~$0.055 a month for the album above, ~$1.10 for the 20 albums. One full listen or download
  of a file costs about two months of its savings, so it fits projects nobody opens. Unarchiving moves them back.
  Whether a lifecycle rule or a copy at archive time does the move is for the story (the pricing page bills a
  "LifecycleStorageTierTransition" operation, so transitions exist). A later story, worth it once storage is real money.

## 3. What release changes

| Who | Before release | After release (active, and paid if Require payment) |
|---|---|---|
| Studio | Everything, lossless; Download any version | Same; sees what was released and what changed since |
| Client, project **Open** | Lossless stream; Download the current version (#92) | Plus the delivery: each released file and Download all (#384) |
| Client, **Listen only** | Lossless stream; no Download | The delivery as above |
| Client, **Preview until release** | Preview stream; no Download | Released versions stream lossless; other versions stay on preview; the delivery as above |
| Client, Require payment, not yet marked paid | Listen only or Preview, as set; the delivery listed as "Ready once paid" | — |

- **Set up the first time the project is shared** (Ryan, 2026-12-03), in the share card, editable later:
  1. **"Get paid before files go out?"** No preselected answer. Yes → clients hear the preview by default; switching to
     lossless shows a caution. No → lossless, with a line saying a preview is available.
  2. **"Allow downloads before release?"** Default **no**, so new projects start on **Listen only**; yes shows a
     caution. Disabled whenever question 1 is Yes (Require payment never pairs with Open), with a quiet hint that
     turning off "Get paid" allows downloads (copy TBD); hidden while clients hear the preview (a download would be
     the master).

  The answers map onto `client_access` (lossless with downloads = Open, without = Listen only, preview = Preview) and
  `projects.payment_required` (the intent the release dialog starts from; the database refuses it with Open). Until
  its first share link, a project is a draft (`first_shared_at`, set by a trigger on the link insert, never
  cleared; a `security definer` trigger, since members can't update `projects` directly), which feeds "whose turn" (#229): draft, in review, changes requested, approved, delivered.
- **Require payment needs Listen only or Preview, in the database:** releasing with Require payment is refused on an
  Open project, and switching to Open is refused while a required delivery is unpaid. On Listen only the release
  dialog says plainly that clients hear full quality before paying.
- **Withdraw:** the studio can withdraw a release (a mistake, the wrong file). New downloads stop at once; download
  links already handed out last their 5 minutes, and a stream already playing its hour. The record keeps the release
  and the withdrawal. Files already downloaded can't be recalled; the dialog says so.
- **A new version after release** changes nothing in the delivery: it's pinned. The studio sees "v5 is newer than the
  delivered v4" and can **release again**, which makes a new delivery that replaces the first (one active delivery per
  project; earlier ones stay in the record).
- **Deleting a delivered track or version** (ADR 0016) is refused while the active delivery lists it ("Withdraw or
  replace the delivery first"). After that it deletes as today, and the delivery's item keeps the file name, size and
  SHA-256 it copied at release, so the record still says what was delivered.
- **Deleting a project with an active delivery** is refused the same way, by a `before delete` trigger on `projects`
  itself (it fires before any cascade, and projects are deleted by a plain RLS delete today). After withdraw, deleting
  the project removes its deliveries with it, like everything else in the project.
- **Downloading a delivered version needs the delivery free or paid**, on every mode: on Listen only an unpaid client
  streams lossless but can't download. Delivered versions download through the same function as every delivery item,
  so each download is logged (#360).
- **Release needs no approval** but warns about unapproved tracks (above). Engineers deliver after approvals by phone;
  "record a review" (ADR 0020) covers the record.
- **The download switch #427 folds into this** as the Open / Listen only setting. The setting is per project, not per
  link: delivery is per project and every link reaches the same files (ADR 0017).

## 4. Telling the client

- The #262 opt-in stores a client's address on their grant, worded for new versions (ADR 0014, points 9 to 11). It's
  widened to "new versions and delivered files" (one checkbox, same caps, same unsubscribe), and each release sends
  **one "files are ready" email** to those addresses, with the review link. ADR 0014 amendment and a mockup of the
  changed opt-in wording come with the email story.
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
projects.client_access text not null default 'listen'
  check (client_access in ('open', 'listen', 'preview'))     -- before release; no backfill (test data)
projects.payment_required boolean not null default false     -- asked at first share; written with client_access
                                                              -- by one definer function (no update grants)
  check (not (payment_required and client_access = 'open'))
projects.first_shared_at timestamptz null                     -- set by a definer trigger on share_links insert;
                                                              -- null = draft; never cleared

versions.preview_object_key, preview_size_bytes, preview_sha256, preview_codec   -- all or none
versions.delivers_for_version_id null → versions on delete set null   -- a delivery render of that approved version

delivery_files (id, project_id, object_key, filename, size_bytes, mime_type, sha256, added_by, created_at)

deliveries (id, project_id, payment check (payment in ('free','required')),
            released_by, released_at, paid_at null, paid_marked_by null,
            withdrawn_at null, withdrawn_by null,
            replaced_by null → deliveries)                    -- one active per project (partial unique index)

delivery_items (id, delivery_id, kind check (kind in ('version','file')),
                version_id null on delete set null,                       -- required at release when kind = 'version'
                delivery_file_id null on delete set null,                 -- required at release when kind = 'file'
                -- check: never the other kind's reference; null only after the file is deleted
                filename, size_bytes, sha256,                             -- copied at release
                approved_version_id null on delete set null,              -- what the approval named, if different,
                approved_filename null, approved_sha256 null)             -- with its name and hash copied too

delivery_downloads (id, delivery_item_id, actor_id, display_name, signed_at)   -- #360, written on sign
```

All writes through definer functions (`release_delivery`, `withdraw_delivery`, `mark_delivery_paid`,
`set_client_access`), membership checked with `has_studio_right(…, 'share')` once #19 adds it (`is_member` until then).
pgTAP tests per rule, each proved to fail when loosened.

## Stories (agreed order, Ryan 2026-12-03; sprint set at the Sprint 10 review)

Every one that changes what users see needs an approved mockup first.

| # | Story | Mockup needs |
|---|---|---|
| #455 | **Preview copy for every upload** (192 kbit/s AAC, MP3 where AAC can't be encoded, alignment test); browser first, server if #451 is accepted | Upload row while the preview encodes (phone too) |
| #427 → | **First-share setup and client access**: "Get paid before files go out?" and "Allow downloads before release?" in the share card (Listen only by default); DB function decides which file signs | The questions in the share card (first share and later), cautions, the client player in each mode, both themes, phone |
| #103 | **Release files**: pick versions (approved by default, another version by choice, delivery renders marked at upload), Free download or Require payment, release, withdraw, release again; delete refusals | Release dialog (with warnings), "deliver instead of approved vN" at upload, released state on the project page, "newer than delivered" line |
| #21 | **Resumable uploads** (multipart with presigned parts), for audio and extra files; now **Retry failed uploads automatically** (single PUT, ADR 0003, 2026-12-05) | None |
| #358 | **Extra files** on the delivery draft (any type, 2 GB each, 20 GB per project) | Drop zone and list in the release dialog, over-cap error |
| #359 | **Client delivery view**: released files, Download, "Ready once paid", withdrawn | Client view in each state, phone |
| #384 | **Download all as one zip** (browser-built, stored, ZIP64) | Download all button and progress; phone fallback (per-file list) |
| #456 | **"Files are ready" email** + widened opt-in (ADR 0014 amendment) | Email (HTML and plain) and the opt-in wording |
| #94 | **Mark as paid** by hand | Paid toggle, client "Ready once paid" |
| #360 | **Delivery log** joined to the approval record | Rows on the record page and its print view |
| #457 (later) | **Archived projects to Infrequent Access** (audio, previews and extras) | None beyond a line in the archive dialog |

Related, not in the delivery order: #451 (server worker, priced per studio for #143), #453 (competitor research). #92's
download stays as shipped and becomes the Open mode.

### #384's zip, in brief
Build it in the browser from presigned GETs (ADR 0003: nothing through Next.js), entries **stored** (audio barely
compresses), ZIP64 past 4 GB, streamed to disk: the File System Access API in Chromium, a service-worker stream
elsewhere. Phones get the per-file list instead of a zip. A CRC32 per file is needed in the zip header; computing it
while streaming costs CPU in the client's browser, so the story can store it at upload beside the SHA-256. A
Cloudflare Worker zipping next to R2 was considered: it adds a deployed service and its CPU limits (the paid plan is
$5/month), for no gain at beta scale. A prebuilt zip in R2 doubles storage.

## Questions for Ryan, and his answers (2026-12-03)

1. **Client access before release: options A, B or C?** **C.** (Before answering, Ryan asked whether a lossless copy
   or DRM would do; both were ruled out, section 1.)
2. **Default for a new project?** First answer: Open for now. **Revised the same day: Listen only**, with
   downloads before release opt-in, set as two questions the first time the project is shared (section 3).
3. **Preview bit rate?** **192 kbit/s.**
4. **Firefox and Linux uploads?** **The MP3 fallback.** Previews move to a server worker (#451) if its cost per studio
   fits the subscription model (#143).
5. **Default version per track?** **Approved, with the studio able to override** at release (a newer version of an
   approved track) or at upload (a new version marked as the delivery render). Re-renders for gapless albums and
   crossfades, renames, tags and conversions are the engineer's call.
6. **Extra files: any type, 2 GB each, 20 GB per project, kept until the project is deleted?** **Yes**, and resumable
   uploads are a must for large files (#21). Consider moving archived projects' audio and extras to cheaper storage
   (section 2: Infrequent Access, a later story).
7. **Withdraw a release?** **Yes.**
8. **Widen the #262 opt-in to delivered files?** **Yes.**
9. **Story order?** **Agreed**; sprint set at the Sprint 10 review.

## Sources
- Code on `main` at `2894544`: `api/mixes/[versionId]/download/route.ts` (current-version download, no switch),
  `api/mixes/[versionId]/playback/route.ts`, `src/lib/r2.ts`.
- ADRs 0003, 0010, 0012, 0014, 0016, 0017, 0020, 0021, 0023, 0024; spike `docs/spikes/2026-11-28-playback/` (iPhone
  results).
- `docs/research/2026-12-feature-gap-comparison.md` (gap 1, options B and C).
- [Cloudflare R2 pricing](https://developers.cloudflare.com/r2/pricing/) (read 2026-12-03: Standard $0.015/GB-month,
  10 GB, 1M Class A and 10M Class B free per month; Infrequent Access $0.01/GB-month, $0.01/GB retrieval, 30-day
  minimum, no free tier; egress free) and [R2 limits](https://developers.cloudflare.com/r2/platform/limits/) (5 GiB
  single PUT, 4.995 TiB multipart, 10,000 parts).
- [MDN, WebCodecs codec selection](https://developer.mozilla.org/en-US/docs/Web/API/WebCodecs_API/Codec_selection)
  and [caniuse AudioEncoder](https://caniuse.com/mdn-api_audioencoder) (read 2026-12-03: AAC encoding missing in
  Firefox and on desktop Linux; Safari 26+ encodes AAC).
