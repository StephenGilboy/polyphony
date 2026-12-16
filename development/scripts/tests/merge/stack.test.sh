#!/usr/bin/env bash
# PLAT-0015: the stacked-PR content check's pure rules (lib/stack_check.py,
# D-361). The wiring into review-and-merge.sh is tested in merge.test.sh.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/../../../.." && pwd)"
echo "stack_check.py rules"
python3 -I "$HERE/stack_cases.py" "$ROOT"
