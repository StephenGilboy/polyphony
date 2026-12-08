#!/usr/bin/env bash
# The live-check hook (INFRA-0004): what the deploy runs after a deploy.
# Today a minimal probe (probe.mjs); OPS-0003 fills it with the live check
# suite, keeping this entry point.
# Usage: run.sh <staging|production>
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
case "${1:-}" in staging | production) ;; *) echo "usage: run.sh <staging|production>" >&2; exit 2 ;; esac
exec node "$HERE/probe.mjs" "$1"
