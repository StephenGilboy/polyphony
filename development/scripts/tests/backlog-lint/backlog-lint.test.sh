#!/usr/bin/env bash
# PLAT-0003 scenarios for the backlog lint (development/scripts/backlog-lint.py).
# Security scenarios first (D-35), then acceptance. Each scenario copies the
# tiny valid backlog in fixtures/base/ to a scratch folder, changes one thing,
# runs the lint on it with --root, and checks the exit code and that the
# finding names the file and the rule (`<path>: <rule>: <detail>`), so a
# refusal for some other reason can't pass.
# Needs python3 (3.11+), as the gate does. Usage: backlog-lint.test.sh [scenario-name ...]
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../../.." && pwd)"
LINT="$ROOT/development/scripts/backlog-lint.py"
FIX="$ROOT/development/scripts/tests/backlog-lint/fixtures"
SCRATCH="$(mktemp -d)"
trap 'rm -rf "$SCRATCH"' EXIT

STORIES=development/backlog/stories
PLANS=development/backlog/plans
READINESS=development/backlog/readiness.md

passed=0
failed=0
failures=()

say() { printf '    %s\n' "$*"; }
given() { say "Given $*"; }
when() { say "When $*"; }
then_() { say "Then $*"; }

# Scenarios run in a subshell; exit ends only the scenario.
fail() {
    say "FAIL: $*"
    exit 1
}

show() { printf '%s\n' "$1" | sed 's/^/      | /'; }

# A fresh copy of the base fixture; prints its path.
backlog() {
    local d="$SCRATCH/$1"
    rm -rf "$d"
    mkdir -p "$d"
    cp -R "$FIX/base/." "$d/"
    printf '%s' "$d"
}

# Runs the lint on a backlog; prints its output (stdout and stderr).
lint() {
    local dir="$1"
    shift
    python3 -I "$LINT" --root "$dir" "$@" 2>&1
}

# Expects the lint to exit 1 with a finding matching each extended regex.
# Usage: expect_finding <dir> <regex>... [-- <lint args>...]
expect_finding() {
    local dir="$1" out rc re
    shift
    local res=() args=()
    while (($# > 0)) && [[ "$1" != "--" ]]; do res+=("$1"); shift; done
    (($# > 0)) && { shift; args=("$@"); }
    out="$(lint "$dir" "${args[@]}")" && rc=0 || rc=$?
    if ((rc != 1)); then
        show "$out"
        fail "expected exit 1 (findings), got $rc"
    fi
    for re in "${res[@]}"; do
        if ! grep -Eq -- "$re" <<<"$out"; then
            show "$out"
            fail "no finding matches: $re"
        fi
    done
}

# Expects no finding matching the regex (other findings may exist).
expect_no_finding() {
    local dir="$1" re="$2" out
    out="$(lint "$dir")" || true
    if grep -Eq -- "$re" <<<"$out"; then
        show "$out"
        fail "unexpected finding: $re"
    fi
}

# Expects the backlog to be clean once the table is regenerated: --write
# succeeds (it refuses while any other finding exists) and the lint then
# exits 0.
expect_clean() {
    local dir="$1" out rc
    out="$(lint "$dir" --write)" && rc=0 || rc=$?
    ((rc == 0)) || { show "$out"; fail "--write exited $rc"; }
    out="$(lint "$dir")" && rc=0 || rc=$?
    ((rc == 0)) || { show "$out"; fail "lint exited $rc after --write"; }
}

# Prints a table cell with its \n and \uXXXX escapes turned into characters
# (Python, not printf %b, which older bash reads without \u).
unescape() {
    python3 -I -c 'import sys; sys.stdout.write(sys.argv[1].encode("ascii").decode("unicode_escape"))' "$1"
}

# Replaces exact text in a file; the text must be there.
replace_in() {
    python3 -I -c '
import sys
p, old, new = sys.argv[1], sys.argv[2], sys.argv[3]
s = open(p, encoding="utf-8").read()
if old not in s:
    sys.exit(f"replace_in: {old!r} not in {p}")
open(p, "w", encoding="utf-8").write(s.replace(old, new, 1))
' "$@"
}

# Removes a frontmatter key's line and any list items under it.
drop_key() {
    python3 -I -c '
import sys
p, key = sys.argv[1], sys.argv[2]
out, skipping = [], False
for line in open(p, encoding="utf-8").read().split("\n"):
    if line.startswith(key + ":"):
        skipping = True
        continue
    if skipping and line.startswith("  - "):
        continue
    skipping = False
    out.append(line)
open(p, "w", encoding="utf-8").write("\n".join(out))
' "$@"
}

# Writes a story. Usage: story <dir> <id> <wave> <context> <paths, comma
# separated> [depends_on list] [extra frontmatter lines]
story() {
    local dir="$1" id="$2" wave="$3" context="$4" paths="$5" deps="${6:-}" extra="${7:-}"
    local f="$dir/$STORIES/$id-extra.md" p
    {
        printf -- '---\nid: %s\ncontext: %s\nepic: TST\ntitle: Story %s\ntype: platform\nwave: %s\n' "$id" "$context" "$id" "$wave"
        printf 'branch: story/%s-extra\nmodel_tier: mid\npaths:\n' "$id"
        IFS=',' read -ra ps <<<"$paths"
        for p in "${ps[@]}"; do printf '  - %s\n' "$p"; done
        printf 'depends_on: [%s]\ndecisions: []\nblocked_by_oq: []\n' "$deps"
        printf 'acceptance:\n  - "it works"\n'
        case "$context" in
            Contract | Gateway | Access | Motif) printf 'security:\n  - "Given an attacker, then it fails closed"\n' ;;
        esac
        printf 'tasks:\n  - do it\n'
        [[ -n "$extra" ]] && printf '%s\n' "$extra"
        printf -- '---\n\n## Intent\nA story added by a scenario.\n'
    } >"$f"
}

# ---------------------------------------------------------------- security

security_given_a_story_or_plan_the_lint_cant_read_when_the_gate_runs_then_it_fails_naming_the_file() {
    local b
    given "a story with no frontmatter, a duplicate key, a tab, a CR, bytes that aren't UTF-8, a misspelt key or a misnamed file"
    when "the lint runs"
    then_ "each fails naming the file, and none is skipped"
    b="$(backlog nofm)"
    printf '## Intent\nNo frontmatter.\n' >"$b/$STORIES/TST-0005-nofm.md"
    expect_finding "$b" "^$STORIES/TST-0005-nofm\.md: frontmatter: "
    b="$(backlog dupkey)"
    replace_in "$b/$STORIES/TST-0001-first.md" "context: Platform" $'context: Platform\ncontext: Contract'
    expect_finding "$b" "^$STORIES/TST-0001-first\.md: frontmatter: .*duplicate key context"
    b="$(backlog tab)"
    replace_in "$b/$STORIES/TST-0001-first.md" "title: First story" $'title:\tFirst story'
    expect_finding "$b" "^$STORIES/TST-0001-first\.md: frontmatter: .*tab"
    b="$(backlog cr)"
    replace_in "$b/$STORIES/TST-0001-first.md" "title: First story" $'title: First story\r'
    expect_finding "$b" "^$STORIES/TST-0001-first\.md: frontmatter: .*CR"
    b="$(backlog utf8)"
    printf -- '---\nid: TST-0005\ntitle: \xff\xfe\n---\n' >"$b/$STORIES/TST-0005-bytes.md"
    expect_finding "$b" "^$STORIES/TST-0005-bytes\.md: frontmatter: .*UTF-8"
    b="$(backlog misspelt)"
    replace_in "$b/$STORIES/TST-0002-second.md" "security:" "secruity:"
    expect_finding "$b" "^$STORIES/TST-0002-second\.md: unknown-field: secruity" "^$STORIES/TST-0002-second\.md: security-missing: "
    b="$(backlog misnamed)"
    mv "$b/$STORIES/TST-0001-first.md" "$b/$STORIES/TST-0001.md"
    expect_finding "$b" "^$STORIES/TST-0001\.md: file-name: "
    b="$(backlog wrongid)"
    mv "$b/$STORIES/TST-0001-first.md" "$b/$STORIES/TST-0007-first.md"
    expect_finding "$b" "^$STORIES/TST-0007-first\.md: file-name: "
    b="$(backlog planfm)"
    printf '# Plan with no frontmatter\n' >"$b/$PLANS/TST-0002.md"
    expect_finding "$b" "^$PLANS/TST-0002\.md: frontmatter: "
    given "a control character (C0, DEL, C1 such as U+0085), a Unicode line or paragraph separator, or U+FFFE or U+FFFF inside a value, quoted or not"
    then_ "each fails naming the line: YAML would break the line there or refuse it"
    local cp quote
    for cp in 0001 001b 007f 0085 009b 2028 2029 fffe ffff; do
        for quote in '' '"'; do
            b="$(backlog "ctrl-$cp-${#quote}")"
            python3 -I -c '
import sys
p, cp, q = sys.argv[1], int(sys.argv[2], 16), sys.argv[3]
s = open(p, encoding="utf-8").read()
open(p, "w", encoding="utf-8").write(s.replace("title: First story", "title: " + q + "First" + chr(cp) + "story" + q, 1))
' "$b/$STORIES/TST-0001-first.md" "$cp" "$quote"
            expect_finding "$b" "^$STORIES/TST-0001-first\.md: frontmatter: line 5: .*U\+${cp^^}"
        done
    done
}

security_given_a_file_folder_or_symlink_that_isnt_a_markdown_story_or_plan_when_the_gate_runs_then_it_fails() {
    local b d
    given "a non-Markdown file, a folder or a symlink (tracked or not) in stories/, plans/ or epics/"
    when "the lint runs"
    then_ "each fails naming it: nothing in those folders hides from the lint"
    for d in "$STORIES" "$PLANS" development/backlog/epics; do
        b="$(backlog "txt-${d##*/}")"
        printf 'notes\n' >"$b/$d/notes.txt"
        expect_finding "$b" "^$d/notes\.txt: unexpected-file: "
        b="$(backlog "dir-${d##*/}")"
        mkdir "$b/$d/more"
        cp "$b/$STORIES/TST-0001-first.md" "$b/$d/more/"
        expect_finding "$b" "^$d/more: unexpected-file: "
        b="$(backlog "link-${d##*/}")"
        ln -s "../stories/TST-0001-first.md" "$b/$d/TST-0005-link.md"
        expect_finding "$b" "^$d/TST-0005-link\.md: unexpected-file: .*symlink"
        b="$(backlog "dangling-${d##*/}")"
        ln -s "nowhere.md" "$b/$d/TST-0005-gone.md"
        expect_finding "$b" "^$d/TST-0005-gone\.md: unexpected-file: .*symlink"
    done
}

security_given_frontmatter_with_yaml_tags_anchors_or_block_scalars_when_the_lint_reads_it_then_it_is_refused_and_nothing_is_evaluated() {
    local b marker="$SCRATCH/evaluated" name line
    given "frontmatter with a tag, an anchor, an alias, a block scalar, a flow map, a single-quoted or nested value"
    when "the lint reads it"
    then_ "each is refused naming the line, and nothing in it runs"
    while IFS='|' read -r name line; do
        b="$(backlog "yaml-$name")"
        replace_in "$b/$STORIES/TST-0001-first.md" "title: First story" "$line"
        expect_finding "$b" "^$STORIES/TST-0001-first\.md: frontmatter: line [0-9]+"
    done <<EOF
tag|title: !!python/object/apply:os.system ["touch $marker"]
anchor|title: &t First story
block|title: |-
folded|title: >
flowmap|title: {a: b}
single|title: 'First story'
nested|title:
EOF
    b="$(backlog yaml-tag-item)"
    replace_in "$b/$STORIES/TST-0001-first.md" "  - tools/one/**" "  - !!str tools/one/**"
    expect_finding "$b" "^$STORIES/TST-0001-first\.md: frontmatter: line [0-9]+"
    b="$(backlog yaml-alias)"
    replace_in "$b/$STORIES/TST-0001-first.md" "epic: TST" "epic: *t"
    expect_finding "$b" "^$STORIES/TST-0001-first\.md: frontmatter: line [0-9]+"
    b="$(backlog yaml-block)"
    replace_in "$b/$STORIES/TST-0001-first.md" "title: First story" $'title: |\n  First story'
    expect_finding "$b" "^$STORIES/TST-0001-first\.md: frontmatter: line [0-9]+"
    b="$(backlog yaml-nested)"
    replace_in "$b/$STORIES/TST-0001-first.md" "title: First story" $'title:\n  name: First story'
    expect_finding "$b" "^$STORIES/TST-0001-first\.md: frontmatter: line [0-9]+"
    [[ ! -e "$marker" ]] || fail "a YAML tag was evaluated"
}

security_given_a_paths_glob_the_overlap_check_cant_reason_about_when_the_gate_runs_then_it_fails() {
    local b g i=0
    given "a paths glob with ? [ ] { } or a backslash, a leading or trailing slash, an empty, . or .. segment, ** inside a segment, nothing at all, or whitespace at either end of it or of a segment"
    when "the lint runs"
    then_ "each fails instead of being treated as no overlap"
    for g in 'm/f?.md' 'm/f[ab].md' 'm/fa].md' 'm/{a,b}.md' 'm/a}.md' 'm/a\b.md' '/m/a.md' 'm/a/' 'm//a.md' 'm/./a.md' 'm/../a.md' 'm/a**/b' '""' '" m/a.md"' '"m/a.md "' '"m/ a.md"'; do
        i=$((i + 1))
        b="$(backlog "glob-$i")"
        story "$b" TST-0005 5 Platform "$g"
        expect_finding "$b" "^$STORIES/TST-0005-extra\.md: glob: "
    done
}

security_given_a_hand_edit_inside_the_generated_table_or_its_markers_removed_when_the_gate_runs_then_it_fails() {
    local b
    given "a hand edit inside the generated table"
    when "the lint runs"
    then_ "it fails: the table is not the stories' table"
    b="$(backlog handedit)"
    replace_in "$b/$READINESS" "| 0 | TST-0001 First story | now |" "| 0 | TST-0001 First story | whenever |"
    expect_finding "$b" "^$READINESS: table-drift: "
    given "readiness.md is a symlink to a file elsewhere, with a stale table"
    then_ "the lint fails naming it, and --write refuses and doesn't write through the link"
    b="$(backlog readinesslink)"
    replace_in "$b/$READINESS" "| 0 | TST-0001 First story | now |" "| 0 | TST-0001 First story | whenever |"
    mv "$b/$READINESS" "$SCRATCH/elsewhere.md"
    cp "$SCRATCH/elsewhere.md" "$SCRATCH/elsewhere.before"
    ln -s "$SCRATCH/elsewhere.md" "$b/$READINESS"
    expect_finding "$b" "^$READINESS: readiness: .*symlink"
    expect_finding "$b" "^$READINESS: readiness: .*symlink" -- --write
    cmp -s "$SCRATCH/elsewhere.md" "$SCRATCH/elsewhere.before" || fail "--write wrote through the symlink"
    given "the begin marker, the end marker, or both removed, or a marker repeated"
    then_ "each fails naming the markers, and --write refuses to guess"
    b="$(backlog nobegin)"
    replace_in "$b/$READINESS" "<!-- backlog-lint:begin: generated by development/scripts/backlog-lint.py --write; do not edit -->" ""
    expect_finding "$b" "^$READINESS: readiness: .*marker"
    expect_finding "$b" "^$READINESS: readiness: .*marker" -- --write
    b="$(backlog noend)"
    replace_in "$b/$READINESS" "<!-- backlog-lint:end -->" ""
    expect_finding "$b" "^$READINESS: readiness: .*marker"
    b="$(backlog twice)"
    printf '\n<!-- backlog-lint:end -->\n' >>"$b/$READINESS"
    expect_finding "$b" "^$READINESS: readiness: .*marker"
    b="$(backlog swapped)"
    python3 -I -c '
import sys
p = sys.argv[1]
s = open(p).read()
b = "<!-- backlog-lint:begin: generated by development/scripts/backlog-lint.py --write; do not edit -->"
e = "<!-- backlog-lint:end -->"
open(p, "w").write(s.replace(b, "@B@").replace(e, b).replace("@B@", e))
' "$b/$READINESS"
    expect_finding "$b" "^$READINESS: readiness: .*marker"
}

# -------------------------------------------------------------- acceptance

given_the_base_fixture_when_the_lint_runs_then_it_passes() {
    local b out
    given "the tiny valid backlog every other scenario changes one thing in"
    when "the lint runs"
    then_ "it exits 0 with no findings, so each failure below is caused by its one change"
    b="$(backlog clean)"
    out="$(lint "$b")" || { show "$out"; fail "the base fixture has findings"; }
    [[ -z "$out" ]] || { show "$out"; fail "the base fixture printed something"; }
}

given_a_story_missing_a_required_field_when_the_lint_runs_then_it_fails() {
    local b f
    given "a story without one of the template's fields (each in turn)"
    when "the lint runs"
    then_ "it fails naming the story and the field"
    for f in id context epic title type wave branch model_tier paths depends_on decisions blocked_by_oq acceptance tasks; do
        b="$(backlog "missing-$f")"
        drop_key "$b/$STORIES/TST-0002-second.md" "$f"
        expect_finding "$b" "^$STORIES/TST-0002-second\.md: missing-field: $f\$"
    done
    given "a story with an empty list where one is required, or a value of the wrong kind"
    b="$(backlog emptylist)"
    replace_in "$b/$STORIES/TST-0001-first.md" $'paths:\n  - tools/one/**' "paths: []"
    expect_finding "$b" "^$STORIES/TST-0001-first\.md: bad-value: paths"
    b="$(backlog badvalues)"
    replace_in "$b/$STORIES/TST-0001-first.md" "wave: 0" "wave: two"
    replace_in "$b/$STORIES/TST-0001-first.md" "model_tier: mid" "model_tier: low"
    replace_in "$b/$STORIES/TST-0001-first.md" "type: platform" "type: chore"
    expect_finding "$b" "^$STORIES/TST-0001-first\.md: bad-value: wave" "^$STORIES/TST-0001-first\.md: bad-value: model_tier" "^$STORIES/TST-0001-first\.md: bad-value: type"
    b="$(backlog emptysecurity)"
    replace_in "$b/$STORIES/TST-0002-second.md" $'security:\n  - "Given an attacker, when they try, then it fails closed"' "security: []"
    expect_finding "$b" "^$STORIES/TST-0002-second\.md: bad-value: security"
    given "an empty or blank quoted item in acceptance, tasks or security"
    then_ "each fails naming the story and the field"
    b="$(backlog emptyitems)"
    replace_in "$b/$STORIES/TST-0002-second.md" $'security:\n' $'security:\n  - ""\n'
    replace_in "$b/$STORIES/TST-0001-first.md" $'acceptance:\n' $'acceptance:\n  - "  "\n'
    replace_in "$b/$STORIES/TST-0001-first.md" $'tasks:\n' $'tasks:\n  - ""\n'
    expect_finding "$b" "^$STORIES/TST-0002-second\.md: bad-value: security has an empty item" "^$STORIES/TST-0001-first\.md: bad-value: acceptance has an empty item" "^$STORIES/TST-0001-first\.md: bad-value: tasks has an empty item"
}

given_a_template_with_a_field_the_lint_doesnt_know_when_the_lint_runs_then_it_fails() {
    local b
    given "STORY-TEMPLATE gains a field the lint doesn't check"
    when "the lint runs"
    then_ "it fails, so a template change can't silently loosen the lint"
    b="$(backlog template)"
    replace_in "$b/development/backlog/STORY-TEMPLATE.md" "depends_on: []" $'depends_on: []\nowner: <who>'
    expect_finding "$b" "^development/backlog/STORY-TEMPLATE\.md: template: .*owner"
}

given_a_depends_on_that_is_neither_written_nor_planned_when_the_lint_runs_then_it_fails() {
    local b
    given "a story that depends on a story only planned in its own epic"
    when "the lint runs"
    then_ "it passes"
    b="$(backlog planned)"
    story "$b" TST-0005 5 Platform "m/five/**" "TST-0009"
    expect_clean "$b"
    given "a story that depends on an id no story or epic has, an id only another prefix's epic names, or a prefix with no epic"
    then_ "each fails naming the story and the id"
    b="$(backlog unknown)"
    story "$b" TST-0005 5 Platform "m/five/**" "TST-0042"
    expect_finding "$b" "^$STORIES/TST-0005-extra\.md: depends-on: TST-0042"
    b="$(backlog otherepic)"
    story "$b" TST-0005 5 Platform "m/five/**" "OTH-0002"
    expect_finding "$b" "^$STORIES/TST-0005-extra\.md: depends-on: OTH-0002"
    b="$(backlog noepic)"
    story "$b" TST-0005 5 Platform "m/five/**" "NOP-0001"
    expect_finding "$b" "^$STORIES/TST-0005-extra\.md: depends-on: NOP-0001"
    given "two stories with the same id"
    b="$(backlog dupid)"
    sed 's/^id: TST-0003$/id: TST-0001/' "$b/$STORIES/TST-0003-third.md" >"$b/$STORIES/TST-0001-again.md"
    expect_finding "$b" "^$STORIES/TST-0001-again\.md: duplicate-id: TST-0001"
}

given_a_depends_on_cycle_when_the_lint_runs_then_it_fails_and_still_finishes() {
    local b out rc
    given "two stories that depend on each other, in the same wave and with overlapping paths"
    when "the lint runs (bounded by a timeout)"
    then_ "it reports the cycle, finishes, and reports no overlap (the order is meaningless)"
    b="$(backlog cycle)"
    story "$b" TST-0005 5 Platform "m/x/**" "TST-0006"
    story "$b" TST-0006 5 Platform "m/x/**" "TST-0005"
    out="$(timeout 20 python3 -I "$LINT" --root "$b" 2>&1)" && rc=0 || rc=$?
    ((rc == 1)) || { show "$out"; fail "expected exit 1, got $rc"; }
    grep -Eq "^$STORIES/TST-0005-extra\.md: cycle: TST-0005 -> TST-0006 -> TST-0005" <<<"$out" || { show "$out"; fail "no cycle finding"; }
    ! grep -q ': overlap: ' <<<"$out" || { show "$out"; fail "overlap reported despite the cycle"; }
    given "a story that depends on itself"
    b="$(backlog selfcycle)"
    story "$b" TST-0005 5 Platform "m/x/**" "TST-0005"
    expect_finding "$b" "^$STORIES/TST-0005-extra\.md: cycle: TST-0005 -> TST-0005"
}

given_a_story_listing_an_unknown_decision_or_open_question_when_the_lint_runs_then_it_fails() {
    local b
    given "a story that lists D-99, which requirements/decisions.md doesn't have"
    when "the lint runs"
    then_ "it fails naming the story and the id"
    b="$(backlog decision)"
    replace_in "$b/$STORIES/TST-0001-first.md" "decisions: [D-01]" "decisions: [D-01, D-99]"
    expect_finding "$b" "^$STORIES/TST-0001-first\.md: decision: D-99"
    given "a story that lists OQ-99, which requirements/open-questions.md doesn't have"
    b="$(backlog oq)"
    replace_in "$b/$STORIES/TST-0001-first.md" "blocked_by_oq: []" "blocked_by_oq: [OQ-99]"
    expect_finding "$b" "^$STORIES/TST-0001-first\.md: open-question: OQ-99"
}

given_decisions_and_follow_ups_in_their_own_files_when_the_lint_runs_then_it_checks_them() {
    local b
    given "the base fixture moved to one file per decision and follow-up (PLAT-0011)"
    when "the lint runs"
    then_ "it passes: stories' decisions and D-31's table are read from the files"
    b="$(backlog entries)"
    printf '# Follow-ups\n\n| Id | Follow-up | Picked up by | Status |\n| --- | --- | --- | --- |\n| FU-001 | A thing. | TST-0001 | open |\n' >"$b/development/backlog/followups.md"
    python3 -I "$ROOT/development/scripts/lib/number_ledger.py" split "$b" >/dev/null
    expect_clean "$b"
    given "a new ### D- entry or follow-up row added to the old files"
    then_ "each fails, naming the folder to add a file to"
    printf '\n### D-50 Late [PROPOSED]\nText.\n' >>"$b/requirements/decisions.md"
    printf '| FU-002 | Late. | TST-0001 | open |\n' >>"$b/development/backlog/followups.md"
    expect_finding "$b" "^requirements/decisions\.md: entry-file: .*requirements/decisions/"
    expect_finding "$b" "^development/backlog/followups\.md: entry-file: .*development/backlog/followups/"
    given "a file whose name doesn't carry its own number, or a number used twice"
    then_ "each fails naming the file"
    b="$(backlog entries2)"
    printf '# Follow-ups\n\n| Id | Follow-up | Picked up by | Status |\n| --- | --- | --- | --- |\n| FU-001 | A thing. | TST-0001 | open |\n' >"$b/development/backlog/followups.md"
    python3 -I "$ROOT/development/scripts/lib/number_ledger.py" split "$b" >/dev/null
    cp "$b"/requirements/decisions/D-0001-*.md "$b/requirements/decisions/D-0002-copy.md"
    cp "$b"/development/backlog/followups/FU-0001-*.md "$b/development/backlog/followups/FU-0001-again.md"
    printf 'x\n' >"$b/requirements/decisions/d-3.md"
    expect_finding "$b" "^requirements/decisions/D-0002-copy\.md: entry-file: the file must hold exactly one D-2 entry"
    expect_finding "$b" "^development/backlog/followups/FU-0001-.*\.md: entry-number: FU-1 is also"
    expect_finding "$b" "^requirements/decisions/d-3\.md: entry-file: name it D-"
}

given_a_follow_up_naming_its_release_when_the_lint_runs_then_the_release_must_be_one_story() {
    local b f
    given "follow-ups in their own files, one tied to a release with release: (PLAT-0022, D-371)"
    when "the lint runs"
    then_ "a release naming one written story passes"
    b="$(backlog release)"
    printf '# Follow-ups\n\n| Id | Follow-up | Picked up by | Status |\n| --- | --- | --- | --- |\n| FU-001 | A thing. | TST-0001 | open |\n' >"$b/development/backlog/followups.md"
    python3 -I "$ROOT/development/scripts/lib/number_ledger.py" split "$b" >/dev/null
    f="$(ls "$b"/development/backlog/followups/FU-0001-*.md)"
    replace_in "$f" "status:" "release: TST-0002
status:"
    expect_clean "$b"
    local n=0
    for line in "release: TST-0099" "release: TST-0001, TST-0002" "release: soon" 'release: ""' \
        "release:TST-0002" "release: 'TST-0002'" "release: TST-0002 " "release : TST-0002" \
        "Release: TST-0002" $'release: TST-0002\nrelease: TST-0001'; do
        n=$((n + 1))
        given "the line [$line], which numbers.sh index would not read as exactly one written story"
        then_ "it fails naming the file and release-followup"
        b="$(backlog "release-bad-$n")"
        printf '# Follow-ups\n\n| Id | Follow-up | Picked up by | Status |\n| --- | --- | --- | --- |\n| FU-001 | A thing. | TST-0001 | open |\n' >"$b/development/backlog/followups.md"
        python3 -I "$ROOT/development/scripts/lib/number_ledger.py" split "$b" >/dev/null
        f="$(ls "$b"/development/backlog/followups/FU-0001-*.md)"
        replace_in "$f" "status:" "$line
status:"
        expect_finding "$b" "^development/backlog/followups/FU-0001-.*\.md: release-followup: "
    done
}

given_a_done_story_with_a_follow_up_its_release_needs_when_the_lint_runs_then_only_an_open_one_is_refused() {
    local b f v line
    given "a done story and a follow-up that must close before its release (release:, D-371)"
    when "the lint runs"
    b="$(backlog donerelease)"
    printf '# Follow-ups\n\n| Id | Follow-up | Picked up by | Status |\n| --- | --- | --- | --- |\n| FU-001 | A thing. | TST-0001 | open |\n' >"$b/development/backlog/followups.md"
    python3 -I "$ROOT/development/scripts/lib/number_ledger.py" split "$b" >/dev/null
    f="$(ls "$b"/development/backlog/followups/FU-0001-*.md)"
    replace_in "$f" 'status: "open"' $'release: TST-0001\nstatus: "open"'
    then_ "an open one is refused, naming the story and the follow-up, and --write leaves the table alone"
    expect_finding "$b" "^$STORIES/TST-0001-first\.md: done-too-early: .*FU-001"
    expect_finding "$b" "^$STORIES/TST-0001-first\.md: done-too-early: .*FU-001" -- --write
    v='status: "open"'
    for line in 'status: "open: waits for a later PR"' 'status: open'; do
        replace_in "$f" "$v" "$line"
        v="$line"
        expect_finding "$b" "^$STORIES/TST-0001-first\.md: done-too-early: .*FU-001"
    done
    then_ "one whose status the reader doesn't know, or that has none, counts as open"
    for line in "status: 'open'" 'status: "Open"' 'status: " open"' 'status:  "open"' 'status : "open"' \
        'status: "partly done"' 'status: "reopened"' 'status: "undone"' 'status: "doneish"' 'status: ""' 'status:' 'note: "no status"'; do
        replace_in "$f" "$v" "$line"
        v="$line"
        expect_finding "$b" "^$STORIES/TST-0001-first\.md: done-too-early: .*FU-001"
    done
    then_ "a done, closed, moved or waived one passes"
    for line in 'status: "done (TST-0001)"' 'status: done' 'status: "closed: not needed"' 'status: "moved: FU-002"' \
        'status: "waived: Stephen 2026-12-14, not needed"'; do
        replace_in "$f" "$v" "$line"
        v="$line"
        expect_clean "$b"
    done
    then_ "an open one passes while its story isn't done"
    replace_in "$f" "$v" 'status: "open"'
    replace_in "$f" "release: TST-0001" "release: TST-0002"
    expect_clean "$b"
}

given_a_boundary_story_without_security_when_the_lint_runs_then_it_fails() {
    local b c
    given "a story in Contract, Gateway, Access or Motif with no security list (each in turn)"
    when "the lint runs"
    then_ "it fails naming the story"
    for c in Contract Gateway Access Motif; do
        b="$(backlog "nosec-$c")"
        replace_in "$b/$STORIES/TST-0002-second.md" "context: Contract" "context: $c"
        drop_key "$b/$STORIES/TST-0002-second.md" security
        expect_finding "$b" "^$STORIES/TST-0002-second\.md: security-missing: $c"
    done
    given "a Motif story with a security list"
    then_ "it passes (D-35)"
    b="$(backlog motif)"
    story "$b" TST-0005 5 Motif "m/motif/**"
    expect_clean "$b"
}

given_a_story_with_a_context_not_named_in_d31_platform_or_motif_when_the_lint_runs_then_it_fails() {
    local b
    given "a story whose context is Gateway2"
    when "the lint runs"
    then_ "it fails naming the story and the context"
    b="$(backlog ctx)"
    replace_in "$b/$STORIES/TST-0001-first.md" "context: Platform" "context: Gateway2"
    expect_finding "$b" "^$STORIES/TST-0001-first\.md: context: Gateway2"
    given "D-31's table names a context the lint doesn't allow"
    then_ "it fails, so a decision edit can't silently change the lint"
    b="$(backlog ctxtable)"
    replace_in "$b/requirements/decisions.md" "| Site | Overture | chat |" $'| Site | Overture | chat |\n| Melody | Coda | phrase |'
    expect_finding "$b" "^requirements/decisions\.md: contexts-table: Melody"
    given "D-31 has no context table"
    b="$(backlog notable)"
    replace_in "$b/requirements/decisions.md" "| Context | System | Its core words |" "| Name | System | Its core words |"
    expect_finding "$b" "^requirements/decisions\.md: contexts-table: "
}

given_a_story_with_no_intent_or_an_empty_one_when_the_lint_runs_then_it_fails() {
    local b
    given "a story with no Intent section, an empty one, or two"
    when "the lint runs"
    then_ "each fails naming the story"
    b="$(backlog nointent)"
    replace_in "$b/$STORIES/TST-0001-first.md" "## Intent" "## Purpose"
    expect_finding "$b" "^$STORIES/TST-0001-first\.md: intent: "
    b="$(backlog emptyintent)"
    replace_in "$b/$STORIES/TST-0001-first.md" "The first story, so the others have something to depend on." "  "
    expect_finding "$b" "^$STORIES/TST-0001-first\.md: intent: "
    b="$(backlog emptyintent-eof)"
    replace_in "$b/$STORIES/TST-0003-third.md" "Depends on a story that is only planned." ""
    expect_finding "$b" "^$STORIES/TST-0003-third\.md: intent: "
    b="$(backlog twointents)"
    printf '\n## Intent\nAgain.\n' >>"$b/$STORIES/TST-0001-first.md"
    expect_finding "$b" "^$STORIES/TST-0001-first\.md: intent: "
}

given_a_plan_for_a_story_that_doesnt_exist_or_missing_a_template_heading_when_the_lint_runs_then_it_fails() {
    local b
    given "a plan whose story doesn't exist"
    when "the lint runs"
    then_ "it fails naming the plan"
    b="$(backlog planunknown)"
    sed 's/^story: TST-0001$/story: TST-0042/' "$b/$PLANS/TST-0001.md" >"$b/$PLANS/TST-0042.md"
    expect_finding "$b" "^$PLANS/TST-0042\.md: plan: .*TST-0042"
    given "a plan whose file name and story: differ"
    b="$(backlog planstem)"
    replace_in "$b/$PLANS/TST-0001.md" "story: TST-0001" "story: TST-0002"
    expect_finding "$b" "^$PLANS/TST-0001\.md: plan: "
    given "a plan missing one of the template's headings"
    b="$(backlog planheading)"
    replace_in "$b/$PLANS/TST-0001.md" "## Risks and questions" "## Risks"
    expect_finding "$b" "^$PLANS/TST-0001\.md: plan: .*## Risks and questions"
    given "a plan with no plan_round, or one that isn't a number"
    b="$(backlog planround)"
    replace_in "$b/$PLANS/TST-0001.md" "plan_round: 1" "plan_round: one"
    expect_finding "$b" "^$PLANS/TST-0001\.md: plan: .*plan_round"
    given "a plan whose build hasn't started and that doesn't list its PRs, or lists them in a way the merge script can't read"
    b="$(backlog planprs)"
    local list
    for list in "" "prs: PR2" "prs: [PR1to3]" "prs: []" "prs: [PR1, PR1]" "prs: [PR-1]" "prs: [PR1, PR2,]" \
        "prs: [PR1] # one PR" "prs:"$'\n'"  - PR1"$'\n'"  - PR2" "prs: 1"; do
        sed -i '/^prs:/d; /^  - PR/d' "$b/$PLANS/TST-0001.md"
        [[ -z "$list" ]] || replace_in "$b/$PLANS/TST-0001.md" "plan_round: 1" "plan_round: 1
$list"
        expect_finding "$b" "^$PLANS/TST-0001\.md: (plan|frontmatter): (line [0-9]+: )?prs"
    done
    given "bare numbers"
    then_ "it fails, and the finding shows the form the merge script reads"
    sed -i '/^prs:/d; /^  - PR/d' "$b/$PLANS/TST-0001.md"
    replace_in "$b/$PLANS/TST-0001.md" "plan_round: 1" "plan_round: 1
prs: [1, 2]"
    expect_finding "$b" "^$PLANS/TST-0001\.md: frontmatter: .*such as \[PR1, PR2a, PR2b\]"
    given "a plan with no list whose story has PR notes: it was approved before the list existed"
    sed -i '/^prs:/d' "$b/$PLANS/TST-0001.md"
    mkdir -p "$b/development/backlog/pr-notes"
    printf '# PR notes\n' >"$b/development/backlog/pr-notes/TST-0001.md"
    expect_clean "$b"
    given "a plan template with no ## heading"
    then_ "it fails naming the template: plans would be checked against nothing"
    b="$(backlog plantemplate)"
    sed -i 's/^## /### /' "$b/$PLANS/TEMPLATE.md"
    expect_finding "$b" "^$PLANS/TEMPLATE\.md: template: "
    given "a plan with an extra heading (such as Changes during build)"
    then_ "it passes"
    b="$(backlog planextra)"
    printf '\n## Changes during build\nNone.\n' >>"$b/$PLANS/TST-0001.md"
    expect_clean "$b"
}

given_frontmatter_that_yaml_reads_differently_than_written_when_the_lint_runs_then_it_fails() {
    local b name old new
    given "an unquoted value, list item or flow-list item containing ': ' or ' #', one YAML reads as a boolean, a number or a date, or one starting or ending in whitespace other than a space (U+00A0)"
    when "the lint runs"
    then_ "each fails naming the line; the same text in double quotes passes"
    while IFS='|' read -r name old new; do
        b="$(backlog "yaml-$name")"
        replace_in "$b/$STORIES/TST-0001-first.md" "$(unescape "$old")" "$(unescape "$new")"
        expect_finding "$b" "^$STORIES/TST-0001-first\.md: frontmatter: line [0-9]+"
    done <<'EOF'
item-colon|  - do the thing|  - runbook: sources, cadence
item-hash|  - do the thing|  - add #![forbid(unsafe_code)] and #x
value-colon|title: First story|title: First: story
bool|title: First story|title: yes
number|title: First story|title: 1.5
tilde|title: First story|title: ~
indent|  - do the thing|    - do the thing
flow-bool|tasks:\n  - do the thing|tasks: [yes]
flow-true|paths:\n  - tools/one/**|paths: [true]
flow-number|acceptance:\n  - "the first story does its thing"|acceptance: [1.5]
flow-date|tasks:\n  - do the thing|tasks: [2026-12-06]
date|title: First story|title: 2026-12-06
item-date|  - do the thing|  - 2026-12-06
datetime|title: First story|title: 2026-12-06T10:00:00Z
equals|title: First story|title: =
merge|title: First story|title: <<
hex-signed|title: First story|title: +0x1F
bin-signed|title: First story|title: +0b1
hex-signed-empty|title: First story|title: +0x_
float-dot-under|title: First story|title: .5_
float-dot-under-mid|title: First story|title: .0_1
flow-float-dot-under|tasks:\n  - do the thing|tasks: [.5_]
nbsp-int|wave: 0|wave: 0\u00a0
nbsp-text|title: First story|title: First story\u00a0
nbsp-flow|tasks:\n  - do the thing|tasks: [\u00a0]
EOF
    b="$(backlog yaml-quoted)"
    replace_in "$b/$STORIES/TST-0001-first.md" "  - do the thing" $'  - "runbook: sources, cadence"\n  - "and #![forbid(unsafe_code)]"\n  - "yes"\n  - "true"\n  - "1.5"\n  - "2026-12-06"\n  - "="\n  - "<<"\n  - "+0x1F"\n  - ".5_"'
    replace_in "$b/$STORIES/TST-0001-first.md" "title: First story" 'title: "2026-12-06"'
    expect_clean "$b"
}

given_two_placed_stories_that_could_be_in_flight_together_with_overlapping_paths_when_the_lint_runs_then_it_fails() {
    local b
    given "two placed stories in the same wave, neither depending on the other, both listing m/x/**"
    when "the lint runs"
    then_ "it fails naming both stories and both globs"
    b="$(backlog samewave)"
    story "$b" TST-0005 5 Platform "m/x/**"
    story "$b" TST-0006 5 Platform "m/x/a.md"
    expect_finding "$b" "^$STORIES/TST-0005-extra\.md: overlap: TST-0005 m/x/\*\* and TST-0006 m/x/a\.md"
    given "the same pair in different waves (waves are an ordering hint, not a barrier)"
    then_ "it still fails"
    b="$(backlog crosswave)"
    story "$b" TST-0005 5 Platform "m/x/**"
    story "$b" TST-0006 9 Platform "m/x/a.md"
    expect_finding "$b" "^$STORIES/TST-0005-extra\.md: overlap: TST-0005 m/x/\*\* and TST-0006 m/x/a\.md"
    given "the same pair where one depends on the other directly"
    then_ "it passes: they can't be in flight together"
    b="$(backlog direct)"
    story "$b" TST-0005 5 Platform "m/x/**"
    story "$b" TST-0006 5 Platform "m/x/a.md" "TST-0005"
    expect_clean "$b"
    given "the same pair ordered through a third story (TST-0007 -> TST-0006 -> TST-0005)"
    then_ "it passes"
    b="$(backlog transitive)"
    story "$b" TST-0005 5 Platform "m/x/**"
    story "$b" TST-0006 6 Platform "m/y/**" "TST-0005"
    story "$b" TST-0007 7 Platform "m/x/a.md" "TST-0006"
    expect_clean "$b"
    given "the same pair ordered only through a story that is planned but not written"
    then_ "it fails: a planned id carries no order yet"
    b="$(backlog viaplanned)"
    story "$b" TST-0005 5 Platform "m/x/**"
    story "$b" TST-0006 6 Platform "m/x/a.md" "TST-0009"
    expect_finding "$b" "^$STORIES/TST-0005-extra\.md: overlap: TST-0005 m/x/\*\* and TST-0006 m/x/a\.md"
    given "the same pair with one or both unplaced (wave: null)"
    then_ "it passes: an unplaced story can't start"
    b="$(backlog unplaced)"
    story "$b" TST-0005 5 Platform "m/x/**"
    story "$b" TST-0006 null Platform "m/x/a.md"
    expect_clean "$b"
    b="$(backlog bothunplaced)"
    story "$b" TST-0005 null Platform "m/x/**"
    story "$b" TST-0006 null Platform "m/x/a.md"
    expect_clean "$b"
}

given_the_lockfile_followups_or_readiness_on_both_sides_when_the_lint_runs_then_they_are_shared() {
    local b
    given "two stories in flight together that both list Cargo.lock, followups.md and readiness.md"
    when "the lint runs"
    then_ "it passes: each is a named shared path"
    b="$(backlog sharedlogs)"
    story "$b" TST-0005 5 Platform "Cargo.lock,edge/pnpm-lock.yaml,development/backlog/followups.md,development/backlog/readiness.md"
    story "$b" TST-0006 5 Platform "Cargo.lock,edge/pnpm-lock.yaml,development/backlog/followups.md,development/backlog/readiness.md"
    expect_clean "$b"
    given "development/backlog/** on both sides"
    then_ "it still fails: only the exact files are shared"
    b="$(backlog sharedlogsbroad)"
    story "$b" TST-0005 5 Platform "development/backlog/**"
    story "$b" TST-0006 5 Platform "development/backlog/**"
    expect_finding "$b" "overlap: TST-0005 development/backlog/\\*\\* and TST-0006 development/backlog/\\*\\*"
}

given_the_gates_step_registry_on_both_sides_when_the_lint_runs_then_only_that_exact_file_is_shared() {
    local b
    given "two stories in flight together that both list development/scripts/check.sh, or both list the gate test"
    when "the lint runs"
    then_ "it passes: the step registry is the named shared path"
    b="$(backlog shared)"
    story "$b" TST-0005 5 Platform "development/scripts/check.sh,development/scripts/tests/gate/gate.test.sh"
    story "$b" TST-0006 5 Platform "development/scripts/check.sh,development/scripts/tests/gate/gate.test.sh"
    expect_clean "$b"
    given "development/scripts/** on one side and exactly check.sh on the other"
    then_ "that glob pair passes"
    b="$(backlog sharedbroad)"
    story "$b" TST-0005 5 Platform "development/scripts/**"
    story "$b" TST-0006 5 Platform "development/scripts/check.sh"
    expect_clean "$b"
    given "the same two stories where the second also lists development/scripts/lib/x.sh"
    then_ "that other glob pair still fails: suppression is per glob pair, not per story"
    b="$(backlog sharedpair)"
    story "$b" TST-0005 5 Platform "development/scripts/**"
    story "$b" TST-0006 5 Platform "development/scripts/check.sh,development/scripts/lib/x.sh"
    expect_finding "$b" "^$STORIES/TST-0005-extra\.md: overlap: TST-0005 development/scripts/\*\* and TST-0006 development/scripts/lib/x\.sh"
    expect_no_finding "$b" "overlap: .*development/scripts/check\.sh"
    given "a broader glob on both sides (development/scripts/tests/gate/**)"
    then_ "it fails: only the exact file is shared"
    b="$(backlog sharedboth)"
    story "$b" TST-0005 5 Platform "development/scripts/tests/gate/**"
    story "$b" TST-0006 5 Platform "development/scripts/tests/gate/**"
    expect_finding "$b" "^$STORIES/TST-0005-extra\.md: overlap: TST-0005 development/scripts/tests/gate/\*\* and TST-0006 development/scripts/tests/gate/\*\*"
}

given_pairs_of_globs_when_the_overlap_check_compares_them_then_it_finds_every_shared_path() {
    local b a c want i=0
    given "pairs of globs on two stories in flight together"
    when "the lint runs"
    then_ "it fails exactly for the pairs some path matches both"
    while read -r want a c; do
        i=$((i + 1))
        b="$(backlog "pair-$i")"
        story "$b" TST-0005 5 Platform "$a"
        story "$b" TST-0006 5 Platform "$c"
        say "  $a vs $c: $want"
        if [[ "$want" == overlap ]]; then
            expect_finding "$b" "^$STORIES/TST-0005-extra\.md: overlap: "
        else
            expect_clean "$b"
        fi
    done <<'EOF'
overlap m/** m/b.md
overlap m/*.rs m/x_*.rs
overlap m/**/c m/b/**
overlap m/A.md m/a.md
overlap m/dir/** m/dir
overlap m/dir m/dir/x.md
overlap m/a* m/*b
overlap m/**/*.rs m/x/y/z.rs
overlap m/a*b*c m/a*c
none m/*.rs m/b/c.rs
none m/x_*.rs m/y_*.rs
none m/b m/c
none m/ab* m/b*
none m/*.rs m/*.md
none m/x/** n/x/**
EOF
}

given_the_backlog_when_writing_the_table_then_readiness_shows_each_story_and_what_must_merge_first() {
    local b out
    given "the base backlog with the generated table emptied"
    when "the lint runs"
    then_ "it fails: the committed table differs"
    b="$(backlog write)"
    python3 -I -c '
import re, sys
p = sys.argv[1]
s = open(p).read()
s = re.sub(r"(<!-- backlog-lint:begin[^\n]*-->\n).*?(<!-- backlog-lint:end -->)", r"\1\2", s, flags=re.S)
open(p, "w").write(s)
' "$b/$READINESS"
    expect_finding "$b" "^$READINESS: table-drift: "
    when "--write runs"
    then_ "it writes exactly the expected table (wave order, human gate, open questions, planned ids, what is done, an unplaced row and a planned row) and keeps the prose"
    out="$(lint "$b" --write)" || { show "$out"; fail "--write failed"; }
    cmp -s "$b/$READINESS" "$FIX/base/$READINESS" || { show "$(diff "$FIX/base/$READINESS" "$b/$READINESS" || true)"; fail "the table differs from the golden one"; }
    then_ "a second --write changes nothing and the lint passes"
    out="$(lint "$b" --write)" || { show "$out"; fail "second --write failed"; }
    cmp -s "$b/$READINESS" "$FIX/base/$READINESS" || fail "the second --write changed the file"
    out="$(lint "$b")" || { show "$out"; fail "lint fails after --write"; }
    given "prose edited above, below and in Why this order, and a story's wave changed"
    then_ "--write changes only the table; the prose is kept byte for byte"
    b="$(backlog prose)"
    replace_in "$b/$READINESS" "Fixture prose above the table." "Edited prose above."
    replace_in "$b/$READINESS" "Kept byte for byte by --write." "Kept byte for byte by --write, even when edited."
    replace_in "$b/$STORIES/TST-0003-third.md" "wave: 1" "wave: 2"
    cp "$b/$READINESS" "$SCRATCH/expected.md"
    replace_in "$SCRATCH/expected.md" "| 1 | TST-0003 Third story |" "| 2 | TST-0003 Third story |"
    expect_finding "$b" "^$READINESS: table-drift: "
    out="$(lint "$b" --write)" || { show "$out"; fail "--write failed"; }
    cmp -s "$b/$READINESS" "$SCRATCH/expected.md" || { show "$(diff "$SCRATCH/expected.md" "$b/$READINESS" || true)"; fail "--write changed more than the table"; }
    given "another finding in the backlog"
    then_ "--write refuses and leaves readiness.md as it was"
    b="$(backlog refuse)"
    replace_in "$b/$STORIES/TST-0003-third.md" "wave: 1" "wave: 2"
    replace_in "$b/$STORIES/TST-0001-first.md" "decisions: [D-01]" "decisions: [D-99]"
    expect_finding "$b" "^$STORIES/TST-0001-first\.md: decision: D-99" -- --write
    cmp -s "$b/$READINESS" "$FIX/base/$READINESS" || fail "--write wrote despite a finding"
}

# Prints a story's row in the regenerated table.
row() {
    local out
    out="$(lint "$1" --write)" || { show "$out"; fail "--write failed"; }
    grep -E "^\\| [a-z0-9]+ \\| $2 " "$1/$READINESS" || fail "no row for $2"
}

expect_row() {
    local got
    got="$(row "$1" "$2")"
    [[ "$got" == "$3" ]] || { show "$got"; fail "expected: $3"; }
}

given_a_story_with_a_status_when_writing_the_table_then_it_says_what_is_done_parked_or_withdrawn() {
    local b v
    given "a story with status: done, one with status: withdrawn and one with none"
    when "--write runs"
    then_ "the Done column says yes, withdrawn and no"
    b="$(backlog status)"
    replace_in "$b/$STORIES/TST-0004-fourth.md" $'\ntype: ' $'\nstatus: withdrawn\ntype: '
    expect_row "$b" TST-0001 "| 0 | TST-0001 First story | now | yes |"
    expect_row "$b" TST-0003 "| 1 | TST-0003 Third story | TST-0001 and TST-0009 (not yet written) merged | no |"
    [[ "$(row "$b" TST-0004)" == *"| withdrawn |" ]] || fail "TST-0004 isn't shown as withdrawn"
    given "a story with status: parked that waits on an open question"
    then_ "the column says parked, so it doesn't look ready to build, and the question is still named"
    b="$(backlog parked)"
    replace_in "$b/$STORIES/TST-0002-second.md" $'\ntype: ' $'\nstatus: parked\ntype: '
    expect_row "$b" TST-0002 "| 1 | TST-0002 Second story \\| with a pipe (human-gated) | TST-0001 merged; OQ-01 open | parked |"
    given "a status that is neither, misspelt, empty text or a list"
    then_ "the lint refuses it, so a story is never silently shown as not done"
    for v in open Done true '""' '[done]'; do
        b="$(backlog badstatus)"
        replace_in "$b/$STORIES/TST-0001-first.md" "status: done" "status: $v"
        expect_finding "$b" "^$STORIES/TST-0001-first\.md: bad-value: status must be one of done, parked, withdrawn"
    done
}

given_an_answered_question_when_writing_the_table_then_only_open_ones_on_unfinished_stories_are_named() {
    local b
    given "a story waiting on a question with no answer"
    when "--write runs"
    then_ "its row says the question is open"
    b="$(backlog questions)"
    expect_row "$b" TST-0002 "| 1 | TST-0002 Second story \\| with a pipe (human-gated) | TST-0001 merged; OQ-01 open | no |"
    given "the question's row names the Owner's decision, or says Closed"
    then_ "the row no longer names it"
    replace_in "$b/requirements/open-questions.md" "| A default. |" "| **Owner: D-01** (2026-12-14): seven days. |"
    expect_row "$b" TST-0002 "| 1 | TST-0002 Second story \\| with a pipe (human-gated) | TST-0001 merged | no |"
    b="$(backlog closed)"
    replace_in "$b/requirements/open-questions.md" "| A default. |" "| **Closed: D-01.** |"
    expect_row "$b" TST-0002 "| 1 | TST-0002 Second story \\| with a pipe (human-gated) | TST-0001 merged | no |"
    given "a row that only mentions the Owner, or an answer the Owner hasn't accepted yet"
    then_ "the question is still open"
    b="$(backlog notyet)"
    replace_in "$b/requirements/open-questions.md" "| A default. |" "| Ask the Owner: D-01 may settle it. **Answered by D-01 (proposed).** Closes when the Owner accepts it. |"
    [[ "$(row "$b" TST-0002)" == *"; OQ-01 open | no |" ]] || fail "an unaccepted answer counted as the Owner's"
    given "a done story that named a question nobody closed"
    then_ "its row doesn't say the question is open: the story was built on its default"
    b="$(backlog donequestion)"
    replace_in "$b/$STORIES/TST-0002-second.md" $'\ntype: ' $'\nstatus: done\ntype: '
    expect_row "$b" TST-0002 "| 1 | TST-0002 Second story \\| with a pipe (human-gated) | TST-0001 merged | yes |"
    replace_in "$b/$STORIES/TST-0002-second.md" "status: done" "status: withdrawn"
    then_ "nor does a withdrawn one's: it won't be built"
    expect_row "$b" TST-0002 "| 1 | TST-0002 Second story \\| with a pipe (human-gated) | TST-0001 merged | withdrawn |"
}

given_the_lint_when_it_runs_then_its_exit_code_says_clean_findings_or_usage() {
    local b out rc
    given "a clean backlog, a backlog with a finding, an unknown flag, a missing root and a missing decisions.md"
    when "the lint runs"
    then_ "it exits 0, 1, 2, 2 and 2"
    b="$(backlog codes)"
    out="$(lint "$b")" && rc=0 || rc=$?
    ((rc == 0)) || { show "$out"; fail "clean: $rc"; }
    replace_in "$b/$STORIES/TST-0001-first.md" "decisions: [D-01]" "decisions: [D-99]"
    out="$(lint "$b")" && rc=0 || rc=$?
    ((rc == 1)) || { show "$out"; fail "finding: $rc"; }
    out="$(lint "$b" --frobnicate)" && rc=0 || rc=$?
    ((rc == 2)) || { show "$out"; fail "unknown flag: $rc"; }
    out="$(lint "$SCRATCH/nowhere")" && rc=0 || rc=$?
    ((rc == 2)) || { show "$out"; fail "missing root: $rc"; }
    b="$(backlog nodecisions)"
    rm "$b/requirements/decisions.md"
    out="$(lint "$b")" && rc=0 || rc=$?
    ((rc == 2)) || { show "$out"; fail "missing decisions.md: $rc"; }
    grep -q 'requirements/decisions.md' <<<"$out" || { show "$out"; fail "the usage error doesn't name the file"; }
}

given_the_threat_models_proofs_when_the_lint_runs_then_every_boundary_names_proofs_that_are_there() {
    given "a threat model and its proofs, one thing changed at a time (proof_cases.py prints each)"
    when "the lint runs"
    then_ "a missing boundary, a proof that is gone, skipped or the wrong kind of file, and a closed follow-up each fail it"
    python3 -I "$(dirname "$FIX")/proof_cases.py" || fail "see the cases above"
}

given_the_current_backlog_when_the_gate_runs_then_it_passes_and_fails_when_readiness_is_stale() {
    local ws out
    given "the repo's own backlog, decisions and readiness.md"
    when "the lint runs on it"
    then_ "it passes: the committed table is current and D-31's table is within the lint's contexts"
    out="$(python3 -I "$LINT" 2>&1)" || { show "$out"; fail "the current backlog has findings"; }
    then_ "readiness.md says the wave is a hint and Can start when binds"
    grep -q 'What binds is \*Can start when\*' "$ROOT/$READINESS" || fail "readiness.md doesn't say what binds"
    given "a copy of the repo with one story's wave changed and readiness.md not regenerated"
    when "check.sh --only backlog runs"
    then_ "it passes before the change and fails after it"
    ws="$SCRATCH/repo"
    mkdir -p "$ws"
    (cd "$ROOT" && git ls-files -z --cached --others --exclude-standard | tar --null -T - -cf -) | (cd "$ws" && tar --no-same-owner -xf -)
    out="$(cd "$ws" && development/scripts/check.sh --only backlog 2>&1)" || { show "$out"; fail "backlog step fails on the copy"; }
    replace_in "$ws/$STORIES/PLAT-0005-open-source-hygiene.md" $'\nwave: 2\n' $'\nwave: 9\n'
    if out="$(cd "$ws" && development/scripts/check.sh --only backlog 2>&1)"; then
        show "$out"
        fail "backlog step passed with a stale readiness.md"
    fi
    grep -q "$READINESS: table-drift: " <<<"$out" || { show "$out"; fail "failed, but not for the stale table"; }
}

scenarios=(
    given_decisions_and_follow_ups_in_their_own_files_when_the_lint_runs_then_it_checks_them
    security_given_a_story_or_plan_the_lint_cant_read_when_the_gate_runs_then_it_fails_naming_the_file
    security_given_a_file_folder_or_symlink_that_isnt_a_markdown_story_or_plan_when_the_gate_runs_then_it_fails
    security_given_frontmatter_with_yaml_tags_anchors_or_block_scalars_when_the_lint_reads_it_then_it_is_refused_and_nothing_is_evaluated
    security_given_a_paths_glob_the_overlap_check_cant_reason_about_when_the_gate_runs_then_it_fails
    security_given_a_hand_edit_inside_the_generated_table_or_its_markers_removed_when_the_gate_runs_then_it_fails
    given_the_base_fixture_when_the_lint_runs_then_it_passes
    given_a_story_missing_a_required_field_when_the_lint_runs_then_it_fails
    given_a_template_with_a_field_the_lint_doesnt_know_when_the_lint_runs_then_it_fails
    given_a_depends_on_that_is_neither_written_nor_planned_when_the_lint_runs_then_it_fails
    given_a_depends_on_cycle_when_the_lint_runs_then_it_fails_and_still_finishes
    given_a_story_listing_an_unknown_decision_or_open_question_when_the_lint_runs_then_it_fails
    given_a_follow_up_naming_its_release_when_the_lint_runs_then_the_release_must_be_one_story
    given_a_done_story_with_a_follow_up_its_release_needs_when_the_lint_runs_then_only_an_open_one_is_refused
    given_a_boundary_story_without_security_when_the_lint_runs_then_it_fails
    given_a_story_with_a_context_not_named_in_d31_platform_or_motif_when_the_lint_runs_then_it_fails
    given_a_story_with_no_intent_or_an_empty_one_when_the_lint_runs_then_it_fails
    given_a_plan_for_a_story_that_doesnt_exist_or_missing_a_template_heading_when_the_lint_runs_then_it_fails
    given_frontmatter_that_yaml_reads_differently_than_written_when_the_lint_runs_then_it_fails
    given_two_placed_stories_that_could_be_in_flight_together_with_overlapping_paths_when_the_lint_runs_then_it_fails
    given_the_gates_step_registry_on_both_sides_when_the_lint_runs_then_only_that_exact_file_is_shared
    given_the_lockfile_followups_or_readiness_on_both_sides_when_the_lint_runs_then_they_are_shared
    given_pairs_of_globs_when_the_overlap_check_compares_them_then_it_finds_every_shared_path
    given_the_backlog_when_writing_the_table_then_readiness_shows_each_story_and_what_must_merge_first
    given_the_threat_models_proofs_when_the_lint_runs_then_every_boundary_names_proofs_that_are_there
    given_a_story_with_a_status_when_writing_the_table_then_it_says_what_is_done_parked_or_withdrawn
    given_an_answered_question_when_writing_the_table_then_only_open_ones_on_unfinished_stories_are_named
    given_the_lint_when_it_runs_then_its_exit_code_says_clean_findings_or_usage
    given_the_current_backlog_when_the_gate_runs_then_it_passes_and_fails_when_readiness_is_stale
)
(($# > 0)) && scenarios=("$@")

for s in "${scenarios[@]}"; do
    echo "scenario: $s"
    # A subshell outside any `if`, so set -e really stops a scenario at its
    # first failing command (inside an `if` condition it would be ignored).
    set +e
    (set -e; "$s")
    rc=$?
    set -e
    find "$SCRATCH" -mindepth 1 -maxdepth 1 -exec rm -rf {} +
    if ((rc == 0)); then
        echo "  ok"
        passed=$((passed + 1))
    else
        echo "  FAILED"
        failed=$((failed + 1))
        failures+=("$s")
    fi
done

echo
echo "backlog-lint: $passed passed, $failed failed"
((failed == 0)) || { printf '  %s\n' "${failures[@]}"; exit 1; }
