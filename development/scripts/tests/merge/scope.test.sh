#!/usr/bin/env bash
# PLAT-0004 scenarios for changed-scope.py: which changed paths a story may
# touch. Security scenarios first (D-35). Each scenario writes a story file,
# feeds NUL-separated changed paths on stdin, and reads `path: reason` lines.
# Usage: scope.test.sh [scenario-name ...]
set -euo pipefail
# shellcheck source=development/scripts/tests/merge/lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

STORY_FILE="$SCRATCH/story.md"
BASE_READINESS="$SCRATCH/base-readiness.md"
HEAD_READINESS="$SCRATCH/head-readiness.md"

# scope <path>...: runs the tool on those changed paths.
scope() {
    story_text "${PATHS_YAML:-  - src/**
  - tools/*.txt
  - docs}" >"$STORY_FILE"
    printf '%s\n' "readiness base" >"$BASE_READINESS"
    printf '%s\n' "readiness base" >"$HEAD_READINESS"
    [[ -z "${HEAD_READINESS_TEXT:-}" ]] || printf '%s\n' "$HEAD_READINESS_TEXT" >"$HEAD_READINESS"
    [[ -z "${BASE_READINESS_TEXT:-}" ]] || printf '%s\n' "$BASE_READINESS_TEXT" >"$BASE_READINESS"
    local p
    OUT="$(for p in "$@"; do printf '%s\0' "$p"; done |
        python3 -I "$SCOPE" --story-file "$STORY_FILE" --story-id TST-0001 \
            --base-readiness "$BASE_READINESS" --head-readiness "$HEAD_READINESS" \
            ${STORY_PATH:+--story-path "$STORY_PATH"} 2>&1)" && RC=0 || RC=$?
}

expect_in_scope() {
    scope "$@"
    expect_rc 0
}

expect_violation() {
    local want="$1"
    shift
    scope "$@"
    expect_rc 1
    grep -qF -- "$want" <<<"$OUT" || { show "$OUT"; fail "no violation names: $want"; }
}

security_given_a_path_outside_every_glob_when_the_scope_is_checked_then_it_is_a_violation() {
    given "files outside src/**, tools/*.txt and docs"
    expect_violation "other/o.txt" src/ok.txt other/o.txt
    expect_violation "README.md" README.md
    expect_violation "tools/sub/a.txt" tools/sub/a.txt
    expect_violation "tools/a.md" tools/a.md
    then_ "each is named, and in-scope files beside them are not"
    expect_not_out 'src/ok'
}

security_given_paths_with_glob_characters_when_the_scope_is_checked_then_they_are_violations() {
    local p
    for p in 'src/a*b' 'src/a?b' 'src/[x]' 'src/{a,b}' 'src/a\b' $'src/a\nb' 'src/**'; do
        given "the path $p"
        scope "$p"
        then_ "it is a violation, not a match"
        expect_rc 1
    done
    given "a path that is not UTF-8"
    OUT="$(printf 'src/\xff\0' | python3 -I "$SCOPE" --story-file "$STORY_FILE" --story-id TST-0001 2>&1)" && RC=0 || RC=$?
    expect_rc 1
}

security_given_a_path_differing_only_in_case_when_the_scope_is_checked_then_it_is_a_violation() {
    expect_violation "SRC/x.txt" SRC/x.txt
    expect_violation "Docs/x" Docs/x
    expect_violation "development/backlog/plans/tst-0001.md" development/backlog/plans/tst-0001.md
    expect_violation "development/backlog/followups.MD" development/backlog/followups.MD
}

security_given_another_storys_files_when_the_scope_is_checked_then_they_are_violations() {
    expect_violation "TST-0002" development/backlog/plans/TST-0002.md
    expect_violation "TST-0002" development/backlog/stories/TST-0002-other.md
    expect_violation "TST-0002" development/backlog/pr-notes/TST-0002.md
}

security_given_a_new_story_file_for_the_same_id_when_the_story_path_is_known_then_it_is_a_violation() {
    given "the story file on main is stories/TST-0001-demo.md"
    when "the branch also adds stories/TST-0001-copy.md"
    STORY_PATH=development/backlog/stories/TST-0001-demo.md expect_violation "TST-0001-copy.md" development/backlog/stories/TST-0001-copy.md
    then_ "it is a violation, and the story's own file still passes"
    STORY_PATH=development/backlog/stories/TST-0001-demo.md expect_in_scope development/backlog/stories/TST-0001-demo.md
}

security_given_a_glob_the_lint_refuses_in_the_story_when_the_scope_is_checked_then_it_refuses_the_story() {
    PATHS_YAML='  - "src/[a-z]/**"' scope src/a/x
    given "a story whose paths holds a glob the lint can't reason about"
    expect_rc 1
    expect_out 'glob|paths'
}

given_in_scope_paths_when_the_scope_is_checked_then_it_passes() {
    expect_in_scope src/a.txt src/deep/er/x.rs tools/a.txt docs docs/x/y.md
}

given_the_storys_own_files_when_the_scope_is_checked_then_they_are_allowed() {
    expect_in_scope development/backlog/stories/TST-0001-demo.md development/backlog/plans/TST-0001.md development/backlog/pr-notes/TST-0001.md
}

given_followups_when_the_scope_is_checked_then_it_is_always_allowed() {
    expect_in_scope development/backlog/followups.md
}

given_readiness_when_a_story_file_changes_and_only_the_generated_block_differs_then_it_is_allowed() {
    BASE_READINESS_TEXT="intro
$BEGIN_MARK
old
$END_MARK
outro"
    HEAD_READINESS_TEXT="intro
$BEGIN_MARK
new row
$END_MARK
outro"
    export BASE_READINESS_TEXT HEAD_READINESS_TEXT
    given "readiness.md changed inside its markers and a story file changed"
    expect_in_scope development/backlog/stories/TST-0001-demo.md "$READINESS_REL"
    given "readiness.md changed with no story file"
    expect_violation "readiness.md" "$READINESS_REL"
    HEAD_READINESS_TEXT="intro EDITED
$BEGIN_MARK
new row
$END_MARK
outro"
    export HEAD_READINESS_TEXT
    given "readiness.md changed outside its markers"
    expect_violation "readiness.md" development/backlog/stories/TST-0001-demo.md "$READINESS_REL"
    HEAD_READINESS_TEXT="intro
$BEGIN_MARK
new row
outro"
    export HEAD_READINESS_TEXT
    given "readiness.md with a marker removed"
    expect_violation "readiness.md" development/backlog/stories/TST-0001-demo.md "$READINESS_REL"
}

given_cargo_lock_when_a_cargo_toml_in_scope_changes_then_it_is_allowed_otherwise_not() {
    PATHS_YAML='  - crates/x/**' expect_in_scope crates/x/Cargo.toml Cargo.lock
    PATHS_YAML='  - crates/x/**' expect_violation "Cargo.lock" Cargo.lock
    PATHS_YAML='  - crates/x/**' expect_violation "Cargo.lock" crates/y/Cargo.toml Cargo.lock
}

given_a_bare_folder_name_and_double_star_when_the_scope_is_checked_then_they_match_like_the_lint() {
    PATHS_YAML='  - docs
  - a/**/b.txt
  - lib/*.rs' expect_in_scope docs/x/y a/b.txt a/q/r/b.txt lib/m.rs
    PATHS_YAML='  - a/**/b.txt
  - lib/*.rs' expect_violation "lib/sub/m.rs" lib/sub/m.rs
}

given_every_glob_in_the_backlog_and_every_tracked_file_when_matched_then_the_scope_and_the_lint_agree_apart_from_case() {
    given "all story globs and all tracked files"
    python3 -I - "$ROOT" <<'PY'
import importlib.util, subprocess, sys, pathlib
sys.dont_write_bytecode = True
root = pathlib.Path(sys.argv[1])
def load(name, rel):
    spec = importlib.util.spec_from_file_location(name, root / rel)
    mod = importlib.util.module_from_spec(spec)
    sys.modules[name] = mod
    spec.loader.exec_module(mod)
    return mod
lint = load("backlog_lint", "development/scripts/backlog-lint.py")
scope = load("changed_scope", "development/scripts/changed-scope.py")
globs = set()
for p in (root / "development/backlog/stories").glob("*.md"):
    fm = lint.read_frontmatter(p.read_text(encoding="utf-8"))
    globs.update(fm.fields.get("paths", ()))
files = subprocess.run(["git", "-C", str(root), "ls-files"], capture_output=True, text=True, check=True).stdout.split("\n")
files = [f for f in files if f]
bad = []
for g in sorted(globs):
    if lint.glob_problem(g):
        continue
    for f in files:
        # the lint ignores case; the scope doesn't. They must agree on the
        # case-folded path, and the scope must never match more than the lint.
        lint_says = lint.globs_overlap(f, g)
        scope_says = scope.matches(f, g)
        if scope_says and not lint_says:
            bad.append((f, g, "scope matches, lint doesn't"))
        if lint_says and not scope_says and scope.matches(f.lower(), g.lower()) != lint_says:
            bad.append((f, g, "differ beyond case"))
if bad:
    print(bad[:10])
    sys.exit(1)
print(f"{len(globs)} globs x {len(files)} files agree")
PY
}

scenarios=(
    security_given_a_path_outside_every_glob_when_the_scope_is_checked_then_it_is_a_violation
    security_given_paths_with_glob_characters_when_the_scope_is_checked_then_they_are_violations
    security_given_a_path_differing_only_in_case_when_the_scope_is_checked_then_it_is_a_violation
    security_given_another_storys_files_when_the_scope_is_checked_then_they_are_violations
    security_given_a_new_story_file_for_the_same_id_when_the_story_path_is_known_then_it_is_a_violation
    security_given_a_glob_the_lint_refuses_in_the_story_when_the_scope_is_checked_then_it_refuses_the_story
    given_in_scope_paths_when_the_scope_is_checked_then_it_passes
    given_the_storys_own_files_when_the_scope_is_checked_then_they_are_allowed
    given_followups_when_the_scope_is_checked_then_it_is_always_allowed
    given_readiness_when_a_story_file_changes_and_only_the_generated_block_differs_then_it_is_allowed
    given_cargo_lock_when_a_cargo_toml_in_scope_changes_then_it_is_allowed_otherwise_not
    given_a_bare_folder_name_and_double_star_when_the_scope_is_checked_then_they_match_like_the_lint
    given_every_glob_in_the_backlog_and_every_tracked_file_when_matched_then_the_scope_and_the_lint_agree_apart_from_case
)
(($# > 0)) && scenarios=("$@")
run_suite scope "${scenarios[@]}"
