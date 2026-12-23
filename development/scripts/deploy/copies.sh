#!/usr/bin/env bash
# The drift workflow's daily check that every component has a fresh, whole
# backup in both environments (OPS-0005): development/scripts/backup/copies.mjs
# with the read-only token and the public verifying keys. GitHub Actions only.
set -euo pipefail
if [[ "${GITHUB_ACTIONS:-}" != true ]]; then
    echo "copies: runs only in GitHub Actions" >&2
    exit 1
fi
cd "$(dirname "${BASH_SOURCE[0]}")/../../.."
exec node development/scripts/backup/copies.mjs
