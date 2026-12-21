#!/usr/bin/env bash
# FUG-0011 PR 3: read-only pre-flight for POLYPHONY_FUGUE_CONFIG, run after
# the Owner sets it and before Fugue's deploy wiring merges. Reads the
# variable and every source the deploy composes into Fugue's config from the
# staging, production and production-plan environments, judges each with
# Fugue's own config loader, and prints every gap in one list, never a value.
# Needs gh logged in with read access to environment variables (Stephen's own
# login works; an agent token may not), and Fugue's WASM built
# (development/scripts/check.sh --only fetch --only tools --only edge-wasm).
# Usage: development/scripts/deploy/fugue-config-check.sh [--repo <owner/name>]
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo="$(cd "$here/../../.." && pwd)"
missing=()
command -v gh >/dev/null || missing+=("gh (https://cli.github.com)")
command -v node >/dev/null || missing+=("node (the version in .node-version)")
[[ -f "$repo/edge/packages/fugue/wasm/fugue_wasm_bg.wasm" ]] || missing+=("Fugue's WASM (run development/scripts/check.sh --only fetch --only tools --only edge-wasm)")
[[ -d "$repo/edge/node_modules" ]] || missing+=("edge's packages (run pnpm install in edge/)")
if ((${#missing[@]})); then
  echo "fugue-config-check: missing:" >&2
  printf -- '- %s\n' "${missing[@]}" >&2
  exit 2
fi
exec node "$here/lib/fugue-config-check.mjs" "$@"
