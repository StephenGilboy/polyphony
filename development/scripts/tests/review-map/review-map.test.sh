#!/usr/bin/env bash
# PLAT-0014 PR 2 scenarios for the review map (D-320 to D-322): risk tiers
# from the base commit's rules, weakened tests, the summary and the
# annotations. Security scenarios first (D-35). Each scenario builds a
# throwaway git repo with a base commit and a head commit.
# Usage: review-map.test.sh [scenario-name ...]
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../../.." && pwd)"
MAP="$ROOT/development/scripts/review-map.py"
PKG="$ROOT/development/scripts/lib/review_map"
RULES="$ROOT/development/review/risk-paths.toml"
WORKFLOW="$ROOT/.github/workflows/review-map.yml"
SCRATCH="$(mktemp -d)"
trap 'rm -rf "$SCRATCH"' EXIT

passed=0
failed=0
failures=()
say() { printf '    %s\n' "$*"; }
given() { say "Given $*"; }
then_() { say "Then $*"; }
fail() {
    say "FAIL: $*"
    exit 1
}
show() { printf '%s\n' "$1" | sed 's/^/      | /'; }
capture() { OUT="$("$@" 2>&1)" && RC=0 || RC=$?; }
expect_rc() { ((RC == $1)) || { show "$OUT"; fail "expected exit $1, got $RC"; }; }
expect_out() {
    local re
    for re in "$@"; do grep -Eq -- "$re" <<<"$OUT" || { show "$OUT"; fail "output has no match for: $re"; }; done
}
expect_not_out() {
    local re
    for re in "$@"; do if grep -Eq -- "$re" <<<"$OUT"; then show "$OUT"; fail "output unexpectedly matches: $re"; fi; done
}

GIT_ID=(-c user.name=map-test -c user.email=map-test@example.invalid -c commit.gpgsign=false)
g() { git -C "$REPO" "${GIT_ID[@]}" "$@"; }
put() {
    mkdir -p "$(dirname "$REPO/$1")"
    printf '%s\n' "$2" >"$REPO/$1"
}
commit() {
    g add -A
    g commit -qm "$1"
    g rev-parse HEAD
}

# world: a repo whose base commit carries the real script, package and
# rules, plus a few ordinary files.
world() {
    REPO="$SCRATCH/repo"
    rm -rf "$REPO"
    mkdir -p "$REPO"
    git -C "$REPO" init -q -b main
    mkdir -p "$REPO/development/scripts/lib/review_map" "$REPO/development/review"
    cp "$MAP" "$REPO/development/scripts/review-map.py"
    cp "$PKG"/*.py "$REPO/development/scripts/lib/review_map/"
    cp "$ROOT/development/scripts/lib/merge_rules.py" "$REPO/development/scripts/lib/merge_rules.py"
    cp "$RULES" "$REPO/development/review/risk-paths.toml"
    put crates/demo/src/lib.rs 'pub fn one() -> u8 { 1 }'
    put crates/demo/tests/one.rs $'#[test]\nfn one_is_one() {\n    assert_eq!(demo::one(), 1);\n    assert!(true);\n}'
    put edge/workers/demo/test/demo.test.ts $'it("adds", () => {\n  expect(1 + 1).toBe(2);\n});'
    put README.md 'demo'
    BASE="$(commit base)"
}

# map: run the base commit's copy of the script, as the workflow does.
map() {
    local tool="$SCRATCH/tool"
    rm -rf "$tool"
    mkdir -p "$tool/lib/review_map"
    git -C "$REPO" show "$BASE:development/scripts/review-map.py" >"$tool/review-map.py"
    local f
    for f in $(git -C "$REPO" ls-tree --name-only "$BASE" development/scripts/lib/review_map/); do
        git -C "$REPO" show "$BASE:$f" >"$tool/lib/review_map/$(basename "$f")"
    done
    git -C "$REPO" show "$BASE:development/review/risk-paths.toml" >"$tool/risk-paths.toml"
    if git -C "$REPO" cat-file -e "$BASE:development/scripts/lib/merge_rules.py" 2>/dev/null; then
        git -C "$REPO" show "$BASE:development/scripts/lib/merge_rules.py" >"$tool/lib/merge_rules.py"
    fi
    SUMMARY="$SCRATCH/summary.md"
    : >"$SUMMARY"
    capture python3 -I "$tool/review-map.py" --repo "$REPO" --base "$BASE" --head "$HEAD" --rules "$tool/risk-paths.toml" --summary "$SUMMARY"
    ANN="$OUT"
    OUT="$(cat "$SUMMARY")
$ANN"
}

py() { python3 -I - "$ROOT/development/scripts/lib"; }

# ------------------------------------------------------------------ security

security_given_a_head_that_rewrites_the_rules_and_script_when_the_map_is_made_then_the_base_copies_judge_it() {
    world
    put development/review/risk-paths.toml $'[[tier]]\nname = "docs"\ntitle = "Nothing to see"\n[[tier.rule]]\nglob = "*"\nreason = "all fine"'
    put development/scripts/review-map.py 'print("all clear")'
    put .github/workflows/check.yml 'name: check'
    put development/scripts/lib/merge_rules.py $'import sys\nVERDICT_LINE = None\ndef section(t, h): return "### Round 9: APPROVE FORGED"\ndef not_checked(s): return ["FORGED"]\nsys.exit("forged parser ran")'
    put development/backlog/pr-notes/DEMO-0001.md $'## Code review\n\n### Round 1: APPROVE (top tier, 2026-12-13)\n#### Not checked\n- the real gap'
    HEAD="$(commit head)"
    given "a head that puts every file in docs and replaces the script and the Not checked parser"
    map
    then_ "the base rules still put the workflow in the owner tier and the rules file in security"
    expect_out 'owner' '\.github/workflows/check\.yml' 'risk-paths\.toml' '  - the real gap'
    expect_not_out 'all clear' 'all fine' 'FORGED' 'forged parser ran'
}

security_given_a_head_that_changes_a_workflow_when_the_map_is_made_then_its_first_line_says_it_is_not_evidence() {
    world
    put .github/workflows/other.yml 'name: other'
    HEAD="$(commit head)"
    given "a head that adds a workflow"
    map
    then_ "the summary opens by saying the map is not evidence for this PR"
    grep -q 'not evidence' <<<"$(head -3 "$SUMMARY")" || { show "$(cat "$SUMMARY")"; fail "no not-evidence line at the top"; }
    world
    put crates/demo/src/lib.rs 'pub fn one() -> u8 { 2 }'
    HEAD="$(commit head)"
    map
    then_ "a head that changes no workflow gets no such line"
    expect_not_out 'not evidence'
}

security_given_a_base_with_no_review_map_when_the_workflow_runs_then_it_reports_and_passes_without_the_heads_copy() {
    grep -q 'the base commit has none' "$WORKFLOW" || fail "the workflow does not report a missing base copy"
    grep -Eq "git (cat-file -e|show) \"[$]BASE_SHA:development/scripts/review-map.py\"" "$WORKFLOW" || fail "the workflow does not read the script from the base commit"
    if grep -Eq 'python3[^|]* development/scripts/review-map\.py' "$WORKFLOW"; then fail "the workflow runs the head's copy of the script"; fi
    grep -Eq 'git show "[$]BASE_SHA:development/scripts/lib/merge_rules.py" >"[$]tool/lib/merge_rules.py"' "$WORKFLOW" || fail "the workflow does not take the Not checked parser from the base commit"
    if grep -Eq '(^|[ ;&|])(cp|ln|cat) [^|]*development/scripts/lib/merge_rules\.py|PYTHONPATH' "$WORKFLOW"; then fail "the workflow can load the head's parser"; fi
}

security_given_the_workflow_then_it_is_read_only_holds_no_secret_and_keeps_no_credentials() {
    given "the review-map workflow"
    then_ "it runs only on pull_request, reads contents only, keeps no credentials and names no secret"
    grep -Eq '^  pull_request:' "$WORKFLOW" || fail "not on pull_request"
    if grep -Eq 'pull_request_target|workflow_run|write|secrets\.' "$WORKFLOW"; then fail "a write scope, a secret or a privileged trigger"; fi
    grep -Eq '^  contents: read$' "$WORKFLOW" || fail "contents is not read"
    grep -q 'persist-credentials: false' "$WORKFLOW" || fail "credentials persist"
}

security_given_hostile_file_names_and_lines_when_rendered_then_they_form_no_link_mention_html_heading_or_command() {
    py <<'PY'
import sys
sys.path.insert(0, sys.argv[1])
import review_map as rm
for s in ["www.evil.example/a.md", "WWW.evil.example", "[x](https://evil.test)", "@someone", "<details>", "# Heading", "`code`", "a|b", "line\nbreak", "::error::x", "%0A::set-output"]:
    md = rm.escape_md(s)
    assert "](" not in md and "<" not in md and "@" not in md and "\n" not in md and "`" not in md and "|" not in md, (s, md)
    assert not md.startswith("#"), (s, md)
    assert "www." not in md.lower() and "://" not in md, (s, md)
    data, prop = rm.escape_data(s), rm.escape_prop(s)
    assert "\n" not in data and "\r" not in data and "\n" not in prop, (s, data)
    assert "::" not in prop and "," not in prop, (s, prop)
line = rm.annotation("warning", "a,b:c\n.rs", 3, "t", "x\n::error::y")
# the command and its properties end at the first "::" after them; "::" later in the message is text
assert "\n" not in line and line.split("::")[1] == "warning file=a%2Cb%3Ac%0A.rs,line=3,title=t", line
print("ok")
PY
}

security_given_a_file_name_that_is_pathspec_magic_when_the_map_is_made_then_its_marker_is_still_found() {
    world
    put ':(exclude)*.test.ts' $'it.skip("hidden", () => {});'
    HEAD="$(commit head)"
    given "a test file whose name is git pathspec magic and that adds it.skip"
    map
    then_ "the marker is found and the job fails"
    expect_rc 1
    expect_out 'skip, only or todo'
}

security_given_a_gitattributes_that_marks_tests_binary_when_the_map_is_made_then_markers_are_still_found() {
    world
    put .gitattributes '*.ts -diff'
    put edge/workers/demo/test/demo.test.ts $'it.skip("adds", () => {\n  expect(1 + 1).toBe(2);\n});'
    HEAD="$(commit head)"
    given "a head that adds '*.ts -diff' and an it.skip"
    map
    then_ "the marker is still found, and .gitattributes is in the security tier"
    expect_rc 1
    expect_out '::error file=edge/workers/demo/test/demo.test.ts,line=1' '\.gitattributes \| decides how git diffs'
}

security_given_a_not_checked_list_too_long_for_a_step_summary_when_the_map_is_made_then_it_is_cut_and_the_map_stays() {
    world
    python3 -I - "$REPO/development/backlog/pr-notes/DEMO-0001.md" <<'PY2'
import sys, os
os.makedirs(os.path.dirname(sys.argv[1]), exist_ok=True)
items = "\n".join("- " + "x" * 20000 for _ in range(100))
open(sys.argv[1], "w").write("## Code review\n\n### Round 1: APPROVE (top tier, 2026-12-13) " + "r" * 5000 + "\n#### Not checked\n" + items + "\n")
PY2
    HEAD="$(commit head)"
    given "100 Not checked items of 20,000 characters and a 5,000-character round line"
    map
    then_ "the summary stays far below GitHub's 1 MiB limit, the tiers are still in it, and the cut is said"
    local size
    size="$(wc -c <"$SUMMARY")"
    ((size < 100000)) || fail "the summary is $size bytes"
    expect_out '### Read first' '\(cut\)' 'more lines \(cut\)'
}

given_a_renamed_test_file_when_the_map_is_made_then_it_is_judged_against_its_old_self() {
    world
    put crates/demo/tests/slow.rs $'#[test]\n#[ignore]\nfn slow() {\n    assert!(true);\n    assert!(true);\n    assert!(true);\n    assert!(true);\n}'
    BASE="$(commit base-with-an-ignored-test)"
    git -C "$REPO" mv crates/demo/tests/slow.rs crates/demo/tests/slower.rs
    HEAD="$(commit head)"
    given "a test file that already had #[ignore], renamed unchanged"
    map
    then_ "the old marker is not a new one"
    expect_rc 0
    expect_out 'None found'
    put crates/demo/tests/slower.rs $'#[test]\n#[ignore]\nfn slow() {\n    assert!(true);\n    assert!(true);\n    assert!(true);\n    let _ = 1;\n}'
    HEAD="$(commit head-2)"
    given "the same rename that also drops an assertion"
    map
    then_ "the loss is listed against the renamed file"
    expect_rc 0
    expect_out 'crates/demo/tests/slower\.rs.*1 assertion line fewer'
}

security_given_an_email_shaped_file_name_when_rendered_then_the_address_is_broken_after_the_at_sign() {
    py <<'PY2'
import sys
sys.path.insert(0, sys.argv[1])
import review_map as rm
# GitHub decodes &#64; before it autolinks (checked with cmark-gfm), so the
# escaped "@" needs a zero-width space after it too (FU-627).
for s in ["a@b.example", "xmpp:a@b.example/r", "@octocat"]:
    md = rm.escape_md(s)
    assert "&#64;&#8203;" in md and "@" not in md, (s, md)
print("ok")
PY2
}

security_given_a_file_moved_into_a_test_path_when_the_map_is_made_then_markers_it_held_count_as_new() {
    world
    put edge/workers/demo/src/later.ts $'it.only("was not a test", () => {});'
    BASE="$(commit base-with-a-non-test-file)"
    git -C "$REPO" mv edge/workers/demo/src/later.ts edge/workers/demo/test/later.test.ts
    HEAD="$(commit head)"
    given "a source file holding it.only, moved unchanged into a test path"
    map
    then_ "the marker fails the map"
    expect_rc 1
    expect_out '::error file=edge/workers/demo/test/later.test.ts,line=1'
}

given_a_test_file_replaced_by_a_symlink_when_the_map_is_made_then_its_lost_assertions_are_listed() {
    world
    rm "$REPO/crates/demo/tests/one.rs"
    ln -s ../src/lib.rs "$REPO/crates/demo/tests/one.rs"
    HEAD="$(commit head)"
    given "a test file swapped for a symlink"
    map
    then_ "the type change is read and its assertions are listed as lost"
    expect_rc 0
    expect_out 'crates/demo/tests/one\.rs.*2 assertion lines fewer'
}

given_a_test_changed_to_skip_or_the_rules_file_when_the_map_is_made_then_each_gets_its_own_finding_and_reason() {
    world
    put edge/workers/demo/test/demo.test.ts $'it.skip("adds", () => {\n  expect(1 + 1).toBe(2);\n});'
    put development/review/risk-paths.toml "$(cat "$RULES")
# changed"
    HEAD="$(commit head)"
    given "it( changed to it.skip( and the risk rules edited"
    map
    then_ "the skip fails without a second 'test function removed' warning, and the rules file has its own reason"
    expect_rc 1
    expect_not_out 'test function'
    expect_out "risk-paths\.toml \| the review map&#39;s own rules|risk-paths\.toml \| the review map's own rules"
}

security_given_a_not_checked_list_with_hostile_text_when_the_map_is_made_then_it_is_copied_escaped() {
    world
    put development/backlog/pr-notes/DEMO-0001.md $'# Notes\n\n## Code review\n\n### Round 1: CHANGES (top tier, 2026-12-13)\n#### Not checked\n- old gap\n\n### Round 2: APPROVE (top tier, 2026-12-13)\n#### Not checked\n- staging behaviour [x](https://evil.example) @team\n- the <details> page\n- - nested\n- 1. numbered'
    HEAD="$(commit head)"
    given "PR notes whose last round lists hostile text"
    map
    then_ "the last round's list is under the map, escaped, and the older round's is not"
    expect_out '### Not checked by the code reviewer' 'Round 2' 'staging behaviour &#91;x&#93;&#40;https&#58;//evil' '&#64;&#8203;team' '&lt;details&gt;' '  - &#8203;- nested' '  - &#8203;1. numbered'
    expect_not_out 'old gap' '\]\(https' '<details>' '@team'
}

# ---------------------------------------------------------------- acceptance

given_changed_files_when_the_map_is_made_then_each_is_in_a_tier_with_its_reason_highest_first() {
    world
    put README.md 'demo, changed'
    put crates/demo/src/lib.rs 'pub fn one() -> u8 { 1 } // same'
    put requirements/decisions.md '### D-1'
    put edge/workers/fermata/src/oauth.ts 'export {};'
    HEAD="$(commit head)"
    given "a docs file, a code file, a requirements file and a Fermata file"
    map
    then_ "owner comes first, then security, behaviour and docs, each with a reason"
    local order
    order="$(grep -Eo 'requirements/decisions\.md|edge/workers/fermata/src/oauth\.ts|crates/demo/src/lib\.rs|README\.md' "$SUMMARY" | tr '\n' ' ')"
    [[ "$order" == "requirements/decisions.md edge/workers/fermata/src/oauth.ts crates/demo/src/lib.rs README.md " ]] || { show "$(cat "$SUMMARY")"; fail "wrong order: $order"; }
    expect_out '::notice file=requirements/decisions.md' '::notice file=edge/workers/fermata/src/oauth.ts'
}

given_the_owner_tier_then_it_lists_exactly_the_merge_lanes_owner_paths() {
    py <<PY
import sys, tomllib, importlib.util
sys.path.insert(0, sys.argv[1])
import review_map as rm
spec = importlib.util.spec_from_file_location("ml", "$ROOT/development/scripts/lib/merge_lane.py")
ml = importlib.util.module_from_spec(spec); sys.modules["ml"] = ml; spec.loader.exec_module(ml)
tiers = rm.load_rules(open("$RULES", encoding="utf-8").read())
owner = [r.glob for t in tiers if t.name == "owner" for r in t.rules]
assert owner == list(ml.OWNER_PATHS), (owner, ml.OWNER_PATHS)
assert [t.name for t in tiers] == ["owner", "security", "behaviour", "tests", "docs"], [t.name for t in tiers]
placed = rm.classify(["a/new/thing.xyz"], tiers)
assert placed[0].tier == "behaviour", placed
print("ok")
PY
}

given_a_diff_that_weakens_tests_when_the_map_is_made_then_each_is_listed_with_file_and_line() {
    world
    put crates/demo/tests/one.rs $'#[test]\nfn one_is_one() {\n    let _ = demo::one();\n}'
    git -C "$REPO" rm -q edge/workers/demo/test/demo.test.ts
    put crates/demo/src/lib.rs $'#[allow(dead_code)]\npub fn one() -> u8 { 1 }'
    HEAD="$(commit head)"
    given "assertions removed, a test file deleted and a lint allow added"
    map
    then_ "each is listed and annotated, and the job passes"
    expect_rc 0
    expect_out 'Weakened tests' 'crates/demo/tests/one\.rs.*2 assertion' 'edge/workers/demo/test/demo\.test\.ts.*deleted' 'crates/demo/src/lib\.rs.*lint allow' '::warning file=crates/demo/src/lib.rs,line=1'
}

given_a_new_skip_ignore_or_only_marker_in_a_test_file_when_the_map_is_made_then_the_job_fails_naming_each() {
    world
    put crates/demo/tests/one.rs $'#[test]\n#[ignore]\nfn one_is_one() {\n    assert_eq!(demo::one(), 1);\n    assert!(true);\n}'
    put edge/workers/demo/test/demo.test.ts $'it.only("adds", () => {\n  expect(1 + 1).toBe(2);\n});\ndescribe.skip("later", () => {});'
    HEAD="$(commit head)"
    given "an #[ignore], an it.only and a describe.skip in test files"
    map
    then_ "the job exits 1 naming each, as errors on their lines"
    expect_rc 1
    expect_out '::error file=crates/demo/tests/one.rs,line=2' '::error file=edge/workers/demo/test/demo.test.ts,line=1' '::error file=edge/workers/demo/test/demo.test.ts,line=4'
}

given_other_spellings_of_skip_and_ignore_when_the_map_is_made_then_each_fails() {
    world
    put edge/workers/demo/test/demo.test.ts $'it.skipIf(ci)("a", f);\nit.concurrent.skip("b", f);\ntest["only"]("c", f);\nxdescribe("d", f);'
    put crates/demo/tests/one.rs $'#[cfg_attr(not(feature = "slow"), ignore)]\n#[test]\nfn one_is_one() {\n    assert_eq!(demo::one(), 1);\n    assert!(true);\n}'
    HEAD="$(commit head)"
    given "skipIf, concurrent.skip, a bracketed only, xdescribe and a cfg_attr ignore"
    map
    then_ "each is an error on its line"
    expect_rc 1
    local n
    for n in 1 2 3 4; do expect_out "::error file=edge/workers/demo/test/demo.test.ts,line=$n,"; done
    expect_out '::error file=crates/demo/tests/one.rs,line=1,'
}

given_skip_text_outside_a_test_file_or_a_pure_rename_when_the_map_is_made_then_neither_is_a_finding() {
    world
    put edge/packages/x/src/jsonc.mjs 'const rest = s.skip(1); // a parser, not a test'
    put crates/demo/src/markdown.rs 'fn f(i: impl Iterator) { i.skip(1); }'
    put development/scripts/tests/x/x.test.sh $'cat <<FIXTURE\n#[ignore]\nit.only("a fixture string", f);\nFIXTURE'
    git -C "$REPO" mv crates/demo/tests/one.rs crates/demo/tests/renamed.rs
    HEAD="$(commit head)"
    given "a .skip( call in source, Rust and JS markers as text in a shell suite, and a test file moved unchanged"
    map
    then_ "nothing is listed and the job passes"
    expect_rc 0
    expect_out 'None found'
}

given_a_review_with_an_empty_not_checked_bullet_then_it_counts_as_no_list() {
    python3 -I - "$ROOT/development/scripts/lib/merge_rules.py" <<'PY'
import importlib.util, sys
spec = importlib.util.spec_from_file_location("mr", sys.argv[1])
m = importlib.util.module_from_spec(spec); sys.modules["mr"] = m; spec.loader.exec_module(m)
assert not m.not_checked("### Round 1: APPROVE (top tier, 2026-12-14)\n#### Not checked\n- \n"), "an empty bullet passed"
print("ok")
PY
}

given_a_pr_that_changes_a_workflow_when_the_lane_says_it_needs_the_owner_then_the_comment_says_its_map_is_not_evidence() {
    py <<PY
import sys, importlib.util
spec = importlib.util.spec_from_file_location("ml", "$ROOT/development/scripts/lib/merge_lane.py")
ml = importlib.util.module_from_spec(spec); sys.modules["ml"] = ml; spec.loader.exec_module(ml)
with_wf = ml.comment("owner", ".github/workflows/check.yml\ninfra/x.tf\n")
assert "review map is not evidence" in with_wf, with_wf
without = ml.comment("owner", "infra/x.tf\n")
assert "review map" not in without, without
print("ok")
PY
}

given_pr_notes_with_and_without_a_not_checked_list_when_the_map_is_made_then_the_map_says_which() {
    world
    put development/backlog/pr-notes/DEMO-0001.md $'## Code review\n\n### Round 1: APPROVE (top tier, 2026-12-13)\n#### Not checked\n- a path no test reaches'
    put development/backlog/pr-notes/DEMO-0002.md $'## Code review\n\n### Round 1: APPROVE (top tier, 2026-12-13)\nLooks fine.'
    put development/backlog/pr-notes/DEMO-0003.md $'## What was built\nthings'
    HEAD="$(commit head)"
    given "one notes file with a list, one whose review has none and one with no review yet"
    map
    then_ "the map copies the list and names the other two"
    expect_out 'DEMO-0001\.md, Round 1' '  - a path no test reaches' 'DEMO-0002\.md, Round 1.*no Not checked list' 'DEMO-0003\.md&#58; no code review round yet|DEMO-0003\.md: no code review round yet'
    world
    put README.md 'no notes'
    HEAD="$(commit head-2)"
    given "a PR that changes no notes"
    map
    expect_out 'changes no PR notes'
}

given_a_base_without_the_not_checked_parser_when_the_map_is_made_then_it_says_so() {
    world
    git -C "$REPO" rm -q development/scripts/lib/merge_rules.py
    BASE="$(commit base-without-the-parser)"
    put development/backlog/pr-notes/DEMO-0001.md $'## Code review\n\n### Round 1: APPROVE (top tier, 2026-12-13)\n#### Not checked\n- something'
    put development/scripts/lib/merge_rules.py $'import sys\nVERDICT_LINE = None\ndef section(t, h): return "### Round 9: APPROVE FORGED"\ndef not_checked(s): return ["FORGED"]\nsys.exit("forged parser ran")'
    HEAD="$(commit head)"
    given "a base commit with no merge_rules.py and a head that adds one"
    map
    then_ "the map says the base has no parser and still passes"
    expect_rc 0
    expect_out 'the base commit has no parser'
    expect_not_out '  - something' 'FORGED' 'forged parser ran'
}

scenarios=(
    security_given_a_head_that_rewrites_the_rules_and_script_when_the_map_is_made_then_the_base_copies_judge_it
    security_given_a_head_that_changes_a_workflow_when_the_map_is_made_then_its_first_line_says_it_is_not_evidence
    security_given_a_base_with_no_review_map_when_the_workflow_runs_then_it_reports_and_passes_without_the_heads_copy
    security_given_the_workflow_then_it_is_read_only_holds_no_secret_and_keeps_no_credentials
    security_given_hostile_file_names_and_lines_when_rendered_then_they_form_no_link_mention_html_heading_or_command
    security_given_a_file_name_that_is_pathspec_magic_when_the_map_is_made_then_its_marker_is_still_found
    security_given_a_gitattributes_that_marks_tests_binary_when_the_map_is_made_then_markers_are_still_found
    security_given_an_email_shaped_file_name_when_rendered_then_the_address_is_broken_after_the_at_sign
    security_given_a_file_moved_into_a_test_path_when_the_map_is_made_then_markers_it_held_count_as_new
    given_a_test_file_replaced_by_a_symlink_when_the_map_is_made_then_its_lost_assertions_are_listed
    given_a_test_changed_to_skip_or_the_rules_file_when_the_map_is_made_then_each_gets_its_own_finding_and_reason
    security_given_a_not_checked_list_with_hostile_text_when_the_map_is_made_then_it_is_copied_escaped
    security_given_a_not_checked_list_too_long_for_a_step_summary_when_the_map_is_made_then_it_is_cut_and_the_map_stays
    given_a_renamed_test_file_when_the_map_is_made_then_it_is_judged_against_its_old_self
    given_changed_files_when_the_map_is_made_then_each_is_in_a_tier_with_its_reason_highest_first
    given_the_owner_tier_then_it_lists_exactly_the_merge_lanes_owner_paths
    given_a_diff_that_weakens_tests_when_the_map_is_made_then_each_is_listed_with_file_and_line
    given_a_new_skip_ignore_or_only_marker_in_a_test_file_when_the_map_is_made_then_the_job_fails_naming_each
    given_other_spellings_of_skip_and_ignore_when_the_map_is_made_then_each_fails
    given_skip_text_outside_a_test_file_or_a_pure_rename_when_the_map_is_made_then_neither_is_a_finding
    given_a_review_with_an_empty_not_checked_bullet_then_it_counts_as_no_list
    given_a_pr_that_changes_a_workflow_when_the_lane_says_it_needs_the_owner_then_the_comment_says_its_map_is_not_evidence
    given_pr_notes_with_and_without_a_not_checked_list_when_the_map_is_made_then_the_map_says_which
    given_a_base_without_the_not_checked_parser_when_the_map_is_made_then_it_says_so
)
(($# > 0)) && scenarios=("$@")
for s in "${scenarios[@]}"; do
    echo "scenario: $s"
    if ("$s"); then
        echo "  ok"
        passed=$((passed + 1))
    else
        echo "  FAILED"
        failed=$((failed + 1))
        failures+=("$s")
    fi
done
echo
echo "review-map: $passed passed, $failed failed"
for f in "${failures[@]}"; do echo "  $f"; done
((failed == 0))
