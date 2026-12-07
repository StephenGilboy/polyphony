#!/usr/bin/env bash
# Prepares a deploy or drift job's runner (INFRA-0004): the pinned pnpm (from
# its lockfile, as check.yml does), the gate's checksum-pinned tools (tofu and
# its provider mirror; no browsers), and edge's locked install when there are
# Workers to deploy. GitHub Actions only.
set -euo pipefail
REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
cd "$REPO"
[[ "${GITHUB_ACTIONS:-}" == true && -n "${GITHUB_PATH:-}" ]] || { echo "setup: GitHub Actions only" >&2; exit 1; }
npm ci --prefix development/scripts/lib/bootstrap --no-audit --no-fund
bin="$REPO/development/scripts/lib/bootstrap/node_modules/.bin"
echo "$bin" >>"$GITHUB_PATH"
# shellcheck source=development/scripts/lib/tools.sh
source "$REPO/development/scripts/lib/tools.sh"
fetch_tools "$REPO"
if compgen -G "edge/workers/*/wrangler.jsonc" >/dev/null; then
    (cd edge && "$bin/pnpm" install --frozen-lockfile)
fi
