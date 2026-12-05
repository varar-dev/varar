#!/usr/bin/env bash
# Sync examples/ to the varar-dev/varar-examples repo, pinned to the release.
#
# The monorepo's examples/ directory IS the varar-examples repo layout: this
# target wipes the destination (everything but .git), copies examples/ over
# with symlinks dereferenced (the subset projects' .md oaths are symlinks to
# the typescript-vitest originals here, plain files there), rewrites the
# local/SNAPSHOT references to the released coordinates, pushes, and tags the
# varar-examples repo with the same v<version> tag as the release.
#
# Override the checkout location with VARAR_EXAMPLES_DIR (default: a sibling
# clone at ../varar-examples; cloned via gh if missing).
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/../lib.sh"
VERSION="$1"
TAG="v$VERSION"
cd "$REPO_ROOT"

DEST="${VARAR_EXAMPLES_DIR:-$REPO_ROOT/../varar-examples}"

if [[ "${DRY_RUN:-0}" == "1" ]]; then
  log "varar-examples: dry-run — would sync examples/ -> $DEST pinned to $TAG, push, and tag $TAG"
  exit 0
fi

if [[ ! -d "$DEST/.git" ]]; then
  log "varar-examples: cloning varar-dev/varar-examples to $DEST"
  gh repo clone varar-dev/varar-examples "$DEST" -- --quiet || die "varar-examples: clone failed"
fi
# Reset rather than refuse: everything below this line wipes the destination and
# regenerates it from examples/, so a dirty tree has nothing worth preserving —
# and refusing made the release non-idempotent, which defeats the whole "fix the
# cause and re-run make release" contract. A target that dies mid-sync (as the
# go pin did before the module was publishable) leaves 160+ modified files here;
# the next run would then fail on the leftovers rather than on the real cause.
if [[ -n "$(git -C "$DEST" status --porcelain)" ]]; then
  warn "varar-examples: discarding a dirty tree at $DEST (it is regenerated from examples/ below)"
  git -C "$DEST" reset --hard --quiet
  git -C "$DEST" clean -fdq
fi
default_branch="$(git -C "$DEST" symbolic-ref --short HEAD)"
git -C "$DEST" pull --ff-only --quiet || true # empty repo has no upstream yet

# Everything in varar-examples comes from examples/ — remove all tracked and
# untracked content (except .git) so deletions here propagate there.
find "$DEST" -mindepth 1 -maxdepth 1 ! -name .git -exec rm -rf {} +

# --copy-links dereferences the .md symlinks; local build/venv/cache dirs and
# the path-source lockfile stay behind (users resolve fresh from the pins).
# Keep this list in step with the examples/**/.gitignore files — anything a
# project ignores must not be synced. pnpm-workspace.yaml is monorepo-only
# plumbing (lets `pnpm test` run inside typescript-vitest, see the comment
# there); in varar-examples the deps are real versions and pnpm's defaults work.
# go.sum is excluded for a different reason than the other lockfiles: here it is
# generated under `replace ... => ../../go`, and a path-replaced module
# contributes no hash, so the file carries no varar entry at all. Copying it
# would leave the synced sample failing with "missing go.sum entry". The go pin
# block below regenerates it with `go mod tidy` against the published module and
# commits it — unlike uv/bundler/cargo, Go wants go.sum checked in.
#
# The three *_exclude arrays below are expanded with the ${a[@]+"${a[@]}"} guard
# because macOS ships bash 3.2, where `set -u` treats a plain "${a[@]}" on an
# EMPTY array as an unbound variable. An array is empty exactly when its port is
# un-parked, so the naive form fails the release on the first go-live rather
# than while parked — see the same idiom in release.sh's RESULTS loop.
#
# A parked port omits BOTH its sample directory and its workflow. Excluding only
# the directory shipped a workflow whose `working-directory` did not exist, so
# every run failed with "An error occurred trying to start process '/usr/bin/bash'
# with working directory '…/csharp-vstest'. No such file or directory" — a
# permanently red check in a public repo, for a port that has not shipped yet.
#
# While crates.io publishing is parked, omit the rust-* sample: varar-core isn't
# on crates.io, so a synced rust sample couldn't resolve it (its path source is
# monorepo-only). CRATES_IO_ENABLED (lib.sh) flips this and the pin block below
# together — see 65-crates-io.sh's go-live checklist.
rust_exclude=()
if [[ "$CRATES_IO_ENABLED" != "1" ]]; then
  rust_exclude+=(--exclude 'rust-*/' --exclude 'rust-*.yml')
fi
# The C# sample ships whenever the .NET packages are on nuget.org, however they
# got there — DOTNET_ENABLED (lib.sh), not the autopublish flag. Uploads are
# manual today, so unlike every other port the packages may not be up at the
# moment this runs; the sample is pinned and pushed anyway and its check goes
# green once they are (re-run the workflow). That is why there is no build
# verification below, where go and rust each have one.
csharp_exclude=()
if [[ "$DOTNET_ENABLED" != "1" ]]; then
  csharp_exclude+=(--exclude 'csharp-*/' --exclude 'csharp-*.yml')
fi
# Same story for the Go sample while module publishing is parked: its go.mod
# `replace`s the module to go/ in-repo, which a synced copy couldn't resolve
# until the module is tagged. GO_MODULES_ENABLED (lib.sh) flips this and the pin
# block below together — see 71-go-modules.sh's go-live checklist.
go_exclude=()
if [[ "$GO_MODULES_ENABLED" != "1" ]]; then
  go_exclude+=(--exclude 'go-*/' --exclude 'go-*.yml')
fi
# And for the Dart and Flutter samples while pub.dev publishing is parked: without its
# pubspec_overrides.yaml (monorepo-only, never synced) `varar_test` has to come
# from pub.dev, where it is not yet. PUB_DEV_ENABLED (lib.sh) flips this and the
# pin block below together — see 70-pub-dev.sh's go-live checklist.
dart_exclude=()
if [[ "$PUB_DEV_ENABLED" != "1" ]]; then
  dart_exclude+=(--exclude 'dart-*/' --exclude 'dart-*.yml' --exclude 'flutter-*/' --exclude 'flutter-*.yml')
fi
rsync -a --copy-links \
  --exclude 'node_modules/' \
  --exclude 'pnpm-workspace.yaml' \
  --exclude '.venv/' \
  --exclude '.gradle/' \
  --exclude 'build/' \
  --exclude 'target/' \
  --exclude '.var/' \
  --exclude '__pycache__/' \
  --exclude '.pytest_cache/' \
  --exclude 'uv.lock' \
  --exclude 'Gemfile.lock' \
  --exclude 'Cargo.lock' \
  --exclude 'go.sum' \
  --exclude '.dart_tool/' \
  --exclude 'pubspec.lock' \
  --exclude 'pubspec_overrides.yaml' \
  ${rust_exclude[@]+"${rust_exclude[@]}"} \
  ${csharp_exclude[@]+"${csharp_exclude[@]}"} \
  ${go_exclude[@]+"${go_exclude[@]}"} \
  ${dart_exclude[@]+"${dart_exclude[@]}"} \
  examples/ "$DEST"/

# Pin the JVM samples to the released Maven Central artifacts (idempotent even
# when stamp.sh already set the version), drop the mavenLocal() repository, and
# swap the trunk-facing comments for release-facing ones.
perl -pi -e "s/^val vararVersion = \".*\"/val vararVersion = \"$VERSION\"/" "$DEST"/*/build.gradle.kts
perl -pi -e "s|<varar\.version>[^<]*</varar\.version>|<varar.version>$VERSION</varar.version>|" \
  "$DEST"/java-junit-maven/pom.xml
perl -ni -e 'print unless /^\s*mavenLocal\(\)\s*$/' "$DEST"/*/build.gradle.kts
perl -0pi -e 's|// On trunk this is the SNAPSHOT that `mvn install` \(run from java/\) puts into\n// mavenLocal, so the sample always tests the code in this repo\. In your own\n// project: pin the latest release and drop the mavenLocal\(\) repository\.|// The released Varar version from Maven Central.|' \
  "$DEST"/*/build.gradle.kts
perl -0pi -e 's|<!-- On trunk this is the SNAPSHOT that `mvn install` \(run from java/\)\n         puts into the local repository, so the sample always tests the code\n         in this repo\. In your own project: pin the latest release\. -->|<!-- The released Varar version from Maven Central. -->|' \
  "$DEST"/java-junit-maven/pom.xml

# Pin the TypeScript samples to the released npm packages.
ts_samples=(typescript-vitest typescript-vitest-levels)
for sample in "${ts_samples[@]}"; do
  perl -pi -e "s/\"workspace:\\*\"/\"^$VERSION\"/g" "$DEST/$sample/package.json"
done

# Each sample needs its own pnpm-workspace.yaml, written here rather than synced:
# the monorepo's copy is excluded above because it carries plumbing that would
# actively harm a cloner (verifyDepsBeforeRun: false), while a published sample
# still needs the build-script allowlist. pnpm 10+ blocks dependency install
# scripts until they are allowlisted and FAILS the install — `pnpm install`
# exits 1 with ERR_PNPM_IGNORED_BUILDS, in CI as much as interactively. The two
# tree-sitter grammars come in transitively through @varar/vitest and compile a
# native parser in a postinstall script.
#
# The setting only works here: pnpm 11 reads it from pnpm-workspace.yaml alone —
# neither `pnpm.onlyBuiltDependencies` nor `pnpm.allowBuilds` in package.json is
# honoured any more (both verified against pnpm 11.15.0).
for sample in "${ts_samples[@]}"; do
cat > "$DEST/$sample/pnpm-workspace.yaml" <<'PNPM_WORKSPACE'
# pnpm blocks dependency install scripts by default as a supply-chain measure
# and fails the install until each one is decided either way.
#
# Both of these are a deliberate NO. They arrive transitively through
# @varar/vitest, and their install script (`node-gyp-build`) produces the NATIVE
# node binding — which Varar never loads. Step definitions are scanned through
# web-tree-sitter, reading the `.wasm` files these packages already ship
# prebuilt. Denying them skips a native compile nothing uses, so installing this
# sample needs no C toolchain.
allowBuilds:
  tree-sitter-javascript: false
  tree-sitter-typescript: false
PNPM_WORKSPACE
done

# ...and the synced .gitignore must stop ignoring it. In the monorepo that file
# is a local-only artifact (this project is a workspace member of typescript/),
# so it is listed there; here it is real content carrying the allowBuilds
# decision above. Left ignored, `git add -A` silently skipped it and the
# published sample failed `pnpm install` with ERR_PNPM_IGNORED_BUILDS — the file
# existed on disk during the sync and simply never reached the repo. pnpm-lock
# stays ignored: the workflow resolves fresh from the pins.
for sample in "${ts_samples[@]}"; do
  perl -ni -e 'print unless /^pnpm-workspace\.yaml$/' "$DEST/$sample/.gitignore"
done

# Pin the Python samples to the released PyPI version: delete the
# [tool.uv.sources] path-source table (with its comment block) and pin the
# adapter dependency. Never rewrite to git sources: the samples exist to show
# what a consumer installs, and a git+tag pin would exercise a path no user of
# `pip install varar` ever takes. (This used to say git sources were impossible
# because the monorepo was private — it is public now, so the reason is intent,
# not access.)
perl -0pi -e 's|(#[^\n]*\n)+\[tool\.uv\.sources\]\n([\w.-]+ = \{ path = [^\n]+\n)+\n||' \
  "$DEST"/python-*/pyproject.toml
perl -pi -e "s/\"(pytest-varar|varar[\\w-]*)\"/\"\$1==$VERSION\"/" \
  "$DEST"/python-*/pyproject.toml

# Pin the Ruby samples to the released RubyGems version: swap each path source
# for an exact version constraint. Gemfile.lock is excluded from the sync
# (above), so `bundle install` regenerates it against the pins.
#
# Accepts either quote style and emits single, so the substitution cannot be
# silently defeated by a restyle: matching only double quotes meant a rubocop
# autocorrect on the sample Gemfiles would leave this a no-op and publish the
# samples still pointing at local monorepo paths.
perl -pi -e "s|, path: ['\"]\\.\\./\\.\\./ruby/packages/[\\w-]+['\"]|, '$VERSION'|" \
  "$DEST"/ruby-*/Gemfile

# Pin the Rust sample to the released crates.io version: swap EVERY varar* path
# dependency for a version constraint, then prove the result builds. Only runs
# once crates.io publishing is live (CRATES_IO_ENABLED=1); while parked the
# rust-* samples aren't synced at all (see the rsync exclude above), so this
# would have nothing to rewrite.
#
# The substitution is deliberately general. It used to name varar-core alone,
# which would have shipped a broken sample: rust-cargotest also path-depends on
# varar, varar-cargotest, varar-config and varar-runner, and those paths do not
# exist in varar-examples. Cargo.lock is excluded from the sync, so it is
# regenerated here against the published crates.
if [[ "$CRATES_IO_ENABLED" == "1" ]]; then
  require_tool cargo
  perl -pi -e "s|^(varar[a-z-]*) = \{ path = \"\\.\\./\\.\\./rust/[a-z]+\" \}|\$1 = \"$VERSION\"|" \
    "$DEST"/rust-*/Cargo.toml

  # 65-crates-io.sh runs first (glob order) and has already published, but the
  # crates.io index takes a moment to serve a brand-new version — hence retries.
  for sample in "$DEST"/rust-*/; do
    built=0
    for attempt in 1 2 3 4 5; do
      if (cd "$sample" && cargo test) ; then
        built=1
        break
      fi
      warn "varar-examples: cargo test failed in $(basename "$sample") (attempt $attempt/5) — the crates.io index may not have $VERSION yet; retrying in 15s"
      sleep 15
    done
    [[ "$built" == "1" ]] ||
      die "varar-examples: $(basename "$sample") fails against the released crates $VERSION"
    log "varar-examples: $(basename "$sample") green against crates.io $VERSION"
  done
fi

# Pin the C# sample to the released NuGet packages: swap each dotnet/ project
# reference for a PackageReference at the release version. The project path
# encodes the package id (…/Varar/Varar.csproj → Varar). Deliberately NOT
# followed by a `dotnet test` the way the go and rust samples are: those ports
# publish earlier in this same run, whereas the .NET packages are uploaded by
# hand afterwards, so a build here would fail on timing rather than on anything
# being wrong.
if [[ "$DOTNET_ENABLED" == "1" ]]; then
  perl -pi -e "s|<ProjectReference Include=\"\\.\\./\\.\\./dotnet/[\\w.]+/([\\w.]+)\\.csproj\" />|<PackageReference Include=\"\$1\" Version=\"$VERSION\" />|" \
    "$DEST"/csharp-*/*.csproj
  # Drop the trunk-facing comment that shows what a real project would write:
  # the synced sample IS that project now, so leaving it would explain the file
  # to itself — and with a placeholder x.y.z next to the real pins (same idea as
  # the JVM and Go comment swaps above).
  perl -0pi -e 's|  <!--\n    In this monorepo the Varar packages resolve from source \(project references\),\n    so the sample gates trunk against the local build\. A real project depends on\n    the published NuGet packages instead:\n\n      <PackageReference Include="Varar" Version="x\.y\.z" />\n      <PackageReference Include="Varar\.TestAdapter" Version="x\.y\.z" />\n  -->\n||' \
    "$DEST"/csharp-*/*.csproj
fi

# Pin the Go sample to the released module: drop the `replace ... => ../../go`
# directive (path source is monorepo-only) and pin the require to the tagged
# version, then regenerate go.sum against the published module and prove the
# sample actually builds. Only runs once module publishing is live
# (GO_MODULES_ENABLED=1); while parked the go-* samples aren't synced at all
# (see the rsync exclude above), so this finds nothing.
#
# 71-go-modules.sh runs first (glob order) and has already pushed the `go/vX.Y.Z`
# tag, so the module is fetchable here — but proxy.golang.org only indexes a
# version on first request, which can 404 for a few seconds right after the push.
# Hence the retry around `go mod tidy`.
if [[ "$GO_MODULES_ENABLED" == "1" ]]; then
  require_tool go
  # Drop the replace directive together with the trunk-facing comment above it,
  # so the published sample carries no dangling note about a path source that is
  # no longer there (same idea as the JVM comment swaps above).
  perl -0pi -e 's{// This sample depends on the in-repo Go module by path\. The release sync\n// \(release/targets/72-varar-examples\.sh\) rewrites this to a published version\.\nreplace github\.com/varar-dev/varar/go => \.\./\.\./go\n}{}' \
    "$DEST"/go-*/go.mod
  perl -ni -e 'print unless m{^replace github\.com/varar-dev/varar/go => }' \
    "$DEST"/go-*/go.mod
  perl -pi -e "s|(github\.com/varar-dev/varar/go) v[0-9][\\w.+-]*|\$1 v$VERSION|" \
    "$DEST"/go-*/go.mod

  for sample in "$DEST"/go-*/; do
    tidied=0
    for attempt in 1 2 3 4 5; do
      if (cd "$sample" && go mod tidy); then
        tidied=1
        break
      fi
      warn "varar-examples: go mod tidy failed in $(basename "$sample") (attempt $attempt/5) — module proxy may not have indexed go/v$VERSION yet; retrying in 15s"
      sleep 15
    done
    [[ "$tidied" == "1" ]] ||
      die "varar-examples: go mod tidy never resolved github.com/varar-dev/varar/go v$VERSION in $(basename "$sample")"

    # The sample is about to be published — prove it runs against the released
    # module rather than discovering it is broken from a bug report.
    (cd "$sample" && go test ./...) ||
      die "varar-examples: $(basename "$sample") fails against the released module go/v$VERSION"
    log "varar-examples: $(basename "$sample") green against go/v$VERSION"
  done
fi

# Pin the Dart sample to the released pub.dev packages. Its
# pubspec_overrides.yaml — what points it at dart/ in this repo — is excluded
# from the sync above, so the caret constraints below are what resolves. Gated
# by PUB_DEV_ENABLED; while parked the dart-* samples aren't synced at all.
#
# 70-pub-dev.sh runs first (glob order) and has already uploaded the packages,
# but pub.dev can take a moment to serve a new version — hence the retry.
if [[ "$PUB_DEV_ENABLED" == "1" ]]; then
  require_tool dart
  perl -pi -e "s/^(  varar(?:_[a-z]+)?): .*/\$1: ^$VERSION/" "$DEST"/dart-*/pubspec.yaml
  for sample in "$DEST"/dart-*/; do
    resolved=0
    for attempt in 1 2 3 4 5; do
      if (cd "$sample" && dart pub get); then
        resolved=1
        break
      fi
      warn "varar-examples: dart pub get failed in $(basename "$sample") (attempt $attempt/5) — pub.dev may not serve $VERSION yet; retrying in 15s"
      sleep 15
    done
    [[ "$resolved" == "1" ]] ||
      die "varar-examples: dart pub get never resolved varar_test $VERSION in $(basename "$sample")"
    (cd "$sample" && dart test) ||
      die "varar-examples: $(basename "$sample") fails against the released packages $VERSION"
    rm -rf "$sample/.dart_tool" "$sample/pubspec.lock"
    log "varar-examples: $(basename "$sample") green against pub.dev $VERSION"
  done
  # The Flutter sample resolves the same packages, through the Flutter tool.
  require_tool flutter
  perl -pi -e "s/^(  varar(?:_[a-z]+)?): .*/\$1: ^$VERSION/" "$DEST"/flutter-*/pubspec.yaml
  for sample in "$DEST"/flutter-*/; do
    (cd "$sample" && flutter pub get && flutter test) ||
      die "varar-examples: $(basename "$sample") fails against the released packages $VERSION"
    rm -rf "$sample/.dart_tool" "$sample/pubspec.lock"
    log "varar-examples: $(basename "$sample") green against pub.dev $VERSION"
  done
fi

git -C "$DEST" add -A
if git -C "$DEST" diff --cached --quiet; then
  log "varar-examples: already in sync with $TAG"
else
  git -C "$DEST" commit --quiet -m "Sync examples from varar-dev/varar $TAG"
  git -C "$DEST" push --quiet origin "$default_branch"
  log "varar-examples: pushed sync for $TAG"
fi

# Tag the synced state with the release version (outside the commit branch so
# a rerun after a failed tag push still tags).
if ! git -C "$DEST" rev-parse --quiet --verify "refs/tags/$TAG" >/dev/null; then
  git -C "$DEST" tag "$TAG"
fi
git -C "$DEST" push --quiet origin "refs/tags/$TAG"
log "varar-examples: tagged $TAG"
