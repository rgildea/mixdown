#!/usr/bin/env bash
# Put production audio back from the nightly backup (ADR 0031 decision 2, #736). Steps: docs/runbook.md, Restore audio.
#
#   scripts/audio-restore.sh restore <keys.csv>                             copy back held keys production lacks
#   scripts/audio-restore.sh list > objects.txt                             list production's objects (for reconcile)
#   scripts/audio-restore.sh reconcile <objects.txt> <keys.csv> [--delete]  list (then delete) objects no row names
#
# <keys.csv> is the runbook's one query, exported as CSV: `key,held,at` lines. held is true for a key whose row holds a
# stored file (versions' three keys, delivery_files), false for a private.storage_pending key, an object the ledger
# still counts (an unfinished upload, or a delete the audio worker hasn't done). A pending key ending in `/` is a folder
# row: every object under it is kept. at is when the query ran (UTC, the same on every row).
#
# restore takes each missing held key from `mixdown-backup/current/`, else from the newest `deleted/<date>/` that holds
# it, and lists what no copy holds. Only keys with rows are copied, so the storage ledger stays right (ADR 0027). It
# copies only missing keys: a damaged object that is still there is skipped (the runbook says what to do).
#
# reconcile is for after a whole-bucket copy or a database restore to an earlier time: production may then hold objects
# no row names, which nothing counts. The query must run AFTER the listing: the server reserves a key (a pending row)
# before it signs the upload, so every object already listed has its row when the query runs, and an upload that
# starts later is never in the listing, so it can't be deleted. `list` writes the time it FINISHED as the first line
# (`# listed <UTC>`) and reconcile refuses a query that ran before it. The two times come from two clocks (this
# machine's and the database's), so run the query only after `list` has returned. Without --delete it only lists. The delete is the
# one exception to the audio worker owning deletes (ADR 0027 point 4, allowed by ADR 0031).
#
# Needs the repo's rclone (scripts/rclone.sh install) and two remotes, `prod` (production's own read and write token)
# and `backup` (the backup job's read and write token on mixdown-backup). Both come from `.env.ops`
# (docs/development.md, Ops helpers): put `op run --env-file=.env.ops --` in front.
set -euo pipefail

PROD=prod:mixdown-dev
BACKUP=backup:mixdown-backup
rclone_sh=$(dirname "$0")/rclone.sh

usage() {
  echo "usage: $0 restore <keys.csv> | list > objects.txt | reconcile <objects.txt> <keys.csv> [--delete]" >&2
  exit 2
}
rclone() { "$rclone_sh" "$@"; }
fail() { echo "$1" >&2; exit 1; }
count() { wc -l <"$1" | tr -d ' '; }

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
export LC_ALL=C # one sort order for comm

# Every object key under a remote path, sorted. Any rclone error stops the script (pipefail). A folder in the backup is
# passed with a trailing slash: without one, rclone first HEADs it as an object and can take it for a file.
list() { rclone lsf --recursive --files-only --fast-list "$1" | sort; }

# The nightly folders under deleted/, newest first. No deleted/ yet is "directory not found" to rclone: only that
# counts as none; any other error stops the script.
deleted_dates() {
  local out
  if ! out=$(rclone lsf --dirs-only "$BACKUP/deleted/" 2>"$work/err"); then
    grep -q "directory not found" "$work/err" || { cat "$work/err" >&2; fail "Can't list $BACKUP/deleted"; }
    return 0
  fi
  [[ -z $out ]] || sed 's|/$||' <<<"$out" | sort -r
}

# Splits <keys.csv> into $work/held and $work/pending, sorted, and the query's time into $work/at, refusing any line
# that isn't `key,true|false,<time>`.
read_keys() {
  [[ -s $1 ]] || fail "$1 is missing or empty"
  tr -d '\r"' <"$1" | sed '/^$/d' | awk -F, -v held="$work/held" -v pending="$work/pending" -v at="$work/at" '
    NR == 1 && $0 == "key,held,at" { next }
    NF == 3 && ($2 == "true" || $2 == "t") { print $1 > held; print $3 > at; next }
    NF == 3 && ($2 == "false" || $2 == "f") { print $1 > pending; print $3 > at; next }
    { print "Not a key,held,at line: " $0 > "/dev/stderr"; bad = 1 }
    END { exit bad }' || fail "$1 isn't the runbook's key export"
  touch "$work/held" "$work/pending"
  [[ $(sort -u "$work/at" | wc -l) -eq 1 ]] || fail "$1 mixes rows from more than one query"
  sort -u -o "$work/held" "$work/held"
  sort -u -o "$work/pending" "$work/pending"
}

case ${1:-} in
list)
  [[ $# -eq 1 ]] || usage
  list "$PROD" >"$work/objects"
  echo "# listed $(date -u +%Y-%m-%dT%H:%M:%SZ)"
  cat "$work/objects"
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
    list "$BACKUP/$src/" >"$work/source"
    comm -12 "$work/missing" "$work/source" >"$work/take"
    [[ -s $work/take ]] || continue
    echo "Copying $(count "$work/take") from $src/"
    rclone copy "$BACKUP/$src/" "$PROD" --files-from-raw "$work/take" --no-traverse --stats-one-line --stats 0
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
  read_keys "$3"
  utc='^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$'
  listed=$(sed -n '1s/^# listed //p' "$2")
  [[ $listed =~ $utc ]] || fail "$2 isn't from: $0 list"
  queried=$(head -n 1 "$work/at")
  [[ $queried =~ $utc ]] || fail "$3's at column isn't the query's UTC time"
  # Same format on both sides (the query's to_char), so text order is time order.
  [[ $queried > $listed ]] || fail "The query ran at $queried, not after the listing at $listed: run the query again"
  sort -u "$work/held" "$work/pending" >"$work/named"
  grep '/$' "$work/pending" >"$work/folders" || true
  sed 1d "$2" | sort -u >"$work/have"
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
