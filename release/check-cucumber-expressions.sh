#!/usr/bin/env bash
# Every port must match step expressions with the same cucumber-expressions
# release as the TypeScript reference: the built-in parameter types, their
# regexps and their transforms come from it, and a port on another release
# quietly matches different text.
#
# Go ran on v6.2.0 for a year while every other port was on 20.x (#187):
# upstream had moved the Go module to a new path, and neither `go get -u` nor
# Renovate follows a module that changes path, so nothing ever proposed the
# upgrade. This check compares what each port actually pins, so a port left
# behind fails the build instead of being discovered by a bug report.
#
# Rust has no official implementation and hand-writes the matching (ADR 0006).
# It is exempt here; conformance/registry/cases/builtin-name-*.json and the
# bundles pin its built-ins instead.
#
#   release/check-cucumber-expressions.sh
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
cd "$REPO_ROOT"

# The first match of an extended regexp's first group in a file, or "".
first_group() { sed -nE "s/$2/\\1/p" "$1" | head -1; }

reference="$(first_group typescript/pnpm-lock.yaml "^  '@cucumber\/cucumber-expressions@([0-9.]+)':.*")"
[[ -n "$reference" ]] || die "no @cucumber/cucumber-expressions in typescript/pnpm-lock.yaml"

fail=0
check() { # port, pinned version, where
  if [[ -z "$2" ]]; then
    warn "$1: no cucumber-expressions version found in $3"
    fail=1
  elif [[ "$2" != "$reference" ]]; then
    warn "$1: cucumber-expressions $2 in $3, but the TypeScript reference resolves $reference — move $1 to $reference"
    fail=1
  fi
}

check python "$(first_group python/packages/core/pyproject.toml '.*"cucumber-expressions==([0-9.]+)".*')" python/packages/core/pyproject.toml
check java "$(first_group java/pom.xml '.*<cucumber-expressions.version>([0-9.]+)<.*')" java/pom.xml
check ruby "$(first_group ruby/Gemfile.lock '^    cucumber-cucumber-expressions \(([0-9.]+)\)$')" ruby/Gemfile.lock
check dotnet "$(first_group dotnet/Varar.Core/Varar.Core.csproj '.*Include="Cucumber.CucumberExpressions" Version="([0-9.]+)".*')" dotnet/Varar.Core/Varar.Core.csproj
check dart "$(first_group dart/packages/core/pubspec.yaml '^  cucumber_expressions: ([0-9.]+)$')" dart/packages/core/pubspec.yaml

# Go: the module path names the major version, so a stale path (the old
# github.com/cucumber/cucumber-expressions-go) yields no version at all.
go_version="$(first_group go/go.mod '^require github\.com\/cucumber\/cucumber-expressions\/go\/v[0-9]+ v([0-9.]+)$')"
check go "$go_version" "go/go.mod (github.com/cucumber/cucumber-expressions/go/vN)"

[[ "$fail" == "0" ]] || die "cucumber-expressions versions differ between ports"
log "cucumber-expressions $reference in every port (Rust exempt: no official implementation)"
