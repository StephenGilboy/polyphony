#!/usr/bin/env bash
# Applies settings.json to the repository (INFRA-0004, D-172): from Stephen's
# machine only, through `gh` logged in with admin on the repo. The bootstrap
# runs this too. Never on CI: no GitHub admin token is stored in GitHub.
# Environment: GITHUB_REPOSITORY, POLYPHONY_REPO_OWNER, POLYPHONY_AGENT_LOGIN
# (empty until the agent account exists: prevent self-review then stays off).
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
if [[ -n "${CI:-}" || -n "${GITHUB_ACTIONS:-}" ]]; then
    echo "repo settings: refusing to run on CI; settings are applied only from Stephen's machine (D-172)" >&2
    exit 1
fi
[[ -t 1 ]] || { echo "repo settings: run this in a terminal (stdout is not one)" >&2; exit 1; }
command -v gh >/dev/null || { echo "repo settings: needs gh, logged in with admin on the repo" >&2; exit 1; }
exec node "$HERE/diff.mjs" apply
