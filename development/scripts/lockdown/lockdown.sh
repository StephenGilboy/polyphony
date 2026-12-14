#!/usr/bin/env bash
# Lockdown from the terminal (FER-0009, D-37, D-360; acceptance 5): the
# Owner's last resort when the Grants page can't be reached. Holding the
# Cloudflare account is the factor, so no Owner code is asked (D-36).
#
#   lockdown.sh on|off staging|production
#
# It sends one literal SQL text to Fermata's D1 with
# `wrangler d1 execute polyphony-fermata-<env> --remote --command`:
# the Lockdown row (via 'cli'; D1 sets the time), the Audit entry under the
# Owner's SubjectId and, for `on`, the same ends as the web press (live
# Pending owner holds end as 'expired', unused OAuth Sign-in links are used
# up). The triggers refuse a second `on` or an `off` while off, and that
# first refusal stops the text. Then it reads and prints the newest row.
# The hourly cron mails the Owner about the row; revoking every Grant is
# the Grants page's (a press there) or the runbook's.
#
# The SubjectId is POLYPHONY_OWNER_SUBJECT_ID, or the environment's GitHub
# variable of that name read with gh. It must be 43 base64url characters
# before any SQL is built. Wrangler runs from an empty temporary directory
# so it reads no config and no .env file; it uses your wrangler login or
# CLOUDFLARE_API_TOKEN. LOCKDOWN_WRANGLER and LOCKDOWN_GH name the binaries
# (the shell suite's stubs).
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HERE/../../.." && pwd)"

if [[ -n "${CI:-}" || -n "${GITHUB_ACTIONS:-}" ]]; then
    echo "lockdown: refusing to run on CI; it runs only on the Owner's machine (D-37)" >&2
    exit 1
fi
[[ -t 0 && -t 1 ]] || { echo "lockdown: run this in a terminal" >&2; exit 1; }

usage() {
    echo "usage: lockdown.sh on|off staging|production" >&2
    exit 2
}
(($# == 2)) || usage
case "$1" in on | off) state="$1" ;; *) usage ;; esac
case "$2" in staging | production) env="$2" ;; *) usage ;; esac

wrangler="${LOCKDOWN_WRANGLER:-$REPO/edge/node_modules/.bin/wrangler}"
gh="${LOCKDOWN_GH:-gh}"
[[ -x "$wrangler" ]] || { echo "lockdown: no wrangler at $wrangler; run pnpm install in edge/ first" >&2; exit 1; }

subject="${POLYPHONY_OWNER_SUBJECT_ID-}"
if [[ -z "${POLYPHONY_OWNER_SUBJECT_ID+set}" ]]; then
    subject="$(cd "$REPO" && "$gh" variable get POLYPHONY_OWNER_SUBJECT_ID --env "$env")" || { echo "lockdown: couldn't read the $env environment's POLYPHONY_OWNER_SUBJECT_ID with gh" >&2; exit 1; }
fi
# The only value that goes into the SQL text: checked whole, before any text is built.
[[ "$subject" =~ ^[A-Za-z0-9_-]{43}$ ]] || { echo "lockdown: POLYPHONY_OWNER_SUBJECT_ID is not 43 base64url characters; nothing was sent" >&2; exit 1; }

db="polyphony-fermata-$env"
sql="INSERT INTO lockdown_events (state, via) VALUES ('$state', 'cli'); INSERT INTO audit_log (event, subject_id) VALUES ('lockdown_$state', '$subject');"
if [[ "$state" == on ]]; then
    sql+=" UPDATE pending_owner_grants SET ended_at = max(created_at, unixepoch()), end_reason = 'expired' WHERE ended_at IS NULL;"
    sql+=" UPDATE sign_in_links SET used_at = unixepoch() WHERE used_at IS NULL AND token_hash IN (SELECT token_hash FROM sign_in_link_requests);"
fi
read_sql="SELECT state, via, at FROM lockdown_events ORDER BY id DESC LIMIT 1;"

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

echo "lockdown: turning Lockdown $state on $env ($db)"
if ! (cd "$work" && "$wrangler" d1 execute "$db" --remote --command "$sql"); then
    echo "lockdown: wrangler refused; Lockdown on $env is unchanged" >&2
    exit 1
fi
echo "lockdown: Lockdown on $env now reads:"
(cd "$work" && "$wrangler" d1 execute "$db" --remote --command "$read_sql")
