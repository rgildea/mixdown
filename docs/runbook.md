# Beta runbook

What RG does by hand while the private beta runs. Each step names what it was tried on. The beta runbook story (#737)
adds the rest: inviting and removing people, deleting an account on request, restoring the database, where errors are
reported.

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
`rclone copyto backup:mixdown-backup/deleted/<date>/<key> prod:mixdown-dev/<key>`.

### Once per machine
`brew install rclone`. Then, in the shell you restore from, the account and the two remotes: `prod` with production's own
token (the app's read and write token on `mixdown-dev`, in 1Password), `backup` with the backup job's target pair:
```bash
export R2_ACCOUNT_ID=<account id> RCLONE_S3_NO_CHECK_BUCKET=true
export RCLONE_CONFIG_PROD_TYPE=s3 RCLONE_CONFIG_PROD_PROVIDER=Cloudflare
export RCLONE_CONFIG_PROD_ENDPOINT="https://$R2_ACCOUNT_ID.r2.cloudflarestorage.com"
export RCLONE_CONFIG_PROD_ACCESS_KEY_ID=<production key id> RCLONE_CONFIG_PROD_SECRET_ACCESS_KEY=<production secret>
export RCLONE_CONFIG_BACKUP_TYPE=s3 RCLONE_CONFIG_BACKUP_PROVIDER=Cloudflare
export RCLONE_CONFIG_BACKUP_ENDPOINT="https://$R2_ACCOUNT_ID.r2.cloudflarestorage.com"
export RCLONE_CONFIG_BACKUP_ACCESS_KEY_ID=<target key id> RCLONE_CONFIG_BACKUP_SECRET_ACCESS_KEY=<target secret>
rclone lsf --max-depth 1 prod:mixdown-dev && rclone lsf --max-depth 1 backup:mixdown-backup
```

### One file, or a few
A version or extra file whose rows are there but whose audio is gone ("can't play", a failed download). Its key is
the version's `object_key` (or `playback_object_key`, `preview_object_key`), or the extra file's `object_key`:
```bash
echo '<key>,true,now' > keys.csv
scripts/audio-restore.sh restore keys.csv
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
2. `scripts/audio-restore.sh restore keys.csv`. Keys it reports no copy of are lost: their versions show "can't play".

### After a database restore
Supabase restores the whole project to an earlier time, so its rows may name files deleted since, and production may
hold files no restored row names. Restore the database first (#737), then:
1. List production's objects first: `scripts/audio-restore.sh list > objects.txt`. Only after it returns, run the query on the
   restored database and export `keys.csv`, as in "Everything" above, and run `restore keys.csv`. The order matters:
   the server reserves a key (a ledger row) before it signs an upload, so every object in the listing has a row when
   the query runs, and an upload that starts after the listing isn't in it, so it can't be deleted below. `reconcile`
   refuses a query that ran before the listing (the listing's first line and the query's `at`).
2. List what no row names: `scripts/audio-restore.sh reconcile objects.txt keys.csv`. Objects under a ledger folder
   row (a key ending in `/`) are kept: the audio worker deletes those.
3. Read the list. If it's what you expect (files uploaded after the restore point), delete them so nothing stored goes
   uncounted: `scripts/audio-restore.sh reconcile objects.txt keys.csv --delete`. This one delete outside the audio
   worker is allowed by ADR 0031 (an exception to ADR 0027 point 4).

### Check the restore works (once, #736)
On real R2, with the `r2` helper from [development.md](development.md#preview-audio-bucket-once-209) (step 4) and
production's own token in `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY`, plus one more helper that shows the stored
SHA-256 (ADR 0003):
```bash
r2head() { curl -s -I --aws-sigv4 "aws:amz:auto:s3" --user "$R2_ACCESS_KEY_ID:$R2_SECRET_ACCESS_KEY" \
  -H "x-amz-content-sha256: UNSIGNED-PAYLOAD" -H "x-amz-checksum-mode: ENABLED" \
  "https://$R2_ACCOUNT_ID.r2.cloudflarestorage.com/$1" | grep -i -e '^HTTP' -e 'checksum-sha256'; }
r2 PUT mixdown-dev/backup-check/test.txt --data-binary hello \
  -H "x-amz-checksum-sha256: $(printf hello | openssl dgst -sha256 -binary | base64)"
r2head mixdown-dev/backup-check/test.txt
```
1. Run the backup (Actions → Audio backup → Run workflow). Then `r2 DELETE mixdown-dev/backup-check/test.txt` and run
   it again.
2. `rclone lsf -R backup:mixdown-backup/deleted/` lists `<today>/backup-check/test.txt`.
3. `echo backup-check/test.txt,true,now > keys.csv && scripts/audio-restore.sh restore keys.csv` says
   `Copying 1 from deleted/<today>/`. Then `r2head mixdown-dev/backup-check/test.txt` shows `200`.
4. Clean up: `r2 DELETE mixdown-dev/backup-check/test.txt` (the next run moves it to `deleted/`, gone in 30 days).

A restored file does NOT keep its stored SHA-256 (checked on R2 2026-12-21: `r2head` showed `200` and no
`x-amz-checksum-sha256`): the two remotes use different tokens, so rclone copies by download and upload, and sends
no checksum. The file still plays and downloads, and its details still show the right SHA-256: the app reads
storage's SHA-256 only once, when an upload is added (`statObject` in `upload-actions.ts` and
`delivery-file-actions.ts`), and the database keeps the value shown on the file's details.
