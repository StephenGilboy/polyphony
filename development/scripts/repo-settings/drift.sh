#!/usr/bin/env bash
# The weekly settings drift check (INFRA-0004; D-47, D-172): reads the repo's
# settings with the read-only GH_SETTINGS_READ_TOKEN and fails on any
# difference from settings.json, naming each. It can't see the agent token's
# permissions or which identity agent sessions use; the bootstrap checks those.
# Environment: GH_SETTINGS_READ_TOKEN, GITHUB_REPOSITORY, POLYPHONY_REPO_OWNER,
# POLYPHONY_AGENT_LOGIN.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
[[ -n "${GH_SETTINGS_READ_TOKEN:-}" ]] || { echo "repo settings: GH_SETTINGS_READ_TOKEN is not set" >&2; exit 1; }
[[ "${GITHUB_ACTIONS:-}" == true ]] && printf '::add-mask::%s\n' "$GH_SETTINGS_READ_TOKEN"
exec node "$HERE/diff.mjs" drift
