#!/usr/bin/env bash
# The deploy workflow's full-check job (PLAT-0018, D-363): after the Owner's
# approval, production waits for a passed full check.yml run on this exact
# commit; lib/full_check.py finds one or starts one and waits, and fails
# closed on anything else. GitHub Actions only; holds no secrets.
set -euo pipefail
if [[ "${GITHUB_ACTIONS:-}" != true ]]; then
    echo "full-check: runs only in GitHub Actions" >&2
    exit 1
fi
exec python3 -I "$(dirname "${BASH_SOURCE[0]}")/lib/full_check.py"
