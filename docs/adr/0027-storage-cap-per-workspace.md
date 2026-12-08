# 0027. A storage cap per workspace, kept by the database from a ledger of every object it can't yet see gone

- Status: Accepted
- Date: 2026-12-07
- Decided by: Ryan, 2026-12-07 (20 GB as the free tier; the rest accepted as drafted after review; drafted by AI)
- Story: #578 (this ADR), built in #573. Refs #145, #134, #143.
- Amends (when accepted, each in #573): ADR 0003 (an upload is refused before signing when the workspace is full;
  stale unfinished uploads are cleaned up), ADR 0016 (R2 deletes move from the Server Action to the audio worker),
  ADR 0026 (the worker also clears the storage ledger). All three amended in #573.

## Value and cost, first
**What it buys:** before the first invite (#145), one invitee can't run up the R2 bill. Today each file is capped
(500 MB per upload, 2 GB per extra file, 20 GB of extra files per project) but a workspace can make as many projects as
it likes, so its storage, and Ryan's bill, has no ceiling. With this ADR the most one workspace can cost is fixed and
known. It also closes two holes a member could use through the raw API (see Context), and does most of what the orphan
sweep (#134) was for.

**What it costs (every recurring cost):**
- **R2 storage:** $0.015 per GB-month, the first 10 GB-month free per account (Cloudflare's R2 pricing page,
  read 2026-12-07; no minimum storage time on Standard; deletes are free; egress free). A *full* workspace at 20 GB
  costs at most **$0.30/month**; ten full workspaces about **$2.85/month** (200 GB less the free 10).
  The cap doesn't add cost; it is the ceiling on it.
- **R2 operations:** a cleanup check is one HEAD (Class B, $0.36 per million, 10 million free a month) and sometimes a
  DELETE (free). A few per upload or delete: well inside the free tier, $0.
- **Supabase:** one small table and a few functions on the Pro plan Mixdown already pays for. $0 more.
- **Vercel:** cleanup runs as short calls to the audio worker route that already exists (ADR 0026), polled by the
  pg_cron job that already runs every minute. A few function invocations per upload on the Pro plan already paid
  for. $0 more.
- **No new service, add-on or key.**

**What it costs the guarantees we have:** none weakened. One moves: an R2 delete happens up to a minute later than
today (the worker does it, not the Server Action).

## Context
The database can't see R2. Today it trusts the sizes it is told (`versions.size_bytes`, `delivery_files.size_bytes`),
and `add_delivery_file`'s 20 GB project cap says so: "against a member, they're advisory". For a cap that has to hold
(ADR 0023: a rule that must hold against the raw API lives in Postgres), three facts matter:

1. **Bytes reach R2 only through a URL the server signs**, with `Content-Length` signed in (ADR 0003). So the server's
   signing step is where bytes are let in, and the size it signs is a size the database can trust.
2. **An upload that is signed but never finished leaves an object no row points to.** Anyone signed in can call the
   `createUploadUrl` Server Action (it is a public endpoint), PUT 500 MB, never call `finishUpload`, and repeat. If the
   cap counted only rows, this would get around it with no limit.
3. **A member can delete rows through the raw API** (RLS allows a member to delete their workspace's tracks and
   versions), which skips the Server Action that deletes the objects from R2. If deleted rows stopped counting at once,
   upload → delete through the API → upload again would fill R2 past any cap.

So "do unswept orphans count?" (#134) is not a policy choice for the two kinds a user can cause: if they don't count,
the cap doesn't hold. What the database needs is a list of every object it has let in and can't yet see is gone.

## Decision
**Each workspace has one storage limit, 20 GB for the beta (the free tier; paid plans get more
later, #143). The database counts every byte it has let into R2 and not
yet seen deleted: the files its rows point to, plus a ledger of uploads still unfinished and deletes not yet done. An
upload that would go over is refused before the server signs it. Orphans a user can cause count until the audio worker
confirms they're gone, and the worker removes them.**

1. **The limit.** `workspaces.storage_limit_bytes bigint not null default 21474836480` (20 GB, written as 2³⁰-byte GB
   like the existing caps). No grant lets a member change it; Ryan raises one by SQL if a beta studio needs more.
   Paid plans (#143) later set higher ones; 20 GB stays the free tier's (RG, 2026-12-07). How
   much higher, and how many tiers, is left open: #143 decides them with the paid plan's economics. Shown as "20 GB".
2. **What counts** (all bytes Mixdown stores for the workspace):
   - each version's original (`size_bytes`), AIFF FLAC copy (`playback_size_bytes`) and client preview
     (`preview_size_bytes`);
   - each extra delivery file (`delivery_files.size_bytes`), removed or not, while it is still stored (#358 keeps a
     removed file until its delivery ends);
   - every row of the new ledger (point 3).
   Delivery items copy names and sizes but hold no bytes of their own, so they don't count twice.
3. **The ledger: `private.storage_pending`** (no grants to `anon` or `authenticated`): `object_key` (primary key),
   `workspace_id`, `size_bytes`, `reason` (`upload` or `delete`), `since`, `check_after`, `claimed_until` (the
   worker's lease). `workspace_id` has **no cascading foreign key** to `workspaces`: deleting a workspace (Ryan wiping
   beta test data) writes `delete` rows through the cascade, and they must outlive it so the worker still removes the
   objects.
   - **Upload.** `reserve_storage(p_items)` (definer, `authenticated`) is called by `createUploadUrl`,
     `createDeliveryFileUrl` and both re-sign actions, with every key and size about to be signed (an AIFF's original
     and copy together). It checks the caller is a member of the workspace the keys belong to, takes a per-workspace
     lock (two of the three parallel uploads can't both squeeze into the last gigabyte), adds up point 2, and either
     writes one `upload` row per key or refuses (`MX507`) with the bytes left in the detail. The server signs nothing
     until it returns. It accepts only the server's key formats for the caller's workspace (as `add_delivery_file`
     already checks), and refuses a key a version or extra file already holds, a key with a `delete` row, and a key
     whose `upload` row is due or leased to the worker (point 4). A re-sign of a key already reserved **never lowers
     its size**: the row keeps the largest size ever reserved for it, so a member can't reserve 500 MB through the app,
     re-reserve the same key at 1 byte through the API, and then finish at 1 byte.
   - **Finish.** Inserting a version (its original and copy keys) or `add_delivery_file` deletes the key's `upload` row
     in the same transaction, so a byte is never counted twice or not at all. Neither is allowed without one, nor
     once that row is due or leased to the worker (point 4), and the size the row stores must equal the reserved
     size: a member inserting a version through the raw API can't claim a
     smaller file than the one signed, and the 20 GB project cap stops being advisory.
   - **Delete.** An `after delete` trigger on `versions` (also fired by a track or project delete's cascade) and on
     `delivery_files` writes one `delete` row per object the row held (original, copy, preview), due at once. The
     bytes keep counting until R2 confirms they are gone, however the row was deleted. The trigger takes
     `workspace_id` **from the object key** (every key starts with `<workspace_id>/`), never from the parent track or
     project: inside a track, project or workspace delete's cascade the parent row is already gone. A track delete
     also writes one size-0 `delete` row for the track's folder (`<workspace_id>/<track_id>/`), and a project delete
     one for its `files/` folder, so the worker still clears the whole folder as today (point 4).
   - A member can add ledger rows only for their own workspace (which only fills their own quota) and can't remove any.
4. **The audio worker clears the ledger** (a second job kind beside `preview`, same queue, lease and key, ADR 0026):
   `audio_claim_storage(p_key, p_limit)` hands out ledger rows whose `check_after` has passed (as built: its own
   function, not `audio_claim_job`, so ledger rows don't count toward the two-encodes limit).
   - A `delete` row: the worker DELETEs the object (free, and a missing object is a success), or for a folder row
     lists the folder and deletes what is in it, and calls `audio_storage_gone(p_key, …)`, which removes the row. This
     becomes the only way audio leaves R2: the Server Actions stop calling `deleteTrackObjects`,
     `deleteVersionObject` and `deleteDeliveryFileObject(s)` (`src/lib/r2.ts`), so a delete through the raw API is
     cleaned up exactly like one through the app. Bytes leave R2 within about a minute (the pg_cron poll), or at once when the action pokes the
     worker as uploads do.
   - An `upload` row two hours after it was last signed (the longest PUT URL is 60 minutes; a retry re-signs and moves
     it): if no row has taken the key, the upload was abandoned. The worker claims the row first (a lease, under the
     row's lock), then HEADs the key, deletes the object if there is one, and removes the row. From the moment the row
     is due, a finish, `add_delivery_file` or re-sign for that key is refused, so a late finish can never save a
     version whose object the worker is about to delete (a PUT that starts just before its URL expires can still land
     late). The upload's "Try again" then starts over under a new key. The worker doesn't remove the row: it turns it
     into a size-0 `delete` row due 24 hours later, so a slow PUT that lands after the first pass is deleted on the
     second. It stops counting at the first pass (RG 2026-12-08): its PUT URLs expired long before.
   - **A cancelled upload stops counting at once** (RG 2026-12-08). The upload's Cancel, a new file in a failed
     upload's place, or deleting its track (Cancel all) calls `cancel_upload` or the track trigger: its upload rows
     become size-0 `delete` rows due 2 hours later, after every PUT URL signed for them has expired, so the worker
     still deletes what landed. A finish or re-sign of those keys is refused. A URL already signed still works after a
     cancel, so a script could reserve, cancel and PUT in a loop: the row keeps the cancelled size (`released_bytes`)
     until the worker clears it, and `reserve_storage` refuses (MX508, "try again within 2 hours") once stored plus
     cancelled-in-the-last-2-hours would pass twice the limit. So a studio stores at most twice its limit at any time,
     the extra only from uploads cancelled in the last 2 hours (RG 2026-12-08).
   - Only the worker's key can remove a ledger row; `authenticated` can't.
5. **Where the total lives: a sum at check time, not a counter.** `reserve_storage` adds up point 2 for the workspace
   on each call (a join over its tracks and versions, its extra files and its ledger rows: a few hundred rows for a
   beta studio, well under a millisecond). The same sum feeds the usage display through a `workspace_storage()`
   function members can call.
6. **Previews and worker-made copies are never refused.** The worker makes them after the original is saved, and a
   client must be able to hear a saved version. They count once saved, so a full workspace can go over its limit by
   its previews: at 192 kbps about 1.4 MB a minute, roughly 2 to 4% of a 24-bit WAV.
7. **The refusal.** Checked twice: the upload queue's early check reads `workspace_storage()` (a friendly message
   before any hashing), and `reserve_storage` decides. The message names the room left, in the units the file is in:
   "Not enough room: this file is 480 MB and your studio has 210 MB left of its 20 GB. Delete older versions or extra
   files to make room." Deleted files free their room within about a minute (point 4); the message doesn't promise
   sooner.
8. **Where the studio sees its usage** (mockup A, RG 2026-12-08, `docs/specs/573-storage-cap/`): a Storage card on
   Profile for every member (used, of the limit, left, a thin amber meter; "Almost full" from 90%, "Full" once under
   1% is left; deletes still being cleared are named, and so is what unfinished uploads hold, which frees up within a day), and a note under the Projects heading from 90% used, linking
   to it. Read from `workspace_storage()`: used, limit, and how much is still waiting to be deleted. Clients never
   see either.
9. **Existing data:** rows already saved count from the migration on; the ledger starts empty. Production is test data
   (wiped before the first invite), so no workspace needs a grace period. Objects orphaned before the migration aren't
   counted; they're #134's, along with a worker crash between PUT and recording a preview (the worker's own bytes,
   never a user's).

## Alternatives considered
- **A counter on `workspaces` kept by triggers** on versions, delivery files and the ledger: the total is one read,
  but every insert, update and delete of four size columns must keep it right, and a missed path drifts silently.
  ADR 0023 asks for less trigger logic, not more, and the sum is cheap at beta size. Revisit if a workspace's sum
  ever shows up as slow.
- **Count only rows, leave orphans to #134's sweep:** simplest, but facts 2 and 3 above get around it through the
  raw API, so the cap would be advisory. Rejected.
- **Count unfinished uploads only until their URL expires:** the abandoned object stays in R2 and stops counting, so
  fact 2 still gets around the cap. Rejected.
- **Keep R2 deletes in the Server Action and have the worker only confirm them:** saves the minute of delay, but keeps
  two paths for deletes, and the raw-API delete needs the worker anyway. One path is simpler.
- **A sweep that lists the bucket (#134 as filed):** would also find pre-migration orphans, but listing every object
  is Class A operations ($4.50 per million) and needs the R2 key in a scheduled job. The ledger knows exactly which
  keys to check. #134 stays a `later` chore for the few cases the ledger can't see (point 9).
- **A limit across all workspaces** (one number for the whole beta): Ryan already controls the total by how many
  studios he invites; the bill is at most invitees × $0.30/month at 20 GB.
- **50 GB or 100 GB** ($0.75 or $1.50/month full): more room for a working studio, but the free tier should leave a
  reason to pay. 20 GB ($0.30/month full) is about five ten-track albums with five WAV versions each (~70 MB per
  four-minute 24-bit version). It equals one project's extra-file cap (20 GB, #358), so on the free tier the
  workspace limit is the one a studio meets first. Ryan chose 20 GB on 2026-12-07, with a higher limit for paid
  plans when #143 is done: it caps the cost now, and the limit is meant as the friction point that sells upgrades later.

## Consequences
- A new member-callable function (`reserve_storage`) and worker function (`audio_storage_gone`), a trigger pair on
  deletes, a check on version insert and `add_delivery_file`, a ledger table, a column on `workspaces`: each gets its
  row in `docs/database.md`, a `comment on`, and its place in `database_rules.test.sql`. pgTAP proves a full workspace
  is refused, the per-workspace lock, a raw-API delete still counting, a version insert without a reservation refused,
  a re-reservation that would shrink a key's size having no effect, a finish refused once its `upload` row is due or
  leased, a track, project and workspace delete each leaving `delete` rows with the right `workspace_id` that still
  count, an abandoned upload still counting until its second pass, and that `authenticated` can't clear the ledger.
- E2E tamper tests: an upload past the limit is refused before signing; an abandoned upload keeps counting.
- The audio worker now matters for storage as well as previews: if it stops, deletes keep counting and studios fill.
  Its job rows are the monitor, as for previews.
- R2 deletes are no longer done by the Server Action (ADR 0016's "database first, then R2" still holds: the ledger row
  is written in the database's own transaction, then the worker deletes).
- The 20 GB per-project cap on extra files becomes enforced rather than advisory.
- #573's *Done when* is rewritten from this ADR once it is accepted.

## Changelog
| Date | Change | Why |
|---|---|---|
| 2026-12-07 | Created (Proposed). | #578: the decision #573 needs before the build. |
| 2026-12-07 | Point 3: a re-reservation never lowers a key's size, and only server key formats not already held are reserved; a finish is refused once its `upload` row is due or leased, and the worker claims before it deletes (point 4); ledger rows have no cascading foreign key to `workspaces`. | Claude review of PR #586 (two mediums, one low): shrinking a reservation through the API got around the cap; cleanup could race a late finish and delete a saved version's audio; a workspace delete could drop its own pending deletes. |
| 2026-12-07 | The limit is 20 GB (the free tier), not the drafted 50 GB; paid plans get more later (#143). | Ryan's pick on the PR thread. |
| 2026-12-07 | Accepted. | Ryan, on the PR thread. |
| 2026-12-07 | Points 3 and 4: the delete trigger takes `workspace_id` from the key; track and project deletes add a folder row so the worker still clears the folder; an abandoned upload becomes a `delete` row re-checked after 24 hours instead of being dropped; real function names. | Second Claude review of PR #586 (two mediums, one low): during a cascade the parent row is gone, so a lookup found no workspace; a PUT landing after the cleanup would never count; per-key deletes dropped today's whole-folder cleanup. |
| 2026-12-08 | As built in #573: the ledger has its own claim function (`audio_claim_storage`), not `audio_claim_job`; `workspace_storage(p_workspace_id)` takes the studio's id; a version's key must sit in its own track folder under its number (23514); an extra file refused by its own caps (MX413) keeps its reservation until the worker's abandoned check. Point 8's usage display: mockup A in `docs/specs/573-storage-cap/` (RG, 2026-12-08): a Storage card on Profile, and a note on Projects from 90% used. | Implementation of #573; the separate claim keeps deletes from waiting behind encodes. |
| 2026-12-08 | `workspace_storage` also returns `held_bytes` (uploads in progress or never finished, and their 24-hour second pass) apart from `pending_delete_bytes` (deletes due within the hour), and the card names both; a version delete with no saved preview pends its preview key anyway; the worker clears at most two ledger batches per run. | Claude review of PR #590 (one medium, two lows): the card said a cancelled upload's bytes free up "in a few minutes" when they count for about a day; a preview stored by a run that died wasn't deleted; a delete backlog could hold up a preview. |
| 2026-12-08 | A cancelled upload (Cancel, a new file in its place, or its track deleted) stops counting at once (`cancel_upload`, `release_uploads`); an abandoned one stops counting at the worker's 2-hour check, and the 24-hour second pass is size 0. The card says an unfinished upload frees up within 2 hours. | Ryan, on the review's finding that a cancelled upload counted for about 26 hours: "cancelled uploads should free immediately". |
| 2026-12-08 | Cancel-then-PUT is bounded: a cancelled row keeps its size in `released_bytes`, and `reserve_storage` refuses once stored plus cancelled in the last 2 hours would pass twice the limit. | Claude review of PR #590 (medium): a script could reserve, cancel and PUT through the signed URL in a loop, with no limit for about 2 hours. Ryan picked this bound on a card, 2026-12-08; MX508 gives it its own message (second review low). |
