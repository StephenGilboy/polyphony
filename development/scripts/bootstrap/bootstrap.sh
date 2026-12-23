#!/usr/bin/env bash
# The local bootstrap (INFRA-0004; D-47, D-172): Stephen runs it once, on his
# own machine, never on CI. It creates the state buckets, their credentials
# and passphrases (INFRA-0002), the per-environment API tokens, the agent
# account's checks, the repo settings, every Environment secret and variable,
# production's Owner TOTP secret, which it shows once (backup codes are
# made in Fermata, D-355), and
# staging's and production's Subject pepper, which it never shows (INFRA-0006),
# and each one's recovery key, which it shows once and asks back (OPS-0005);
# a pair of the older kind is replaced, once (OPS-0010, D-437).
# Idempotent: what exists is kept unless --rotate <name> names it. See
# development/runbooks/bootstrap.md.
#
# Usage: bootstrap.sh --dry-run
#        bootstrap.sh [--config <file outside the repo>] [--rotate <name>]...
# --rotate subject-pepper:<staging|production> remakes a half-made
# environment's Subject pepper after Stephen types its name (INFRA-0006).
# It removes what the retired Tonic publish step made, where it finds it:
# TF_VAR_tonic_publish_keys and its drift copies, and the
# polyphony-tonic-publish-<env> KV tokens (TON-0007, D-351).
# --rotate staging-state [--abort], alone, rotates staging's state passphrase
# and read-only state credential (OPS-0009, D-317).
# --onboard-production-mail [--config <file>], alone, onboards production's
# host to Email Sending through a one-off token and records it, never
# touching the host's MX, SPF or DMARC (CAD-0005, FU-135).
# The Subject pepper step needs cargo (the workspace's toolchain).
# It asks for: the short-lived Cloudflare "Create Additional Tokens" token,
# the account id and zone id, and the agent account's fine-grained token.
# Needs `gh` logged in with admin on the repo.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HERE/../../.." && pwd)"

if [[ -n "${CI:-}" || -n "${GITHUB_ACTIONS:-}" ]]; then
    echo "bootstrap: refusing to run on CI; it runs only on Stephen's machine (D-47, D-172)" >&2
    exit 1
fi
if [[ "${1:-}" == --dry-run ]]; then
    exec node "$HERE/lib/bootstrap.mjs" --dry-run
fi
[[ -t 0 && -t 1 ]] || { echo "bootstrap: run this in a terminal; it asks for tokens and shows secrets once" >&2; exit 1; }
command -v gh >/dev/null || { echo "bootstrap: needs gh, logged in with admin on the repo" >&2; exit 1; }
for ((i = 1; i <= $#; i++)); do
    if [[ "${!i}" == --config ]]; then
        j=$((i + 1))
        cfg="$(cd "$(dirname "${!j}")" && pwd)/$(basename "${!j}")"
        case "$cfg" in "$REPO"/*) echo "bootstrap: keep the config file outside the repo (it holds e-mail addresses)" >&2; exit 1 ;; esac
    fi
done

ask() { local v; read -r -p "$1: " v; printf '%s' "$v"; }
ask_secret() { local v; read -r -s -p "$1: " v; echo >&2; printf '%s' "$v"; }
BOOTSTRAP_CF_TOKEN="$(ask_secret 'Cloudflare token (Create Additional Tokens template, short-lived)')"
BOOTSTRAP_ACCOUNT_ID="$(ask_secret 'Cloudflare account id')"
BOOTSTRAP_ZONE_ID="$(ask_secret 'Cloudflare zone id')"
GITHUB_REPOSITORY="$(gh repo view --json nameWithOwner -q .nameWithOwner)"
POLYPHONY_REPO_OWNER="${GITHUB_REPOSITORY%%/*}"
POLYPHONY_AGENT_LOGIN="$(ask "The agents' GitHub login (empty if the account isn't created yet)")"
BOOTSTRAP_AGENT_TOKEN=""
[[ -n "$POLYPHONY_AGENT_LOGIN" ]] && BOOTSTRAP_AGENT_TOKEN="$(ask_secret "The agent account's fine-grained token")"
export BOOTSTRAP_CF_TOKEN BOOTSTRAP_ACCOUNT_ID BOOTSTRAP_ZONE_ID GITHUB_REPOSITORY POLYPHONY_REPO_OWNER POLYPHONY_AGENT_LOGIN BOOTSTRAP_AGENT_TOKEN
exec node "$HERE/lib/bootstrap.mjs" "$@"
