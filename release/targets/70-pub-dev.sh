#!/usr/bin/env bash
# Publish the Dart port to pub.dev: the five packages of the dart/ pub
# workspace, dependencies first. Idempotent — a version pub.dev already serves
# is skipped.
#
# Gated by PUB_DEV_ENABLED in release/lib.sh, which keeps this target, the
# varar-examples dart pin and the `dart` changelog scope in lock-step. It is 1;
# at 0 this target reports OK without publishing.
#
# Two things about pub.dev that are not obvious from the code below:
#   - `dart pub login` must have been run on the release machine (or a token
#     added with `dart pub token add https://pub.dev`).
#   - The first upload of a name attaches the package to the uploader's own
#     account; it is moved to the verified publisher by hand afterwards, on
#     pub.dev. Later uploads need no such step.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/../lib.sh"
VERSION="$1"

if [[ "$PUB_DEV_ENABLED" != "1" ]]; then
  warn "pub-dev: target parked (PUB_DEV_ENABLED=0) — see the header in ${BASH_SOURCE[0]} to enable"
  exit 0
fi

require_tool dart
require_tool curl
cd "$REPO_ROOT/dart"

# Dependencies before dependents: pub.dev refuses a package whose pinned
# sibling is not there yet.
PACKAGES=(core config varar runner test)

published() {
  local name="$1"
  curl -fsS "https://pub.dev/api/packages/$name" 2>/dev/null |
    grep -q "\"version\":\"$VERSION\""
}

dart pub get >/dev/null

for dir in "${PACKAGES[@]}"; do
  name="$(awk '/^name: /{print $2; exit}' "packages/$dir/pubspec.yaml")"
  if published "$name"; then
    log "pub-dev: $name $VERSION already published"
    continue
  fi
  # pub.dev wants the licence and the changelog inside each package; the repo
  # keeps one copy of each.
  cp "$REPO_ROOT/LICENSE" "packages/$dir/LICENSE"
  cp "$REPO_ROOT/CHANGELOG.md" "packages/$dir/CHANGELOG.md"
  # --ignore-warnings: pub warns about every exact pin (the sibling packages,
  # and cucumber_expressions in the core), and --force treats a warning as
  # fatal. The pins are deliberate — the packages are released together, and
  # every port matches with the same cucumber-expressions release.
  if [[ "${DRY_RUN:-0}" == "1" ]]; then
    (cd "packages/$dir" && dart pub publish --dry-run --ignore-warnings) || warn "pub-dev: $name dry-run reported problems"
    rm -f "packages/$dir/LICENSE" "packages/$dir/CHANGELOG.md"
    continue
  fi
  (cd "packages/$dir" && dart pub publish --force --ignore-warnings) || {
    rm -f "packages/$dir/LICENSE" "packages/$dir/CHANGELOG.md"
    die "pub-dev: publishing $name $VERSION failed"
  }
  rm -f "packages/$dir/LICENSE" "packages/$dir/CHANGELOG.md"
  log "pub-dev: published $name $VERSION"
done
