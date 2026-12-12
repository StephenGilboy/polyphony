#!/usr/bin/env bash
# The live-check hook (INFRA-0004; OPS-0003): what the deploy runs after a
# deploy, and the nightly runs against staging. It starts the live check
# suite (development/live/lib/main.mjs) with an allowlisted environment only:
# the hosts, CI's Access pair, the workers.dev subdomain and live version ids,
# the step summary file, PATH and HOME, and outside GitHub Actions an agent
# session's CA bundle and loopback proxy (below). Everything else the job holds (API
# tokens, state credentials, passphrases, held-back secrets, the TOTP secret,
# NODE_OPTIONS) is dropped before node starts. No value is passed on a
# command line.
# Usage: run.sh <staging|production> --select <component:<name>|without-need:<need>>
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
usage() {
    echo "usage: run.sh <staging|production> --select <component:<name>|without-need:<need>>" >&2
    exit 2
}
(($# == 3)) || usage
case "$1" in staging | production) ;; *) usage ;; esac
[[ "$2" == --select && -n "$3" ]] || usage

ALLOW=(POLYPHONY_STAGING_HOST POLYPHONY_PRODUCTION_HOST CF_ACCESS_CLIENT_ID CF_ACCESS_CLIENT_SECRET POLYPHONY_WORKERS_DEV_SUBDOMAIN POLYPHONY_PREVIEW_VERSIONS GITHUB_STEP_SUMMARY GITHUB_WORKFLOW_REF POLYPHONY_LIVE_SIGN_IN_MAIL PATH HOME)
main="$(cd "$HERE/../lib" && pwd)/main.mjs"
# Node starts from an empty environment (env -i) plus the allowlisted names
# that are set: nothing else reaches it, including names that aren't shell
# identifiers (which bash can neither list nor unset) and exported functions.
keep=()
for n in "${ALLOW[@]}"; do
    [[ -v "$n" ]] && keep+=("$n=${!n}")
done
# An agent's cloud session (D-285, INFRA-0008) reaches the internet through
# the session's egress proxy, which re-terminates TLS: node needs the
# session's CA bundle, and where the session gives a proxy URL, that proxy
# with NODE_USE_ENV_PROXY=1 (Node's fetch ignores HTTPS_PROXY without it).
# Outside GitHub Actions only (CI's environment is exactly as before), each
# only in its one safe shape, so a hostile value can't point the suite at
# another proxy; a refusal prints fixed words, never the value. https_proxy,
# HTTP_PROXY, ALL_PROXY, NO_PROXY, NODE_OPTIONS and the session's own
# NODE_USE_ENV_PROXY never pass. http.mjs's https-only, exact-host and
# no-redirect rules run before fetch, whichever way a request leaves.
if [[ "${GITHUB_ACTIONS:-}" != true ]]; then
    if [[ -n "${NODE_EXTRA_CA_CERTS:-}" ]]; then
        [[ "$NODE_EXTRA_CA_CERTS" == /* && -f "$NODE_EXTRA_CA_CERTS" && -r "$NODE_EXTRA_CA_CERTS" ]] || { echo "run.sh: NODE_EXTRA_CA_CERTS must name a readable file by its absolute path" >&2; exit 2; }
        keep+=("NODE_EXTRA_CA_CERTS=$NODE_EXTRA_CA_CERTS")
    fi
    if [[ -n "${HTTPS_PROXY:-}" ]]; then
        [[ "$HTTPS_PROXY" =~ ^http://(127\.0\.0\.1|\[::1\]|localhost):[0-9]{1,5}$ ]] || { echo "run.sh: HTTPS_PROXY must be a loopback http:// proxy" >&2; exit 2; }
        keep+=("HTTPS_PROXY=$HTTPS_PROXY" "NODE_USE_ENV_PROXY=1")
    fi
fi
exec env -i "${keep[@]}" node "$main" "$1" --select "$3"
