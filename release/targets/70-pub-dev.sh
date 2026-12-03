#!/usr/bin/env bash
# Publish the Dart port to pub.dev: the five packages of the dart/ pub
# workspace, dependencies first. Idempotent — a version pub.dev already serves
# is skipped.
#
# PARKED until the Dart port is ready to ship (gated by PUB_DEV_ENABLED in
# release/lib.sh, which keeps this target and the 72-varar-examples.sh dart pin
# in lock-step). While parked this simply reports OK. Go-live checklist:
#   1. Create (or pick) the verified publisher the packages belong to on
#      pub.dev, and make sure `dart pub login` — or a PUB_TOKEN wired in through
#      `dart pub token add https://pub.dev` — works on the release machine.
#   2. Run `dart pub publish --dry-run` in each package and clear what it
#      reports. The first upload of each name is done by hand: pub.dev attaches
#      a new package to the uploader's account, and it is moved to the publisher
#      afterwards.
#   3. varar_core pins cucumber_expressions 20.2.0, which carries
#      cucumber/cucumber-expressions#503 (the exported AST) but was not on
#      pub.dev yet; the dart/ workspace and the two samples' pubspec_overrides
#      take it from git meanwhile. Once 20.2.0 (or whatever version ships #503)
#      is on pub.dev, fix the pin and drop those three overrides (ADR 0018).
#   4. `dart` is already an accepted consumer scope in release/lint-commits.sh
#      and a section in cliff.toml, both behind PUB_DEV_ENABLED.
#   5. Set PUB_DEV_ENABLED=1 in release/lib.sh (un-parks this target AND the
#      varar-examples dart pin together), and point the website's Dart sample
#      links at varar-dev/varar-examples.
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
  # pub.dev wants the licence inside each package; the repo keeps one copy.
  cp "$REPO_ROOT/LICENSE" "packages/$dir/LICENSE"
  if [[ "${DRY_RUN:-0}" == "1" ]]; then
    (cd "packages/$dir" && dart pub publish --dry-run) || warn "pub-dev: $name dry-run reported problems"
    rm -f "packages/$dir/LICENSE"
    continue
  fi
  (cd "packages/$dir" && dart pub publish --force) || {
    rm -f "packages/$dir/LICENSE"
    die "pub-dev: publishing $name $VERSION failed"
  }
  rm -f "packages/$dir/LICENSE"
  log "pub-dev: published $name $VERSION"
done
