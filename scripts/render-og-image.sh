#!/usr/bin/env bash
# Renders landing/og-image.png (1200x630, the link-preview image) from scripts/og-image.html.
# Needs Google Chrome and ImageMagick. Run from the repo root after changing the template.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
chrome="${CHROME:-/Applications/Google Chrome.app/Contents/MacOS/Google Chrome}"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
"$chrome" --headless=new --disable-gpu --hide-scrollbars --force-device-scale-factor=1 \
  --window-size=1200,630 --screenshot="$tmp/og.png" "file://$root/scripts/og-image.html" >/dev/null 2>&1
magick "$tmp/og.png" -strip -define png:compression-level=9 "$root/landing/og-image.png"
echo "landing/og-image.png updated"
