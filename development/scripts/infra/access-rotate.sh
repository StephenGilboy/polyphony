#!/usr/bin/env bash
# Rotates or renews a staging Access service token (INFRA-0005) by editing
# infra/roots/staging/terraform.tfvars, and prints the diff for a PR. The
# change takes effect only through that PR and CI's apply (D-47). Counts from
# the committed file, so running it twice for the same target changes
# nothing more.
#
# Usage:
#   access-rotate.sh <ci|owner|agent> --grace <RFC 3339>  new secret, same
#                                                    client id; the old secret
#                                                    works until --grace (the
#                                                    provider needs one, FU-625)
#   access-rotate.sh <ci|owner|agent> --leaked       a leak: renews the token, so
#                                                    the old secret dies with it
#   access-rotate.sh <ci|owner|agent|canary> --renew new token: new client id and
#                                                    secret, new expiry
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
cd "$REPO"
tfvars=infra/roots/staging/terraform.tfvars
[[ -f "$tfvars" ]] || { echo "access-rotate: $tfvars is missing" >&2; exit 1; }
head="$(mktemp)"
trap 'rm -f "$head"' EXIT
git show "HEAD:$tfvars" >"$head" 2>/dev/null || { echo "access-rotate: $tfvars is not committed" >&2; exit 1; }
node development/scripts/infra/lib/access-rotate.mjs "$tfvars" "$head" "$@"
git --no-pager diff --no-color -- "$tfvars"
echo "access-rotate: commit this in a PR; CI's staging apply makes it real"
