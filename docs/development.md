# Developing Mixdown

How to set up a machine, the everyday loop, and every command. Rules for AI tools are in
[AGENTS.md](../AGENTS.md); this guide is for humans.
Running the private beta by hand (invites, usage, removing or deleting an account, restores, where errors go) is in
the [beta runbook](runbook.md).

## One-time setup
1. Install Node 22.19+ and a Docker runtime ([OrbStack](https://orbstack.dev) or Docker Desktop). Start it.
2. Clone the repo and install dependencies (all workspaces):
   ```bash
   npm install
   ```
   Use npm 11 or later (`npm -v`; `npm install --global npm@11` updates it). npm 10 rewrites 27 `"dev": true` marks in
   `package-lock.json` that npm 11 removes again, so the root `package.json` asks for 11 (`devEngines`) and npm 10
   prints a warning. `npm ci` never writes the lockfile, so CI and Vercel can stay on Node 22's npm 10. To change a
   dependency on a machine with npm 10: `npx npm@11 install <package>`.
3. Start the local stack (Supabase, Mailpit, RustFS as the R2 stand-in), apply migrations, seed dev users:
   ```bash
   npm run db:start
   ```
4. Create the app's env file. The example already holds the local values (fixed demo keys, not secrets):
   ```bash
   cp apps/web/.env.example apps/web/.env.local
   ```
5. For end-to-end tests, install the browser once:
   ```bash
   npx playwright install chromium
   ```
   Again after a pull that upgrades Playwright, which needs a newer browser. A cloud session can't download one: run
   `scripts/webkit-server.sh`, whose image has Chromium too, and set the `PW_TEST_CONNECT_WS_ENDPOINT` it prints without
   `E2E_PART`.
6. Start the app and check it works: open http://localhost:3000, sign in as `dev@example.test`, and
   click the magic link in Mailpit (http://127.0.0.1:55324).
   ```bash
   npm run dev
   ```

For work against the hosted project (`mixdown-dev`, which is production: see [Environments](#environments)) you also need:
- The Supabase CLI logged in and linked to `mixdown-dev` (both per machine):
  `npx supabase login`, then `npx supabase link --project-ref <project-ref>`. The ref is the
  Project ID in the Supabase dashboard: `mixdown-dev` → Project Settings → General.
- The 1Password CLI (`op`) signed in, for hosted invites. `.env.invite` (gitignored) holds 1Password
  references for `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`.
- For R2 and its tokens: the [ops helpers](#ops-helpers-once-per-machine-842).

## Local services
| Service | URL | Notes |
|---|---|---|
| App | http://localhost:3000 | `npm run dev` |
| Supabase API | http://127.0.0.1:55321 | Ports are 553xx to avoid clashes on 54321 |
| Mailpit | http://127.0.0.1:55324 | Catches all email; API at `/api/v1`. SMTP on 55325 for the app's notification email |
| Studio | http://127.0.0.1:55323 | Local dashboard (off in cloud sessions unless `MIXDOWN_STUDIO=1`). Bypasses RLS |
| RustFS | http://127.0.0.1:55340 | S3-compatible storage, bucket `mixdown-local` |

Dev users: `dev@example.test` and `dev2@example.test`. Sign in at the app, then click the magic link
in Mailpit. Local Supabase allows one email per user per second.

## The core loop
Each piece of work starts from a GitHub issue. These are the commands; the rules for each step are in the start-story and
pr-watch skills (`.claude/skills/`, branch name, docs to update, PRs) and the `AGENTS.md` of each folder (tests).

1. **Branch** from up-to-date main and push it:
   ```bash
   git switch main && git pull
   git switch -c s4/169-invite-approver && git push -u origin s4/169-invite-approver
   ```
2. **Start the stack, then the app,** and leave the app running while you work (it reloads on save):
   ```bash
   npm run db:start   # safe to re-run; applies migrations pulled since
   npm run dev        # http://localhost:3000
   ```
3. **Change the schema, if needed,** only via a migration. Start the migration one of two ways:
   - Writing SQL: `npx supabase migration new <name>`, then write it in `supabase/migrations/`.
   - Prototyped in Studio: capture it **first**, with `npx supabase db diff -f <name>`, before anything below
     (`db:reset` wipes the local DB, Studio changes included).

   Then, either way:
   ```bash
   npm run db:reset                    # rebuild local DB from migrations and re-seed (proves the migration rebuilds it)
   npm run db:types                    # regenerate DB types; commit the result (CI fails on a stale file)
   ```
4. **Write code and tests:** unit tests in `apps/web/unit/`, E2E in `apps/web/e2e/`, pgTAP in
   `supabase/tests/database/`.
5. **Verify** before pushing:
   ```bash
   npm run check && npm run build      # check = repo rules, then lint + Next plugin check + typecheck side by side, then unit tests
   npm run db:test
   npx playwright test e2e/<file>.spec.ts   # from apps/web: only the specs you changed, if quick
   ```
   The full `npm run test:e2e` runs in CI on the ready PR; locally it refuses to run every test unless `E2E_ALL=1`.
6. **Open a PR** (template in `.github/pull_request_template.md`) and check it on its Vercel preview
   ([below](#testing-on-a-preview)).
7. **After merge,** check the Supabase check on `main` is green; `db push` by hand is only the fallback
   ([below](#applying-migrations-to-production-by-hand-fallback)).

## Environments
| Where | Supabase | Audio | Email |
|---|---|---|---|
| Local (Mac, cloud sessions, CI) | CLI stack in Docker | RustFS | Mailpit |
| Preview of a PR (`mixdown-git-<branch>-ryan-gildeas-projects.vercel.app`) | Its own preview branch of `mixdown-dev`: migrations + `seed.sql`, deleted on merge/close | R2 `mixdown-preview` (objects deleted after 30 days; [below](#preview-audio-bucket-once-209)) | Supabase's built-in sender (org members only, a few an hour; `config.toml` turns custom SMTP off for branches) |
| Production (https://mixdown.audio; mixdown-three.vercel.app still works) | `mixdown-dev` (Pro) | R2 `mixdown-dev` | Custom SMTP (Resend) |

The name is historical: `mixdown-dev` **is** production (ADR 0018). There is no separate prod project.

## Testing on a preview
Every PR gets its own database (ADR 0018), so this is how any PR is tested, with or without a migration:
1. Push the branch and open the PR. Supabase creates a preview branch, runs the migrations and `seed.sql`, and
   comments on the PR with its status. Each later push applies only the new migrations.
   The integration's concurrent-branch limit is 4, which fits 3 PRs (at 3 it only ever ran 2; #757), so AGENTS.md
   caps open PRs at 3. A PR past it gets a "limit of concurrent preview branches" comment and no database, and its
   preview fails closed.
2. Supabase's Vercel integration sets the preview's Supabase env vars to that branch and redeploys the preview.
   Use the branch alias `mixdown-git-<branch>-ryan-gildeas-projects.vercel.app` from that redeploy (Vercel → the
   PR's deployments, newest). Builds before the branch exists (pushes before the PR, the PR's first build) point at
   no database and show errors: that's expected (ADR 0018).
3. Sign in at the preview's `/login` with your Supabase org address: the branch already has your account
   (`supabase/seed-preview-invite.sql`, set up [below](#sign-in-on-previews-once-757)), and the first sign-in shows
   the beta Terms step. The email links to the branch alias, even if you signed in from a single build's address. The
   email comes from Supabase's built-in sender: it only delivers to members of the Supabase org and allows a few
   emails an hour (ADR 0018). If it doesn't arrive, sign in with a generated link instead, with the branch's own URL
   and service-role key (Supabase dashboard → switch to the branch → Project Settings → API keys):
   ```bash
   curl -s -X POST "https://<branch-ref>.supabase.co/auth/v1/admin/generate_link" \
     -H "apikey: <branch key>" -H "Authorization: Bearer <branch key>" -H "Content-Type: application/json" \
     -d '{"type":"magiclink","email":"you@example.com"}' | grep -o '"hashed_token":"[^"]*"'
   ```
   and open `<preview URL>/auth/callback?token_hash=<hashed_token>&type=magiclink`.
   Seed files run only when a branch is created: after changing one, close and reopen the PR.
4. Merging deletes the branch and applies the migrations to production. Closing the PR deletes the branch.

Vercel skips the build when every file changed since the branch's last deployment (on its first deployment: since
`main`'s tip) is one no deployment reads: Markdown, `docs/`, `notes/`, `.claude/`, `.github/`, `infra/`, `scripts/`,
tests and their configs (`apps/web/vercel.json` → `scripts/vercel-ignore-build.sh`, #742). Previews also
skip any branch whose latest commit is the agent bug fixer's (ADR 0019): previews hold the Preview env's secrets, so an
agent fix gets a preview only after a human pushes a commit to its branch. Since #209 that env's R2 token reaches only
`mixdown-preview`, never production's bucket.

## Sign-in on previews (once, #757)
Every preview branch starts with Ryan's account, from an address encrypted in `supabase/.env.preview` (ADR 0018). To set
it up, or to change the address, from the repo root on a branch with an open PR:
1. Encrypt the address. It must be a member of the Supabase org, or the branch can't email it:
   ```bash
   npx @dotenvx/dotenvx@2.38.2 set PREVIEW_INVITE_EMAIL "you@example.com" -f supabase/.env.preview -fk supabase/.env.keys
   ```
   This writes `supabase/.env.preview` (encrypted, committed) and `supabase/.env.keys` (the key, ignored by git: never
   commit it).
2. Give the key to the Supabase project, once: `npx supabase secrets set --env-file supabase/.env.keys --remote=<project-ref>`.
3. Check that the file shows `encrypted:` and no plain address, then commit and push only `supabase/.env.preview`.
4. Once Supabase's run for that push has finished, close and reopen the PR for a fresh branch, and sign in on its
   preview. (Closed mid-run, the old branch's run fails on the PR with a 404; the next push clears it.)
Keep `supabase/.env.keys` in 1Password: without it, step 1 makes a new key and step 2 has to run again.

## Domains setup (once, #11, #16)
Production is `https://mixdown.audio`; previews stay on `vercel.app` (ADR 0018; no Preview Deployment Suffix, it's
$100/month). DNS stays at the current provider (Resend's records are there); don't move nameservers.
1. Vercel → Settings → Billing: upgrade to **Pro** ($20/month; Hobby is non-commercial and capped at 100 deployments
   a day).
2. R2 CORS first, or uploads and playback fail on the new origins (ADR 0003):
   `npx wrangler r2 bucket cors set mixdown-dev --file infra/r2-cors.json`
   (Run it again whenever `infra/r2-cors.json` changes, before merging: #21 added `if-none-match`. The preview
   bucket has its own file, `infra/r2-cors-preview.json`: change both together. To check what R2
   does with the upload retry's signed PUTs: `node --env-file=<file with R2_ACCOUNT_ID, R2_ACCESS_KEY_ID,
   R2_SECRET_ACCESS_KEY, R2_BUCKET> scripts/r2-put-checks.mjs`.)
3. Vercel → `mixdown` → Settings → Domains: add `mixdown.audio` and `www.mixdown.audio` (redirect `www` to the apex).
   Add the DNS records Vercel shows at your DNS provider. Keep `mixdown-three.vercel.app`.
4. Supabase → `mixdown-dev` → Authentication → URL Configuration: Site URL `https://mixdown.audio/auth/callback`.
   Redirect URLs: add `https://mixdown.audio/**`. **Remove any `*.vercel.app` glob**: anyone can name a Vercel
   project to match one (ADR 0018). Keep only the exact `https://mixdown-three.vercel.app/**` for old links.
5. Vercel env: `NEXT_PUBLIC_SITE_URL=https://mixdown.audio` for Production and Preview, then redeploy production
   (it's inlined at build time). Share links now use the new domain.
6. Email drain (SQL Editor, production), once the redeploy is live:
   ```sql
   select vault.update_secret((select id from vault.secrets where name = 'email_drain_url'),
                              'https://mixdown.audio/api/email/drain');
   ```
   Then the outcome check from "Notification email on production", step 4.
7. Smoke test on `https://mixdown.audio`: sign in, upload, play, share link in a private window, comment, email.

## Ops helpers (once per machine, #842)
`scripts/ops.sh` holds the shell helpers the sections below and the [runbook](runbook.md) use on R2, Cloudflare tokens
and GitHub secrets: `r2`, `r2head`, `cf_group`, `cf_bucket_policy`, `s3keys`, `gh_secret_pair`. Each has a comment there
on what it does and needs. They work in zsh and bash, from any folder. `op` (1Password) and `gh` are installed and
signed in per machine; `cf` comes with `npm install`, and `rclone` from the script in step 3.
1. Add this line to `~/.zshrc`, with this checkout's path, then open a new terminal:
   ```bash
   source ~/projects/mixdown/scripts/ops.sh
   ```
2. Create `.env.ops` in the repo root (gitignored). It holds 1Password references, never a key: in 1Password, a field's
   menu → Copy Secret Reference. The account ID isn't a secret (Cloudflare dashboard → Account home → the account's ⋯
   → Copy account ID). The rclone `PROD` remote uses the same two references as the `prod` token, `BACKUP` the same as
   `backup-target`:
   ```bash
   R2_ACCOUNT_ID=<account id>
   # prod: mixdown-dev, read and write (the app's own token)
   R2_PROD_ACCESS_KEY_ID=op://<vault>/<prod item>/<id field>
   R2_PROD_SECRET_ACCESS_KEY=op://<vault>/<prod item>/<secret field>
   # preview: mixdown-preview, read and write
   R2_PREVIEW_ACCESS_KEY_ID=op://<vault>/<preview item>/<id field>
   R2_PREVIEW_SECRET_ACCESS_KEY=op://<vault>/<preview item>/<secret field>
   # backup-source: mixdown-dev, read only
   R2_BACKUP_SOURCE_ACCESS_KEY_ID=op://<vault>/<source item>/<id field>
   R2_BACKUP_SOURCE_SECRET_ACCESS_KEY=op://<vault>/<source item>/<secret field>
   # backup-target: mixdown-backup, read and write
   R2_BACKUP_TARGET_ACCESS_KEY_ID=op://<vault>/<target item>/<id field>
   R2_BACKUP_TARGET_SECRET_ACCESS_KEY=op://<vault>/<target item>/<secret field>
   # rclone, both remotes
   RCLONE_S3_NO_CHECK_BUCKET=true
   # rclone's prod: remote. Same two references as R2_PROD_*
   RCLONE_CONFIG_PROD_TYPE=s3
   RCLONE_CONFIG_PROD_PROVIDER=Cloudflare
   RCLONE_CONFIG_PROD_ENDPOINT=https://<account id>.r2.cloudflarestorage.com
   RCLONE_CONFIG_PROD_ACCESS_KEY_ID=op://<vault>/<prod item>/<id field>
   RCLONE_CONFIG_PROD_SECRET_ACCESS_KEY=op://<vault>/<prod item>/<secret field>
   # rclone's backup: remote (the mixdown-backup bucket). Same two references as R2_BACKUP_TARGET_*, not the source
   RCLONE_CONFIG_BACKUP_TYPE=s3
   RCLONE_CONFIG_BACKUP_PROVIDER=Cloudflare
   RCLONE_CONFIG_BACKUP_ENDPOINT=https://<account id>.r2.cloudflarestorage.com
   RCLONE_CONFIG_BACKUP_ACCESS_KEY_ID=op://<vault>/<target item>/<id field>
   RCLONE_CONFIG_BACKUP_SECRET_ACCESS_KEY=op://<vault>/<target item>/<secret field>
   ```
   `op run` fails if any reference is wrong, so add a token's lines only once the token exists.
3. Install the pinned `rclone` (into `.tools/`, gitignored). Run it again when the version in the script changes:
   ```bash
   scripts/rclone.sh install
   ```
4. Check it all. Expect `200` four times, then a listing of each bucket:
   ```bash
   r2 prod GET 'mixdown-dev?list-type=2&max-keys=1'
   r2 preview GET 'mixdown-preview?list-type=2&max-keys=1'
   r2 backup-source GET 'mixdown-dev?list-type=2&max-keys=1'
   r2 backup-target GET 'mixdown-backup?list-type=2&max-keys=1'
   op run --env-file=.env.ops -- scripts/rclone.sh lsf --max-depth 1 prod:mixdown-dev
   op run --env-file=.env.ops -- scripts/rclone.sh lsf --max-depth 1 backup:mixdown-backup
   ```

`r2` and `r2head` take the token's name first and have no default: two tokens reach `mixdown-dev`, and nothing should
use production's write token by accident. `op run` gives the keys to that one command only.

## Preview audio bucket (once, #209)
Previews get their own R2 bucket, `mixdown-preview`, and a token that reaches only it, so unmerged code on a preview
can't read, overwrite or delete production audio (ADR 0018). Production keeps `mixdown-dev`. Cost: $0 within R2's free
tier (10 GB-month, shared with production); the 30-day rule keeps preview audio small.
1. Create the bucket, its CORS (`*.vercel.app` and localhost, no production origin) and the 30-day expiry. Preview
   databases are deleted on merge, so their audio has no row left pointing at it. The rule counts from each upload,
   whatever the PR's state: on a PR open longer than 30 days, older audio is gone and plays as missing, so upload
   again to test playback. `unit/r2-cors.spec.ts` keeps the two CORS files' methods and headers the same:
   ```bash
   npx wrangler r2 bucket create mixdown-preview
   npx wrangler r2 bucket cors set mixdown-preview --file infra/r2-cors-preview.json
   npx wrangler r2 bucket lifecycle add mixdown-preview expire-after-30-days --expire-days 30 --force
   npx wrangler r2 bucket lifecycle list mixdown-preview
   ```
2. The token (Wrangler can't make one): Cloudflare → R2 → Manage API tokens → Create Account API token. Permission
   **Object Read & Write**, applied to **specific buckets only**: `mixdown-preview`. Keep the Access Key ID and Secret
   Access Key it shows once (1Password).
3. Vercel → `mixdown` → Settings → Environment Variables: give **Preview** its own `R2_BUCKET=mixdown-preview`,
   `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY` (the new token's). Where a variable is shared by Production and
   Preview, untick Preview on it and add a Preview-only one; Production keeps `mixdown-dev` and its token.
   `R2_ACCOUNT_ID` stays shared. Env changes reach a preview only on its next build, so try it on a preview built
   after this step: push a commit that changes app files. A push that touches only docs, tests, scripts, infra or CI
   skips the build (above), and that preview keeps the old env.
4. Check the token is refused on production's bucket, with the [`r2` helper](#ops-helpers-once-per-machine-842) and the
   new token's pair in `.env.ops`:
   ```bash
   r2 preview GET 'mixdown-preview?list-type=2&max-keys=1'
   r2 preview GET 'mixdown-dev?list-type=2&max-keys=1'
   r2 preview GET mixdown-dev/r2-preview-check
   r2 preview PUT mixdown-dev/r2-preview-check --data-binary x
   ```
   Expect `200` for `mixdown-preview` (the token works on its own bucket), then `403` three times: it can't list,
   read or write production. (No comments on those lines: zsh doesn't treat `#` as a comment when typed.)
5. On a preview: upload a track and play it. It's in `mixdown-preview` (Cloudflare → R2 → `mixdown-preview` →
   Objects) and nothing new is in `mixdown-dev`. Previews built before step 3 still point at production's bucket until
   their next build.

## Audio backup bucket (once, #736)
Production audio is copied every night into a second bucket, `mixdown-backup`, by `.github/workflows/audio-backup.yml`
(ADR 0031 decision 2): `current/` mirrors `mixdown-dev`, and a file production deleted moves to `deleted/<date>/`,
which a lifecycle rule empties after 30 days. Restoring is in the [runbook](runbook.md#restore-audio). Cost: the backup
holds about as many bytes as production, so R2 storage doubles: $0 while both together stay under R2's free 10 GB,
then $0.015 per GB-month ($0.0185 from 15 March 2027); the run's "Sizes" summary gives today's bytes. On 2026-12-21
production held 234 objects, 14.97 GB, already past the free 10 GB, so the backup costs about $0.22 a month ($0.28 at
the 2027 price). Its nightly list and copy requests stay inside R2's free 1 million Class A and 10 million Class B a
month. Source: [R2 pricing](https://developers.cloudflare.com/r2/pricing/). Actions minutes are free on the public
repo.

These steps use Cloudflare's `cf` CLI (it comes with `npm install`; `npx cf auth login` once per machine), `jq` and the
[ops helpers](#ops-helpers-once-per-machine-842). Commands print JSON.
1. Pick the account for every command below (Cloudflare dashboard → Account home → the account's ⋯ → Copy account ID):
   ```bash
   export CLOUDFLARE_ACCOUNT_ID=<account id>
   ```
2. The bucket and its lifecycle: `deleted/` objects go after 30 days (2,592,000 s); unfinished multipart uploads
   (rclone uses them for files over 200 MB) after 7 days, the rule R2 gives a new bucket, which `replace` would
   otherwise drop:
   ```bash
   npx cf r2 buckets create --name mixdown-backup
   npx cf r2 buckets lifecycle replace mixdown-backup --force --rules '[
     {"id": "deleted-after-30-days", "enabled": true, "conditions": {"prefix": "deleted/"},
      "deleteObjectsTransition": {"condition": {"type": "Age", "maxAge": 2592000}}},
     {"id": "abort-multipart-after-7-days", "enabled": true, "conditions": {"prefix": ""},
      "abortMultipartUploadsTransition": {"condition": {"type": "Age", "maxAge": 604800}}}]'
   npx cf r2 buckets lifecycle get mixdown-backup
   ```
3. The job's two tokens: read-only on `mixdown-dev`, read and write on `mixdown-backup`. An R2 token's S3 Access Key ID
   is the token's `id` and its Secret Access Key the SHA-256 of its `value`; `s3keys` prints both, once:
   ```bash
   READ=$(cf_group "Workers%20R2%20Storage%20Bucket%20Item%20Read")
   WRITE=$(cf_group "Workers%20R2%20Storage%20Bucket%20Item%20Write")
   npx cf accounts tokens create --name mixdown-backup-source --policies "$(cf_bucket_policy "$READ" mixdown-dev)" | s3keys
   npx cf accounts tokens create --name mixdown-backup-target --policies "$(cf_bucket_policy "$WRITE" mixdown-backup)" | s3keys
   ```
   Each prints `<Access Key ID> <Secret Access Key>`. Keep both pairs in 1Password and add their references to
   `.env.ops`: restores use the target pair.
4. The GitHub environment `audio-backup`, which holds the workflow's five secrets and which only `main` can use (#866).
   A repo secret would be readable from a workflow on any pushed branch, so never add these there. No required reviewer,
   or the nightly run would wait for one:
   ```bash
   gh api -X PUT repos/rgildea/mixdown/environments/audio-backup \
     -F 'deployment_branch_policy[protected_branches]=false' -F 'deployment_branch_policy[custom_branch_policies]=true'
   gh api -X POST repos/rgildea/mixdown/environments/audio-backup/deployment-branch-policies -f name=main -f type=branch
   ```
   Then its secrets. `gh_secret_pair` waits for you to paste the line `s3keys` printed (first the source's, then the
   target's), so the pair lands in the right two secrets: the Access Key ID is 32 characters, the secret 64 (R2 answers
   a swapped pair with `Credential access key has length 64, should be 32`, a wrong one with `401 Unauthorized`):
   ```bash
   printf %s "$CLOUDFLARE_ACCOUNT_ID" | gh secret set R2_ACCOUNT_ID --env audio-backup --repo rgildea/mixdown
   gh_secret_pair audio-backup BACKUP_SOURCE
   gh_secret_pair audio-backup BACKUP_TARGET
   gh secret list --env audio-backup --repo rgildea/mixdown
   ```
   The list shows all five: `R2_ACCOUNT_ID`, `BACKUP_SOURCE_*` and `BACKUP_TARGET_*`.
5. Check each token reaches only its own bucket:
   ```bash
   r2 backup-source GET 'mixdown-dev?list-type=2&max-keys=1'
   r2 backup-source PUT mixdown-dev/backup-check --data-binary x
   r2 backup-source GET 'mixdown-backup?list-type=2&max-keys=1'
   r2 backup-target GET 'mixdown-backup?list-type=2&max-keys=1'
   r2 backup-target GET 'mixdown-dev?list-type=2&max-keys=1'
   ```
   Expect `200`, then `403` twice: it reads production and can't write it or see the backup. Then
   `200` and `403`: the target token reaches the backup and not production.
6. Run it once by hand (Actions → Audio backup → Run workflow, or `gh workflow run audio-backup.yml`) and check it's
   green. Its summary lists objects and bytes in production, `current/` and `deleted/`. After that it runs nightly at
   03:17 UTC; GitHub emails the repo owner when a scheduled run fails. A run stops after moving about 100 files to
   `deleted/` (`max_delete`, #845): [what to do](runbook.md#the-backup-stopped-on-too-many-deletes).
7. Restore test on real R2, once: [runbook](runbook.md#restore-audio), "Check the restore works".

## Supabase Branching setup (once, #11; done 2026-11-24)
1. Supabase → Organization → Billing: upgrade to **Pro** ($25/month; each preview branch about $0.32 a day).
2. Supabase → `mixdown-dev` → Project Settings → Integrations → GitHub: connect `rgildea/mixdown`, working
   directory `.`, production branch `main`, turn on **Automatic branching** and **Deploy to production**, and leave
   **Supabase changes only off** (every PR gets a branch, ADR 0018). Set the limit of concurrent preview branches to 4
   (#757; at most $29.43 a month for three PRs open all month).
3. Before the first PR with a migration: `npx supabase migration list --remote` must show every migration on `main`
   applied to production (a version applied on production with no file in the repo fails the branch).
4. Vercel → Integrations → Supabase: install it and connect `mixdown-dev` to the `mixdown` Vercel project. It sets
   env vars per preview branch. If it offers a choice of environments to sync production's keys to, pick Production
   only.
5. **Right after step 4**, make previews without a branch fail closed (ADR 0018). Vercel → Settings → Environment
   Variables, **Preview** scope (project-wide, not a branch override):
   - set `NEXT_PUBLIC_SUPABASE_URL=https://no-preview-database.invalid` and `NEXT_PUBLIC_SUPABASE_ANON_KEY=none`;
   - delete any `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_SECRET_KEY`, `SUPABASE_JWT_SECRET`, `SUPABASE_URL`,
     `SUPABASE_*_KEY` and `POSTGRES_*` there: those are production secrets, and unmerged code could read them.
   Production keeps its real values. Re-check this list after any change to the integration.
6. After the first merge with Deploy to production on, check production's Authentication settings in the dashboard
   are unchanged (Site URL, redirect URLs, SMTP, rate limits); in particular, Redirect URLs must not contain
   `mixdown-git-*-ryan-gildeas-projects.vercel.app` or any other `*.vercel.app` glob, and custom SMTP (Resend) must
   still be enabled: `config.toml` turns it off for branches, and on production that would stop clients getting
   sign-in links. Supabase's docs say production
   deploys ignore config.toml auth; if they didn't, the repo's localhost values would break sign-in and its preview
   glob would expose production. Never run `supabase config push` against production. Turn Deploy to production off
   and restore the settings if anything changed.
7. Check on the next PR: a build pushed before the PR shows the no-database error; the PR gets Supabase's comment;
   the preview's redeploy uses the branch (its songs list is empty); sign-in on the `mixdown-git-…` alias works. Note whether the branch's sign-in email came from Resend or Supabase's built-in sender, and
   update the Environments table (ADR 0018's accepted risk assumes the built-in sender).

## Notification email on production (ADR 0014, #116)
Once, after `20261124010000_comment_email.sql` is applied to production (Deploy to production, or the `db push` fallback). Nothing here is in the repo: the key and URL are secrets.
1. Generate a key: `openssl rand -hex 32`.
2. **Vercel** (Production): `EMAIL_WORKER_KEY` (the key), `SMTP_HOST=smtp.resend.com`, `SMTP_PORT=465`,
   `SMTP_USER=resend`, `SMTP_PASS` (a Resend API key only the app uses; since #976 it sends sign-in email too), `EMAIL_FROM` (an address on the verified domain, e.g. `Mixdown <notifications@…>`). Redeploy.
3. **Supabase SQL Editor** (production project), after the redeploy is live:
   ```sql
   select vault.create_secret('<the key>', 'email_worker_key');
   select vault.create_secret('https://<production domain>/api/email/drain', 'email_drain_url');
   ```
   Only production stores `email_drain_url`; without it the every-minute job does nothing (hosted dev sends no email).
4. **Check the outcome** a few minutes later (pg_net keeps responses only a few hours):
   ```sql
   select status, return_message, start_time from cron.job_run_details
   where jobid = (select jobid from cron.job where jobname = 'email-drain') order by start_time desc limit 3;
   select status_code, created from net._http_response order by created desc limit 3;
   ```
   Expect `succeeded` runs and `202` responses. Repeat this check after any change to the pg_net extension.
   **pg_net's grants stay (accepted, ADR 0014).** Supabase grants `anon`/`authenticated` usage on `net` and execute on
   its functions as `supabase_admin`; neither migrations nor the SQL Editor (both `postgres`) can revoke them, and on
   production (2026-11-24) the revoke did nothing. What protects us is that `net` isn't an API schema and no function
   or trigger clients can reach calls pg_net (pgTAP). Check the first part here, and again after any change to the
   API settings or the pg_net extension:
   - Dashboard → API → Exposed schemas must not list `net`.
   - As a supplement (the setting may not be stored on the role), this must return no rows:
     ```sql
     select c from pg_roles, unnest(rolconfig) c where rolname = 'authenticator' and c ilike 'pgrst.db_schemas=%net%';
     ```
   - For the record, this shows the grants (expect `true, true` until Supabase changes them):
     ```sql
     select has_function_privilege('anon', 'net.http_post(text,jsonb,jsonb,jsonb,integer)', 'execute') as anon_post,
            has_schema_privilege('anon', 'net', 'usage') as anon_usage;
     ```
5. Post a comment as a client (a private window on a share link) and check the inbox 10 to 11 minutes later.

To rotate the key: update Vercel and `vault.update_secret(...)` together.

## Sign-in email on production (ADR 0035, #976)
Supabase Auth hands every sign-in email, the invite included, to `POST /api/auth/send-email` (its Send Email hook). Our
server asks the database, which counts it or refuses it, and then sends it with the SMTP settings above.
**Cost: $0.** The hook is part of our Supabase plan, and the emails use the same Resend account as before.

| Who (rolling day or hour) | All together | One address |
|---|---|---|
| Engineers, invites included | 35 a day | 5 an hour, 10 a day |
| Clients: codes to register or sign in (#434) | 15 a day | 3 an hour, 5 a day; the same for one guest |

The numbers are in `count_sign_in_email`. With the 50 notifications a day of ADR 0014 they make up the 100 emails a day of
Resend's free plan.

On since 2026-12-30. How it was turned on, for a new project or after turning it off:
1. Make the two secrets:
   ```bash
   openssl rand -hex 32
   echo "v1,whsec_$(openssl rand -base64 32)"
   ```
2. **Vercel** (Production): `SIGN_IN_EMAIL_KEY` = the first, `SEND_EMAIL_HOOK_SECRET` = the second, with its
   `v1,whsec_`. Redeploy.
3. **Supabase SQL Editor** (production project): `select vault.create_secret('<the first>', 'sign_in_email_key');`
4. Once the redeploy is live: **Supabase → Authentication → Hooks → Send Email hook**, type HTTPS, URL
   `https://mixdown.audio/api/auth/send-email`, and the second secret. Save it enabled.
5. **Check:** ask for a link at `/login` and use it, then send a real invite. Both come from the `EMAIL_FROM` address, and
   this counts them: `select engineer, sent_at from private.sign_in_emails order by sent_at desc;`
6. **Supabase → Authentication → Rate Limits**, only now: set the values below. Supabase's own email limit is
   one for everyone together, so it stays far above ours and is only a backstop.

| Hosted setting | Value | Checked |
|---|---|---|
| Email code length (Sign In / Providers → Email) | 8 | RG, 2026-12-30 |
| Emails sent, per hour | 1,000 | RG, 2026-12-30 |
| Sign-ups and sign-ins, per 5 minutes and IP address | 30 | RG, 2026-12-30 |
| Code and link checks, per 5 minutes and IP address | 30 | RG, 2026-12-30 |
| Emails to the same user | 60 seconds apart | RG, 2026-12-30 |
| Guest (anonymous) sign-ins, per hour and IP address | 30 | RG, 2026-12-30 |

**If sign-in email stops:** turn the hook off in the dashboard, and set "Emails sent" back to 30 an hour. Supabase then
sends the email itself again, with the templates in its dashboard. **First check the "Change email address" template there
is `supabase/templates/email_change.html`** (subject "Your Mixdown code"): Supabase's default holds a link, and a client's
email must hold only a code (ADR 0034 point 5). A client signing in on a second device then gets the engineers' link, which
doesn't work for them, until the hook is back on. The reason is in Vercel's logs for
`/api/auth/send-email`, and in Sentry when our server failed or a day's allowance ran out.
To let someone in who has used up their share: `delete from private.sign_in_emails where recipient_email = '<address>';`

Locally `npm run db:start` turns the hook on, so a sign-in email needs the app running. Previews keep Supabase's own
sender, without these limits: there a client can register with a code, but signing in on a second device
emails the engineers' link. Signing in and out a lot locally? `npm run db:clear-emails` starts the counts again.

## Captcha (ADR 0035, #23)
Listen (only without a session yet) and Send on `/login` run Cloudflare Turnstile (`src/lib/captcha.ts`,
`components/use-captcha.tsx`) and send its token along. **Supabase** checks the token, and it works once: never check it
in our code. **Cost: $0.** Supabase refuses every new session and sign-in email without a token while its captcha is
on, so the order below matters.

| Where | Site key | Supabase's captcha |
|---|---|---|
| Production | `TURNSTILE_SITE_KEY` in Vercel | On, with the secret key |
| Local, CI, previews | Unset: the pages run no check | Off |

The admin key skips the captcha, so `npm run invite` works either way. The E2E tests sign in through the form: run them
with the captcha off.

Turning it on, once, after the code is live:
1. **Cloudflare → Turnstile → Add widget**: mode Managed, hostname `mixdown.audio` only. A new visitor on
   `mixdown-three.vercel.app` can then no longer press Listen or sign in there.
2. **Vercel** (Production): `TURNSTILE_SITE_KEY` = the site key. Redeploy.
3. **Check before the switch:** on production press Listen in a private window. It opens as before, and the browser's
   network tab shows a request to `challenges.cloudflare.com`.
4. **Supabase → Authentication → Attack Protection** (its docs say Bot and Abuse Protection): Enable Captcha protection, provider Turnstile, the secret key. Save.
5. **Check at once**, on a phone and a Mac: Listen in a private window, then a sign-in link from `/login`. If either is
   refused, turn the switch in step 4 off again: that needs no deploy.
6. The raw API refuses both without a token (`captcha_failed`):
   ```bash
   curl -s -X POST "https://<project-ref>.supabase.co/auth/v1/signup" -H "apikey: <anon key>" \
     -H "Content-Type: application/json" -d '{}'
   ```

If Cloudflare is down: [the runbook](runbook.md#cloudflares-check-is-down).

**To run with it locally**, with [Cloudflare's test keys](https://developers.cloudflare.com/turnstile/troubleshooting/testing/)
(this site key always passes; `3x00000000000000000000FF` always shows a checkbox):
```bash
npm run db:stop
SUPABASE_AUTH_CAPTCHA_ENABLED=true SUPABASE_AUTH_CAPTCHA_SECRET=1x0000000000000000000000000000000AA \
  npm run db:start
TURNSTILE_SITE_KEY=1x00000000000000000000AA npm run dev
```
`npm run db:stop && npm run db:start` turns it off again.

## Audio worker on production and previews (ADR 0026, #455)
The worker makes each version's client preview with ffmpeg in `/api/audio/work`. Uploads and Try again poke that route
themselves (`pokeAudioWorker`, at `siteUrl()`), so it needs only its key to work; production also gets the
every-minute safety net. Once, after `20261206040000_preview_copies.sql` is applied:
1. Generate a key: `openssl rand -hex 32`. It is not the email worker's key.
2. **Vercel**: `AUDIO_WORKER_KEY` = the key for **Production**, and `local-dev-audio-worker-key` for **Preview** (preview
   branches run `seed.sql`, which stores that dev value in their Vault; they hold only test data). And switch on
   **Protection Bypass for Automation** (Settings → Deployment Protection; free): Vercel then sets
   `VERCEL_AUTOMATION_BYPASS_SECRET`, which the poke sends so it gets past Deployment Protection on preview
   deployments. Without it, preview deployments make no client previews. Redeploy.
3. **Supabase SQL Editor** (production project), after the redeploy is live:
   ```sql
   select vault.create_secret('<the key>', 'audio_worker_key');
   select vault.create_secret('https://<production domain>/api/audio/work', 'audio_work_url');
   ```
   Only production stores `audio_work_url`; without it the `audio-work` cron job does nothing.
4. **Check** after an upload: the job row is done within a minute (query below), and the version's `preview_object_key`
   is set. A wrong key shows as jobs that stay due and `401`s in `net._http_response`.

To rotate the key: update Vercel and `vault.update_secret(...)` together.

**Watching it** (the job row is the monitor, ADR 0026 point 10). In the SQL Editor:
```sql
-- Jobs that gave up, newest first, with why (too_long: over the 3-hour limit, never retried).
select a.version_id, a.attempts, a.too_long, a.last_error, a.created_at from private.audio_jobs a
where a.done_at is null and a.attempts >= 5 order by a.created_at desc limit 20;
-- The queue: how many are waiting, and the oldest.
select count(*), min(created_at) from private.audio_jobs where done_at is null and attempts < 5;
-- The slowest finished jobs, with their input size.
select version_id, duration_ms, pg_size_pretty(input_bytes) as input, attempts from private.audio_jobs
where done_at is not null order by duration_ms desc limit 10;
```
A job that gave up can be started again from the project page (Try again), or for one version:
`update private.audio_jobs set attempts = 0, next_attempt_at = null where version_id = '<id>';`.
Off production (local, preview deployments) only a job's first attempt starts by itself: nothing retries a failed
job, and a job still queued when a run's 180 s window closes waits for the next upload's poke or Try again. E2E
calls the route itself, as the email tests call the drain.
Versions uploaded before this migration have no job and no preview; Try again doesn't show for them (prod data is
test data, so they aren't backfilled).

## Error reports on production (ADR 0031, #735)
Errors go to Sentry, one project on the free Developer plan ($0/month; past 5,000 errors in a month the rest of that
month goes unrecorded, and moving to Team at $29/month is RG's call). What reports: every error Next catches on the
server (pages, Route Handlers, Server Actions, the proxy) through `onRequestError` in `src/instrumentation.ts`, every
server `console.error`, each failure the audio worker records, and in the browser uncaught errors, errors an
`error.tsx` catches and `global-error.tsx`. Sentry emails RG on each new issue (its default alert). No tracing, no
session replay. The SDK adds about 157 KB of browser JavaScript (56 KB gzipped), measured as the growth of
`.next/static/chunks` in `npm run build`.

Nothing private leaves (`src/lib/error-report.ts`): no IP, headers, cookies, bodies, query strings, stack-frame
variables or time zone (it names a city), and every string in a report goes through `scrubDeep` (`src/lib/error-report-rules.ts`), which replaces
email addresses with `[email]`, drops query strings and fragments, and replaces the token after `/s/`,
`/unsubscribe/` and `/api/unsubscribe/` with `[token]`. A new `[token]` route folder fails `unit/error-report-rules.spec.ts` until it is added to `TOKEN_ROUTES`;
`unit/error-report.spec.ts` runs the SDK on each token route and checks nothing private is in what it would send.

One thing the app can't stop: Sentry works out the city, region and country from the IP address each report arrives
from, [even with "Prevent Storing of IP Addresses" on](https://docs.sentry.io/security-legal-pii/scrubbing/server-side-scrubbing/#geographic-information).
Only a scrubbing rule in the Sentry project removes them (setup step 2, #915).

Setup, once:
1. **Sentry**: create the account and organization, then a Next.js project. Note the org and project slugs, and the
   DSN (Project Settings → Client Keys). Alerts → check the default "new issue" email alert is on and goes to you.
2. **Sentry** → Project Settings → Security & Privacy: turn on "Prevent Storing of IP Addresses". Then Advanced Data
   Scrubbing → Add Rule: Method `Remove`, Data Type `Anything`, Source `$user.geo.**`, and save. It applies to new events
   only.
3. **Sentry** → Settings → Auth Tokens: an organization token (it can upload source maps and nothing else).
4. **Vercel**, Production: `NEXT_PUBLIC_SENTRY_DSN`, `SENTRY_AUTH_TOKEN`, `SENTRY_ORG`, `SENTRY_PROJECT`
   (`apps/web/.env.example`). Redeploy. Previews get none of them, so they send nothing; to try it on a preview, set
   `NEXT_PUBLIC_SENTRY_DSN` on Preview too and redeploy it.
5. **Check**: open one of your review links on the deployment with `?check=1` added, and run
   `setTimeout(() => { throw new Error("Sentry check") })` in the browser console. The error appears in Sentry within
   a minute, its URL shows `/s/[token]` with no query string, it holds no city, region, country or time zone, and the
   alert email arrives. Source maps: Sentry →
   Project Settings → Source Maps lists the deployment's upload.

Locally and in CI no DSN is set, so nothing is sent.

## Applying migrations to production by hand (fallback)
For when "Deploy to production" is off or failed (its status shows on the merged PR and in Supabase → Branches).
```bash
npx supabase db push --remote --dry-run    # shows pending migrations; changes nothing
npx supabase db push --remote              # applies them
npx supabase migration list --remote       # local vs remote, per migration
```
These CLI commands (and `db diff` / `migration repair` below) use the Supabase CLI login, not 1Password.
CLI v3 targets the local stack unless you pass `--remote`.

**Recovery only:** if a migration's SQL was already run by hand on hosted (e.g. pasted into the SQL
Editor), record it instead of re-running it. This is safe only when what ran was **exactly** that migration
file, in full. `repair` runs nothing; it only marks the version applied, and no later `db push` will fix a
difference. Check first, then record:
```bash
npx supabase db diff --remote --schema public,private            # must show no schema differences
npx supabase migration repair --status applied <version> --remote
```
If `db diff` shows differences, don't repair: capture them as a migration (ADR 0006).

`db diff` is not the whole check. It compares **schema only, not data**, and it may leave Supabase's own
schemas (including `auth`) out. Before repairing, also check by hand in the SQL Editor anything the
migration does outside `public`/`private`, or to data:
- **Triggers on `auth.users`** (e.g. `guard_auth_users`, the invite-only guard from ADR 0004): print their
  full definitions with
  `select pg_get_triggerdef(oid) from pg_trigger where tgrelid = 'auth.users'::regclass and not tgisinternal;`
  and check each matches the migration's `create trigger` statement: timing, events (e.g. `insert or update`)
  and function, not just the name.
- **Backfills or other data changes** (e.g. the invite migration filling `private.invites` from
  `auth.users`): re-run the migration's own query as a count and compare (e.g. `select count(*) from
  private.invites;` against the accounts it should cover).

## All commands
Run from the repo root.

| Command | What |
|---|---|
| `npm install` | Install all workspaces |
| `npm run db:start` | Start local Supabase + Mailpit + RustFS (and dockerd in cloud sessions), apply pending migrations, seed dev users |
| `npm run db:stop` | Stop the local stack |
| `npm run db:reset` | Rebuild the local DB from migrations and re-seed dev users |
| `npm run db:users -- a@example.test` | Create extra local users |
| `npm run db:clear-emails` | "Too many sign-in emails" locally: clear the counts of our own limits (#976), then ask for the link again |
| `npm run db:test` | pgTAP database tests (RLS policies) |
| `npm run db:types` | Regenerate `apps/web/src/lib/database.types.ts` |
| `npm run dev` | App on http://localhost:3000 against the local stack |
| `npm run check` | Repo rules, no personal emails, lint, Next plugin check, typecheck and unit tests (no stack needed); the middle four run side by side (`apps/web/scripts/parallel.mts`) |
| `npm run check:repo` | The repo's file rules alone (part of `check`; see "Checked by") |
| `npm run check:emails` | No personal email address in the lines your branch adds (part of `check`; see "Checked by") |
| `npm run check:skills` | Typecheck and lint the `.mts` scripts under `.claude/skills/` (part of `check`) |
| `npm run lint:next` | Next's TypeScript plugin: the warnings the editor shows that `tsc` and ESLint miss (#299; part of `check`) |
| `npm run build` / `lint` / `typecheck` | Production build, ESLint, TypeScript |
| `npm run test:unit` | Pure-function tests in `apps/web/unit/` (no browser, stack or dev server) |
| `npm run test:e2e` | Playwright tests (local stack must be running; starts the app itself). Outside CI, name the specs, or set `E2E_ALL=1` for all |
| `npm run test:parity` | The CHECK constraints against the `*-rules.ts` constants (local stack must be running; no browser or dev server, #780) |
| `npm run test:encode` | The full-size preview encodes in `apps/web/encode/` (2-4 minutes; no browser or stack, #633) |
| `npm run invite -- someone@example.com` | Invite and create a user locally; the invite email lands in Mailpit. Run again: re-sends until their first sign-in, then sends nothing |
| `op run --env-file=.env.invite -- npm run invite -- --remote someone@example.com` | Invite and create a user on hosted; the invite email goes through Supabase Auth's SMTP (Resend) |
| `npx supabase migration new <name>` | New SQL migration |
| `REPO=owner/name scripts/bootstrap-github.sh` | Create or update labels; create missing milestones (re-runnable; creates no issues) |

## CI
`.github/workflows/ci.yml` runs on every pull request that isn't a draft and every push to `main`: `npm ci`,
`npm run check`, `npm run build`, `npm run db:test`, the database types check, `npm run test:parity` and
`npm run test:e2e` (Chromium, and the dialog focus tests in WebKit too). The stack-free steps come first
so they fail fast.
- It's five jobs (#766), or six when a PR changes E2E tests, plus a short one that comments when a test was flaky. "What changed?" decides what runs. Then three run side by side, each with its own build and local
  stack: "Checks, pgTAP and E2E part 1", "E2E part 2", which also runs the `serial` project, and "E2E in WebKit" (below). Last, "Checks, build,
  pgTAP and E2E" passes only if they did: it's the check `main`'s ruleset requires, and the one "a green run" means below.
- `E2E_PART=1` or `2` picks the half. `apps/web/e2e/parts.ts` deals the spec files out by number of tests, so a new file
  needs no setup. A failure in one part doesn't stop the other.
- When a PR adds or changes an E2E test, one more job, "Repeat new and changed E2E tests", runs beside those three, with its
  own build and stack (#914). It runs only those tests, ten times each without retries, and one failure turns the run
  red: a flaky test is caught before it merges. The run's "Repeated E2E tests" notice names them.
  - A test counts as changed when a line inside its `test(...)` call changed (`apps/web/scripts/changed-tests.mts`).
    A change to a shared helper, a `beforeEach` or a file's name repeats nothing.
  - Measured on PR #932: 6 tests, ten times each, took 2 min 10 s, and the job 4 min 12 s with its build and stack. The E2E
    parts take 6 to 8 minutes, so it adds no wait, only runner minutes (free while the repo is public).
  - With more than 20 such tests, each runs fewer times, about 200 runs in all (50 tests: 4 times each). At the 2 s a run
    measured over the whole suite that is about 7 minutes, so such a PR may wait a minute or two longer. Serial tests
    run one at a time and take about 4 s a run.
- "E2E in WebKit" runs the tests tagged `@webkit` in WebKit, the engine behind Safari, as well as in Chromium (#916):
  `dialog.spec.ts` and each test that checks where keyboard focus is in a dialog when it opens, changes step, saves or closes.
  - WebKit can't start with the runner's own libraries, so `scripts/webkit-server.sh` runs it from Playwright's Docker
    image, at the version in `node_modules`, and the tests connect to it.
  - `page.goto: WebKit encountered an internal error` means WebKit's network process died, not that a page failed. Playwright
    1.63 shipped a libsoup with a memory bug that did this now and then; 1.66.1 ships the fixed one (#1003, `notes/s23/1003.md`).
  - Measured on 2026-12-24 (one run): the job took 3 min 40 s, of which the 20 tests 1 min 26 s and starting WebKit 20 s. The E2E parts took
    5 min 55 s and 7 min 1 s in that run, so it adds no wait, only runner minutes (free while the repo is public).
  - The "Repeat" job repeats a changed test in Chromium only.
  - To run one yourself on a Mac, from `apps/web`: `npx playwright install webkit` once, then
    `E2E_PART=webkit npx playwright test e2e/dialog.spec.ts`. On Linux, `scripts/webkit-server.sh` prints the command.
  - Left out: "two guests review a 2-track project" (`review.spec.ts`). It checks focus in the Submit review dialog, but it also plays audio,
    and WebKit on Linux says nothing about playback in Safari. Every other dialog focus test runs there.
  - **What a green run doesn't prove about Safari.** This is WebKit built for Linux, not Safari on a Mac or an iPhone. Checked on
    2026-12-24 (WebKit 26.6): a clicked button takes focus, and Tab reaches links. Safari on a Mac does neither by
    default, so a bug that starts from a click that leaves focus nowhere can pass here. Nor does it cover audio playback, the on-screen keyboard
    and zoom on an iPhone, VoiceOver, or an older Safari. Those still need a check by hand.
- `npm run db:start` (the same local stack, in Docker on the runner, ~65 s) starts in the background right after
  `npm ci` and runs alongside check and build (#442). "Wait for local stack" joins it before pgTAP: it prints the
  stack's whole output and fails the job if `db:start` failed, or hasn't finished 5 minutes after check and build
  did.
- In CI, each E2E part stops after 5 tests have failed (Playwright's `maxFailures`; a test counts once its retry has failed too,
  so flaky tests don't), so a broken run ends early. Locally every test runs.
- First thing after checkout, each test job reserves ports 55320–55349 (`net.ipv4.ip_local_reserved_ports`) so the runner's outgoing
  connections can't take a port the stack needs (#233). A connection made before that and already closed still holds its port
  for 60 s, so `scripts/ci-wait-for-ports.sh` waits for the ports to be free just before `db:start`, and after 90 s fails and
  prints what holds them (#991).
- It runs only what the change needs (#341, for faster feedback; minutes were billed while the repo was private). These
  are skips inside the workflow, never a `paths` filter, so the required check always reports:
  - Docs-only (every changed file is Markdown or under `docs/`): skips everything after checkout, green in seconds.
  - No app code (only unit specs `apps/web/unit/*.spec.ts`, `supabase/tests/`, `.github/` other than `ci.yml`, docs):
    runs check and build;
    the stack and pgTAP only if `supabase/` changed; no E2E.
  - Anything else, `ci.yml` itself, and manual runs: everything.
- Draft PRs don't run CI; marking the PR ready starts it.
- `main`'s ruleset requires branches to be up to date before merging (since 2026-12-03, #419): when you're about to
  merge a PR that's behind, click "Update branch" (or ask its thread). Its CI run skips when that brings in only docs,
  or no change to the files. Threads don't update a waiting PR on their own after each merge (#747).
- A green full PR run leaves a "Tested tree" annotation (the git tree of the merge commit it tested). On a push to
  `main`, if main's files are exactly a tree that a green run of the merged PR tested, the run skips everything: the
  same files were just tested. That's the case whenever main didn't move between the PR's last CI run and its merge.
  Otherwise `main` uses the same rules as a PR, against the previous `main`, but only when the push is one commit and
  the previous commit's own run on `main` was green; else it runs everything (so a dropped or red run is never covered
  by a docs-only merge after it). Helpers in `apps/web/unit/` (not `*.spec.ts`) count as app code: E2E imports some.
- On a PR, a later push skips everything when docs are the only files that differ from what the PR's newest green run
  tested (#419). That run's annotations name the `main` and branch commits GitHub merged (`tested-base`,
  `tested-head`) and the result (`tested-tree`). GitHub doesn't keep old merge commits, so CI rebuilds that merge with
  `git merge-tree`, checks it gives the same tree, and diffs it against this run's files. So "Update branch" that
  changes no files skips, and `main` moving in code means a full run. A skipped run records its own merge, so `main`
  still skips after the merge. No earlier run, a merge that can't be rebuilt exactly, or a lookup error: the usual rules.
  Since any output line can become an annotation, the values count only if that run's "Tested tree" step ran, each
  key has exactly one value, `tested-head` is the commit the run belongs to, and `tested-base` is an earlier `main`; file names in the log are indented
  so none can start a workflow command.
- On `main`, runs take turns and only the newest queued run is kept, so a burst of merges runs the first and last.
- It uses `apps/web/.env.example` as the app's env and needs no secrets. It never reaches the hosted
  projects (ADR 0009).
- npm packages and Playwright's Chromium are cached (keyed on `package-lock.json`). Supabase's Docker
  images are pulled each run: caching them was measured slower than pulling (PR #126). A full run takes 6.4 to 8.0
  minutes, depending on the runner GitHub gives it (`docs/spikes/2026-12-22-split-e2e.md`).
- When a step fails, or an E2E test is flaky (fails, then passes on its retry, which leaves the run green), the
  Playwright HTML report and test results are uploaded as the `playwright-report-<attempt>-part-<1|2|webkit>` artifact on the run
  (Actions → the run → Artifacts; a flaky run also gets a "Flaky E2E" warning and a comment, below). Open it with
  `npx playwright show-report <folder>`. A failed attempt saves a screenshot of the page; the retry records a trace
  (#421).
- Flaky tests are also named, with a link to the run, in one "Flaky E2E tests" comment on the PR (#1004). A later run adds
  its own lines, and a run with none leaves the comment as it is. The job that writes it checks out no code: the test jobs run
  the PR's code, so they stay read-only and hand it only the names. A fork's PR gets no comment, only the warning.
- Every run with E2E, green or not, also uploads Playwright's JSON results (per-test times) as the
  `e2e-results-<attempt>-part-<1|2|webkit>` artifact, kept 14 days, and puts each project's wall time on the run as an "E2E timings"
  notice. `python3 docs/specs/441-ci-timings/scripts/results-timings.py
  <results.json>...` prints each project's wall time (`serial` included), the slowest files and tests, and the median
  over several runs: the before/after numbers a Leaner CI PR quotes (#499). The same step warns on the run when E2E goes
  over its time budget (#633): `serial` over 60 s (it runs after chromium, so it adds straight to the job) or
  a part's E2E step over 5 minutes, naming the slowest files. A warning, not a failure: look at it before merging.
- The full-size preview encodes (`apps/web/encode/`, ADR 0026 point 8: two encodes of a file just under 3 hours, at
  once, both inside the 480 s limit) take minutes, so they're not in E2E. A separate job, "Full-size preview
  encodes", runs them beside the test jobs only when `ffmpeg.ts`, `audio-job-rules.ts`, `audio-worker.ts`, the
  `api/audio` route, the tests themselves, the ffmpeg-static version or `ci.yml` change, on every manual run, and on
  `main` whenever its previous commit wasn't checked green by this job (#633). It isn't a required check. A change
  only to the encode tests runs no E2E.
- E2E runs against the production build from the step before (`next start`; `next dev` compiles each route on its
  first visit, which made E2E about twice as slow). Locally it's still `next dev`; `E2E_SERVER=start` after
  `npm run build` runs it the CI way (the workflow sets it on the E2E step; `CI` alone doesn't switch). The env file is copied before the build, since `NEXT_PUBLIC_*` is inlined then.
- Each E2E part runs with 3 workers, each signed in as its own users, then part 2 runs the `serial` Playwright project
  (`*.serial.spec.ts`) alone; how to write tests for that is in `apps/web/e2e/AGENTS.md`. Supabase Realtime isn't started
  (the app doesn't use it).

## What goes in the public docs
The repo, its issues and its PRs are public (#843). Docs, notes, ADRs and code comments follow one line:
- **Publish** how things work and why: architecture, decisions, spikes, sprint notes, runbook steps, what each table
  and bucket is for.
- **Never publish** a secret or token, a real person's name or email, details of unreleased music, or a private URL
  (a `claude.ai` page, a signed or review link). Use a placeholder such as `<project-ref>` and say where to find the
  real value. If a real secret gets in, tell Ryan at once: it has to be rotated, not just deleted.
- **A known weakness that isn't fixed yet** gets an issue that names it, without steps to exploit it. The doc says
  only what its reader must know to act safely. Once fixed, describe it in full.
  The Claude review follows the same line (#982): for a weakness that is already live it gives the kind, the severity,
  the file and what the fix should achieve. The thread working on the PR works out the details and gives them to Ryan
  privately, in its chat, never on GitHub. A weakness that exists only in the PR gets full detail. This is an instruction
  to a model, so it can slip, and the code is public: fixing a live weakness quickly matters more than hiding it.

Ryan's own name, `mixdown.audio` and `privacy@mixdown.audio` are public. The automatic part of this (gitleaks,
personal emails) is under [Checked by](#checked-by); the rest is on the writer.

## Checked by
Rules a check enforces instead of a sentence an agent must remember (#708). The rules themselves, one function each:
`apps/web/scripts/repo-rules.mts`; their tests: `apps/web/unit/repo-rules.spec.ts`.

`npm run check:repo` (in `npm run check`, and in the Rules job on every ready PR, docs-only ones included):
- No emojis in code, UI copy or docs (`apps/web/src`, `e2e`, `scripts`, `supabase/`, `.github/`, `.claude/`, every
  `.md`). Unit tests keep theirs as Unicode test data. Text symbols the UI draws (check, cross, warning sign) pass.
- No literal `dev@` user in E2E code outside `apps/web/e2e/users.ts`.
- New code is TypeScript: a `.js`, `.mjs` or `.cjs` file fails unless a tool loads it as is, it is vendored under
  `apps/web/public/vendor/`, or it is listed in `JS_ALLOWED` (scripts written before the rule).
- Python only under `docs/`.
- The app says track and version: `song`, `songs`, `mix_version` and their spellings fail in `apps/web/src` (ADR 0024).
- No key that bypasses RLS in `apps/web/src`: `SERVICE_ROLE`, `service_role`, `serviceRole`, `SECRET_KEY`,
  `secretKey`, `sb_secret_`.
- Voice: no "please" or "successfully" in `apps/web/src` (`docs/design-system.md`).
- Denied packages in any `package.json`: Vercel-only services, state libraries, ORMs, component libraries.
- The ADR index (`docs/adr/README.md`) lists every ADR, with its file's status.
- Relative Markdown links point at a tracked file or folder.

`npm run check:emails` (in `npm run check`; the Rules job applies the same rule to the PR, so it runs in both places), #875:
- No personal email address (test domains, noreply and `mixdown.audio` are fine) in a line your branch adds compared with
  `origin/main`: edited files, new files, staged changes, and every commit of the branch, because removing an address in
  a later commit isn't enough. Without `origin/main` it fails and says to fetch it; in CI, whose checkout has no `main`,
  it says so and leaves it to the Rules job.

`npm run lint` (ESLint, `apps/web/eslint.config.mjs`; in `npm run check`), #719:
- No deprecated API (`@typescript-eslint/no-deprecated`, with type information), in `apps/web` and `.claude/skills/`.
- R2 env vars (`process.env.R2_*`, destructured from `process.env`, or an `"R2_…"` string) only in
  `apps/web/src/lib/r2.ts`.
- The Control room's tokens in `apps/web/src`: no raw palette colour (`zinc-500`, `bg-white`…), hex colour (the email
  templates excepted: email clients don't read CSS variables) or other arbitrary colour (`bg-[oklch(…)]`), shadow
  other than `shadow-popover` (`drop-shadow-*` and `inset-shadow-*` too; an inset `shadow-[inset_…]` is a line and
  passes), `text-primary` (amber text is `text-accent-text`) or named `tracking-*`.

`npm run check:skills` (in `npm run check`): the `.claude/skills/` scripts typecheck (`strict`) and lint.

`npm run check:repo` also checks that every function in `database_rules.test.sql`'s list has its row in
`docs/database.md`, and every row a listed function (#719). The pgTAP test (`npm run db:test`, CI) proves that list
equals the database's functions and that each one has a comment and pins `search_path = ''`.

CI regenerates `apps/web/src/lib/database.types.ts` on its local stack after pgTAP and fails on any difference (#719).

`npm run test:e2e` refuses a run of the whole suite outside CI (`CI` unset) unless `E2E_ALL=1`
(`apps/web/e2e/whole-suite.ts`, #719).

The Rules job (`.github/workflows/rules.yml`) also checks the PR itself, and reruns when its title or body is edited:
- Closing keywords (`close`, `fix`, `resolve` and their forms) in the title, body and commit messages may only name
  the branch's own issue (`s16/708-...` is #708); any other number gets `Refs` or `Part of`.
- No emojis in the title or commit messages (the body is exempt: the PR tool adds its own attribution line).
- An ADR whose body changes gets a new `## Changelog` row.
- No personal email address (test domains, noreply and `mixdown.audio` are fine) in the lines any of the PR's commits
  adds (a line removed again later stays in the public history) or in its text. Client and band names aren't checked (Ryan, 2026-12-16: no list to protect yet); AGENTS.md keeps "use
  initials".
- gitleaks over the PR's commits, with its built-in rules and `main`'s `.gitleaksignore`; accepted findings go in
  `.gitleaksignore` (#326), so a new one takes effect only after it merges. A line any of the PR's commits adds with
  gitleaks' inline allow comment fails (#719).

The job runs the rule scripts and `.gitleaksignore` from `main`, not the PR or its base (#719): a PR can't loosen the
rules that judge it, and no PR code, a stacked PR's base branch included, judges itself. A PR that changes a rule is
judged by main's until it merges; `npm run check` runs
the new rule's unit tests. The agent bug fixer can't touch `apps/web/scripts/` or `.gitleaks*` (ADR 0019).

When a rule is wrong (a false positive, a file `JS_ALLOWED` must list, a finding `.gitleaksignore` must accept), the
fix can't pass the old rule. Fix the rule in its own small PR; Ryan reviews it and merges it with an admin bypass of
the Rules check. Then the change that needed it passes.

## Troubleshooting
- **"Docker isn't running":** start OrbStack or Docker Desktop.
- **Port 55321 already in use:** find the app with `lsof -nP -iTCP:55321 -sTCP:LISTEN`.
- **Magic link email missing:** is the app running? It sends the email (#976). Then wait a second and retry (rate limit),
  and check Mailpit. "Too many sign-in emails": [our own limits](#sign-in-email-on-production-adr-0035-976).
