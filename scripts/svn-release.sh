#!/usr/bin/env bash
# Prepares a WordPress.org release in a local copy of the plugin's SVN repository:
# trunk from the built plugin, assets from directory-assets/, and the tags/<version> copy.
# Nothing is committed unless you pass --commit; without it the script prints what changed
# and the exact commands. SVN asks for the password itself (it is never read here).
#
#   scripts/svn-release.sh                    # prepare a new version, commit by hand
#   scripts/svn-release.sh --commit           # prepare and commit trunk + assets, then the tag
#   scripts/svn-release.sh --assets-only      # icons, banners, screenshots only, no new version
#
# Environment: SVN_USER (default 4zik), SVN_DIR (default dist/svn).
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
svn_url="https://plugins.svn.wordpress.org/perfloom"
user="${SVN_USER:-4zik}"
work="${SVN_DIR:-$root/dist/svn}"
commit=0
assets_only=0
for arg in "$@"; do
  case "$arg" in
    --commit) commit=1 ;;
    --assets-only) assets_only=1 ;;
    *) echo "unknown option: $arg" >&2; exit 2 ;;
  esac
done
command -v svn >/dev/null || { echo "svn is not installed (brew install subversion)" >&2; exit 1; }
command -v rsync >/dev/null || { echo "rsync is not installed" >&2; exit 1; }

if [ -d "$work/.svn" ]; then svn up -q "$work"; else svn co -q "$svn_url" "$work"; fi

sync_assets() {
  mkdir -p "$work/assets"
  rsync -a --delete --exclude='README.md' "$root/directory-assets/" "$work/assets/"
}

if [ "$assets_only" -eq 1 ]; then
  sync_assets
  message="Update directory assets"
else
  build_output="$("$root/scripts/build-plugin-zip.sh")"
  zip_path="${build_output%%$'\n'*}"
  version="$(basename "$zip_path" .zip)"
  version="${version#perfloom-}"
  if [ -d "$work/tags/$version" ]; then
    echo "tags/$version already exists on WordPress.org: releases are never overwritten." >&2
    echo "Bump the version (plugin header, VERSION constant, readme Stable tag, changelog) or use --assets-only." >&2
    exit 1
  fi
  stage="$(mktemp -d)"
  trap 'rm -rf "$stage"' EXIT
  unzip -q "$zip_path" -d "$stage"
  mkdir -p "$work/trunk"
  rsync -a --delete "$stage/perfloom/" "$work/trunk/"
  sync_assets
  message="Release $version"
fi

(
  cd "$work"
  svn add -q --force trunk assets
  # Files deleted locally show as '!'; schedule them for removal.
  svn status | sed -n 's/^! *//p' | while IFS= read -r path; do svn rm -q "$path"; done
  svn propset -q svn:mime-type image/png assets/*.png 2>/dev/null || true
  svn propset -q svn:mime-type image/jpeg assets/*.jpg 2>/dev/null || true
  echo "Changes to commit ($message):"
  svn status | sed 's/^/  /'
  if [ -z "$(svn status)" ]; then echo "  (none)"; fi
)

if [ "$assets_only" -eq 1 ]; then
  commands="svn ci -m \"$message\" --username $user"
else
  commands="svn ci -m \"$message\" --username $user
svn cp trunk tags/$version
svn ci -m \"Tag $version\" --username $user"
fi

if [ "$commit" -eq 1 ]; then
  cd "$work"
  svn ci -m "$message" --username "$user"
  if [ "$assets_only" -eq 0 ]; then
    svn cp trunk "tags/$version"
    svn ci -m "Tag $version" --username "$user"
  fi
  echo "Committed. Check https://wordpress.org/plugins/perfloom/ (a new version reaches sites after a delay)."
else
  echo
  echo "Not committed. Run, from $work:"
  printf '%s\n' "$commands" | sed 's/^/  /'
fi
