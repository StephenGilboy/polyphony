# Shared by the spike scripts. Sourced, not run.
# shellcheck shell=bash
spike_dir=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
export WRANGLER_SEND_METRICS=false

# Default zone: the last two labels of the host (route-spike.example.com -> example.com).
default_zone() { awk -F. '{ print $(NF-1) "." $NF }' <<<"$1"; }

require_env() {
  local name
  for name in "$@"; do
    if [[ -z ${!name:-} ]]; then
      echo "error: $name is not set (see FINDING.md, Runbook)" >&2
      exit 2
    fi
  done
}

require_install() {
  if [[ ! -x $spike_dir/node_modules/.bin/wrangler ]]; then
    echo "error: run 'pnpm install --frozen-lockfile' in $spike_dir first" >&2
    exit 2
  fi
}
