#!/bin/sh
# Download the pi standalone package that ships with PiS.
#
# Usage: scripts/fetch-pi.sh [goos/goarch ...]
#
# A platform is darwin/arm64, darwin/amd64, darwin/universal, linux/amd64,
# linux/arm64, windows/amd64, or windows/arm64. Without an argument, the
# script uses the host platform.
#
# The script puts the package in resources/<goos>-<goarch>/pi. mygo copies
# that directory into the app for that platform. A platform that already
# holds the requested version is skipped, so a rebuild downloads nothing.
#
# The script removes the upstream documentation files. PiS runs the executable
# over RPC and does not read them. They add size and signing items.
#
# Set PI_VERSION to download another version. The script checks each archive
# against pi's SHA256SUMS file before it extracts the archive.
set -eu
cd "$(dirname "$0")/.."

version=${PI_VERSION:-1.11.0}
base="https://github.com/earendil-works/pi/releases/download/v$version"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

die() {
  printf 'fetch-pi: %s\n' "$*" >&2
  exit 1
}

sha256() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | cut -d' ' -f1
  else
    shasum -a 256 "$1" | cut -d' ' -f1
  fi
}

prune() {
  rm -rf "$1/pi/docs" "$1/pi/examples" "$1/pi/CHANGELOG.md" "$1/pi/README.md"
}

sums() {
  if [ ! -f "$work/SHA256SUMS" ]; then
    curl -fsSL --retry 3 "$base/SHA256SUMS" -o "$work/SHA256SUMS" ||
      die "cannot download SHA256SUMS for pi $version"
  fi
}

fetch() {
  platform=$1
  goos=${platform%%/*}
  goarch=${platform#*/}
  if [ "$platform" = "darwin/universal" ]; then
    fetch darwin/arm64
    fetch darwin/amd64
    return
  fi
  case "$platform" in
  darwin/arm64) file=pi-darwin-arm64.tar.gz ;;
  darwin/amd64) file=pi-darwin-x64.tar.gz ;;
  linux/arm64) file=pi-linux-arm64.tar.gz ;;
  linux/amd64) file=pi-linux-x64.tar.gz ;;
  windows/arm64) file=pi-windows-arm64.zip ;;
  windows/amd64) file=pi-windows-x64.zip ;;
  *) die "unsupported platform $platform" ;;
  esac
  dir=resources/$goos-$goarch
  exe=pi
  if [ "$goos" = "windows" ]; then
    exe=pi.exe
  fi
  if [ -f "$dir/pi/package.json" ] &&
    [ -f "$dir/pi/$exe" ] &&
    grep -Fq "\"version\": \"$version\"" "$dir/pi/package.json"; then
    prune "$dir"
    return
  fi
  sums
  want=$(awk -v name="$file" '$2 == name { print $1 }' "$work/SHA256SUMS")
  [ -n "$want" ] || die "SHA256SUMS does not list $file"
  printf 'fetch-pi: %s pi %s\n' "$platform" "$version"
  curl -fsSL --retry 3 "$base/$file" -o "$work/$file" ||
    die "cannot download $file"
  got=$(sha256 "$work/$file")
  [ "$got" = "$want" ] || die "$file does not match SHA256SUMS"
  rm -rf "$dir/pi"
  mkdir -p "$dir"
  case "$file" in
  *.zip)
    # The Windows archive holds the package at its root; the others hold pi/.
    mkdir -p "$dir/pi"
    unzip -q "$work/$file" -d "$dir/pi" || die "cannot extract $file"
    ;;
  *)
    tar xzf "$work/$file" -C "$dir" || die "cannot extract $file"
    ;;
  esac
  prune "$dir"
}

if [ $# -eq 0 ]; then
  set -- "$(go env GOHOSTOS)/$(go env GOHOSTARCH)"
fi
for group in "$@"; do
  for platform in $(printf '%s' "$group" | tr ',' ' '); do
    fetch "$platform"
  done
done
