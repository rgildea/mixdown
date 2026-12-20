#!/usr/bin/env bash
# Vercel "Ignored Build Step" (apps/web/vercel.json, ADR 0018). Exit 0 skips the build, exit 1 builds.
# Skips agent bug fixer commits (below), and otherwise only when at least one file changed and every changed file is
# outside what `next build` reads (NO_APP below). "Changed" is since this branch's last deployment, or, on a branch's
# first deployment, since main's tip (#742). Anything else, or anything unknown, builds.
set -u
base="${VERCEL_GIT_PREVIOUS_SHA:-}"
cd "$(git rev-parse --show-toplevel)" || exit 1
# The agent bug fixer's commits (ADR 0019) are untrusted until Ryan reads them, and previews hold the Preview env's
# secrets (since #209 an R2 token for `mixdown-preview` only, not production's bucket; ADR 0018). Never build them as a preview; a human commit on the branch builds it again.
# Production always builds: Ryan's merge is the review, and a squash merge may keep the bot as author.
if [ "${VERCEL_ENV:-}" != "production" ] &&
  [ "$(git log -1 --format=%ae HEAD 2>/dev/null)" = "41898282+github-actions[bot]@users.noreply.github.com" ]; then
  echo "Skip: HEAD is an agent bug fixer commit (ADR 0019); push a commit after reading the diff to get a preview."
  exit 0
fi
# Files no deployment reads: docs, notes, agent skills, CI, tests and their configs, local and one-off scripts.
# Migrations aren't here: they build, as do package files, apps/web/src, public/ and every config not listed.
NO_APP='(\.md$|^docs/|^notes/|^\.claude/|^\.github/|^infra/|^scripts/|^apps/web/(e2e|unit|encode|scripts)/|^apps/web/playwright[^/]*\.config\.ts$|^supabase/tests/|^\.gitleaksignore$)'
# Vercel clones shallow (a few commits of this branch only), so fetch what to compare with from GitHub. The repo is
# public. The fetched commit lands in FETCH_HEAD; a failed or slow fetch prints nothing, and the caller builds.
fetch() {
  timeout 60 git fetch --quiet --no-tags --depth=1 \
    "https://github.com/${VERCEL_GIT_REPO_OWNER:-}/${VERCEL_GIT_REPO_SLUG:-}.git" "$1" 2>/dev/null &&
    git rev-parse --verify --quiet 'FETCH_HEAD^{commit}'
}
if [ -n "$base" ]; then
  if ! git cat-file -e "${base}^{commit}" 2>/dev/null && ! base="$(fetch "$base")"; then
    echo "Build: couldn't fetch the previous deployment's commit."
    exit 1
  fi
  since="the last deployment (${base})"
else
  # A branch's first deployment: compare with main as it is now. If main has moved on in code since this branch
  # left it, those files show up as changed too, and it builds.
  if ! base="$(fetch main)"; then
    echo "Build: no previous deployment, and main couldn't be fetched to compare with."
    exit 1
  fi
  since="main (${base})"
fi
changed="$(git diff --name-only --no-renames "$base" HEAD)" || exit 1
if [ -z "$changed" ]; then
  echo "Build: nothing changed since ${since}."
  exit 1
fi
if printf '%s\n' "$changed" | grep -Ev "$NO_APP" >/dev/null; then
  echo "Build: app files changed since ${since}:"
  printf '%s\n' "$changed" | grep -Ev "$NO_APP" | head -20 | sed 's/^/  /'
  exit 1
fi
echo "Skip: only docs, tests, CI or scripts changed since ${since}."
exit 0
