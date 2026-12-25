#!/usr/bin/env bash
#
# The init smoke contract: proves that what `init` writes is a project that runs.
# See conformance/init/README.md.
#
#   conformance/init/smoke.sh examples/go-gotest      # one target
#   conformance/init/smoke.sh --all                   # every target
#
# Run it AFTER the port's own suite and the adapter smoke contract: it copies the
# sample project with whatever that run installed and built.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
MANIFEST="$REPO_ROOT/conformance/init/projects.json"
ADAPTERS="$REPO_ROOT/conformance/adapter/projects.json"

red() { printf '\033[31m%s\033[0m\n' "$*" >&2; }
green() { printf '\033[32m%s\033[0m\n' "$*"; }

WORK=""
cleanup() { [ -z "$WORK" ] || rm -rf "$WORK"; }
trap cleanup EXIT

fail() {
  red "FAIL  $1"
  shift
  for line in "$@"; do printf '      %s\n' "$line" >&2; done
  exit 1
}
pass() { green "  ok  $1"; }

command -v jq >/dev/null || fail "jq is required by the init smoke contract"
command -v node >/dev/null || fail "node is required by the init smoke contract (it runs the planner)"

# Every sample project the adapter contract knows must have an init target, or say
# why it has none. A new port that forgets init fails here.
assert_manifest_covers_adapters() {
  local missing=""
  while IFS= read -r dir; do
    local target="${dir#examples/}"
    jq -e --arg t "$target" '(.projects[] | select(.target == $t)) // (.without[$t])' "$MANIFEST" >/dev/null ||
      missing="$missing $target"
  done < <(jq -r '.projects[].dir' "$ADAPTERS")
  [ -z "$missing" ] || fail "sample projects with no init target:$missing" \
    "add them to conformance/init/projects.json (projects, or without with a reason)"
}

smoke_one() {
  local target="$1" dir="$REPO_ROOT/examples/$1"
  local command strip
  command="$(jq -r --arg d "examples/$target" '.projects[] | select(.dir == $d) | .command' "$ADAPTERS")"
  [ -n "$command" ] || fail "$target: not in conformance/adapter/projects.json"
  jq -e --arg t "$target" '.projects[] | select(.target == $t)' "$MANIFEST" >/dev/null ||
    fail "$target: not in conformance/init/projects.json"
  echo "init smoke: $target"

  # Beside the sample, at the same depth, so its relative paths into the repository
  # (path dependencies, workspace links) still resolve. Hidden, so nothing that walks
  # examples/ sees a sample project in it.
  WORK="$REPO_ROOT/examples/.init-$target"
  rm -rf "$WORK"
  cp -a "$dir" "$WORK"

  while IFS= read -r path; do
    rm -rf "${WORK:?}/$path"
  done < <(jq -r --arg t "$target" '.projects[] | select(.target == $t) | .strip[]' "$MANIFEST")
  [ ! -e "$WORK/varar.config.json" ] || fail "$target: strip left varar.config.json behind"
  if [ -d "$REPO_ROOT/conformance/init/bare/$target" ]; then
    cp -a "$REPO_ROOT/conformance/init/bare/$target/." "$WORK/"
  fi

  local out
  out="$(node "$REPO_ROOT/conformance/init/run-init.ts" "$WORK" "$target" 2>&1)" ||
    fail "$target: init did not complete" "$out"
  pass "init-completes"

  # 1. The scaffolded project runs, and the run records the first oath's example:
  #    a baseline line is written only by a clean run that executed the paragraph.
  out="$(cd "$WORK" && sh -c "$command" 2>&1)" ||
    fail "$target: the scaffolded project's suite failed ($command)" "$out"
  grep -qxF "$(jq -r '.probe.lock' "$MANIFEST")" "$WORK/varar.lock" 2>/dev/null ||
    fail "$target: the run did not record the first oath's example in varar.lock" \
      "varar.lock: $(cat "$WORK/varar.lock" 2>/dev/null || echo '(missing)')" "$out"
  pass "scaffold-runs"

  # 2. It is a real test: a baseline paragraph that matches no step must fail it.
  jq -r '.probe.drift' "$MANIFEST" >>"$WORK/varar.lock"
  if out="$(cd "$WORK" && sh -c "$command" 2>&1)"; then
    fail "$target: the scaffolded project passed against a drifted baseline" "$out"
  fi
  grep -qi "drift" <<<"$out" || fail "$target: the suite failed, but not on drift" "$out"
  pass "scaffold-gates-drift"

  rm -rf "$WORK"
  WORK=""
}

assert_manifest_covers_adapters
if [ "${1:-}" = "--all" ]; then
  while IFS= read -r target; do smoke_one "$target"; done < <(jq -r '.projects[].target' "$MANIFEST")
else
  [ $# -ge 1 ] || fail "usage: conformance/init/smoke.sh <examples/dir>... | --all"
  for arg in "$@"; do smoke_one "$(basename "$arg")"; done
fi
green "init smoke contract: OK"
