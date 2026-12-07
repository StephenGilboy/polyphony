#!/usr/bin/env bash
# The gate's infra step (INFRA-0002), offline: the static checks
# (lib/static-checks.mjs), tofu fmt, init and validate for every root, tofu
# test for every module (mock provider), INFRA-0003's environment check when
# it exists, and INFRA-0001's spike suites (FU-001). Nothing is written under
# infra/: tofu's working files go to target/tofu.
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
cd "$REPO"
# shellcheck source=development/scripts/infra/lib/tofu-env.sh
source "$REPO/development/scripts/infra/lib/tofu-env.sh"
infra_tofu_env "$REPO"
# tofu's working files (each holds an unpacked provider) stay out of
# target/gate, which the gate's own suite copies, and go when the step ends.
mkdir -p "$REPO/target/tofu"
work="$(mktemp -d "$REPO/target/tofu/gate.XXXXXX")"
trap 'rm -rf "$work"' EXIT
bad=0

echo "  static checks"
node development/scripts/infra/lib/static-checks.mjs "$REPO" "$TF_CLI_CONFIG_FILE" || bad=1

echo "  tofu fmt"
dirs=()
for d in infra/*/; do [[ "$d" == infra/spikes/ ]] || dirs+=("${d%/}"); done
if ((${#dirs[@]} > 0)); then
    "$INFRA_TOFU" fmt -check -recursive -diff -no-color "${dirs[@]}" || { echo "infra: fmt: run tofu fmt -recursive infra/"; bad=1; }
fi

for r in infra/roots/*/; do
    r="${r%/}"
    [[ -d "$r" ]] || continue
    name="${r##*/}"
    echo "  root $name: init and validate"
    export TF_DATA_DIR="$work/roots/$name"
    if ! "$INFRA_TOFU" -chdir="$r" init -backend=false -lockfile=readonly -input=false -no-color >"$work/init-$name.log" 2>&1; then
        cat "$work/init-$name.log"
        echo "infra: init: $r"
        bad=1
        continue
    fi
    "$INFRA_TOFU" -chdir="$r" validate -no-color || { echo "infra: validate: $r"; bad=1; }
    rm -rf "$TF_DATA_DIR"
done
unset TF_DATA_DIR

lock="infra/roots/staging/.terraform.lock.hcl"
for m in infra/modules/*/; do
    m="${m%/}"
    [[ -d "$m" ]] || continue
    name="${m##*/}"
    echo "  module $name: tofu test"
    t="$work/test/$name"
    rm -rf "$t"
    mkdir -p "$t"
    cp -R "$m/." "$t/"
    cp "$lock" "$t/.terraform.lock.hcl"
    if ! (cd "$t" && "$INFRA_TOFU" init -backend=false -lockfile=readonly -input=false -no-color >init.log 2>&1); then
        cat "$t/init.log"
        echo "infra: init: $m"
        bad=1
        continue
    fi
    (cd "$t" && "$INFRA_TOFU" test -no-color) || { echo "infra: tofu test: $m"; bad=1; }
    rm -rf "$t"
done

# INFRA-0003's stable entry point: exit 0 when clean, non-zero on a finding.
envcheck="development/scripts/environments/check.sh"
if [[ -f "$envcheck" ]]; then
    echo "  environments check"
    bash "$envcheck" || { echo "infra: environments check failed"; bad=1; }
else
    echo "  environments check: not present"
fi

# FU-001: INFRA-0001's spike suites, offline like the gate's own.
for t in infra/spikes/*/tests/*.test.sh; do
    [[ -f "$t" ]] || continue
    echo "  spike suite: $t"
    GATE_IN_SUITES=1 bash "$t" || { echo "infra: spike suite failed: $t"; bad=1; }
done

exit "$bad"
