# Beta runbook

What RG does by hand while the private beta runs: who's in, what they use, taking someone out, and getting data
back. Each section says what it was tried on. SQL runs in the Supabase dashboard (`mixdown-dev` → SQL Editor), which
runs as `postgres`: it bypasses RLS, so read each query before running it. There is no admin page, and the app never
holds the service-role key.

## Invite someone
```bash
op run --env-file=.env.invite -- npm run invite -- --remote someone@example.com
```
It allowlists the address and creates the account in one step (ADR 0004), then sends the invite email with their
first sign-in link (#733). Run it again to re-send, until they first sign in; after that it sends nothing and says
so: they get a link at `/login`. At first sign-in they accept the beta Terms (#734) and name their studio. Who's in
and what they use: [the usage report](#usage-report).

Tried on the local stack (2026-12-21): `npm run invite -- beta1@example.test`, the email in Mailpit, its link signed
in. The app sends the email, and invites count toward the engineers' 35 sign-in emails a day
([limits and setup](development.md#sign-in-email-on-production-adr-0035-976)).

## Usage report
`supabase/scripts/usage.sql`, read only: paste it into the SQL Editor and run it. One row per studio, biggest first:
its members, when it started, the last sign-in, projects, tracks, versions, comments on its tracks, the storage the
20 GB cap counts (ADR 0027) and its share of the cap. The last row totals them, counts accounts, and counts
`reviewers`: the anonymous accounts review-link clients get (ADR 0005). Locally:
`psql "$(npx supabase status -o json | jq -r .DB_URL)" -f supabase/scripts/usage.sql`.

Tried on the local stack (2026-12-21) with seeded studios: the counts and sizes matched what was seeded (55 MB from
a WAV, an AIFF with its copy and preview, and an extra file; 7 MB from a version and an upload in progress), and
the total row counted the anonymous account.

## Remove someone's access
Keeps their studio and everything in it; they can't sign in again until you undo it. Replace the address in both
lines:
```sql
update auth.users set banned_until = now() + interval '100 years' where email = 'someone@example.com' and not is_anonymous;
delete from auth.sessions where user_id = (select id from auth.users where email = 'someone@example.com' and not is_anonymous);
```
The app signs them out at their next page load (pages ask Auth, which no longer finds the session). Removal isn't
complete at once (#853): allow an hour after the two lines before you treat them as fully out. Their clients' review
links keep working, and so do the notification emails their clients' comments and reviews send them (the
email drain doesn't look at `banned_until`). To stop both, revoke the links:
`update public.share_links set revoked_at = now() where revoked_at is null and project_id in (select id from public.projects where workspace_id = (select workspace_id from public.workspace_members m join auth.users u on u.id = m.user_id where u.email = 'someone@example.com' and m.role = 'owner'));`.
Undo: `update auth.users set banned_until = null where email = 'someone@example.com' and not is_anonymous;`.

Tried on the local stack (2026-12-21): after the two lines their refresh token was refused (`refresh_token_not_found`),
and a new sign-in link was refused (`user_banned`); after the undo a new link signed in.

## Delete an account on request
By hand until #82. It deletes their studio and everything in it (projects, tracks, versions, comments, review links,
reviews, deliveries), their profile and Terms acceptance, and their allowlist row; their comments on other studios'
tracks stay, with no author (ADR 0013). Replace the address, then run it; it's one block, so it all happens or none
does:
```sql
do $$
declare
  target constant text := 'someone@example.com'; -- the account to delete, lower case
  uid uuid := (select id from auth.users where email = target and not is_anonymous);
  studios uuid[] := array(select workspace_id from public.workspace_members where user_id = uid and role = 'owner');
begin
  if uid is null then raise exception 'No account for %', target; end if;
  if exists (select 1 from public.workspace_members where workspace_id = any(studios) and user_id <> uid) then
    raise exception 'Someone else is a member of their studio: decide what happens to it first';
  end if;
  -- A released delivery blocks deleting its project (MX423): withdraw it, as the owner.
  update public.deliveries set withdrawn_at = now(), withdrawn_by = uid
   where withdrawn_at is null and replaced_by is null
     and project_id in (select id from public.projects where workspace_id = any(studios));
  -- Projects, tracks, versions, comments, review links, reviews and deliveries go with the studio; the delete
  -- triggers queue every stored file for the audio worker (ADR 0027).
  delete from public.workspaces where id = any(studios);
  delete from private.invites where email = target; -- can't be invited back by accident (ADR 0004)
  delete from private.sign_in_emails where user_id = uid; -- who was emailed in the last day (#976)
  delete from auth.users where id = uid;            -- profile, Terms acceptance and sessions go with it
  raise notice 'Deleted % and % studio(s)', target, cardinality(studios);
end $$;
```
- **Their audio**: the audio worker deletes it from `mixdown-dev` on its next run (minutes). The nightly backup keeps
  it in `deleted/<date>/` for 30 days ([Restore audio](#restore-audio)), so it is gone everywhere about 31 days after.
  More than 100 files stop the next backup: once their audio is gone from `mixdown-dev`, run it by hand with no limit
  ([how](#the-backup-stopped-on-too-many-deletes)), or the rest stay in the backup longer.
- **If it fails with `review_submissions_actor_id_fkey` or `review_actions_actor_id_fkey`**, they reviewed another
  studio's project while signed in, and that review is on the other studio's approval record. Nothing was deleted.
  What happens to it is one of #82's open questions: ask before changing anything.
- Their clients' anonymous accounts stay, with nothing left to open.
- Outside the database: Resend keeps the emails sent to them in its logs, and Sentry may hold errors from their
  requests (no email addresses, ADR 0031).

Tried on the local stack (2026-12-21): an invited, signed-in account with a project, a track, a version, a review
link, a client's approval, a released delivery and a comment on another studio's track. After the block: the account,
its studio and allowlist row were gone, the comment stayed with no author, the usage report dropped the studio, the
ledger held delete rows for the track folder, the project's files folder and each object, and a new sign-in link was
refused (422). A second account that had reviewed another studio's project failed on `review_submissions_actor_id_fkey`
and was left whole. Not tried: the audio worker deleting the objects, and the hosted SQL Editor.

## Restore the database
Supabase Pro keeps a daily backup for the last 7 days; point-in-time recovery is an add-on (about $100/month for 7
days) that Mixdown doesn't have ([Supabase docs](https://supabase.com/docs/guides/platform/backups)). A restore is
whole-project: every studio loses everything since the backup (comments, uploads, reviews, sign-ups), and the project
is down while it runs. Use it when data is wrong everywhere (a bad migration, a bad script), not for one studio's
mistake.
1. Pick the backup: the newest one made before the damage. Note its time.
2. Supabase → `mixdown-dev` → Database → Backups → Scheduled backups → Restore, and confirm. Wait until the project
   is back up.
3. Migrations merged since the backup are undone too: `npx supabase migration list --remote` shows them, and
   [Applying migrations to production by hand](development.md#applying-migrations-to-production-by-hand-fallback)
   puts them back. Until then production's code runs against an older schema.
4. Audio: [After a database restore](#after-a-database-restore).
5. Everyone who signed in after the backup is signed out (their sessions aren't in it). An email queued in the minute
   before the backup and sent after it may go out again.

Not tried: Supabase backups exist only on hosted projects, so nothing here ran on the local stack.

## Cloudflare's check is down
Nobody new can open a review link or sign in while the captcha can't run (ADR 0035): they read "We couldn't check your
browser", or "Couldn't start your listening session" when only Supabase can't reach Cloudflare. Clients who have listened before and engineers who are signed in carry on.
1. Check it isn't one person's content blocker: try a review link in a private window, and look at
   [Cloudflare's status page](https://www.cloudflarestatus.com/) for Turnstile.
2. Supabase dashboard (`mixdown-dev`) → Authentication → Attack Protection: turn **Enable Captcha protection** off and save. No
   deploy. Listen and sign-in work again; a press may take 10 seconds while the page still tries the check.
3. Turn it back on once Turnstile is up. The secret key is in 1Password.

Tried on the local stack (2026-12-30), with Cloudflare blocked: refused with the captcha on, let in with it off.

## Where errors are reported
- **Sentry** (ADR 0031, #735): errors from production's server and browsers, emailed to RG on each new issue. Setup
  and what is scrubbed: development.md, "Error reports on production".
- **Vercel** → the project → Logs, filtered to production and Error: every server log, kept 1 day on Pro
  ([Vercel docs](https://vercel.com/docs/logs/runtime)).
- **The audio worker**: a failed preview keeps its `last_error` in `private.audio_jobs`
  (`select version_id, attempts, last_error from private.audio_jobs where done_at is null and last_error is not null;`).
- **Emails**: a send that failed keeps its `last_error` in `private.email_outbox`
  (`select kind, attempts, last_error from private.email_outbox where sent_at is null and last_error is not null;`).
- **Sign-in email** (#976): Vercel's logs for `/api/auth/send-email`; Sentry when our server failed or a day's allowance ran
  out ([how to let someone in](development.md#sign-in-email-on-production-adr-0035-976)).
- **The nightly audio backup**: GitHub emails the repo owner when a run fails. If its log says `--max-delete threshold
  reached`: [The backup stopped on too many deletes](#the-backup-stopped-on-too-many-deletes).

Tried: the two SQL lines on the local stack (no rows). Sentry: checked by its own setup step in development.md.

## Restore audio
Production audio is copied every night into `mixdown-backup` (ADR 0031 decision 2; setup and cost in
[development.md](development.md#audio-backup-bucket-once-736)): `current/` holds what production held at the last run,
and `deleted/<date>/` what production deleted before that night's run, for 30 days. It brings back audio lost while
its rows remain (a bug, a bad script, a leaked token, a wiped bucket). It can't undo a track or project deleted in the
app: those rows are gone too (ADR 0016). A file uploaded and lost between two runs was never copied.

Restores copy back only keys a row still names, so the storage ledger stays right (ADR 0027). `scripts/audio-restore.sh`
does the copying: for each key production lacks, it takes `current/`, else the newest `deleted/<date>/` that holds it,
and lists any key no copy holds. It copies only missing objects. The app never overwrites an object (every key is
new, and the database refuses a key it already holds), so a damaged object means something outside the app wrote
it. Before the next nightly run, delete it in production and restore it as missing. After that run `current/` holds
the damaged bytes too, so copy the good one by hand from the `deleted/<date>/` of the night after the damage:
`op run --env-file=.env.ops -- scripts/rclone.sh copyto backup:mixdown-backup/deleted/<date>/<key> prod:mixdown-dev/<key>`.

### The backup stopped on too many deletes
A run fails with `--max-delete threshold reached` when more than 100 files the backup holds are gone from production
(#845). It has already copied anything new, and moved about 100 of the gone files to `deleted/<date>/`; the rest are
still in `current/`, so nothing is lost yet. But each nightly run moves about 100 more, and each file is deleted for
good 30 days after it moved, so settle it within 30 days of the first failure. A version can be three files, so deleting
one big project can be enough. The run's "Sizes" summary shows how many files production and the backup hold.

Find out what deleted them: a project, track or account deleted in the last day, or nothing you know of.
- **Not meant** (a bug, a bad script, a leaked token): stop the cause first, and replace the token if it leaked. Then
  restore: ["Everything"](#everything-a-wiped-bucket) below. It looks in `current/` and in every `deleted/<date>/`.
  The next run then passes.
- **Meant**: run the backup once by hand with no limit: Actions → Audio backup → Run workflow, `max_delete` `-1`, or
  `gh workflow run audio-backup.yml -f max_delete=-1`. The nightly runs keep the limit of 100.

Tried on R2 (2026-12-22, 234 files gone from production): with the limit of 100 the run copied the new files, moved 96 and
failed; with `-1` it moved the other 138 and passed. rclone works on several files at once, so it can stop a few short of
100. It counts a move on R2 as two deletes, so the workflow passes it twice the number of files.

### Once per machine
The [ops helpers](development.md#ops-helpers-once-per-machine-842): `.env.ops` holds the two remotes, `prod` with
production's own token (the app's read and write token on `mixdown-dev`) and `backup` with the backup job's target pair,
and `scripts/rclone.sh install` fetches the repo's pinned rclone. Run the commands below from the repo root;
`op run --env-file=.env.ops --` in front gives a command the keys while it runs. Check both remotes:
```bash
op run --env-file=.env.ops -- scripts/rclone.sh lsf --max-depth 1 prod:mixdown-dev
op run --env-file=.env.ops -- scripts/rclone.sh lsf --max-depth 1 backup:mixdown-backup
```

### One file, or a few
A version or extra file whose rows are there but whose audio is gone ("can't play", a failed download). Its key is
the version's `object_key` (or `playback_object_key`, `preview_object_key`), or the extra file's `object_key`:
```bash
echo '<key>,true,now' > keys.csv
op run --env-file=.env.ops -- scripts/audio-restore.sh restore keys.csv
```

### Everything (a wiped bucket)
1. In the Supabase dashboard (`mixdown-dev` → SQL Editor), run this one query (one statement, so one snapshot) and
   export the result as CSV (Results → Export → CSV) to `keys.csv`. `held` is true for a key whose row holds a stored
   file, false for a ledger key (an unfinished upload, or a delete the audio worker hasn't done yet); `at` is when it
   ran:
   ```sql
   select key, held, to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as at from (
     select object_key as key, true as held from public.versions
     union select playback_object_key, true from public.versions where playback_object_key is not null
     union select preview_object_key, true from public.versions where preview_object_key is not null
     union select object_key, true from public.delivery_files
     union select object_key, false from private.storage_pending
   ) k order by 1;
   ```
2. `op run --env-file=.env.ops -- scripts/audio-restore.sh restore keys.csv`. Keys it reports no copy of are lost: their
   versions show "can't play".

### After a database restore
Supabase restores the whole project to an earlier time, so its rows may name files deleted since, and production may
hold files no restored row names. Restore the database first ([Restore the database](#restore-the-database)), then:
1. List production's objects first: `op run --env-file=.env.ops -- scripts/audio-restore.sh list > objects.txt`. Only
   after it returns, run the query on the restored database and export `keys.csv`, as in "Everything" above, and run
   `restore keys.csv`. The order matters: the server reserves a key (a ledger row) before it signs an upload, so every
   object in the listing has a row when the query runs, and an upload that starts after the listing isn't in it, so it
   can't be deleted below. `reconcile` refuses a query that ran before the listing (the listing's first line and the
   query's `at`).
2. List what no row names: `op run --env-file=.env.ops -- scripts/audio-restore.sh reconcile objects.txt keys.csv`.
   Objects under a ledger folder row (a key ending in `/`) are kept: the audio worker deletes those.
3. Read the list. If it's what you expect (files uploaded after the restore point), delete them so nothing stored goes
   uncounted: `op run --env-file=.env.ops -- scripts/audio-restore.sh reconcile objects.txt keys.csv --delete`. This one
   delete outside the audio worker is allowed by ADR 0031 (an exception to ADR 0027 point 4).

### Check the restore works (once, #736)
On real R2, with the `r2` and `r2head` helpers and production's own token. `r2head` shows the stored SHA-256
(ADR 0003):
```bash
r2 prod PUT mixdown-dev/backup-check/test.txt --data-binary hello \
  -H "x-amz-checksum-sha256: $(printf hello | openssl dgst -sha256 -binary | base64)"
r2head prod mixdown-dev/backup-check/test.txt
```
1. Run the backup (Actions → Audio backup → Run workflow). Then `r2 prod DELETE mixdown-dev/backup-check/test.txt` and
   run it again.
2. `op run --env-file=.env.ops -- scripts/rclone.sh lsf -R backup:mixdown-backup/deleted/` lists
   `<today>/backup-check/test.txt`.
3. `echo backup-check/test.txt,true,now > keys.csv && op run --env-file=.env.ops -- scripts/audio-restore.sh restore keys.csv`
   says `Copying 1 from deleted/<today>/`. Then `r2head prod mixdown-dev/backup-check/test.txt` shows `200`.
4. Clean up: `r2 prod DELETE mixdown-dev/backup-check/test.txt` (the next run moves it to `deleted/`, gone in 30 days).

A restored file does NOT keep its stored SHA-256 (checked on R2 2026-12-21: `r2head` showed `200` and no
`x-amz-checksum-sha256`): the two remotes use different tokens, so rclone copies by download and upload, and sends
no checksum. The file still plays and downloads, and its details still show the right SHA-256: the app reads
storage's SHA-256 only once, when an upload is added (`statObject` in `upload-actions.ts` and
`delivery-file-actions.ts`), and the database keeps the value shown on the file's details.

## Wipe test data (once, #738)
Before the first invite, production's test data goes, so everything after it is real (#145). The SQL is
`supabase/scripts/wipe-test-data.sql`; its header lists what goes and what stays. Run it in the Supabase dashboard
(`mixdown-dev` → SQL Editor) one step at a time, with your sign-in email in place of `you@example.com` in steps 1
and 3. Steps 1 and 3 can't be undone. Nobody uploads while it runs.

What goes: every project and all it holds (tracks, versions, comments and replies, reviews, deliveries, extra files,
share links, download log, payments, queued and sent emails); every account but yours, client guests included, the
workspaces they leave empty and the invites they leave without an account (an invite with no account lets anyone sign
up as that address, ADR 0004; `npm run invite` makes both again); every stored file (the audio worker deletes them, as
for a delete in the app). What stays: your account, profile, Terms acceptance, invite and workspace (name, members,
storage limit).
The nightly audio backup keeps each deleted file under `deleted/<date>/` for 30 days, then it is gone.

1. **Step 0** (read only): the counts of what goes, and the other accounts (the commented query). Check the counts look
   like test data and that your account is in the list.
2. **Step 1**: withdraws any active delivery (a project with one can't be deleted) and deletes every project. It stops
   unless exactly one account has your email. The notice says how many projects went.
3. **Step 2** (read only): run it every minute or so until `delete_rows` reads 0. `stored_bytes` then equals
   `upload_bytes`, uploads nobody finished, which the worker clears within 24 hours: it reads 0 by the next day.
4. **Step 3**: deletes every other account, then every workspace with no member and every invite with no account. It
   refuses while the worker is still deleting.
5. **Storage**: `op run --env-file=.env.ops -- scripts/rclone.sh lsf -R --files-only prod:mixdown-dev` (remotes as in
   "Restore audio") lists nothing, or only keys step 2's `upload_rows` still name
   (`select object_key from private.storage_pending`). Anything else predates the storage ledger (#573) and nothing
   counts it: read the list, save it as `leftovers.txt` and
   `op run --env-file=.env.ops -- scripts/rclone.sh delete prod:mixdown-dev --files-from-raw leftovers.txt --no-traverse`.
6. **Check**: sign in, upload a version, share the project, and comment from a private window with the link.
