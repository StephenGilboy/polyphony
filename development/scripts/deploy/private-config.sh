#!/usr/bin/env bash
# PLAT-0025 (D-428): the Owner's command for the private settings: the
# limits, caps and other operating numbers a deploy fills in. They live in one
# file on the Owner's machine and are stored from it as environment secrets.
# Prints every gap in one list, and never a value.
#   private-config.sh --first <file>             make the file from today's variables (once)
#   private-config.sh <file>                     store every setting from the file
#   private-config.sh --check <file>             judge the file and list what is stored; change nothing
#   private-config.sh --remove-variables <file>  delete the old variables, once a release reads the secrets
# --file-wins: go on although a variable was changed by hand. --repo <owner/name>
# Needs gh logged in with your own account, node, edge's packages and Fugue's
# WASM (development/scripts/check.sh --only fetch --only tools --only edge-wasm).
# Steps: development/runbooks/deploy.md, "The private settings".
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo="$(cd "$here/../../.." && pwd)"
missing=()
command -v gh >/dev/null || missing+=("gh (https://cli.github.com)")
command -v node >/dev/null || missing+=("node (the version in .node-version)")
[[ -d "$repo/edge/node_modules" ]] || missing+=("edge's packages (run pnpm install in edge/)")
if ((${#missing[@]})); then
  echo "private-config: missing:" >&2
  printf -- '- %s\n' "${missing[@]}" >&2
  exit 2
fi
exec node "$here/lib/private-config.mjs" "$@"
