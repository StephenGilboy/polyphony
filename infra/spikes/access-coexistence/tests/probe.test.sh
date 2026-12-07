#!/usr/bin/env bash
# INFRA-0005: the probe Worker's suite, offline under node with the
# runtime's `cloudflare:workers` stubbed (tests/stub/hooks.mjs).
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
spike="$(cd "$here/.." && pwd)"
[[ -d "$spike/node_modules/@cloudflare/workers-oauth-provider" ]] || { echo "run 'pnpm install --frozen-lockfile' in $spike first (check.sh --only fetch)" >&2; exit 1; }
cd "$spike"
node --import ./tests/stub/hooks.mjs --test tests/probe.test.mjs
