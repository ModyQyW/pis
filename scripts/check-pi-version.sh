#!/bin/sh
# Check whether the bundled pi pin matches the latest pi release.
# Usage: scripts/check-pi-version.sh [--strict]
# Exit 1 with --strict when a newer pi release exists. A lookup failure exits
# 0 unless --strict is set, so offline work still runs.
set -eu
cd "$(dirname "$0")/.."

strict=0
if [ "${1:-}" = "--strict" ]; then
  strict=1
fi

pinned=$(sed -n 's/^version=\${PI_VERSION:-\([0-9][0-9.]*\)}$/\1/p' scripts/fetch-pi.sh | sed -n '1p')
if [ -z "$pinned" ]; then
  printf 'check-pi-version: cannot read the pinned version from scripts/fetch-pi.sh\n' >&2
  exit 1
fi

latest=${PIS_PI_LATEST:-}
if [ -z "$latest" ]; then
  if command -v gh >/dev/null 2>&1 && gh auth status >/dev/null 2>&1; then
    latest=$(gh release view -R earendil-works/pi --json tagName --jq .tagName 2>/dev/null | sed 's/^v//' || true)
  fi
fi
if [ -z "$latest" ] && command -v curl >/dev/null 2>&1; then
  latest=$(curl -fsSL --max-time 15 https://api.github.com/repos/earendil-works/pi/releases/latest 2>/dev/null |
    sed -n 's/.*"tag_name"[[:space:]]*:[[:space:]]*"v\{0,1\}\([0-9][0-9.]*\)".*/\1/p' | sed -n '1p' || true)
fi
if [ -z "$latest" ]; then
  printf 'check-pi-version: could not read the latest pi release; pinned is %s\n' "$pinned" >&2
  [ "$strict" -eq 0 ] || exit 2
  exit 0
fi

newer=$(awk -v a="$latest" -v b="$pinned" 'BEGIN {
  split(a, x, "."); split(b, y, ".");
  for (i = 1; i <= 3; i++) {
    if ((x[i] + 0) > (y[i] + 0)) { print 1; exit }
    if ((x[i] + 0) < (y[i] + 0)) { print 0; exit }
  }
  print 0
}')
if [ "$newer" = "1" ]; then
  printf 'check-pi-version: pinned pi %s is older than latest %s; update scripts/fetch-pi.sh and test before release\n' "$pinned" "$latest" >&2
  [ "$strict" -eq 0 ] || exit 1
  exit 0
fi
printf 'check-pi-version: pi %s is current (latest %s)\n' "$pinned" "$latest"
