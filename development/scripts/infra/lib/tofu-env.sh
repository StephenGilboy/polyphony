#!/usr/bin/env bash
# Sourced by the infra scripts (INFRA-0002): how tofu runs here. Providers
# come only from the gate's checksum-pinned mirror (target/gate/providers,
# filled by `check.sh --only tools`), so tofu never contacts a registry, and
# nothing from the caller's environment can add flags, another source, a
# running provider (TF_REATTACH_PROVIDERS) or encryption (TF_ENCRYPTION).

# infra_cli_config <mirror-dir>: the only CLI config tofu gets.
infra_cli_config() {
    printf 'provider_installation {\n  filesystem_mirror {\n    path    = "%s"\n    include = ["registry.opentofu.org/cloudflare/cloudflare"]\n  }\n}\n' "$1"
}

# infra_tofu_env <repo-root>: sets INFRA_TOFU and tofu's environment, and
# refuses a CLI config that allows anything but the mirror.
infra_tofu_env() {
    local repo="$1" gate="$1/target/gate" var
    INFRA_TOFU="${INFRA_TOFU:-$gate/bin/tofu}"
    [[ -x "$INFRA_TOFU" ]] || { echo "tofu is not fetched; run check.sh --only tools first" >&2; return 1; }
    local cli="$repo/target/tofu/cli.tfrc"
    mkdir -p "$repo/target/tofu"
    infra_cli_config "$gate/providers" >"$cli"
    node "$repo/development/scripts/infra/lib/static-checks.mjs" --cli-config "$cli" >/dev/null || {
        node "$repo/development/scripts/infra/lib/static-checks.mjs" --cli-config "$cli" >&2
        return 1
    }
    for var in $(compgen -e); do
        case "$var" in TF_CLI_ARGS* | TF_PLUGIN_CACHE_DIR | TF_PROVIDER_* | TF_TOKEN_* | TF_REGISTRY_* | TF_LOG* | TF_REATTACH_PROVIDERS | TF_ENCRYPTION) unset "$var" ;; esac
    done
    export TF_CLI_CONFIG_FILE="$cli"
    export TF_IN_AUTOMATION=1 TF_INPUT=0 CHECKPOINT_DISABLE=1
    export INFRA_TOFU
}
