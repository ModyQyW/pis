#!/bin/sh
# Build two signed versions in a temporary folder and run the installed
# update from one to the other, without touching the user's installation.
# Usage: scripts/test-installed-update.sh [from-version] [to-version]
set -eu
cd "$(dirname "$0")/.."

from=${1:-0.0.33}
to=${2:-0.0.34}
os=$(go env GOOS)
arch=$(go env GOARCH)
target="$os-$arch"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

if ! grep -q "^## $from " CHANGELOG.md || ! grep -q "^## $to " CHANGELOG.md; then
  echo "test-installed-update: add CHANGELOG.md sections for $from and $to first" >&2
  exit 1
fi

echo "test-installed-update: building the web frontend"
bun run build:web >/dev/null
go tool mygo keygen -o "$tmp/keys" >/dev/null
pub=$(cat "$tmp/keys/mygo-update.pub")
key=$(cat "$tmp/keys/mygo-update.key")

build_version() {
  version=$1
  out=$2
  echo "test-installed-update: building $version for $target"
  PIS_VERSION="$version" \
    PIS_UPDATE_PUBLIC_KEY="$pub" \
    PIS_UPDATE_GITHUB="ModyQyW/pis" \
    MYGO_UPDATER_PRIVATE_KEY="$key" \
    go tool mygo build -platform "$target" -skip-build-command -skip-dmg -skip-installer -o "$out" >/dev/null
}

build_version "$from" "$tmp/from"
build_version "$to" "$tmp/to"

if [ ! -f "$tmp/to/$target/update-$target.json" ]; then
  echo "test-installed-update: the update manifest was not built for $target" >&2
  exit 1
fi

mkdir -p "$tmp/installed"
if [ "$os" = darwin ]; then
  src="$tmp/from/$target/PiS.app"
  dest="$tmp/installed/PiS.app"
  cp -R "$src" "$dest"
  bin="$dest/Contents/MacOS/PiS"
  if [ ! -x "$bin" ]; then
    echo "test-installed-update: installed app executable missing at $bin" >&2
    exit 1
  fi
else
  ext=""
  if [ "$os" = windows ]; then ext=".exe"; fi
  cp "$tmp/from/$target/pis$ext" "$tmp/installed/pis$ext"
  bin="$tmp/installed/pis$ext"
fi

"$bin" --self-check-update "$tmp/to/$target"
updated=$("$bin" --self-check)
printf '%s\n' "$updated"
case "$updated" in
  *"version=$to "*) ;;
  *)
    echo "test-installed-update: updated app reports an unexpected version" >&2
    exit 1
    ;;
esac
echo "test-installed-update: ok: $from -> $to"
