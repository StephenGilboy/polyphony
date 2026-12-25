#!/usr/bin/env bash
# Sourced by the deploy jobs' scripts (INFRA-0004): runs only in GitHub
# Actions, checks the job's names (lib/config.mjs), masks every secret value
# the job holds before anything else runs, and runs each root's command with
# that root's credentials only.

DEPLOY_REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../../.." && pwd)"
# Used by the scripts that source this file.
export DEPLOY_LIB="$DEPLOY_REPO/development/scripts/deploy/lib"
export INFRA_SCRIPTS="$DEPLOY_REPO/development/scripts/infra"

# deploy_init <job>
deploy_init() {
    local job="$1" n line
    cd "$DEPLOY_REPO" || return 1
    if [[ "${GITHUB_ACTIONS:-}" != true ]]; then
        echo "deploy: the $job job runs only in GitHub Actions" >&2
        return 1
    fi
    # Mask first, so no later line can print a value in the clear. A mask
    # covers one line, so each line of a multi-line value gets its own (as
    # cli.mjs's mask() does).
    while IFS= read -r n; do
        [[ -n "${!n:-}" ]] || continue
        while IFS= read -r line || [[ -n "$line" ]]; do
            [[ -n "$line" ]] && printf '::add-mask::%s\n' "$line"
        done <<<"${!n}"
    done < <(node "$DEPLOY_LIB/config.mjs" secret-names "$job")
    # A value derived from a secret (each of the Library config's private
    # terms, REP-0007) is masked on its own too: GitHub redacts only a whole
    # value, so a term printed alone would show.
    node "$DEPLOY_LIB/config.mjs" masks "$job"
    node "$DEPLOY_LIB/config.mjs" check "$job"
}

# deploy_root <job> <root> [--with-private] <command> [args...]: the command
# with the root's credentials mapped to the names the infra scripts read.
# --with-private also gives it the private settings, for cli.mjs only (D-428).
deploy_root() {
    local job="$1" root="$2"
    shift 2
    local with=()
    if [[ "${1:-}" == --with-private ]]; then
        with=(--with-private)
        shift
    fi
    node "$DEPLOY_LIB/config.mjs" exec "$job" "$root" ${with[@]+"${with[@]}"} -- "$@"
}

# deploy_workdir: a new 0700 directory for plans and plan JSON (never printed).
deploy_workdir() {
    local d
    mkdir -p "$DEPLOY_REPO/target/deploy"
    d="$(mktemp -d "$DEPLOY_REPO/target/deploy/run.XXXXXX")"
    chmod 700 "$d"
    printf '%s\n' "$d"
}
