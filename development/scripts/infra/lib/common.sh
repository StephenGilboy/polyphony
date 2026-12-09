#!/usr/bin/env bash
# Sourced by infra-plan.sh and infra-apply.sh (INFRA-0002) and the
# production-plan job's plan-readonly.sh (INFRA-0004): the root argument, the
# credentials a real root needs, the hosts from the deploy config, and a
# private work directory.

infra_check_root() {
    case "$1" in
        staging | production | shared) return 0 ;;
        *) echo "unknown root: ${1:-<none>} (staging, production or shared)" >&2; return 2 ;;
    esac
}

# infra_require_env <root>: a real root runs only with its own backend
# credentials and passphrase; it never falls back to local state.
infra_require_env() {
    local root="$1" missing=() v
    local need=(TF_VAR_state_passphrase TF_VAR_account_id AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY AWS_ENDPOINT_URL_S3 CLOUDFLARE_API_TOKEN)
    [[ "$root" == shared ]] || need+=(TF_VAR_zone_id)
    for v in "${need[@]}"; do [[ -n "${!v:-}" ]] || missing+=("$v"); done
    if ((${#missing[@]} > 0)); then
        echo "refusing to run: ${missing[*]} not set; a real root never runs without its own state credentials and passphrase" >&2
        return 1
    fi
}

# infra_deploy_hosts <root>: exports TF_VAR_host (and staging's
# TF_VAR_production_host) from the deploy config's POLYPHONY_<ENV>_HOST
# (PLAT-0006, D-104; lib/deploy-config.mjs). Refuses, naming variables and
# never values, a missing or invalid host and a preset TF_VAR_host or
# TF_VAR_production_host, before tofu runs. The shared root has no host.
infra_deploy_hosts() {
    local root="$1" lines line lib
    lib="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
    lines="$(node "$lib/deploy-config.mjs" "$root")" || return 1
    while IFS= read -r line; do
        case "$line" in
            "") ;;
            TF_VAR_host=* | TF_VAR_production_host=*) export "${line%%=*}=${line#*=}" ;;
            *) echo "infra: unexpected output from deploy-config.mjs" >&2; return 1 ;;
        esac
    done <<<"$lines"
}

# infra_workdir <repo> <root>: prints a new 0700 directory for tofu's
# working files and the plan JSON (which holds values; never printed).
infra_workdir() {
    mkdir -p "$1/target/infra"
    local d
    d="$(mktemp -d "$1/target/infra/$2.XXXXXX")"
    chmod 700 "$d"
    printf '%s\n' "$d"
}

# infra_print_redacted <file>: prints tofu's log or error text to stderr with
# the account id (TF_VAR_account_id) replaced by "<account id>". The
# provider's errors carry it in API URLs, and CI's logs are public (D-06);
# GitHub's masking is the second line, not the only one.
infra_print_redacted() {
    local text
    text="$(cat "$1")"
    if [[ -n "${TF_VAR_account_id:-}" ]]; then text="${text//"$TF_VAR_account_id"/<account id>}"; fi
    printf '%s\n' "$text" >&2
}

# infra_init <root> <workdir>: tofu init against the root's backend.
infra_init() {
    local root="$1" w="$2"
    export TF_DATA_DIR="$w/.terraform"
    if ! "$INFRA_TOFU" -chdir="infra/roots/$root" init -input=false -lockfile=readonly -reconfigure -no-color >"$w/init.log" 2>&1; then
        infra_print_redacted "$w/init.log"
        echo "init failed for $root" >&2
        return 1
    fi
}
