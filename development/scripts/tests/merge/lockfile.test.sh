#!/usr/bin/env bash
# FU-891 scenarios for merged-lockfile.sh: would main's pnpm lockfiles still
# install after this PR merges? Two PRs that are green alone can break a
# lockfile together (#501 and #497, 2026-12-23). Real git histories in
# throwaway repos and the gate's real pnpm, offline; `npm` and `gh` are stubs.
# Security scenarios first (D-35).
set -euo pipefail
# shellcheck source=development/scripts/tests/merge/lib.sh
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib.sh"

CHECK="$SCRIPTS/merged-lockfile.sh"
PIN="$(pnpm --version)"

# manifest <name> <lib version>: a Worker's package.json.
manifest() { printf '{\n  "name": "%s",\n  "private": true,\n  "dependencies": {\n    "lib": "%s"\n  }\n}' "$1" "$2"; }

# put_lock <root> <worker>=<version>...: a lockfile in pnpm's own layout,
# holding just the lib versions its Workers ask for.
put_lock() {
    local root="$1" w v versions
    shift
    {
        printf "lockfileVersion: '9.0'\n\nsettings:\n  autoInstallPeers: true\n  excludeLinksFromLockfile: false\n\nimporters:\n\n  .: {}\n"
        for w in "$@"; do
            printf "\n  workers/%s:\n    dependencies:\n      lib:\n        specifier: %s\n        version: %s\n" "${w%=*}" "${w#*=}" "${w#*=}"
        done
        versions="$(printf '%s\n' "${@#*=}" | sort -u)"
        printf '\npackages:\n'
        for v in $versions; do
            printf "\n  lib@%s:\n    resolution: {integrity: sha512-%s}\n" "$v" "$(printf '%086d==' 0)"
        done
        printf '\nsnapshots:\n'
        for v in $versions; do printf "\n  lib@%s: {}\n" "$v"; done
    } >"$(mkfile "$root/pnpm-lock.yaml")"
}

# put_workspace <root> <worker>=<version>...: manifests and a lockfile that agree.
put_workspace() {
    local root="$1" w
    shift
    put "$root/package.json" '{"name": "root", "private": true}'
    put "$root/pnpm-workspace.yaml" "packages:
  - workers/*"
    for w in "$@"; do put "$root/workers/${w%=*}/package.json" "$(manifest "${w%=*}" "${w#*=}")"; done
    put_lock "$root" "$@"
}

push_main() { g push -q origin HEAD:main 2>/dev/null; }

# workspace_world <name>: main has two Workers on lib 1.0.0 and a pnpm pin.
workspace_world() {
    new_world "$1"
    put development/scripts/lib/bootstrap/package.json "{\"dependencies\": {\"pnpm\": \"$PIN\"}}"
    put_workspace edge alpha=1.0.0 zulu=1.0.0
    commit_all "workspace"
    push_main
}

# crossing: the real break. The PR moves both Workers to lib 2.0.0; meanwhile
# main gains a third Worker, still on 1.0.0. Each side installs alone.
crossing() {
    workspace_world "$1"
    g checkout -q -b pr
    put_workspace edge alpha=2.0.0 zulu=2.0.0
    commit_all "bump lib"
    g checkout -q main
    put_workspace edge alpha=1.0.0 backup=1.0.0 zulu=1.0.0
    commit_all "a new Worker"
    MAIN_SIDE="$(head_sha)"
    push_main
    g checkout -q pr
}

run_check() { capture "$CHECK" "$@"; }
check_pr() { publish 7; run_check 7; }
# check_side <commit>: that side alone, against the main both started from.
check_side() { run_check --commits "$(git merge-base "$1" "$2")" "$1"; }

# stub_npm: an npm that installs a pnpm which says it was used.
stub_npm() {
    cat >"$BIN/npm" <<'STUB'
#!/usr/bin/env bash
set -euo pipefail
[[ -z "${NPM_FAILS:-}" ]] || { echo "npm: no network" >&2; exit 1; }
[[ "$1" == ci && "$2" == --prefix ]] || exit 2
mkdir -p "$3/node_modules/.bin"
cp "$3/package.json" "$NPM_SAW"
printf '#!/bin/sh\nexec %s "$@"\n' "$REAL_PNPM" >"$3/node_modules/.bin/pnpm"
chmod +x "$3/node_modules/.bin/pnpm"
STUB
    chmod +x "$BIN/npm"
    REAL_PNPM="$(command -v pnpm)"
    export REAL_PNPM NPM_SAW="$WD/npm-saw"
}
old_pnpm() { printf '#!/bin/sh\necho 1.2.3\n' >"$BIN/pnpm"; chmod +x "$BIN/pnpm"; }

# ------------------------------------------------------------------ security

security_given_a_pr_with_install_scripts_and_a_pnpmfile_when_it_is_checked_then_nothing_of_it_runs() {
    workspace_world hostile
    g checkout -q -b pr
    put edge/package.json "{\"name\": \"root\", \"private\": true, \"scripts\": {\"preinstall\": \"touch $WD/ran\", \"install\": \"touch $WD/ran\", \"prepare\": \"touch $WD/ran\", \"pnpm:devPreinstall\": \"touch $WD/ran\"}}"
    put edge/.pnpmfile.cjs "require('fs').writeFileSync('$WD/ran', '')"
    put edge/.pnpmfile.mjs "import fs from 'node:fs'; fs.writeFileSync('$WD/ran', '')"
    commit_all "hostile"
    given "a PR whose workspace has install scripts and pnpmfiles"
    check_pr
    then_ "none of them ran"
    [[ ! -e "$WD/ran" ]] || fail "the PR's own code ran"
    expect_rc 0
}

security_given_a_secret_in_the_environment_when_a_pr_is_checked_then_pnpm_does_not_get_it() {
    workspace_world env
    stub_npm
    old_pnpm
    REAL_PNPM="$WD/spy"
    printf '#!/bin/sh\nenv >%s/env\n' "$WD" >"$WD/spy"
    chmod +x "$WD/spy"
    g checkout -q -b pr
    put_workspace edge alpha=2.0.0 zulu=2.0.0
    commit_all "bump"
    GH_TOKEN=hunter2 check_pr
    expect_rc 0
    [[ -s "$WD/env" ]] || fail "pnpm was not run"
    if grep -q hunter2 "$WD/env"; then fail "pnpm got GH_TOKEN"; fi
}

security_given_a_pr_that_pins_another_pnpm_when_it_is_checked_then_mains_pnpm_is_installed_not_its_own() {
    workspace_world pin
    stub_npm
    old_pnpm
    g checkout -q -b pr
    put development/scripts/lib/bootstrap/package.json '{"dependencies": {"pnpm": "99.0.0"}}'
    put edge/package.json '{"name": "root", "private": true, "packageManager": "pnpm@99.0.0"}'
    commit_all "its own pnpm"
    given "a pnpm on PATH that isn't main's, and a PR that pins a third"
    check_pr
    then_ "main's pin is what npm installs"
    expect_rc 0
    grep -q "\"$PIN\"" "$NPM_SAW" || { show "$(cat "$NPM_SAW")"; fail "npm did not get main's pin"; }
}

security_given_a_pr_whose_attributes_leave_a_worker_out_of_archives_when_it_is_checked_then_the_worker_still_counts() {
    workspace_world attributes
    g checkout -q -b pr
    put edge/workers/hidden/package.json "$(manifest hidden 3.0.0)"
    put edge/workers/hidden/.gitattributes "package.json export-ignore"
    commit_all "a Worker the lockfile doesn't know"
    given "a new Worker missing from the lockfile, marked export-ignore"
    check_pr
    then_ "it is refused, as a checkout would be"
    expect_rc 1
    expect_out 'edge/pnpm-lock\.yaml would not install'
}

security_given_a_pr_that_deletes_a_lockfile_and_keeps_its_workspace_when_it_is_checked_then_it_is_refused() {
    workspace_world deleted
    put_workspace second alpha=1.0.0
    commit_all "a second workspace"
    push_main
    g checkout -q -b pr
    g rm -q second/pnpm-lock.yaml
    commit_all "no lockfile"
    given "a PR that removes a lockfile and leaves its package.json"
    check_pr
    then_ "it is refused, naming the lockfile"
    expect_rc 1
    expect_out 'second/pnpm-lock\.yaml is gone after this merge, but second/package\.json stays'
    g rm -q -r second
    commit_all "the whole workspace"
    given "a PR that removes the whole workspace"
    check_pr
    then_ "it passes"
    expect_rc 0
}

# ---------------------------------------------------------------- acceptance

given_two_prs_green_alone_that_break_the_lockfile_together_when_the_second_is_checked_then_it_is_refused() {
    crossing cross
    given "a PR that bumps lib everywhere, and a Worker on the old lib that main gained since"
    check_side HEAD "$MAIN_SIDE"
    expect_rc 0
    check_side "$MAIN_SIDE" HEAD
    expect_rc 0
    git merge-tree --write-tree "$MAIN_SIDE" HEAD >/dev/null || fail "the fixture must merge cleanly"
    when "the PR is checked against main as it is now"
    check_pr
    then_ "it is refused, naming the lockfile and what is missing"
    expect_rc 1
    expect_out 'edge/pnpm-lock\.yaml would not install on main after this merge' 'lib@1\.0\.0'
}

given_main_moved_without_breaking_the_lockfile_when_a_pr_behind_it_is_checked_then_it_passes() {
    workspace_world behind
    g checkout -q -b pr
    put_workspace edge alpha=1.0.0 backup=1.0.0 zulu=1.0.0
    commit_all "a new Worker"
    g checkout -q main
    put src/a.txt "moved on"
    commit_all "main moves"
    push_main
    g checkout -q pr
    given "a branch that is not up to date with main"
    check_pr
    then_ "it passes: being behind is not a fault"
    expect_rc 0
    expect_out 'edge/pnpm-lock\.yaml installs'
}

given_a_manifest_changed_without_its_lockfile_when_it_is_checked_then_it_is_refused() {
    workspace_world stale
    g checkout -q -b pr
    put edge/workers/alpha/package.json "$(manifest alpha 2.0.0)"
    commit_all "bump, no lockfile"
    check_pr
    expect_rc 1
    expect_out 'edge/pnpm-lock\.yaml would not install'
}

given_a_pr_that_changes_no_manifest_or_lockfile_when_it_is_checked_then_pnpm_is_not_needed() {
    crossing skip
    g checkout -q main
    g merge -q --no-edit pr >/dev/null
    push_main
    g checkout -q -b docs
    put docs/x.md "x"
    commit_all "docs"
    printf '#!/bin/sh\nexit 9\n' | tee "$BIN/pnpm" >"$BIN/npm"
    chmod +x "$BIN/pnpm" "$BIN/npm"
    given "a docs PR while main's lockfile is already broken, and no working pnpm or npm"
    check_pr
    then_ "it passes: it can't be what breaks the lockfile"
    expect_rc 0
    expect_out 'changes no pnpm manifest or lockfile'
}

given_a_broken_lockfile_on_main_when_the_pr_that_mends_it_is_checked_then_it_passes() {
    crossing mend
    g checkout -q main
    g merge -q --no-edit pr >/dev/null
    push_main
    g checkout -q -b mend
    put_workspace edge alpha=2.0.0 backup=2.0.0 zulu=2.0.0
    commit_all "mend"
    check_pr
    expect_rc 0
}

given_two_workspaces_when_a_pr_changes_one_then_only_that_one_is_checked() {
    workspace_world two
    put_workspace second alpha=1.0.0
    put second/workers/alpha/package.json "$(manifest alpha 3.0.0)"
    commit_all "a second workspace, broken"
    push_main
    g checkout -q -b pr
    put_workspace edge alpha=2.0.0 zulu=2.0.0
    commit_all "bump"
    check_pr
    expect_rc 0
    expect_not_out 'second/'
    put second/package.json '{"name": "one", "private": true}'
    commit_all "and the second"
    check_pr
    expect_rc 1
    expect_out 'second/pnpm-lock\.yaml would not install' 'edge/pnpm-lock\.yaml installs'
}

given_a_pr_that_conflicts_with_main_when_it_is_checked_then_it_says_so() {
    workspace_world conflict
    g checkout -q -b pr
    put_workspace edge alpha=2.0.0 zulu=2.0.0
    commit_all "to 2"
    g checkout -q main
    put_workspace edge alpha=3.0.0 zulu=3.0.0
    commit_all "to 3"
    push_main
    g checkout -q pr
    check_pr
    expect_rc 1
    expect_out 'does not merge cleanly onto main'
}

given_pnpm_cannot_be_had_when_a_pr_needs_the_check_then_it_is_neither_passed_nor_refused() {
    workspace_world none
    stub_npm
    old_pnpm
    g checkout -q -b pr
    put_workspace edge alpha=2.0.0 zulu=2.0.0
    commit_all "bump"
    NPM_FAILS=1 check_pr
    expect_rc 3
    expect_out 'could not check' 'no network'
}

given_bad_arguments_when_the_check_starts_then_it_prints_its_usage() {
    new_world usage
    local a
    for a in "" "x" "--commits main" "7 8"; do
        # shellcheck disable=SC2086 # split on purpose
        run_check $a
        expect_rc 2
        expect_out 'Usage: merged-lockfile\.sh'
    done
}

# ---------------------------------------------------------- the merge script

# story_crossing <name>: crossing, but the PR is a good story branch.
story_crossing() {
    crossing "$1"
    g checkout -q main
    replace_in "$STORY_REL" "  - tools/*.txt" "  - tools/*.txt
  - edge/**"
    commit_all "paths"
    push_main
    g checkout -q "$MAIN_SIDE~1"
    replace_in "$STORY_REL" "  - tools/*.txt" "  - tools/*.txt
  - edge/**"
    commit_all "paths"
    start_branch
    step_plan
    step_approve
    step_tests
    put_workspace edge alpha=2.0.0 zulu=2.0.0
    commit_all "feat(TST-0001): bump"
    step_notes
}

given_a_reviewed_pr_that_would_break_mains_lockfile_when_it_is_merged_then_the_merge_script_refuses_it() {
    story_crossing merge
    publish 7
    given "a PR that passes every other rule"
    when "it is merged"
    run_merge 7
    then_ "it is refused as a rule, so the lane blocks it and quotes why"
    expect_refused 'is not ready to merge:' 'edge/pnpm-lock\.yaml would not install on main after this merge' 'lib@1\.0\.0'
    [[ "$(grep -c '^  - ' <<<"$OUT")" == 1 ]] || { show "$OUT"; fail "expected this one problem alone"; }
}

given_the_check_cannot_run_when_a_pr_is_merged_then_the_merge_script_stops_without_blocking_it() {
    story_crossing merge_none
    stub_npm
    old_pnpm
    publish 7
    NPM_FAILS=1 run_merge 7
    then_ "it is refused as a brief problem, which the lane retries"
    expect_refused 'could not check' 'no network'
    expect_not_out 'is not ready to merge:'
}

given_the_check_cannot_run_and_a_rule_is_broken_when_a_pr_is_merged_then_the_rule_is_what_it_names() {
    story_crossing merge_both
    stub_npm
    old_pnpm
    put other/o.txt "outside the story"
    commit_all "docs(TST-0001): wandering"
    publish 7
    NPM_FAILS=1 run_merge 7
    then_ "it is refused as a rule, so the lane blocks it instead of retrying"
    expect_refused 'is not ready to merge:' 'other/o\.txt'
}

scenarios=(
    security_given_a_pr_with_install_scripts_and_a_pnpmfile_when_it_is_checked_then_nothing_of_it_runs
    security_given_a_secret_in_the_environment_when_a_pr_is_checked_then_pnpm_does_not_get_it
    security_given_a_pr_that_pins_another_pnpm_when_it_is_checked_then_mains_pnpm_is_installed_not_its_own
    security_given_a_pr_whose_attributes_leave_a_worker_out_of_archives_when_it_is_checked_then_the_worker_still_counts
    security_given_a_pr_that_deletes_a_lockfile_and_keeps_its_workspace_when_it_is_checked_then_it_is_refused
    given_two_prs_green_alone_that_break_the_lockfile_together_when_the_second_is_checked_then_it_is_refused
    given_main_moved_without_breaking_the_lockfile_when_a_pr_behind_it_is_checked_then_it_passes
    given_a_manifest_changed_without_its_lockfile_when_it_is_checked_then_it_is_refused
    given_a_pr_that_changes_no_manifest_or_lockfile_when_it_is_checked_then_pnpm_is_not_needed
    given_a_broken_lockfile_on_main_when_the_pr_that_mends_it_is_checked_then_it_passes
    given_two_workspaces_when_a_pr_changes_one_then_only_that_one_is_checked
    given_a_pr_that_conflicts_with_main_when_it_is_checked_then_it_says_so
    given_pnpm_cannot_be_had_when_a_pr_needs_the_check_then_it_is_neither_passed_nor_refused
    given_bad_arguments_when_the_check_starts_then_it_prints_its_usage
    given_a_reviewed_pr_that_would_break_mains_lockfile_when_it_is_merged_then_the_merge_script_refuses_it
    given_the_check_cannot_run_when_a_pr_is_merged_then_the_merge_script_stops_without_blocking_it
    given_the_check_cannot_run_and_a_rule_is_broken_when_a_pr_is_merged_then_the_rule_is_what_it_names
)
(($# > 0)) && scenarios=("$@")
run_suite merged-lockfile "${scenarios[@]}"
