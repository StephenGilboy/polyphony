#!/usr/bin/env bash
# OVT-0007: read-only pre-flight for POLYPHONY_OVERTURE_CHAT, run before the
# Owner sets it and before the chat's wiring merges. Reads the variable from
# the staging, production and production-plan environments and prints every
# gap in one list, never a value. Needs gh logged in with read access to
# environment variables (Stephen's own login works; an agent token may not).
# Usage: development/scripts/deploy/chat-config-check.sh [--repo <owner/name>]
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
missing=()
command -v gh >/dev/null || missing+=("gh (https://cli.github.com)")
command -v node >/dev/null || missing+=("node (the version in .node-version)")
if ((${#missing[@]})); then
  echo "chat-config-check: missing tools:" >&2
  printf -- '- %s\n' "${missing[@]}" >&2
  exit 2
fi
exec node "$here/lib/chat-config-check.mjs" "$@"
