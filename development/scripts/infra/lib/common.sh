#!/usr/bin/env bash
# Sourced by infra-plan.sh and infra-apply.sh (INFRA-0002): the root
# argument, the credentials a real root needs, and a private work directory.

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

# infra_workdir <repo> <root>: prints a new 0700 directory for tofu's
# working files and the plan JSON (which holds values; never printed).
infra_workdir() {
    mkdir -p "$1/target/infra"
    local d
    d="$(mktemp -d "$1/target/infra/$2.XXXXXX")"
    chmod 700 "$d"
    printf '%s\n' "$d"
}

# infra_init <root> <workdir>: tofu init against the root's backend.
infra_init() {
    local root="$1" w="$2"
    export TF_DATA_DIR="$w/.terraform"
    if ! "$INFRA_TOFU" -chdir="infra/roots/$root" init -input=false -lockfile=readonly -reconfigure -no-color >"$w/init.log" 2>&1; then
        cat "$w/init.log" >&2
        echo "init failed for $root" >&2
        return 1
    fi
}
