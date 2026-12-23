#!/usr/bin/env bash
# PLAT-0005: this repository, as committed, passes hygiene-check.mjs. Apart
# from hygiene.test.sh, whose scenarios are refusals on scratch copies, so a
# change to a release workflow runs this one check and not all of them
# (PLAT-0023). Offline; needs the gate's fetched zizmor.
# Usage: repo.test.sh
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../../.." && pwd)"
# shellcheck source=development/scripts/lib/tools.sh
source "$ROOT/development/scripts/lib/tools.sh"
tool_ok "$ROOT" zizmor || { echo "hygiene repo: zizmor is not fetched or changed; run check.sh --only tools"; exit 1; }

say() { printf '    %s\n' "$*"; }
given() { say "Given $*"; }
when() { say "When $*"; }
then_() { say "Then $*"; }
fail() {
    say "FAIL: $*"
    exit 1
}
show() { printf '%s\n' "$1" | sed 's/^/      | /'; }
run_check() { node "$ROOT/development/scripts/tests/hygiene/hygiene-check.mjs" --root "$1" --zizmor "$ROOT/target/gate/bin/zizmor" 2>&1; }

given_the_committed_repo_when_the_hygiene_check_runs_then_it_passes() {
    local out stripped
    given "the repo as committed"
    when "the hygiene check runs"
    then_ "it passes"
    out="$(run_check "$ROOT")" || { show "$out"; fail "the committed repo fails the hygiene check"; }
    then_ "dependabot.yml is block style throughout: no [ { & * outside quoted strings and comments"
    stripped="$(sed -E -e 's/"[^"]*"//g' -e "s/'[^']*'//g" -e 's/(^|[[:space:]])#.*$//' "$ROOT/.github/dependabot.yml")"
    if grep -n '[][{}&*]' <<<"$stripped"; then fail "dependabot.yml has flow style, an anchor or an alias"; fi
}

echo "scenario: given_the_committed_repo_when_the_hygiene_check_runs_then_it_passes"
given_the_committed_repo_when_the_hygiene_check_runs_then_it_passes
echo "hygiene repo: 1 passed, 0 failed"
