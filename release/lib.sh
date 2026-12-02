#!/usr/bin/env bash
# Shared helpers for release scripts. Source this; do not execute it.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

# Single source of truth for whether the Rust port ships to crates.io. While it
# is 0 (parked), two targets stay in lock-step: 65-crates-io.sh reports OK
# without publishing, AND 72-varar-examples.sh omits the rust-* samples (their
# `varar-core` path dependency can't resolve in varar-examples until the crates are
# on crates.io — pinning it to an unpublished version would ship a broken
# sample). Flip to 1 only once the crates are publishable — see the go-live
# checklist in release/targets/65-crates-io.sh.
CRATES_IO_ENABLED="${CRATES_IO_ENABLED:-1}"

# .NET is the one port whose "does it ship?" and "does the release publish it?"
# answers differ, so it takes two flags where the others take one.
#
# DOTNET_ENABLED — the packages are on nuget.org, however they got there. This
# is what consumer-visible means: 72-varar-examples.sh syncs the csharp-*
# samples and pins them to the release, and `dotnet` becomes an accepted
# changelog scope. It says nothing about who does the uploading.
DOTNET_ENABLED="${DOTNET_ENABLED:-1}"

# DOTNET_NUGET_AUTOPUBLISH — whether the release pushes to nuget.org itself.
# While 0, 68-nuget.sh packs every package into release/dist/nuget/<version>/
# and waits for you to upload them by hand. Flipping this to 1 needs
# NUGET_API_KEY in release/release.env, which does not exist yet — see the
# go-live checklist in release/targets/68-nuget.sh.
DOTNET_NUGET_AUTOPUBLISH="${DOTNET_NUGET_AUTOPUBLISH:-0}"

# Single source of truth for whether the Go port ships as a tagged Go module.
# Same parked pattern as CRATES_IO_ENABLED: while 0, 71-go-modules.sh reports OK
# without tagging AND 72-varar-examples.sh omits the go-* samples (their
# `replace` directive points at go/ in-repo, which can't resolve in
# varar-examples until the module is published under a version tag). Flip to 1
# only once the module is publishable — see the go-live checklist in
# release/targets/71-go-modules.sh.
GO_MODULES_ENABLED="${GO_MODULES_ENABLED:-1}"

# Single source of truth for whether the Dart port ships to pub.dev. Same parked
# pattern the Rust and Go ports started with: while 0, 70-pub-dev.sh reports OK
# without publishing AND 72-varar-examples.sh omits the dart-* samples (their
# pubspec_overrides.yaml points at dart/ in-repo, and without it `varar_test`
# can't resolve until the packages are on pub.dev). Flip to 1 only once the
# packages are publishable — see the go-live checklist in
# release/targets/70-pub-dev.sh.
PUB_DEV_ENABLED="${PUB_DEV_ENABLED:-0}"

log()  { printf '\033[1;34m[release]\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m[release]\033[0m %s\n' "$*" >&2; }
die()  { printf '\033[1;31m[release]\033[0m ERROR: %s\n' "$*" >&2; exit 1; }

require_tool() { command -v "$1" >/dev/null 2>&1 || die "required tool not on PATH: $1"; }

is_semver() { [[ "$1" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; }

# 0 iff the URL answers 2xx.
# Probe a registry URL: true iff it answers 2xx. Used by every target to decide
# "is this version already published?", so a WRONG false is dangerous — it makes
# an idempotent target try to publish again.
#
# The User-Agent is not optional. crates.io answers curl's default UA with 403,
# not 404, so all five crates read as missing and `cargo publish --workspace`
# re-ran against immutable versions. It stayed hidden until v0.8.0 because the
# probe is only consulted on a re-run: the first release of a version has
# nothing published, which is what a 403 looks like too.
http_ok() { curl -fsSL -o /dev/null -A "varar-release/https://github.com/varar-dev/varar" "$1" 2>/dev/null; }

# Rewrite the var version the java sample projects consume. On trunk that's
# the SNAPSHOT installed into mavenLocal by `mvn install` (see the Makefile's
# java target); release/stamp.sh points it at the release version for the
# stamp commit, and release/bump-java-snapshot.sh moves it to the next
# placeholder afterwards. perl -pi, not sed -i: BSD/GNU-portable in-place.
stamp_java_samples() {
  local version="$1"
  perl -pi -e "s/^val vararVersion = \".*\"/val vararVersion = \"$version\"/" \
    examples/*/build.gradle.kts
  perl -pi -e "s|<varar\.version>[^<]*</varar\.version>|<varar.version>$version</varar.version>|" \
    examples/java-junit-maven/pom.xml
}

# Stamp <version> into every Ruby workspace gem: the gemspec version, the
# gemspec's internal (varar / varar-*) dependency pins, the VERSION constants,
# and the lockfile. External dep pins (cucumber, minitest, rspec, ...) are left
# alone. perl -pi, not sed -i: BSD/GNU-portable in-place.
#
# The internal-dep pattern matches both the suffixed gems (varar-core,
# varar-runner, ...) and the bare `varar` gem — the '-...' suffix is optional.
# varar-runner pins `add_dependency 'varar', '<v>'`; an earlier suffix-only
# pattern skipped it, leaving runner requiring the previous version and failing
# the relock.
stamp_ruby() {
  local version="$1" f
  perl -pi -e "s/^(\s*s\.version\s*=\s*)'[^']*'/\${1}'$version'/" ruby/packages/*/*.gemspec
  perl -pi -e "s/(add_dependency\s+'varar(?:-[a-z0-9-]+)?',\s*)'[^']*'/\${1}'$version'/" ruby/packages/*/*.gemspec
  while IFS= read -r f; do
    perl -pi -e "s/(VERSION\s*=\s*)'[^']*'/\${1}'$version'/" "$f"
  done < <(grep -rlE "VERSION\s*=\s*'" ruby/packages/*/lib)
  # Regenerate the lockfile so the committed tree stays consistent (cf. uv lock).
  (cd ruby && bundle lock >/dev/null)
}

# Stamp <version> into the Rust workspace. Both edits are in rust/Cargo.toml:
# [workspace.package] version (every crate inherits it with version.workspace =
# true) and the [workspace.dependencies] version pins for the internal crates
# (a published crate resolves those from crates.io, so they must move together
# with the release). External dep versions are left alone — the substitution is
# anchored to the `varar-*` names.
stamp_rust() {
  local version="$1"
  perl -0pi -e "s/(\[workspace\.package\]\nversion = )\"[^\"]*\"/\${1}\"$version\"/" rust/Cargo.toml
  perl -pi -e "s/^(varar(?:-[a-z]+)? = \{ path = \"[a-z]+\", version = )\"[^\"]*\"/\${1}\"$version\"/" rust/Cargo.toml
  # Refresh Cargo.lock so the committed tree stays consistent (cf. uv lock).
  (cd rust && cargo update --workspace --quiet)
}

# Stamp <version> into the Dart pub workspace: every package's own `version:`
# and its exact pins on the sibling packages (a published package resolves
# those from pub.dev, so they move together with the release). External
# dependencies are left alone — the substitution is anchored to the `varar`
# names. dart/pubspec.lock records only external packages, so there is nothing
# to relock.
stamp_dart() {
  local version="$1"
  perl -pi -e "s/^version: .*/version: $version/" dart/packages/*/pubspec.yaml
  perl -pi -e "s/^(  varar(?:_[a-z]+)?): [0-9][\\w.+-]*\$/\$1: $version/" dart/packages/*/pubspec.yaml
}

# Everything before v0.1.0 predates the conventional-commit convention; that
# release is kept verbatim in cliff.toml's `footer`, and generation starts here.
CHANGELOG_SINCE="v0.1.0"

# Print the changelog generated from conventional commits (cliff.toml).
# With an argument (a `vX.Y.Z` tag), unreleased commits are folded into that
# version's section; without, they render under `## [Unreleased]`.
generate_changelog() {
  git-cliff "$CHANGELOG_SINCE.." ${1:+--tag "$1"}
}

# Print the body of the `## [x.y.z]` section (up to the next `## [`) on stdin.
changelog_section() {
  awk -v ver="$1" '
    /^## \[/ { if (found) exit; if (index($0, "## [" ver "]") == 1) { found = 1; next } }
    found { print }
  '
}

# Print the body of the `## [x.y.z]` CHANGELOG.md section.
changelog_body() {
  changelog_section "$1" < "$REPO_ROOT/CHANGELOG.md"
}

# Build the extension .vsix once per version; marketplace + Open VSX share it.
# Prints the .vsix path on stdout (all build noise goes to stderr).
build_vsix() {
  local version="$1"
  local vsix="$REPO_ROOT/release/dist/varar-$version-$(git -C "$REPO_ROOT" rev-parse --short HEAD).vsix"
  [[ -f "$vsix" ]] && { echo "$vsix"; return 0; }
  local manifest_version
  manifest_version="$(jq -r .version "$REPO_ROOT/typescript/packages/vscode/package.json")"
  [[ "$manifest_version" == "$version" ]] ||
    die "@varar/vscode/package.json is at $manifest_version, not $version — stamp has not run"
  mkdir -p "$REPO_ROOT/release/dist"
  # `|| die` on every step, not bare `set -e`: this function only ever runs
  # inside a command substitution (`vsix="$(build_vsix ...)"`), and bash does
  # not propagate errexit out of one. v0.8.0 shipped a failing `vsce package`
  # straight through to `ovsx publish`, which then reported the missing file as
  # a confusing ENOENT instead of the real error two lines above it.
  (cd "$REPO_ROOT/typescript" && pnpm install --frozen-lockfile >&2 && pnpm --filter varar build >&2) ||
    die "vsix: building @varar/vscode failed"
  (cd "$REPO_ROOT/typescript/packages/vscode" && vsce package --no-dependencies -o "$vsix" >&2) ||
    die "vsix: vsce package failed"
  [[ -f "$vsix" ]] || die "vsix: vsce package reported success but wrote no $vsix"
  echo "$vsix"
}
