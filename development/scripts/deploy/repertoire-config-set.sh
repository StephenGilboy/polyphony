#!/usr/bin/env bash
# REP-0007 PR 1: the Owner's one step for Repertoire's Library config. Judges
# the config in <file> (on your machine; never paste it into GitHub) exactly
# as the deploy will, and only when nothing is wrong sets the environment's
# POLYPHONY_REPERTOIRE_CONFIG secret from it. Prints every gap in one list,
# never a value. --check judges and sets nothing. Refuses a file inside any
# git checkout (a clone or a worktree): it holds private terms, so keep it elsewhere.
# Needs gh logged in with your own account, node, edge's packages and
# Repertoire's WASM (development/scripts/check.sh --only fetch --only tools --only edge-wasm).
# Usage: development/scripts/deploy/repertoire-config-set.sh <staging|production> <file> [--check] [--repo <owner/name>]
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo="$(cd "$here/../../.." && pwd)"
missing=()
command -v gh >/dev/null || missing+=("gh (https://cli.github.com)")
command -v node >/dev/null || missing+=("node (the version in .node-version)")
[[ -d "$repo/edge/node_modules" ]] || missing+=("edge's packages (run pnpm install in edge/)")
if ((${#missing[@]})); then
  echo "repertoire-config-set: missing:" >&2
  printf -- '- %s\n' "${missing[@]}" >&2
  exit 2
fi
exec node "$here/lib/repertoire-config-set.mjs" "$@"
