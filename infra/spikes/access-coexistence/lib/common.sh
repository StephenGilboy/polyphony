# Shared by the probe kit's scripts (INFRA-0005). Sourced, not run.
# shellcheck shell=bash
spike_dir=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
export WRANGLER_SEND_METRICS=false
export PROBE_WORKER=polyphony-accessprobe-staging

# Only Stephen runs the kit, from his machine, against staging (D-20, FU-153).
if [[ ${CI:-} == true || ${GITHUB_ACTIONS:-} == true ]]; then
  echo "error: the probe kit never runs on CI; Stephen runs it locally (FU-153)" >&2
  exit 2
fi

require_env() {
  local name
  for name in "$@"; do
    if [[ -z ${!name:-} ]]; then
      echo "error: $name is not set (see FINDING.md, Runbook)" >&2
      exit 2
    fi
  done
}

# Staging only: the host must be staging.<zone> (D-46).
require_staging_host() {
  local host=${1:-}
  if [[ ! $host =~ ^staging\.[a-z0-9-]+(\.[a-z0-9-]+)+$ ]]; then
    echo "error: the probe runs only against a staging.<zone> host, got '${host:-<none>}'" >&2
    exit 2
  fi
}

# Test hook: ACCESS_PROBE_WRANGLER points at a fake wrangler.
wrangler_bin() { printf '%s' "${ACCESS_PROBE_WRANGLER:-$spike_dir/node_modules/.bin/wrangler}"; }

require_install() {
  if [[ ! -x $(wrangler_bin) ]]; then
    echo "error: run 'pnpm install --frozen-lockfile' in $spike_dir first" >&2
    exit 2
  fi
}
