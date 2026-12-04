#!/usr/bin/env bash
# Publish every non-private workspace package to npm through npm's staged
# publishing: stage each version with the token, then approve each with 2FA.
# Idempotent per package — a published version is skipped, a staged one is
# approved rather than staged again.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/../lib.sh"
VERSION="$1"

# Why staged: the @varar packages only accept a token's upload into a staging
# area ("This token can only publish to a staging area … E_STAGE_REQUIRED"), and
# the account deliberately has no bypass-2FA token. Staging needs no 2FA;
# approving does, which keeps a human on every release.
#
# The token reaches npm as the per-registry env var. (A temp userconfig no
# longer works: pnpm 12 ignores NPM_CONFIG_USERCONFIG, so its publish sent no
# token.) Bash can't `export` a name containing `/`, hence `env` per command.
npm_auth_env="npm_config_//registry.npmjs.org/:_authToken=${NPM_TOKEN}"
npm_auth() { env "$npm_auth_env" npm "$@"; }

cd "$REPO_ROOT/typescript"

pnpm install --frozen-lockfile
pnpm build

pack_dir="$(mktemp -d)"
trap 'rm -rf "$pack_dir"' EXIT

# The stage id of $1@$VERSION if it is already staged, else empty.
staged_id() {
  npm_auth stage list "$1" --json 2>/dev/null |
    jq -r --arg v "$VERSION" '[.[]? | select(.version == $v)][0].id // empty'
}

stage_status() {
  npm_auth stage list "$1" --json 2>/dev/null |
    jq -r --arg id "$2" '[.[]? | select(.id == $id)][0].status // "unknown"'
}

# ── Stage ────────────────────────────────────────────────────────────────────
# `pnpm pack` rewrites workspace: dependencies to real versions; `npm stage
# publish` would pack the raw package.json, so it is given the tarball instead.
names=() ids=()
skipped=0
for pkgjson in packages/*/package.json; do
  name="$(jq -r .name "$pkgjson")"
  [[ "$(jq -r '.private // false' "$pkgjson")" == "true" ]] && continue
  if npm view "$name@$VERSION" version >/dev/null 2>&1; then
    log "npm: $name@$VERSION already published"
    skipped=$((skipped + 1))
    continue
  fi
  if [[ "${DRY_RUN:-0}" == "1" ]]; then
    log "npm: would stage and approve $name@$VERSION"
    continue
  fi
  id="$(staged_id "$name")"
  if [[ -n "$id" ]]; then
    log "npm: $name@$VERSION already staged ($id)"
  else
    tgz="$(cd "$(dirname "$pkgjson")" && pnpm pack --pack-destination "$pack_dir" | grep '\.tgz$' | tail -1)"
    id="$(npm_auth stage publish "$tgz" --access public --json | jq -r '.[].stageId')"
    [[ -n "$id" && "$id" != "null" ]] || die "npm: staging $name@$VERSION returned no stage id"
    log "npm: staged $name@$VERSION ($id)"
  fi
  names+=("$name") ids+=("$id")
done

# ── Approve ──────────────────────────────────────────────────────────────────
# Approval is the 2FA step. On an interactive terminal npm answers it with its
# browser flow (https://www.npmjs.com/auth/cli/…, 1Password/passkey — no typed
# OTP), but only when BOTH stdin and stdout are TTYs, and `op run` pipes our
# stdio to mask secrets, so the approve command is rebound to /dev/tty. Expect
# one browser round-trip per package.
if ((${#ids[@]} > 0)); then
  { : </dev/tty; } 2>/dev/null ||
    die "npm: approving staged versions needs a terminal for 2FA — run the release interactively, or approve them at https://www.npmjs.com"
fi
for i in "${!ids[@]}"; do
  name="${names[$i]}" id="${ids[$i]}"
  # A fresh stage is "validating" for a moment before it can be approved.
  for _ in $(seq 1 60); do
    [[ "$(stage_status "$name" "$id")" == "validating" ]] || break
    sleep 2
  done
  npm_auth stage approve "$id" </dev/tty >/dev/tty 2>/dev/tty
  log "npm: published $name@$VERSION"
done
log "npm: done (${#ids[@]} published, $skipped already present)"
