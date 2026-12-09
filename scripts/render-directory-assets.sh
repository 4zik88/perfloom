#!/usr/bin/env bash
# Renders the WordPress.org directory images into directory-assets/: icon-256x256.png,
# icon-128x128.png (from landing/icon-512.png) and banner-1544x500.png / banner-772x250.png
# (from scripts/directory-banner.html). The screenshots are captured by hand (see the PR that
# added them). Needs Google Chrome and ImageMagick; run from anywhere.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
out="$root/directory-assets"
chrome="${CHROME:-/Applications/Google Chrome.app/Contents/MacOS/Google Chrome}"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$out"
for size in 256 128; do
  magick "$root/landing/icon-512.png" -resize "${size}x${size}" -strip -define png:compression-level=9 "$out/icon-${size}x${size}.png"
done
"$chrome" --headless=new --disable-gpu --hide-scrollbars --force-device-scale-factor=1 \
  --window-size=1544,500 --screenshot="$tmp/banner.png" "file://$root/scripts/directory-banner.html" >/dev/null 2>&1
magick "$tmp/banner.png" -strip -define png:compression-level=9 "$out/banner-1544x500.png"
magick "$tmp/banner.png" -resize 772x250 -strip -define png:compression-level=9 "$out/banner-772x250.png"
ls -la "$out"
