#!/usr/bin/env bash
#
# Install every asdf-managed toolchain the repo pins, straight from the root
# .tool-versions — adding any missing asdf plugin first. Idempotent: already
# installed plugins/versions are skipped.
#
# The examples/ projects deliberately build against an older LTS (JDK 21, Ruby
# 3.2) and pin it in their own .tool-versions; those versions ride along on the
# root file's multi-version lines, so this one pass installs them too.
#
# Not handled here (not asdf-managed): Rust — rustup, via rust/rust-toolchain.toml
# (`rustup show` installs the pinned toolchain; `cargo install cargo-llvm-cov` is
# needed for `make coverage`).

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

if ! command -v asdf >/dev/null 2>&1; then
  echo "asdf not found — install it first: https://asdf-vm.com" >&2
  exit 1
fi

installed_plugins="$(asdf plugin list 2>/dev/null || true)"

# Read the root .tool-versions line by line. Each line is "<tool> <version>...";
# lines may list several versions (the first is the default, the rest are the
# example LTSes). Comments (#) and blank lines are skipped.
while read -r tool versions; do
  [ -z "${tool:-}" ] && continue
  case "$tool" in \#*) continue ;; esac

  if ! printf '%s\n' "$installed_plugins" | grep -qx "$tool"; then
    echo "==> adding asdf plugin: $tool"
    asdf plugin add "$tool"
  fi

  for version in $versions; do
    echo "==> installing $tool $version"
    asdf install "$tool" "$version"
  done

  # asdf gives each .NET SDK its own directory, but `dotnet test` looks for the
  # runtime a project targets only beside the SDK that runs it. The default SDK
  # can be newer than the LTS the projects target (net10.0 in
  # dotnet/Directory.Build.props), so put each extra version's runtime into the
  # default SDK's directory. CI gets the same by handing setup-dotnet the whole
  # line, which installs everything into one root.
  if [ "$tool" = dotnet ]; then
    read -ra sdks <<<"$versions"
    default_root="$(asdf where dotnet "${sdks[0]}")"
    for version in "${sdks[@]:1}"; do
      channel="${version%.*}"
      echo "==> adding the .NET $channel runtime to dotnet ${sdks[0]}"
      curl -fsSL https://dot.net/v1/dotnet-install.sh |
        bash -s -- --runtime dotnet --channel "$channel" --install-dir "$default_root" --no-path
    done
  fi
done < "$ROOT/.tool-versions"

echo "All asdf toolchains from .tool-versions are installed."
