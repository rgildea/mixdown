#!/usr/bin/env bash
# Put production audio back from the nightly backup (ADR 0031 decision 2, #736). Steps: docs/runbook.md, Restore audio.
#
#   scripts/audio-restore.sh restore <keys.csv>                             copy back held keys production lacks
#   scripts/audio-restore.sh list > objects.txt                             list production's objects (for reconcile)
#   scripts/audio-restore.sh reconcile <objects.txt> <keys.csv> [--delete]  list (then delete) objects no row names
#
# <keys.csv> is the runbook's one query, exported as CSV: `key,held` lines. held is true for a key whose row holds a
# stored file (versions' three keys, delivery_files), false for a private.storage_pending key, an object the ledger
# still counts (an unfinished upload, or a delete the audio worker hasn't done). A pending key ending in `/` is a folder
# row: every object under it is kept.
#
# restore takes each missing held key from `mixdown-backup/current/`, else from the newest `deleted/<date>/` that holds
# it, and lists what no copy holds. Only keys with rows are copied, so the storage ledger stays right (ADR 0027). It
# copies only missing keys: a damaged object that is still there is skipped (the runbook says what to do).
#
# reconcile is for after a whole-bucket copy or a database restore to an earlier time: production may then hold objects
# no row names, which nothing counts. The listing must be taken BEFORE the key export: the server reserves a key (a
# pending row) before it signs the upload, so every object already listed has its row by the export, and an upload
# that starts later is never in the listing, so it can't be deleted. Without --delete it only lists. The delete is the
# one exception to the audio worker owning deletes (ADR 0027 point 4, allowed by ADR 0031).
#
# Needs rclone and two remotes, `prod` (production's own read and write token) and `backup` (the backup job's
# read and write token on mixdown-backup): the env lines are in the runbook.
set -euo pipefail

PROD=prod:mixdown-dev
BACKUP=backup:mixdown-backup

usage() {
  echo "usage: $0 restore <keys.csv> | list | reconcile <objects.txt> <keys.csv> [--delete]" >&2
  exit 2
}
fail() { echo "$1" >&2; exit 1; }
count() { wc -l <"$1" | tr -d ' '; }

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
export LC_ALL=C # one sort order for comm

# Every object key under a remote path, sorted. Any rclone error stops the script (pipefail).
list() { rclone lsf --recursive --files-only --fast-list "$1" | sort; }

# The nightly folders under deleted/, newest first. No deleted/ yet is "directory not found" to rclone: only that
# counts as none; any other error stops the script.
deleted_dates() {
  local out
  if ! out=$(rclone lsf --dirs-only "$BACKUP/deleted" 2>"$work/err"); then
    grep -q "directory not found" "$work/err" || { cat "$work/err" >&2; fail "Can't list $BACKUP/deleted"; }
    return 0
  fi
  [[ -z $out ]] || sed 's|/$||' <<<"$out" | sort -r
}

# Splits <keys.csv> into $work/held and $work/pending, sorted, refusing any line that isn't `key,true|false`.
read_keys() {
  [[ -s $1 ]] || fail "$1 is missing or empty"
  tr -d '\r"' <"$1" | sed '/^$/d' | awk -F, -v held="$work/held" -v pending="$work/pending" '
    NR == 1 && $0 == "key,held" { next }
    NF == 2 && ($2 == "true" || $2 == "t") { print $1 > held; next }
    NF == 2 && ($2 == "false" || $2 == "f") { print $1 > pending; next }
    { print "Not a key,held line: " $0 > "/dev/stderr"; bad = 1 }
    END { exit bad }' || fail "$1 isn't the runbook's key export"
  touch "$work/held" "$work/pending"
  sort -u -o "$work/held" "$work/held"
  sort -u -o "$work/pending" "$work/pending"
}

case ${1:-} in
list)
  [[ $# -eq 1 ]] || usage
  list "$PROD"
  ;;
restore)
  [[ $# -eq 2 ]] || usage
  read_keys "$2"
  list "$PROD" >"$work/have"
  comm -23 "$work/held" "$work/have" >"$work/missing"
  echo "$(count "$work/missing") of $(count "$work/held") files are missing from production."
  # Sources in order: current/, then each night's deleted/ newest first. Dates sort as text (YYYY-MM-DD).
  deleted_dates >"$work/dates"
  sources=("current")
  while IFS= read -r d; do sources+=("deleted/$d"); done <"$work/dates"
  for src in "${sources[@]}"; do
    [[ -s $work/missing ]] || break
    list "$BACKUP/$src" >"$work/source"
    comm -12 "$work/missing" "$work/source" >"$work/take"
    [[ -s $work/take ]] || continue
    echo "Copying $(count "$work/take") from $src/"
    rclone copy "$BACKUP/$src" "$PROD" --files-from-raw "$work/take" --no-traverse --stats-one-line --stats 0
    comm -23 "$work/missing" "$work/take" >"$work/rest"
    mv "$work/rest" "$work/missing"
  done
  if [[ -s $work/missing ]]; then
    echo "No backup holds $(count "$work/missing") of them (uploaded and lost the same day, or deleted over 30 days ago):"
    cat "$work/missing"
    exit 1
  fi
  echo "Every file is in production."
  ;;
reconcile)
  [[ $# -eq 3 || ($# -eq 4 && $4 == --delete) ]] || usage
  [[ -f $2 ]] || fail "$2 is missing: make it with: $0 list > $2"
  [[ $2 -ot $3 ]] || fail "$2 must be listed before $3 is exported (else an upload in between looks unnamed)"
  read_keys "$3"
  sort -u "$work/held" "$work/pending" >"$work/named"
  grep '/$' "$work/pending" >"$work/folders" || true
  sort -u "$2" >"$work/have"
  comm -23 "$work/have" "$work/named" >"$work/unnamed"
  # Keep objects under a folder row: the audio worker deletes those and the row counts them.
  while IFS= read -r folder; do
    awk -v p="$folder" 'index($0, p) != 1' "$work/unnamed" >"$work/rest"
    mv "$work/rest" "$work/unnamed"
  done <"$work/folders"
  n=$(count "$work/unnamed")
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
