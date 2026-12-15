#!/usr/bin/env bash
# PLAT-0018 (D-363): the full-run check the production approval waits on
# (deploy/lib/full_check.py, through require-full-check.sh). The rules run
# against a fake GitHub (full_check_cases.py); the wrapper refuses to run
# outside GitHub Actions.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/../../../.." && pwd)"

echo "full-check: the rules"
python3 -I "$HERE/full_check_cases.py" "$ROOT"

echo "full-check: the wrapper"
if out="$(env -u GITHUB_ACTIONS -u GITHUB_REPOSITORY -u GITHUB_SHA "$ROOT/development/scripts/deploy/require-full-check.sh" 2>&1)"; then
    echo "  FAIL the wrapper passed outside GitHub Actions: $out"
    exit 1
fi
grep -q "only in GitHub Actions" <<<"$out" || { echo "  FAIL the wrapper failed for another reason: $out"; exit 1; }
echo "  ok   outside GitHub Actions it refuses and says why"
if out="$(env -u GITHUB_REPOSITORY -u GITHUB_SHA GITHUB_ACTIONS=true "$ROOT/development/scripts/deploy/require-full-check.sh" 2>&1)"; then
    echo "  FAIL the check passed with no repository or commit: $out"
    exit 1
fi
grep -q "GITHUB_REPOSITORY and GITHUB_SHA are needed" <<<"$out" || { echo "  FAIL it failed for another reason: $out"; exit 1; }
echo "  ok   with no repository or commit it fails closed"
