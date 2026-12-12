# 0030. Reference tracks: their own table per project, played beside the versions, never reviewed or delivered

- Status: Accepted (RG, 2026-12-12)
- Date: 2026-12-12
- Spike: #141, [write-up](../spikes/2026-12-12-reference-tracks.md)

**Value:** the studio and the client hear the same target ("make it sound like this") and A/B the mix against it,
matched for loudness, on the page where they already review (#141, pre-private-beta). **Cost:** one table with its
upload path and playback route (the shape of extra delivery files, #358), a few hundred lines of player code, and the
references' bytes in the studio's 20 GB (ADR 0027). No recurring cost: no new service, R2 egress is free.

## Context
A version is the studio's own work on one track: numbered, made current, emailed, previewed for clients, reviewed,
approved and delivered, and a dozen triggers and functions enforce that (database.md). A reference is usually
someone else's song: none of that may ever happen to it, and an album often aims at one sound for every track. The
same-song case (a rough mix, the mix against the master) is already a version and needs no new data; it gets an A/B
button (no ADR needed).

## Decision
1. **Own table, per project.** `public.reference_tracks`: `project_id` (cascade), `name` (1 to 200 characters, from the
   tags or file name; no rename), `file_name`, `object_key` under `{workspace_id}/{project_id}/refs/{uuid}.{ext}`, the AIFF FLAC copy key
   when AIFF (ADR 0021, same rule as versions), `size_bytes`, `sha256` (storage's own, ADR 0003), the format columns,
   and the browser's measurements as on versions (peaks, slice loudness, LUFS-I, sample and true peak, duration; ADR
   0010). No version numbers, no position beyond upload order. At most 5 per project.
2. **Writes go through definer functions** (`add_reference_track` after the server checked the stored object, as
   `add_delivery_file` does; delete through a member policy). The upload rules are the
   versions' (`upload-rules.ts`). Members only: no guest writes until the upload link (#431) decides its own rules.
3. **Reads**: a member, or a guest with a live grant on the project (as `can_access_track` for versions). A
   `reference_audio(ids)` function returns the key to sign for playback (the original, or an AIFF's FLAC copy), for
   anyone who can read the row; it never returns a download key, and no route signs one with an attachment. That is
   "no Download button and no attachment URL", not "can't be saved": a short-lived playback URL streams the original,
   which anyone who can play it could save, as with versions on a Listen only or Open project. On a Preview
   project clients get the reference's original though versions are preview-only (point 7).
4. **Never a version**: references are not in `version_audio`, `release_delivery`, `client_delivery`, the zip, any
   email, `project_review_status`, the approval record or comments. Nothing to except: those read `versions`.
5. **Storage** (ADR 0027): `reserve_storage` before signing, taken at the exact size by `add_reference_track`; a
   delete trigger writes `private.storage_pending` rows for the worker, as for versions.
6. **Playback**: the project deck (ADR 0029) plays a reference on its own element with its own playhead; a reference
   is never part of play-through and stops at its end.
   **Loudness**: references never change a version's gain. The versions' gains and target are computed as today
   (`matchGains` over the versions only; with one version its target is its own level, played at 0 dB). Each
   reference then plays at `target − its LUFS-I`, a cut (or a boost no higher than its headroom under −1 dBTP and
   +12 dB, as #310), and the panel says when it couldn't be raised all the way. A reference without a measurement
   plays at its real level, labelled so, while matching stays on for the versions. When the versions themselves aren't
   matched (one is unmeasured or silent), references play at their real level too, and the panel says why. A reference's gain is keyed by
   its id; it has no version number, so the panel lists references after the versions by name.
7. **Clients hear the original** on every access mode, Preview included: ADR 0025's preview-until-release protects the
   studio's unreleased work, which a reference isn't. No preview job.

## Alternatives considered
- **A flag on `versions`**: reuses everything, but 12 version rules would need "except references", per track only;
  one miss emails, delivers or approves a commercial track.
- **A reference as a kind of track**: the per-track verdicts, numbering, version emails and `release_delivery`'s
  every-track rule need as many exceptions.
- **No references, A/B button only**: leaves the gap the feature comparison found (clients set expectations with
  reference songs).

## Consequences
- A second upload path for audio beside versions, like extra files beside versions: the upload queue gets a
  `ref:` entry kind; scanning, storage and cleanup are shared.
- Commercial audio may be stored. Before the public beta (#146): a Terms line (the studio must have the right to use
  what it uploads; references are for private comparison) and a takedown process.
- A per-track reference (a nullable `track_id` later: existing rows stay project-wide), client uploads and lining references up with the mix are left out; each would amend this ADR.

## Changelog
| Date | Change | Why | PR |
|---|---|---|---|
| 2026-12-12 | Created (Proposed). | Spike #141. | #648 |
| 2026-12-12 | Point 6: references are matched to the versions' target and never move it; an unmeasured one plays at real level; with unmatched versions, references play at real level too. Point 3: Preview-project difference stated. | Claude review on #648: counting references in `matchGains` let one unmeasured or quiet reference turn matching off or lower every version on the album. | #648 |
| 2026-12-12 | Accepted: B, per project (album), per-track left for later. | RG's pick on the spike card; per track asked and answered (a nullable `track_id` later costs one column, existing rows stay project-wide). | #648 |
