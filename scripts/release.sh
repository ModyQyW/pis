#!/bin/sh
# Publish a release end to end, or build installers locally.
#
# publish (default): suggest the next version (or take one), run the full
# check, generate the CHANGELOG section from the commits since the last tag,
# commit, tag, push, wait for the Release workflow, verify the draft assets,
# and publish the release with that CHANGELOG section as the notes.
# PIS_VERSION skips the prompt; without a terminal it is required.
#
# build: download the bundled pi for the target platforms, then run
# `go tool mygo build` with the remaining flags. The release workflow uses
# this mode; signing, notarization, and update archives stay opt-in through
# environment variables, and secrets are never echoed.
set -eu

cd "$(dirname "$0")/.."

usage() {
  cat <<'EOF'
Usage: scripts/release.sh [publish] [version]
       scripts/release.sh build [mygo build flags]

publish runs the whole release: version, checks, generated CHANGELOG,
commit, tag, push, the Release workflow, draft verification, and
publication. Set PIS_VERSION to skip the prompt, or pass a version as the
first argument.
build runs `go tool mygo build` with the remaining flags, as the Release
workflow does.
EOF
}

fail() {
  printf 'release: %s\n' "$*" >&2
  exit 1
}

latest_tag() {
  git tag --list 'v[0-9]*' --sort=-v:refname | sed -n '1p'
}

suggest_version() {
  latest=$(latest_tag)
  if [ -n "$latest" ]; then
    core=${latest#v}
    core=${core%%-*}
    major=${core%%.*}
    rest=${core#*.}
    minor=${rest%%.*}
    patch=${rest#*.}
    case "$patch" in
      ''|*[!0-9]*) patch=0 ;;
    esac
    printf '%s.%s.%s\n' "$major" "$minor" "$((patch + 1))"
    return
  fi
  default=$(sed -n 's/.*version: process.env.PIS_VERSION ?? "\([0-9][0-9.]*\)".*/\1/p' mygo.config.ts | sed -n '1p')
  printf '%s\n' "${default:-0.1.0}"
}

resolve_version() {
  suggested=$(suggest_version)
  if [ -z "${PIS_VERSION:-}" ]; then
    if [ -t 0 ]; then
      latest=$(latest_tag)
      if [ -n "$latest" ]; then
        printf 'release: latest tag %s; suggested next version %s\n' "$latest" "$suggested"
      else
        printf 'release: suggested version %s\n' "$suggested"
      fi
      printf 'Version [%s] (Enter accepts, or type another version): ' "$suggested"
      IFS= read -r entered || entered=""
      PIS_VERSION=${entered:-$suggested}
    else
      fail "set PIS_VERSION (suggested: $suggested)"
    fi
  fi
  PIS_VERSION=${PIS_VERSION#v}
  if ! printf '%s\n' "$PIS_VERSION" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+([+-][0-9A-Za-z.-]+)?$'; then
    fail "version must look like 0.0.1 (got '$PIS_VERSION')"
  fi
  if [ "$mode" = "publish" ]; then
    echo "release: version $PIS_VERSION (suggested $suggested)"
  fi
  export PIS_VERSION
}

build_release() {
  if [ -n "${MYGO_UPDATER_PRIVATE_KEY_FILE:-}" ]; then
    if [ ! -f "$MYGO_UPDATER_PRIVATE_KEY_FILE" ]; then
      fail "MYGO_UPDATER_PRIVATE_KEY_FILE not found"
    fi
    MYGO_UPDATER_PRIVATE_KEY=$(cat "$MYGO_UPDATER_PRIVATE_KEY_FILE")
    export MYGO_UPDATER_PRIVATE_KEY
  fi

  if [ -n "${PIS_UPDATE_PUBLIC_KEY:-}" ] &&
    [ -z "${PIS_UPDATE_URL:-}" ] &&
    [ -z "${PIS_UPDATE_GITHUB:-}" ]; then
    fail "set PIS_UPDATE_URL or PIS_UPDATE_GITHUB with the public key"
  fi

  if [ -n "${MACOS_NOTARY_PROFILE:-}" ] && [ -z "${MACOS_SIGNING_IDENTITY:-}" ]; then
    fail "notarization requires MACOS_SIGNING_IDENTITY"
  fi

  if [ -z "${MACOS_SIGNING_IDENTITY:-}" ]; then
    echo "release: MACOS_SIGNING_IDENTITY is unset; the app will be ad-hoc signed" >&2
  elif [ -z "${MACOS_NOTARY_PROFILE:-}" ]; then
    echo "release: signed but not notarized; set MACOS_NOTARY_PROFILE to notarize" >&2
  fi
  if [ -n "${MACOS_SIGNING_IDENTITY:-}" ]; then
    echo "release: the bundled pi uses a JavaScript JIT; confirm that a hardened-runtime build starts it" >&2
  fi

  if [ -z "${MYGO_UPDATER_PRIVATE_KEY:-}" ]; then
    echo "release: no updater private key; update archives will be skipped" >&2
  fi

  echo "release: building $PIS_VERSION"
  scripts/fetch-pi.sh "$(build_platforms "$@")"
  exec go tool mygo build "$@"
}

# build_platforms returns the platforms of the -platform flag of mygo build,
# which the bundled pi must match. Without the flag, use the host platform,
# which is mygo's own default.
build_platforms() {
  platforms="$(go env GOHOSTOS)/$(go env GOHOSTARCH)"
  previous=
  for arg in "$@"; do
    case "$previous" in -platform) platforms=$arg ;; esac
    case "$arg" in -platform=*) platforms=${arg#-platform=} ;; esac
    previous=$arg
  done
  printf '%s\n' "$platforms"
}

need() {
  command -v "$1" >/dev/null 2>&1 || fail "$1 is required"
}

release_notes_header() {
  sed -e "s/__VERSION__/$PIS_VERSION/g" -e "s/PISVERSION/$PIS_VERSION/g" -e "s|__REPO__|$repo|g" scripts/release-notes-header.md
}

changelog_section() {
  notes=$1
  body=$(awk -v v="$PIS_VERSION" '
    $0 ~ "^## " v "([ (]|$)" { inside = 1; next }
    inside && /^## / { exit }
    inside { print }
  ' CHANGELOG.md | awk '
    NF { started = 1; while (blanks > 0) { print ""; blanks-- } print; next }
    started { blanks++ }
  ')
  [ -n "$body" ] || fail "CHANGELOG.md has no $PIS_VERSION section"
  release_notes_header >"$notes"
  printf '\n%s\n' "$body" >>"$notes"
  previous=$(git tag --list 'v*' --sort=-v:refname | grep -vx "v$PIS_VERSION" | sed -n '1p')
  if [ -n "$previous" ]; then
    printf '\nFull Changelog: https://github.com/%s/compare/%s...v%s\n' "$repo" "$previous" "$PIS_VERSION" >>"$notes"
  fi
}

check_changelog_translation() {
  grep -Eq "^## ${PIS_VERSION}([ (（]|$)" CHANGELOG.zh.md ||
    fail "CHANGELOG.zh.md has no $PIS_VERSION section; add the Chinese section before release"
}

generate_changelog() {
  if grep -Eq "^## ${PIS_VERSION}([ (]|$)" CHANGELOG.md; then
    echo "release: CHANGELOG.md already has a $PIS_VERSION section"
    return
  fi
  [ "$(sed -n '1p' CHANGELOG.md)" = "# Changelog" ] ||
    fail "CHANGELOG.md must start with '# Changelog'"

  previous=$(latest_tag)
  if [ -n "$previous" ]; then
    range="$previous..HEAD"
  else
    range="HEAD"
  fi
  entries=$(git log --no-merges --reverse --pretty=format:'- %s' "$range" |
    grep -Ev '^- (Prepare|Record) [0-9]+\.[0-9]+\.[0-9]+ (release|publication)$' |
    grep -Ev '^- chore\(release\): prepare [0-9]+\.[0-9]+\.[0-9]+$' |
    awk '!seen[$0]++' || true)
  [ -n "$entries" ] || fail "no commits to describe since ${previous:-the first commit}"

  section=$(mktemp)
  {
    printf '## %s (%s)\n\n' "$PIS_VERSION" "$(date +%F)"
    printf '%s\n\n' "$entries"
  } >"$section"

  tmp=$(mktemp)
  {
    sed -n '1p' CHANGELOG.md
    printf '\n'
    cat "$section"
    sed -n '2,$p' CHANGELOG.md | sed '/./,$!d'
  } >"$tmp"
  mv "$tmp" CHANGELOG.md

  echo "release: generated the $PIS_VERSION section in CHANGELOG.md from $range:"
  cat "$section"
  rm -f "$section"
}

# Retry read-only GitHub CLI calls on transient TLS timeouts and HTTP/2 EOFs.
# Buffer stdout per attempt so a mid-stream failure never contaminates retries.
gh_retry() {
  attempt=1
  while [ "$attempt" -le 4 ]; do
    retry_out=$(mktemp)
    if "$@" >"$retry_out"; then
      cat "$retry_out"
      rm -f "$retry_out"
      return 0
    fi
    rm -f "$retry_out"
    if [ "$attempt" -eq 4 ]; then
      return 1
    fi
    sleep $((attempt * 2))
    attempt=$((attempt + 1))
  done
}

tag_run_id() {
  tag=$1
  sha=$(git rev-parse "$tag^{commit}" 2>/dev/null || true)
  gh_retry gh run list --workflow release.yml --limit 30 \
    --json databaseId,headBranch,headSha \
    --jq "[.[] | select(.headBranch == \"$tag\" or (.headSha != \"\" and .headSha == \"$sha\"))][0].databaseId // empty"
}

# Drafts are not always discoverable by tag; the releases list still returns
# them while the tag association is being finalized.
release_id() {
  gh_retry gh api --paginate "repos/$repo/releases?per_page=100" \
    --jq ".[] | select(.tag_name == \"$1\") | .id" | sed -n '1p'
}

wait_for_run() {
  tag=$1
  run_id=$(tag_run_id "$tag")
  # The tag push starts the workflow; wait for it instead of starting a second run.
  if [ -z "$run_id" ]; then
    i=0
    while [ -z "$run_id" ] && [ "$i" -lt 12 ]; do
      sleep 5
      run_id=$(tag_run_id "$tag")
      i=$((i + 1))
    done
  fi
  [ -n "$run_id" ] || fail "no Release workflow run for $tag; start release.yml manually"
  conclusion=$(gh_retry gh run view "$run_id" --json conclusion --jq '.conclusion // ""')
  if [ "$conclusion" = "failure" ] || [ "$conclusion" = "cancelled" ] || [ "$conclusion" = "timed_out" ]; then
    echo "release: retrying failed workflow run $run_id"
    if ! gh run rerun "$run_id" --failed >/dev/null; then
      rerun_status=$(gh_retry gh run view "$run_id" --json status --jq '.status // ""') ||
        fail "could not rerun workflow run $run_id"
      case "$rerun_status" in
        queued|in_progress|waiting|pending) ;;
        *) fail "could not rerun workflow run $run_id (status: $rerun_status)" ;;
      esac
    fi
  fi
  echo "release: waiting for workflow run $run_id"
  watch_attempt=1
  while [ "$watch_attempt" -le 20 ]; do
    if gh run watch "$run_id" --exit-status --interval 10 >/dev/null; then
      return 0
    fi
    state=$(gh_retry gh run view "$run_id" --json status,conclusion --jq '[.status // "", .conclusion // ""] | @tsv') ||
      fail "could not inspect workflow run $run_id"
    status=$(printf '%s' "$state" | cut -f1)
    conclusion=$(printf '%s' "$state" | cut -f2)
    if [ "$status" = "completed" ]; then
      [ "$conclusion" = "success" ] && return 0
      fail "Release workflow $run_id failed ($conclusion)"
    fi
    echo "release: re-attaching watch for workflow run $run_id (attempt $watch_attempt)"
    sleep 5
    watch_attempt=$((watch_attempt + 1))
  done
  fail "Release workflow $run_id did not complete after repeated watch attempts"
}

sha256_file() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | cut -d' ' -f1
  else
    shasum -a 256 "$1" | cut -d' ' -f1
  fi
}

# Check one draft asset against SHA256SUMS. A matching GitHub SHA-256 digest
# avoids the download; older releases without a digest fall back to download.
verify_asset_checksum() {
  tag=$1
  rel_id=$2
  asset=$3
  expected=$4
  meta=$(gh_retry gh api "repos/$repo/releases/$rel_id" \
    --jq ".assets[] | select(.name == \"$asset\") | [.id, (.digest // \"\")] | @tsv" | sed -n '1p')
  asset_id=$(printf '%s' "$meta" | cut -f1)
  digest=$(printf '%s' "$meta" | cut -f2)
  [ -n "$asset_id" ] || fail "draft $tag has no $asset"
  expected=$(printf '%s' "$expected" | tr '[:upper:]' '[:lower:]')
  case "$digest" in
    sha256:*)
      got=$(printf '%s' "${digest#sha256:}" | tr '[:upper:]' '[:lower:]')
      [ "$got" = "$expected" ] || fail "draft $tag asset $asset does not match SHA256SUMS"
      echo "release: verified $asset"
      return
      ;;
  esac
  file=$(mktemp)
  attempt=1
  while [ "$attempt" -le 4 ]; do
    if gh api -H "Accept: application/octet-stream" \
      "repos/$repo/releases/assets/$asset_id" >"$file"; then
      break
    fi
    if [ "$attempt" -eq 4 ]; then
      rm -f "$file"
      fail "could not download $asset from draft $tag"
    fi
    sleep $((attempt * 2))
    attempt=$((attempt + 1))
  done
  got=$(sha256_file "$file")
  rm -f "$file"
  [ "$got" = "$expected" ] || fail "draft $tag asset $asset does not match SHA256SUMS"
  echo "release: verified $asset"
}

verify_assets() {
  tag=$1
  v=$2
  rel_id=$(release_id "$tag")
  [ -n "$rel_id" ] || fail "release $tag not found"
  assets=$(gh_retry gh api "repos/$repo/releases/$rel_id" --jq '.assets[].name')
  if printf '%s\n' "$assets" | grep -q '\.delta$'; then
    fail "draft $tag has delta assets; keep updates.deltas at 0"
  fi
  required_assets="SHA256SUMS install.ps1 install.sh \
    pis-$v-1.aarch64.rpm pis-$v-1.x86_64.rpm \
    pis-$v-arm64.dmg pis-$v-amd64.dmg \
    pis-$v-darwin-arm64.tar.gz pis-$v-darwin-amd64.tar.gz \
    pis-$v-linux-arm64.tar.gz pis-$v-linux-amd64.tar.gz \
    pis-$v-windows-arm64.tar.gz pis-$v-windows-amd64.tar.gz \
    pis-setup-$v-arm64.exe pis-setup-$v-amd64.exe \
    pis_${v}_arm64.deb pis_${v}_amd64.deb \
    update-darwin-arm64.json update-darwin-amd64.json \
    update-linux-arm64.json update-linux-amd64.json \
    update-windows-arm64.json update-windows-amd64.json"
  for asset in $required_assets; do
    printf '%s\n' "$assets" | grep -qx "$asset" || fail "draft $tag is missing $asset"
  done

  sums=$(mktemp)
  names=$(mktemp)
  listed=$(mktemp)
  trap 'rm -f "$sums" "$names" "$listed"' EXIT
  sums_id=$(gh_retry gh api "repos/$repo/releases/$rel_id/assets" \
    --jq '.[] | select(.name == "SHA256SUMS") | .id' | sed -n '1p')
  [ -n "$sums_id" ] || fail "draft $tag has no SHA256SUMS"
  gh_retry gh api -H "Accept: application/octet-stream" \
    "repos/$repo/releases/assets/$sums_id" >"$sums" ||
    fail "could not download SHA256SUMS from draft $tag"
  awk '{print $2}' "$sums" | sort >"$names"
  printf '%s\n' "$assets" | grep -vx SHA256SUMS | grep -v '^update-.*\.json$' | sort >"$listed"
  missing=$(comm -23 "$listed" "$names")
  [ -z "$missing" ] || fail "SHA256SUMS does not cover: $missing"
  for asset in $required_assets; do
    case "$asset" in
      SHA256SUMS|update-*.json) continue ;;
    esac
    expected=$(awk -v name="$asset" '$2 == name { print $1; exit }' "$sums")
    [ -n "$expected" ] || fail "SHA256SUMS does not list $asset"
    verify_asset_checksum "$tag" "$rel_id" "$asset" "$expected"
  done
  rm -f "$sums" "$names" "$listed"
  trap - EXIT
}

publish_release() {
  need git
  need gh
  need bun
  gh_retry gh auth status >/dev/null 2>&1 || fail "gh is not authenticated"

  repo=$(gh_retry gh repo view --json nameWithOwner --jq .nameWithOwner)
  branch=$(git rev-parse --abbrev-ref HEAD)
  [ "$branch" = "main" ] || fail "publish from main (current branch: $branch)"
  unexpected=$(git status --porcelain | grep -Ev '^( M|M |MM) CHANGELOG\.zh\.md$' || true)
  [ -z "$unexpected" ] || fail "working tree has changes outside CHANGELOG.zh.md; commit or stash them first"

  git fetch origin main --tags >/dev/null
  if ! git merge-base --is-ancestor origin/main HEAD; then
    if git merge-base --is-ancestor HEAD origin/main; then
      git merge --ff-only origin/main >/dev/null
    else
      fail "main and origin/main diverged"
    fi
  fi

  tag=v$PIS_VERSION
  resume=0
  if git rev-parse -q --verify "refs/tags/$tag" >/dev/null; then
    [ "$(git rev-parse "$tag^{commit}")" = "$(git rev-parse HEAD)" ] ||
      fail "tag $tag exists on another commit; delete it or pick another version"
    resume=1
    echo "release: resuming $tag from $tag"
  fi

  if [ "$resume" -eq 0 ]; then
    check_changelog_translation
    echo "release: checking pinned pi version"
    scripts/check-pi-version.sh --strict
    echo "release: installing dependencies"
    bun install --frozen-lockfile
    echo "release: running the full check"
    bun run check

    generate_changelog

    tmp=$(mktemp)
    sed -E "s/(version: process\.env\.PIS_VERSION \?\? \")[0-9]+\.[0-9]+\.[0-9]+\"/\1$PIS_VERSION\"/" mygo.config.ts >"$tmp"
    mv "$tmp" mygo.config.ts
    grep -q "PIS_VERSION ?? \"$PIS_VERSION\"" mygo.config.ts ||
      fail "could not set the default version in mygo.config.ts"

    git add CHANGELOG.md CHANGELOG.zh.md mygo.config.ts
    if ! git diff --cached --quiet; then
      git commit -m "chore(release): prepare $PIS_VERSION" >/dev/null
    fi
    [ "$(git status --porcelain)" = "" ] || fail "release preparation left uncommitted changes"

    git push origin main
    git tag "$tag"
    git push origin "$tag"
    echo "release: pushed $tag"
  else
    check_changelog_translation
    if ! git ls-remote --exit-code --tags origin "refs/tags/$tag" >/dev/null 2>&1; then
      echo "release: pushing missing tag $tag"
      git push origin "$tag"
    fi
  fi

  rel_id=$(release_id "$tag")
  if [ -n "$rel_id" ] && [ "$(gh_retry gh api "repos/$repo/releases/$rel_id" --jq '.draft')" = "false" ]; then
    echo "release: $tag is already published: $(gh_retry gh api "repos/$repo/releases/$rel_id" --jq '.html_url')"
    return
  fi

  wait_for_run "$tag"
  verify_assets "$tag" "$PIS_VERSION"

  rel_id=$(release_id "$tag")
  [ -n "$rel_id" ] || fail "release $tag not found after the workflow"

  notes=$(mktemp)
  trap 'rm -f "$notes"' EXIT
  changelog_section "$notes"

  echo "release: publishing $tag"
  gh api -X PATCH "repos/$repo/releases/$rel_id" \
    -F draft=false \
    -F make_latest=true \
    -f name="PiS $PIS_VERSION" \
    -f body="$(cat "$notes")" >/dev/null

  draft=$(gh_retry gh api "repos/$repo/releases/$rel_id" --jq '.draft')
  latest=$(gh_retry gh release list --limit 1 --json tagName,isLatest --jq '.[0] | select(.isLatest) | .tagName')
  published=$(gh_retry gh api "repos/$repo/releases/$rel_id" --jq '.published_at')
  url=$(gh_retry gh api "repos/$repo/releases/$rel_id" --jq '.html_url')
  [ "$draft" = "false" ] || fail "$tag is still a draft"
  [ "$latest" = "$tag" ] || fail "$tag is not the latest release"
  [ -n "$published" ] && [ "$published" != "null" ] || fail "$tag has no publication time"
  echo "release: published $tag: $url"
}

mode=publish
case "${1:-}" in
  build)
    mode=build
    shift
    ;;
  publish)
    shift
    if [ "$#" -gt 0 ]; then
      case "$1" in
        -*) ;;
        *)
          PIS_VERSION=$1
          shift
          ;;
      esac
    fi
    ;;
  -h|--help)
    usage
    exit 0
    ;;
  -*)
    mode=build
    ;;
  "")
    ;;
  *)
    PIS_VERSION=$1
    shift
    ;;
esac

resolve_version

if [ "$mode" = "build" ]; then
  build_release "$@"
else
  [ "$#" -eq 0 ] || {
    usage >&2
    exit 2
  }
  publish_release
fi
