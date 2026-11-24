#!/usr/bin/env bash
# Vercel "Ignored Build Step" (apps/web/vercel.json, ADR 0018). Exit 0 skips the build, exit 1 builds.
# Skips agent bug fixer commits (below), and otherwise only when at least one file changed since this branch's last deployment and every changed file is
# Markdown or under docs/ (the same rule as CI's docs-only fast path). Anything else, or anything unknown, builds.
set -u
base="${VERCEL_GIT_PREVIOUS_SHA:-}"
cd "$(git rev-parse --show-toplevel)" || exit 1
# The agent bug fixer's commits (ADR 0019) are untrusted until Ryan reads them, and previews hold production's R2
# read-write token (ADR 0018, #209). Never build them as a preview; a human commit on the branch builds it again.
# Production always builds: Ryan's merge is the review, and a squash merge may keep the bot as author.
if [ "${VERCEL_ENV:-}" != "production" ] &&
  [ "$(git log -1 --format=%ae HEAD 2>/dev/null)" = "41898282+github-actions[bot]@users.noreply.github.com" ]; then
  echo "Skip: HEAD is an agent bug fixer commit (ADR 0019); push a commit after reading the diff to get a preview."
  exit 0
fi
if [ -z "$base" ] || ! git cat-file -e "${base}^{commit}" 2>/dev/null; then
  echo "Build: no previous deployment to compare with."
  exit 1
fi
changed="$(git diff --name-only --no-renames "$base" HEAD)" || exit 1
if [ -z "$changed" ]; then
  echo "Build: nothing changed since $base (a redeploy)."
  exit 1
fi
if printf '%s\n' "$changed" | grep -Ev '(\.md$|^docs/)' >/dev/null; then
  echo "Build: code changed since $base."
  exit 1
fi
echo "Skip: only docs changed since $base."
exit 0
