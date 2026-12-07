# Shared by the spike scripts. Sourced, not run.
# shellcheck shell=bash
spike_dir=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
export WRANGLER_SEND_METRICS=false

# Test hooks: SPIKE_WRANGLER points at a fake wrangler, SPIKE_CHECK at a
# fake check.sh, and SPIKE_TIME_SCALE scales every wait (0 in tests). Neither may change what runs on a CI
# runner that holds a real token, so both are refused there.
if [[ ${CI:-} == true || ${GITHUB_ACTIONS:-} == true ]]; then
  for hook in SPIKE_WRANGLER SPIKE_CHECK SPIKE_TIME_SCALE; do
    if [[ -n ${!hook:-} ]]; then
      echo "error: $hook is a test hook and is refused on CI" >&2
      exit 2
    fi
  done
fi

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

check_bin() { printf '%s' "${SPIKE_CHECK:-$spike_dir/check.sh}"; }

wrangler_bin() { printf '%s' "${SPIKE_WRANGLER:-$spike_dir/node_modules/.bin/wrangler}"; }

require_install() {
  if [[ ! -x $(wrangler_bin) ]]; then
    echo "error: run 'pnpm install --frozen-lockfile' in $spike_dir first" >&2
    exit 2
  fi
}

# Sleeps N seconds, scaled by SPIKE_TIME_SCALE (default 1).
nap() { sleep "$(awk -v s="$1" -v k="${SPIKE_TIME_SCALE:-1}" 'BEGIN { print s * k }')"; }
