#!/usr/bin/env bash
#
# The adapter smoke contract: proves a test-framework adapter is actually WIRED, not just
# conformance-green. See conformance/adapter/README.md for the rationale.
#
#   conformance/adapter/smoke.sh examples/go-gotest        # one project
#   conformance/adapter/smoke.sh --all                     # every registered project
#
# Run it AFTER the port's own suite in the same make target — the checks assume the sample
# project has just been built, so the two extra suite runs here are warm.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
MANIFEST="$REPO_ROOT/conformance/adapter/projects.json"

red() { printf '\033[31m%s\033[0m\n' "$*" >&2; }
green() { printf '\033[32m%s\033[0m\n' "$*"; }

# The probe is injected into a tracked file, so it MUST be restored however we leave —
# including the failure paths, which exit rather than return.
DIRTIED_LOCK=""
restore_lock() {
  [ -n "$DIRTIED_LOCK" ] || return 0
  git -C "$REPO_ROOT" checkout --quiet -- "$DIRTIED_LOCK" 2>/dev/null || true
  DIRTIED_LOCK=""
}
# The diagnostic probe is an untracked oath, so it is deleted rather than checked out.
PROBE_OATH=""
remove_probe_oath() {
  [ -n "$PROBE_OATH" ] || return 0
  rm -f "$PROBE_OATH"
  PROBE_OATH=""
}
cleanup() {
  remove_probe_oath
  restore_lock
}
trap cleanup EXIT

fail() {
  red "FAIL  $1"
  shift
  for line in "$@"; do printf '      %s\n' "$line" >&2; done
  exit 1
}

pass() { green "  ok  $1"; }

command -v jq >/dev/null || fail "jq is required by the adapter smoke contract"

# Every sample project must be registered. A new port that adds examples/<lang>-<framework>/
# and forgets conformance/adapter/projects.json fails here — on the FIRST port's smoke run,
# not in review. This is the check that makes the contract self-extending.
assert_manifest_covers_examples() {
  local registered unregistered=""
  registered="$(jq -r '.projects[].dir' "$MANIFEST")"
  for config in "$REPO_ROOT"/examples/*/varar.config.json; do
    local dir
    dir="examples/$(basename "$(dirname "$config")")"
    grep -qxF "$dir" <<<"$registered" || unregistered="$unregistered $dir"
  done
  if [ -n "$unregistered" ]; then
    fail "conformance/adapter/projects.json does not cover every sample project" \
      "unregistered:$unregistered" \
      "Every adapter answers to the smoke contract — add an entry (see the \$comment in that file)."
  fi
}

# The oaths on disk, as POSIX paths relative to the project root.
oaths_on_disk() {
  local dir="$1" include
  # The contract locates oaths by convention rather than by implementing glob matching in bash.
  # Fail loudly if a project deviates, so the assumption stays explicit.
  include="$(jq -r '.docs.include | join(",")' "$REPO_ROOT/$dir/varar.config.json")"
  [ "$include" = "varar/**/*.md" ] || fail "$dir: the smoke contract assumes oaths live in varar/" \
    "varar.config.json docs.include is [$include]" \
    "Teach smoke.sh to glob, or move the oaths (see CLAUDE.md — 'varar means oaths')."
  # `varar/**/*.md` is recursive, and a project may nest oaths (shared sections
  # referenced from elsewhere conventionally live in varar/shared/ — ADR 0016).
  (cd "$REPO_ROOT/$dir" && find varar -name '*.md' | sed 's|^\./||' | sort)
}

run_contract() {
  local dir="$1"
  local abs="$REPO_ROOT/$dir"
  local lock="$abs/varar.lock"
  local project command adapter
  project="$(jq -r --arg d "$dir" '.projects[] | select(.dir == $d)' "$MANIFEST")"
  [ -n "$project" ] || fail "$dir is not registered in conformance/adapter/projects.json"
  command="$(jq -r '.command' <<<"$project")"
  adapter="$(jq -r '.adapter' <<<"$project")"

  printf '\n%s (%s)\n' "$dir" "$adapter"

  # Precondition: a lock that is already dirty makes every later diff meaningless.
  if ! git -C "$REPO_ROOT" diff --quiet -- "$dir/varar.lock" 2>/dev/null; then
    fail "$dir: varar.lock is already modified in the working tree" \
      "Commit or restore it before running the smoke contract."
  fi

  # 1. baseline-committed — the drift gate is armed by DATA. An adapter that reconciles
  #    perfectly still gates nothing if the project ships no baseline to reconcile against.
  if ! git -C "$REPO_ROOT" ls-files --error-unmatch "$dir/varar.lock" >/dev/null 2>&1; then
    fail "$dir: varar.lock is not committed" \
      "Run the suite once to record it, then commit it — without it the drift gate never fires."
  fi
  pass "baseline-committed"

  # 2. baseline-complete — one entry per oath. Catches an adapter whose discovery silently
  #    covers a subset (or nothing at all).
  local on_disk in_lock
  on_disk="$(oaths_on_disk "$dir")"
  in_lock="$(lock_paths "$lock")"
  if [ "$on_disk" != "$in_lock" ]; then
    fail "$dir: varar.lock does not cover every oath" \
      "on disk: $(tr '\n' ' ' <<<"$on_disk")" \
      "in lock: $(tr '\n' ' ' <<<"$in_lock")"
  fi
  pass "baseline-complete ($(wc -l <<<"$in_lock" | tr -d ' ') oaths)"

  # Every check below runs the suite, and check 6 reads what those runs wrote. Clear the
  # artifact directory first so a record left by an earlier run cannot stand in for one this
  # run failed to write.
  rm -rf "$abs/.varar"

  # 3. drift-detected — record a prose paragraph in the baseline as though it had once been an
  #    example (what a renamed or deleted step definition leaves behind) and require the suite
  #    to go red. THIS is the check issue #69 would have failed.
  DIRTIED_LOCK="$dir/varar.lock"
  inject_probe "$lock"
  local output status
  output="$(cd "$abs" && eval "$command" 2>&1)" && status=0 || status=$?
  if [ "$status" -eq 0 ]; then
    fail "$dir: the suite PASSED with a drifted baseline — the drift gate is not wired" \
      "Command: $command" \
      "The adapter must reconcile every oath against varar.lock (ADR 0002, ADR 0017)." \
      "See dotnet/Varar.TestAdapter/VararAdapter.cs for the most recent port to wire this."
  fi
  # The failure must be ATTRIBUTABLE to the probe, not just any red. Frameworks differ in what
  # they put on the console — surefire and pytest print the shared drift message, gradle prints
  # only the failing test's display name ("drift: <name>") — so require the two signals every
  # port emits one way or the other: the word "drift" and the probe's own name.
  local probe_name
  probe_name="$(jq -r '.probe.name' "$MANIFEST")"
  if ! grep -qF "drift" <<<"$output" || ! grep -qF "$probe_name" <<<"$output"; then
    fail "$dir: the suite failed, but not attributably on the drifted paragraph" \
      "Expected the output to name the drift and the paragraph: $probe_name" \
      "A failure for some other reason is not evidence the drift gate works." \
      "Got:" "$(tail -n 20 <<<"$output")"
  fi
  pass "drift-detected"

  # 4. drift-accepted — the acknowledgment path. ADR 0002 is only honest if drift can be
  #    accepted deliberately; an adapter that fails either way is unusable.
  output="$(cd "$abs" && VARAR_UPDATE=1 eval "$command" 2>&1)" && status=0 || status=$?
  if [ "$status" -ne 0 ]; then
    fail "$dir: VARAR_UPDATE=1 did not accept the drift" \
      "Command: VARAR_UPDATE=1 $command" \
      "Got:" "$(tail -n 20 <<<"$output")"
  fi
  # The adapter must have re-recorded the baseline — byte-identically to the committed one,
  # since accepting the probe just removes it again. This is what pins every port to the same
  # canonical varar.lock serializer.
  if ! git -C "$REPO_ROOT" diff --quiet -- "$dir/varar.lock"; then
    fail "$dir: VARAR_UPDATE=1 accepted the drift but did not re-record the baseline" \
      "$(git -C "$REPO_ROOT" diff -- "$dir/varar.lock" | head -n 30)"
  fi
  pass "drift-accepted (baseline re-recorded)"

  # 5. baseline-pruned — accepting drift must also drop entries for oaths the config no
  #    longer discovers. Without this the lock silently accumulates dead paths: moving the
  #    oaths into varar/ left every port's lock carrying both the old root-level keys and the
  #    new ones, and the only cure was deleting the file (#70). Removal is still not *gated*
  #    (a deleted oath is not drift, per ADR 0002) — dead state is just no longer preserved.
  DIRTIED_LOCK="$dir/varar.lock"
  inject_stale_oath "$lock"
  output="$(cd "$abs" && VARAR_UPDATE=1 eval "$command" 2>&1)" && status=0 || status=$?
  if [ "$status" -ne 0 ]; then
    fail "$dir: the suite failed with a stale lock entry present" \
      "A path the config no longer discovers must not break the run." \
      "Got:" "$(tail -n 20 <<<"$output")"
  fi
  if ! git -C "$REPO_ROOT" diff --quiet -- "$dir/varar.lock"; then
    fail "$dir: VARAR_UPDATE=1 did not prune the entry for a deleted oath" \
      "The lock still lists a path that varar.config.json no longer matches." \
      "$(git -C "$REPO_ROOT" diff -- "$dir/varar.lock" | head -n 20)"
  fi
  pass "baseline-pruned"
  restore_lock

  # 6. run-results-written — the adapter must persist .varar/<oath>.json for every oath it
  #    ran (ADR 0014). The wire corpus pins the SHAPE of that payload, but each port builds
  #    the fixture value by hand, so nothing there notices an adapter that never writes a
  #    file at all — which is exactly what the vitest sample did while the docs table
  #    claimed every port persisted them (#81).
  assert_run_results "$dir"

  # 7. diagnostic-fails — a plan diagnostic is an authoring mistake and fails the run
  #    (ADR 0016). An ambiguous step or a broken reference plans to NO example, so an
  #    adapter that ignores the diagnostic reports a green suite that checked nothing.
  #    The goldens pin that the diagnostic is in the plan; only this pins that it fails.
  assert_diagnostic_fails "$dir" "$command"

  # 8. group-skips — VARAR_GROUP filters the run (ADR 0020). The group's examples run, every
  #    other example is reported as SKIPPED rather than dropped or passed, and the run result
  #    goes to .varar/<group>/ so it does not overwrite the full run's.
  assert_group_skips "$dir" "$command"

  # 9. unknown-group-fails — a group the config does not declare must fail the run before
  #    any example runs. Falling back to running everything (or nothing) is the failure.
  assert_unknown_group_fails "$dir" "$command"

  # Between projects, not just at exit — --all must not leave A's probe behind while B runs.
  restore_lock
}

# Every oath has a record from the run that just happened: the documented top-level shape,
# and its examples in DOCUMENT order. Order is the part a test framework silently decides —
# unittest sorts by method name, minitest randomises, cargo runs in parallel — so three ports
# wrote a different sequence for the same oath until this check existed.
assert_run_results() {
  local dir="$1"
  local abs="$REPO_ROOT/$dir"
  local oath record
  while IFS= read -r oath; do
    record="$abs/.varar/$oath.json"
    [ -f "$record" ] || fail "$dir: the run wrote no .varar/$oath.json"       "Every adapter persists one run record per oath — the language server reads them."       "See doc/adr/0014-run-results-are-a-cross-port-contract.md."
    jq -e --arg o "$oath" '.version == 3 and .oathPath == $o and (.sourceHash | startswith("fnv1a:"))'       "$record" >/dev/null || fail "$dir: .varar/$oath.json is not the documented payload"       "Expected version 3, oathPath \"$oath\", and an fnv1a: sourceHash."       "Got: $(jq -c '{version, oathPath, sourceHash}' "$record")"
    jq -e '[.examples[].lines[0]] == ([.examples[].lines[0]] | sort)' "$record" >/dev/null ||
      fail "$dir: .varar/$oath.json lists its examples out of document order"         "Sort them by first line before writing — the framework's own order is not the oath's."         "Got lines: $(jq -c '[.examples[].lines[0]]' "$record")"
  done <<<"$(oaths_on_disk "$dir")"
  pass "run-results-written ($(oaths_on_disk "$dir" | wc -l | tr -d ' ') records)"
}

# Add an oath that is nothing but a reference to a file that does not exist, and require the
# suite to fail naming the diagnostic. Runs last: the probe changes the oath set, so the lock
# (which a clean drift reconciliation rewrites) is restored and the probe deleted afterwards.
assert_diagnostic_fails() {
  local dir="$1" command="$2" oath code output status
  local abs="$REPO_ROOT/$dir"
  oath="$(jq -r '.probe.diagnosticOath' "$MANIFEST")"
  code="$(jq -r '.probe.diagnosticCode' "$MANIFEST")"
  DIRTIED_LOCK="$dir/varar.lock"
  PROBE_OATH="$abs/$oath"
  printf '# Diagnostic probe\n\n[Nowhere](./nowhere-probe-target.md)\n' >"$PROBE_OATH"
  output="$(cd "$abs" && eval "$command" 2>&1)" && status=0 || status=$?
  remove_probe_oath
  restore_lock
  if [ "$status" -eq 0 ]; then
    fail "$dir: the suite PASSED with a $code plan diagnostic — plan diagnostics are not wired" \
      "Command: $command" \
      "Every error-severity plan diagnostic must fail the run (ADR 0016), as one failing test" \
      "named varar:diagnostic:<code> — see collectVararExamples in typescript/packages/vitest."
  fi
  if ! grep -qF "$code" <<<"$output"; then
    fail "$dir: the suite failed, but not attributably on the $code diagnostic" \
      "Expected the output to name the diagnostic code: $code" \
      "Got:" "$(tail -n 20 <<<"$output")"
  fi
  pass "diagnostic-fails ($code)"
}

# Run with the probe group picked: the suite stays green, and the group's result records say
# which examples ran and which were skipped. Every project declares the group as a tag group,
# and tags one example of varar/library.md with it — that oath must show a passed example
# and a skipped one, and every record must carry the group.
assert_group_skips() {
  local dir="$1" command="$2" group output status oath record
  local abs="$REPO_ROOT/$dir"
  group="$(jq -r '.probe.group' "$MANIFEST")"
  rm -rf "$abs/.varar/$group"
  output="$(cd "$abs" && VARAR_GROUP="$group" eval "$command" 2>&1)" && status=0 || status=$?
  if [ "$status" -ne 0 ]; then
    fail "$dir: the suite failed with VARAR_GROUP=$group" \
      "Examples outside the group are skipped, never failed." \
      "Got:" "$(tail -n 20 <<<"$output")"
  fi
  while IFS= read -r oath; do
    record="$abs/.varar/$group/$oath.json"
    [ -f "$record" ] || fail "$dir: the group run wrote no .varar/$group/$oath.json" \
      "A run that picked a group writes its results under .varar/<group>/ (ADR 0020)."
    jq -e --arg g "$group" '.version == 3 and .group == $g' "$record" >/dev/null ||
      fail "$dir: .varar/$group/$oath.json does not name the group" \
        "Got: $(jq -c '{version, group}' "$record")"
  done <<<"$(oaths_on_disk "$dir")"
  record="$abs/.varar/$group/varar/library.md.json"
  jq -e '([.examples[] | select(.status == "passed")] | length) >= 1
         and ([.examples[] | select(.status == "skipped")] | length) >= 1
         and ([.examples[] | select(.status == "skipped" and has("failure"))] | length) == 0' \
    "$record" >/dev/null ||
    fail "$dir: the group run did not report the library's untagged examples as skipped" \
      "Expected a passed example (tagged @$group) and skipped ones, with no failure." \
      "Got: $(jq -c '[.examples[] | {name, status}]' "$record")"
  pass "group-skips ($group)"
}

assert_unknown_group_fails() {
  local dir="$1" command="$2" group output status
  local abs="$REPO_ROOT/$dir"
  group="$(jq -r '.probe.unknownGroup' "$MANIFEST")"
  output="$(cd "$abs" && VARAR_GROUP="$group" eval "$command" 2>&1)" && status=0 || status=$?
  if [ "$status" -eq 0 ]; then
    fail "$dir: the suite PASSED with VARAR_GROUP=$group, a group nobody declared" \
      "An unknown group must fail the run before any example runs (ADR 0020)."
  fi
  if ! grep -qF "VARAR_GROUP=$group" <<<"$output"; then
    fail "$dir: the suite failed, but not attributably on the unknown group" \
      "Expected the output to name it: VARAR_GROUP=$group" \
      "Got:" "$(tail -n 20 <<<"$output")"
  fi
  pass "unknown-group-fails"
}

# The oath paths a varar.lock lists (ADR 0017): the first tab-separated field of every line
# after the header, skipping comments and blank lines. An oath with nothing to baseline is a
# bare path, which this counts too.
lock_paths() {
  tail -n +2 "$1" | grep -v -e '^#' -e '^$' | cut -f1 | sort -u
}

# Add the probe to the lock: a baseline entry for a paragraph that is prose, not an example.
# Inserted straight after the header — a reader groups lines by path, so position is free.
inject_probe() {
  local lock="$1" oath name tmp
  oath="$(jq -r '.probe.oath' "$MANIFEST")"
  name="$(jq -r '.probe.name' "$MANIFEST")"
  grep -q "^${oath}"$'\t' "$lock" || fail "$lock has no entry for the probe oath $oath"
  tmp="$(mktemp)"
  { head -n 1 "$lock"; printf '%s\t%s\n' "$oath" "$name"; tail -n +2 "$lock"; } >"$tmp"
  mv "$tmp" "$lock"
}

# Add an entry for an oath that does not exist — what a deleted or moved .md leaves behind.
# A copy of the probe oath's own lines under the stale path, so the entry is otherwise
# well-formed: what makes it stale is only that varar.config.json no longer matches the path.
inject_stale_oath() {
  local lock="$1" oath stale
  oath="$(jq -r '.probe.oath' "$MANIFEST")"
  stale="$(jq -r '.probe.stalePath' "$MANIFEST")"
  awk -F '\t' -v o="$oath" -v s="$stale" 'BEGIN { OFS = "\t" } $1 == o { $1 = s; print }' \
    "$lock" >>"$lock"
}

main() {
  assert_manifest_covers_examples
  # bash 3.2 (the macOS default) has no mapfile, and `set -u` trips on empty-array expansion.
  local dirs=()
  if [ $# -eq 0 ] || [ "${1:-}" = "--all" ]; then
    while IFS= read -r line; do dirs+=("$line"); done < <(jq -r '.projects[].dir' "$MANIFEST")
  else
    dirs=("$@")
  fi
  for dir in "${dirs[@]}"; do
    run_contract "${dir%/}"
  done
  printf '\n'
  green "adapter smoke contract: ${#dirs[@]} project(s) OK"
}

main "$@"
