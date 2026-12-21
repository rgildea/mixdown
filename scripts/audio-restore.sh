#!/usr/bin/env bash
# Put production audio back from the nightly backup (ADR 0031 decision 2, #736). Steps: docs/runbook.md, Restore audio.
#
#   scripts/audio-restore.sh restore <held.txt>                           copy back what production lacks
#   scripts/audio-restore.sh reconcile <held.txt> <pending.txt> [--delete]   list (then delete) objects no row names
#
# Both files hold one object key per line, from the two queries in the runbook. <held.txt>: the keys whose rows hold a
# stored file (versions' three keys, delivery_files). <pending.txt>: private.storage_pending's keys, objects the
# ledger still counts (an unfinished upload, or a delete the audio worker hasn't done); a key ending in `/` is a folder
# row, and every object under it is kept.
#
# restore takes each missing key from `mixdown-backup/current/`, else from the newest `deleted/<date>/` that holds it,
# and lists what no copy holds. Only keys with rows are copied, so the storage ledger stays right (ADR 0027).
# reconcile is for after a whole-bucket copy or a database restore to an earlier time: production may then hold objects
# no row names, which nothing counts. Without --delete it only lists them. The delete is the one exception to the
# audio worker owning deletes (ADR 0027 point 4, allowed by ADR 0031).
#
# Needs rclone and two remotes, `prod` (production's own read and write token) and `backup` (the backup job's
# read and write token on mixdown-backup): the env lines are in the runbook.
set -euo pipefail

PROD=prod:mixdown-dev
BACKUP=backup:mixdown-backup

usage() { echo "usage: $0 restore <held.txt> | reconcile <held.txt> <pending.txt> [--delete]" >&2; exit 2; }
[[ $# -ge 2 ]] || usage
cmd=$1
[[ -s $2 ]] || { echo "$2 is missing or empty" >&2; exit 1; }

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
export LC_ALL=C # one sort order for comm

# Every object key under a remote path, sorted.
list() { rclone lsf --recursive --files-only --fast-list "$1" | sort; }

# One key per line, sorted, without CR (a CSV export) or blank lines.
keys() { tr -d '\r' <"$1" | sed '/^$/d' | sort -u; }
keys "$2" >"$work/files"

case $cmd in
restore)
  [[ $# -eq 2 ]] || usage
  list "$PROD" >"$work/have"
  comm -23 "$work/files" "$work/have" >"$work/missing"
  echo "$(wc -l <"$work/missing" | tr -d ' ') of $(wc -l <"$work/files" | tr -d ' ') keys are missing from production."
  # Sources in order: current/, then each night's deleted/ newest first. Dates sort as text (YYYY-MM-DD).
  sources=("current")
  while IFS= read -r d; do sources+=("deleted/${d%/}"); done < <(rclone lsf --dirs-only "$BACKUP/deleted" 2>/dev/null | sort -r)
  for src in "${sources[@]}"; do
    [[ -s $work/missing ]] || break
    list "$BACKUP/$src" >"$work/held"
    comm -12 "$work/missing" "$work/held" >"$work/take"
    [[ -s $work/take ]] || continue
    echo "Copying $(wc -l <"$work/take" | tr -d ' ') from $src/"
    rclone copy "$BACKUP/$src" "$PROD" --files-from-raw "$work/take" --no-traverse --stats-one-line --stats 0
    comm -23 "$work/missing" "$work/take" >"$work/rest"
    mv "$work/rest" "$work/missing"
  done
  if [[ -s $work/missing ]]; then
    echo "No backup holds $(wc -l <"$work/missing" | tr -d ' ') of them (uploaded and lost the same day, or deleted over 30 days ago):"
    cat "$work/missing"
    exit 1
  fi
  echo "Every key is in production."
  ;;
reconcile)
  [[ $# -eq 3 || ($# -eq 4 && $4 == --delete) ]] || usage
  [[ -f $3 ]] || { echo "$3 is missing (an empty file is fine)" >&2; exit 1; }
  keys "$3" >"$work/pending"
  grep '/$' "$work/pending" >"$work/folders" || true
  sort -u "$work/files" "$work/pending" >"$work/named"
  list "$PROD" >"$work/have"
  comm -23 "$work/have" "$work/named" >"$work/unnamed"
  # Keep objects under a folder row: the audio worker deletes those and the row counts them.
  while IFS= read -r folder; do
    awk -v p="$folder" 'index($0, p) != 1' "$work/unnamed" >"$work/rest"
    mv "$work/rest" "$work/unnamed"
  done <"$work/folders"
  n=$(wc -l <"$work/unnamed" | tr -d ' ')
  if [[ $n -eq 0 ]]; then echo "Every object in production has a row."; exit 0; fi
  echo "$n objects in production have no row:"
  cat "$work/unnamed"
  if [[ $# -eq 4 ]]; then
    rclone delete "$PROD" --files-from-raw "$work/unnamed" --no-traverse
    echo "Deleted $n objects."
  else
    echo "Nothing deleted. Check the list, then run again with --delete."
  fi
  ;;
*) usage ;;
esac
