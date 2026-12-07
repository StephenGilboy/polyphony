#!/usr/bin/env bash
# The environments check's stable entry (INFRA-0003). INFRA-0002's gate step
# runs this file: exit 0 when every Worker follows the conventions, 1 on any
# finding or error. Usage: check.sh [root]
set -euo pipefail
node "$(dirname "${BASH_SOURCE[0]}")/check-workers.mjs" "$@" || exit 1
