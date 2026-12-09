#!/usr/bin/env bash
# Builds dist/perfloom-<version>.zip: the plugin as WordPress.org wants it, without tests,
# dev tooling or vendor/. Run from anywhere; needs zip. Fails if the three version
# numbers (plugin header, VERSION constant, readme Stable tag) disagree.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
plugin="$root/plugin"

header="$(sed -n 's/^ \* Version: *//p' "$plugin/perfloom.php" | head -1)"
const="$(sed -n "s/^const VERSION *= *'\(.*\)';/\1/p" "$plugin/perfloom.php" | head -1)"
stable="$(sed -n 's/^Stable tag: *//p' "$plugin/readme.txt" | head -1)"
if [ -z "$header" ] || [ "$header" != "$const" ] || [ "$header" != "$stable" ]; then
  echo "Version mismatch: header='$header' constant='$const' readme='$stable'" >&2
  exit 1
fi

stage="$(mktemp -d)"
trap 'rm -rf "$stage"' EXIT
mkdir -p "$stage/perfloom" "$root/dist"
for item in perfloom.php readme.txt uninstall.php includes assets languages; do
  cp -R "$plugin/$item" "$stage/perfloom/"
done
# WordPress.org rejects hidden files.
find "$stage" -name '.*' -type f -delete

zip_path="$root/dist/perfloom-$header.zip"
rm -f "$zip_path"
(cd "$stage" && zip -qr -X "$zip_path" perfloom)
echo "$zip_path"
unzip -l "$zip_path" | tail -1
