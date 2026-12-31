# Build and test every language port from the repo root.
#
#   make            # same as `make check`: every port
#   make typescript # pnpm build + pnpm check (lint, typecheck, test, knip, jscpd)
#   make python     # pytest + ruff + no-reexports gate + examples/python-pytest
#   make java       # spotless:apply (formats Java + Kotlin, incl. the JVM sample
#                   # projects in examples/) + mvn install (JDK 21, pinned in
#                   # java/.tool-versions) + the four JVM sample projects in
#                   # examples/ (Maven/Gradle, Java/Kotlin)
#   make ruby       # bundle + rake (rubocop + rspec + purity gate) +
#                   # examples/ruby-rspec and examples/ruby-minitest (each pins
#                   # the same Ruby as the root .tool-versions)
#   make rust       # cargo fmt/clippy/test (varar-core) + examples/rust-cargotest
#   make dotnet     # dotnet format --verify-no-changes + build + test (net10.0)
#   make go         # gofmt + go vet + go test (go/ module) + examples/go-gotest
#   make dart       # dart format/analyze/test (dart/ pub workspace) + examples/dart-test
#                   # + examples/flutter-test (needs Flutter, pinned in .tool-versions)
#   make parity     # every core capability exists in every port that needs it
#   make coverage   # test with coverage in all eight ports (reports below);
#                   # make coverage-<port> measures one. CI refreshes the
#                   # README figures weekly (.github/workflows/coverage.yml)
#   make install-tools # add missing asdf plugins + install every toolchain the
#                   # root .tool-versions pins (JDK, .NET, Ruby, adr-tools)
#   make update-deps# bump every port's deps locally (Renovate does this as
#                   # controlled per-language PRs — see renovate.json5)
#   make outdated   # list every direct dependency behind its latest release
#
# Each target runs the same gate as that port's CI workflow in .github/workflows/.
#
# Every port target ends with conformance/adapter/smoke.sh over its sample
# project(s) — the adapter smoke contract (conformance/adapter/README.md). The
# golden corpora only see the pure core, so an adapter can be conformance-green
# and still tests nothing; the smoke contract runs the sample's real test command
# against a deliberately drifted baseline and requires it to go red. It runs
# after the port's own sample run, which leaves the project built and warm.

.PHONY: check commits parity agents brand typescript python java ruby rust dotnet go dart coverage changelog prepare release update-deps outdated install-tools

check: commits parity agents brand typescript python java ruby rust dotnet go dart

# One-shot local toolchain bootstrap: add any missing asdf plugin, then install
# every version pinned in the root .tool-versions (Node and pnpm included, and
# the extra JDK and .NET versions on its multi-version lines). Rust (rustup) is not
# asdf-managed — see the script's header.
install-tools:
	scripts/install-toolchains.sh

# Commits since the last release tag must be conventional (they drive the
# changelog and the version bump — see cliff.toml and CLAUDE.md).
commits:
	release/lint-commits.sh

# Every capability conformance/parity.json declares exists in every port it
# names. The corpora catch a port that behaves differently; this catches one
# that never implemented something at all (see ADR 0014). It also checks that
# every port matches with the reference's cucumber-expressions release (#187).
parity:
	release/check-parity.sh
	release/check-cucumber-expressions.sh

# The Claude Code plugin is pinned to the release it ships with, and its setup
# skill knows every example project (agents/plugin-version.mjs).
agents:
	node agents/plugin-version.mjs check

# Every published copy of the logo (favicon, VS Code, NuGet, Claude plugin,
# the GitHub organization's picture) is built from brand/serpent-braid.svg.
# Rebuild them with `pnpm brand` in typescript/ (brand/README.md).
brand:
	node typescript/scripts/brand.mjs check

typescript:
	cd typescript && pnpm install && pnpm build && pnpm check && pnpm --filter @varar/website... build
	conformance/adapter/smoke.sh examples/typescript-vitest
	conformance/init/smoke.sh examples/typescript-vitest
	conformance/adapter/smoke.sh examples/typescript-vitest-levels
	# The same oaths again, through the HTTP driver (the default run above is the direct one).
	cd examples/typescript-vitest-levels && pnpm test:http

python:
	# Drop any .venv left pointing at an old checkout path (e.g. after a repo
	# rename); uv won't repair a relocated venv on its own. See fresh-venv.sh.
	scripts/fresh-venv.sh python examples/python-pytest examples/python-unittest
	cd python && uv sync && uv run coverage run -m pytest && uv run coverage report && uv run ruff check && uv run python scripts/lint_no_reexports.py
	# The samples are linted with the port's ruff, which they don't depend on.
	cd python && uv run ruff check ../examples/python-pytest ../examples/python-unittest
	cd examples/python-pytest && uv run pytest
	cd examples/python-unittest && uv run python -m unittest
	conformance/adapter/smoke.sh examples/python-pytest examples/python-unittest
	conformance/init/smoke.sh examples/python-pytest examples/python-unittest

# spotless:apply first, so a local run prettifies instead of failing the bound
# spotless:check (CI runs plain `mvn install`, where drift fails the build).
java:
	cd java && mvn --batch-mode spotless:apply install
	# `clean` is load-bearing, not tidiness. Maven decides a class is up to date
	# by timestamp, and an IDE/language server watching this project recompiles
	# into target/ whenever the pom changes — which release/stamp.sh does, to a
	# version `mvn install` has not published yet. The IDE then writes
	# error-stub classes ("Steps cannot be resolved to a type"), Maven sees them
	# as newer than the sources, skips recompiling, and the run dies with
	# NoClassDefFoundError deep inside test discovery.
	cd examples/java-junit-maven && mvn --batch-mode clean test
	cd examples/java-junit-gradle && ./gradlew --console=plain test
	cd examples/kotlin-junit && ./gradlew --console=plain test
	cd examples/kotlin-kotest && ./gradlew --console=plain test
	conformance/adapter/smoke.sh examples/java-junit-maven examples/java-junit-gradle examples/kotlin-junit examples/kotlin-kotest
	conformance/init/smoke.sh examples/java-junit-maven examples/java-junit-gradle examples/kotlin-junit examples/kotlin-kotest

ruby:
	cd ruby && bundle install && bundle exec rake
	# The samples are linted with the port's rubocop (and its config, via
	# examples/.rubocop.yml), which they don't depend on themselves.
	cd ruby && bundle exec rubocop ../examples/ruby-rspec ../examples/ruby-minitest
	cd examples/ruby-rspec && bundle install && bundle exec rspec
	cd examples/ruby-minitest && bundle install && bundle exec rake test
	conformance/adapter/smoke.sh examples/ruby-rspec examples/ruby-minitest
	conformance/init/smoke.sh examples/ruby-rspec examples/ruby-minitest

# Rust port: pure cargo (varar-core), then the standalone sample project (which
# depends on varar-core by path and runs the oaths via `cargo test`).
rust:
	cd rust && cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test
	cd examples/rust-cargotest && cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test
	conformance/adapter/smoke.sh examples/rust-cargotest
	conformance/init/smoke.sh examples/rust-cargotest

# .NET port: the dotnet/ solution (net10.0), formatted with dotnet format,
# built and tested (four conformance artifacts x every bundle + config corpus +
# drift + runner + the VSTest adapter smoke sample).
dotnet:
	cd dotnet && dotnet format --verify-no-changes && dotnet test
	cd examples/csharp-vstest && dotnet format --verify-no-changes && dotnet test
	conformance/adapter/smoke.sh examples/csharp-vstest
	conformance/init/smoke.sh examples/csharp-vstest

# Go port: the go/ module (gofmt + vet + config corpus + drift + runner + the
# go test adapter), then the conformance harness — a SEPARATE nested module
# (go/conformance) so its symlinked bNN fixtures never enter the published
# github.com/varar-dev/varar/go zip (Go drops symlinks; see go/conformance/go.mod)
# — then the standalone sample project (depends on the module by path, runs the
# Markdown specs via `go test`).
go:
	cd go && test -z "$$(gofmt -l .)" && go vet ./... && go test ./...
	cd go/conformance && test -z "$$(gofmt -l .)" && go vet ./... && go test ./...
	cd examples/go-gotest && test -z "$$(gofmt -l .)" && go vet ./... && go test ./...
	conformance/adapter/smoke.sh examples/go-gotest
	conformance/init/smoke.sh examples/go-gotest

# Dart port: the dart/ pub workspace — format (no diff), analyze, then each
# package's tests (the doc stage + drift + hash in core; registry/plan/trace in
# conformance, whose fixtures are formatted where they live, in
# conformance/bundles; the config corpus; the runner; the package:test adapter)
# — then the standalone sample project, which runs the Markdown oaths via
# `dart test`, and the Flutter sample, which runs the same oaths as widget tests
# via `flutter test` (the adapter's `declare: testWidgets`).
DART_PACKAGES = core varar conformance config runner test
# `--enforce-lockfile`: a Dart older than the one .tool-versions pins resolves
# older packages and would rewrite dart/pubspec.lock, leaving the tree dirty
# after a green run. Enforcing the lock fails the build instead, naming the SDK
# the lock needs (`make install-tools` installs it).
dart:
	cd dart && dart pub get --enforce-lockfile && dart format --output=none --set-exit-if-changed . && dart analyze --fatal-infos
	dart format --output=none --set-exit-if-changed conformance/bundles
	set -e; for p in $(DART_PACKAGES); do (cd dart/packages/$$p && dart test); done
	cd examples/dart-test && dart pub get && dart format --output=none --set-exit-if-changed . && dart analyze --fatal-infos && dart test
	conformance/adapter/smoke.sh examples/dart-test
	conformance/init/smoke.sh examples/dart-test
	cd examples/flutter-test && flutter pub get && dart format --output=none --set-exit-if-changed . && flutter analyze --fatal-infos && flutter test
	conformance/adapter/smoke.sh examples/flutter-test
	conformance/init/smoke.sh examples/flutter-test

# Coverage reports: typescript/coverage/index.html, python/htmlcov/index.html,
# java/<module>/target/site/jacoco/index.html (jacoco runs on every verify),
# ruby/coverage/index.html. lcov files (typescript/coverage/lcov.info,
# python/coverage.lcov, ruby/coverage/lcov.info, rust/coverage/lcov.info,
# dotnet/coverage/lcov.info, go/coverage/lcov.info, dart/coverage/lcov.info) feed
# editor gutters and CI integrations. scripts/coverage-summary.sh then distils all eight ports into the tracked
# coverage.json and refreshes the coverage table in README.md.
#
# Each figure must count every test that exercises the port's code, wherever
# the test lives. Two ports need help with that: Go's conformance harness is a
# separate module (go/conformance), so its profile is merged in; and JaCoCo
# credits a module's classes only to that module's own tests, so -Pcoverage
# adds java/coverage-aggregate, whose report-aggregate (its target/site/
# jacoco-aggregate) counts every module's tests against every module's classes.
#
# Rust needs cargo-llvm-cov (`cargo install cargo-llvm-cov`; the
# llvm-tools-preview component comes with rust/rust-toolchain.toml); .NET merges its three test projects' Cobertura into
# one lcov with ReportGenerator, restored as a local tool (dotnet/.config).
# One target per port, so CI (.github/workflows/coverage.yml) can measure the
# ports in parallel jobs with exactly the commands a developer runs here.
COVERAGE_PORTS = typescript python java ruby rust dotnet go dart
.PHONY: $(addprefix coverage-,$(COVERAGE_PORTS))

coverage: $(addprefix coverage-,$(COVERAGE_PORTS))
	scripts/coverage-summary.sh

coverage-typescript:
	cd typescript && pnpm install && pnpm test:coverage

coverage-python:
	cd python && uv sync && uv run coverage run -m pytest && uv run coverage report && uv run coverage html && uv run coverage lcov

coverage-java:
	cd java && mvn --batch-mode verify -Pcoverage

coverage-ruby:
	cd ruby && bundle install && COVERAGE=1 bundle exec rake spec

coverage-rust:
	cd rust && mkdir -p coverage && cargo llvm-cov --lcov --output-path coverage/lcov.info

coverage-dotnet:
	cd dotnet && rm -rf coverage && dotnet test --collect:"XPlat Code Coverage" --results-directory coverage/raw \
	  && dotnet tool restore \
	  && dotnet reportgenerator -reports:'coverage/raw/**/coverage.cobertura.xml' -targetdir:coverage -reporttypes:lcov "-filefilters:-*/obj/*"

# Go: the conformance harness is a nested module (go/conformance), which
# `go test ./...` in go/ never enters, yet it is what exercises most of the
# core. Both modules measure the same published packages (not the conformance
# fixtures), and the converter merges the two profiles line by line.
coverage-go:
	cd go && rm -rf coverage && mkdir -p coverage \
	  && pkgs="$$(go list ./... | paste -sd, -)" \
	  && go test -coverpkg="$$pkgs" -coverprofile=coverage/cover.out ./... \
	  && (cd conformance && go test -coverpkg="$$pkgs" -coverprofile=../coverage/conformance.out ./...) \
	  && { cat coverage/cover.out; tail -n +2 coverage/conformance.out; } \
	     | ../scripts/gocover-to-lcov.sh > coverage/lcov.info

# Dart: every package's tests measure all five published packages (the core is
# mostly exercised from the conformance package), so the per-package lcov
# files overlap and are merged line by line rather than concatenated.
coverage-dart:
	cd dart && dart pub get --enforce-lockfile && rm -rf coverage && mkdir -p coverage/raw \
	  && for p in $(DART_PACKAGES); do \
	       (cd packages/$$p && dart test --coverage-path=../../coverage/raw/$$p.lcov \
	         --coverage-package='^varar(_core|_config|_runner|_test)?$$') || exit 1; \
	     done \
	  && ../scripts/lcov-merge.sh coverage/raw/*.lcov > coverage/lcov.info

# Preview the changelog that the next release would add (stdout only — the
# tracked CHANGELOG.md is written only at release time, by `make prepare`).
changelog:
	release/changelog.sh --preview

# Releasing is two steps, both on main (see doc/RELEASING.md):
#
#   make prepare   # bump every port + write CHANGELOG.md, commit & push to main
#   make release   # publish every registry, then tag + create the GitHub release
#
# prepare infers the version from conventional commits; pass VERSION=x.y.z only
# to override (e.g. the deliberate 1.0.0). release reads the prepared version
# from the manifests — no argument. Both are idempotent; re-run on failure.
prepare:
	release/prepare.sh $(VERSION)

release:
	release/release.sh

# Local "bump everything now" escape hatch, complementing the Renovate app
# (renovate.json5), which proposes controlled, per-language PRs on your
# schedule. Use this when you want to upgrade every port in one go on your
# machine. It only touches manifests/lockfiles — run `make check` afterwards
# to prove the tree is still green, then commit. Toolchain pins in
# .tool-versions (managed by mise) are intentionally left to you / Renovate.
# Notes: pnpm --latest, mvn use-latest-releases, dotnet package update and
# dart pub upgrade --major-versions cross semver majors; uv, bundler, cargo and
# go stay within declared constraints, and Go never follows a module that moved
# to a new path. `make outdated` lists what is left behind, majors included:
# widen those by hand. The examples/ sample projects are left to Renovate.
update-deps:
	cd typescript && pnpm update -r --latest && pnpm install
	cd python && uv lock --upgrade
	cd java && mvn --batch-mode versions:use-latest-releases versions:update-properties -DgenerateBackupPoms=false
	cd ruby && bundle update
	cd rust && cargo update
	cd dotnet && dotnet package update --project Varar.sln
	cd go && go get -u ./... && go mod tidy
	cd dart && dart pub upgrade --major-versions
	release/check-cucumber-expressions.sh

# Reports every direct dependency that is behind its latest release, in every
# port, majors included — what `update-deps` cannot reach on its own. Changes
# nothing and never fails; read it after `update-deps`. A Go module that moved
# to a new path shows nowhere (the old path simply has no newer version), which
# is why release/check-cucumber-expressions.sh pins the one that matters.
outdated:
	-cd typescript && pnpm outdated -r
	-cd python && uv tree --outdated --depth 1 | grep 'latest:'
	-cd java && mvn --batch-mode versions:display-dependency-updates versions:display-property-updates \
	  '-Dmaven.version.ignore=.*-(M|RC|alpha|beta)[0-9.]*' \
	  '-DdependencyManagementExcludes=dev.varar:*' '-DdependencyExcludes=dev.varar:*'
	-cd ruby && bundle outdated --only-explicit
	-cd rust && cargo update --dry-run --verbose
	-cd dotnet && dotnet list Varar.sln package --outdated
	-cd go && go list -m -u -f '{{if and (not .Indirect) (or .Update .Deprecated)}}{{.Path}} {{.Version}}{{with .Update}} -> {{.Version}}{{end}}{{with .Deprecated}} DEPRECATED: {{.}}{{end}}{{end}}' all
	-cd dart && dart pub outdated
