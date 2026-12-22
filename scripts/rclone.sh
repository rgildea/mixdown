#!/usr/bin/env bash
# The repo's own rclone, at one pinned version (#842): rclone publishes no npm package.
#
#   scripts/rclone.sh install          download the official release into .tools/ (gitignored), checked against SHA256SUMS
#   scripts/rclone.sh <rclone args>    run it
#
# The backup workflow, scripts/audio-restore.sh and the docs all go through this file. macOS and Linux, Intel and ARM.
set -euo pipefail

version=v1.76.1
root=$(cd "$(dirname "$0")/.." && pwd)
bin="$root/.tools/rclone-$version"

if [[ ${1:-} != install ]]; then
  [[ -x $bin ]] || { echo "rclone $version is missing: run $root/scripts/rclone.sh install" >&2; exit 1; }
  exec "$bin" "$@"
fi

case "$(uname -s) $(uname -m)" in
  "Darwin arm64") platform=osx-arm64 ;;
  "Darwin x86_64") platform=osx-amd64 ;;
  "Linux aarch64") platform=linux-arm64 ;;
  "Linux x86_64") platform=linux-amd64 ;;
  *) echo "No pinned rclone for $(uname -s) $(uname -m)" >&2; exit 1 ;;
esac

name="rclone-$version-$platform"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
cd "$work"
for file in "$name.zip" SHA256SUMS; do
  curl -fsSL --retry 3 -o "$file" "https://github.com/rclone/rclone/releases/download/$version/$file"
done
grep " $name.zip\$" SHA256SUMS | shasum -a 256 -c -
unzip -q "$name.zip"
mkdir -p "$root/.tools"
install -m 755 "$name/rclone" "$bin"
"$bin" version
