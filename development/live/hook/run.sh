#!/usr/bin/env bash
# The live-check hook (INFRA-0004; OPS-0003): what the deploy runs after a
# deploy, and the nightly runs against staging. It starts the live check
# suite (development/live/lib/main.mjs) with an allowlisted environment only:
# the hosts, CI's Access pair, the workers.dev subdomain and live version ids,
# the step summary file, PATH and HOME. Everything else the job holds (API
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

ALLOW=(POLYPHONY_STAGING_HOST POLYPHONY_PRODUCTION_HOST CF_ACCESS_CLIENT_ID CF_ACCESS_CLIENT_SECRET POLYPHONY_WORKERS_DEV_SUBDOMAIN POLYPHONY_PREVIEW_VERSIONS GITHUB_STEP_SUMMARY PATH HOME)
main="$(cd "$HERE/../lib" && pwd)/main.mjs"
# Node starts from an empty environment (env -i) plus the allowlisted names
# that are set: nothing else reaches it, including names that aren't shell
# identifiers (which bash can neither list nor unset) and exported functions.
keep=()
for n in "${ALLOW[@]}"; do
    [[ -v "$n" ]] && keep+=("$n=${!n}")
done
exec env -i "${keep[@]}" node "$main" "$1" --select "$3"
