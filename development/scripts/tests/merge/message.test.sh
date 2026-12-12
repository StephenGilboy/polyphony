#!/usr/bin/env bash
# PLAT-0004 scenarios for build-merge-message.py and the pure rules in
# lib/merge_rules.py: the squash message, its subject, its refusals, and the
# verdict reader. Security scenarios first (D-35).
# Usage: message.test.sh [scenario-name ...]
set -euo pipefail
# shellcheck source=development/scripts/tests/merge/lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

# facts <dir>: a complete fact set for the message builder, as the merge
# script gathers it, from the standard fixtures.
facts() {
    local d="$1" cwd
    mkdir -p "$d"
    cwd="$(pwd)"
    cd "$d"
    mkdir -p src
    story_text >story.md
    put_plan "$GOOD_APPROVE"
    mv "$PLAN_REL" plan.md
    put_notes
    mv "$NOTES_REL" notes.md
    printf '%s\n' "$STORY_REL" >story_path
    : >decisions_added
    printf '%s\n' "$AGENT_TRAILER" >trailers
    cat >pr.json <<JSON
{"number": 7, "title": "chore(TST-0001): x", "head": {"sha": "0123456789abcdef0123456789abcdef01234567"}}
JSON
    cd "$cwd"
}

build() {
    local d="$1"
    shift
    capture python3 -I "$MESSAGE" --dir "$d" --out "$d/out" "$@"
}

py() {
    python3 -I - "$MESSAGE" "$RULES"
}

security_given_notes_with_a_session_link_an_email_a_robot_or_a_rule_line_when_the_message_is_built_then_it_is_refused() {
    local bad
    for bad in 'a link https://claude.ai/code/session_x here' 'write to someone@example.invalid' 'robot 🤖 here' '---'; do
        facts "$SCRATCH/f"
        replace_in "$SCRATCH/f/notes.md" "Scenario tests" "$bad

Scenario tests"
        given "notes containing: $bad"
        build "$SCRATCH/f"
        then_ "the message is refused"
        expect_rc 1
        [[ ! -e "$SCRATCH/f/out/message.txt" ]] || fail "a message was written for a refused build"
        rm -rf "$SCRATCH/f"
    done
}

security_given_trailers_when_the_message_is_built_then_only_exact_co_authored_by_lines_pass() {
    facts "$SCRATCH/f"
    given "a valid Co-Authored-By trailer"
    build "$SCRATCH/f"
    then_ "it is accepted although it holds an address"
    expect_rc 0
    [[ "$(tail -n 1 "$SCRATCH/f/out/message.txt")" == "$AGENT_TRAILER" ]] || fail "the trailer is not last"
    local bad
    for bad in 'Signed-off-by: A <a@example.invalid>' "$SESSION_TRAILER" 'Co-Authored-By: no address' 'Co-Authored-By: <a@example.invalid>' 'co-authored-by: A <a@example.invalid>'; do
        printf '%s\n' "$bad" >"$SCRATCH/f/trailers"
        given "the trailer: $bad"
        build "$SCRATCH/f"
        expect_rc 1
        expect_out 'trailer'
    done
    printf '%s\n%s\n' "$AGENT_TRAILER" "$AGENT_TRAILER" >"$SCRATCH/f/trailers"
    given "the same trailer twice"
    build "$SCRATCH/f"
    expect_rc 0
    [[ "$(grep -c '^Co-Authored-By:' "$SCRATCH/f/out/message.txt")" == 1 ]] || fail "duplicate trailer kept"
}

security_given_a_session_link_in_a_commit_when_the_message_is_built_then_it_is_never_copied() {
    facts "$SCRATCH/f"
    build "$SCRATCH/f"
    expect_rc 0
    ! grep -rq 'claude\.ai\|Claude-Session' "$SCRATCH/f/out" || fail "a session link reached the output"
}

given_a_title_of_any_length_when_the_subject_is_built_then_it_is_72_or_fewer_and_keeps_type_id_and_pr() {
    given "random titles, long words and one word longer than the limit"
    py <<'PY'
import importlib.util, random, sys
sys.dont_write_bytecode = True
spec = importlib.util.spec_from_file_location("bmm", sys.argv[1])
m = importlib.util.module_from_spec(spec); sys.modules["bmm"] = m; spec.loader.exec_module(m)
rnd = random.Random(20261207)
words = ["merge", "a", "squash", "extraordinarily", "worktree", "Counterpoint", "x" * 50, "éven", "scope-check", "100%"]
cases = [("chore", "PLAT-0004", "Worktree and review-and-merge scripts", 17), ("feat", "CTR-0001", "y" * 300, 12345)]
for _ in range(2000):
    t = " ".join(rnd.choice(words) for _ in range(rnd.randint(1, 40)))
    cases.append((rnd.choice(["feat", "fix", "refactor", "docs", "chore", "test"]), rnd.choice(["PLAT-0004", "INFRA-0001", "CTR-0002"]), t, rnd.randint(1, 99999)))
for typ, sid, title, pr in cases:
    s = m.subject(typ, sid, title, pr)
    assert len(s) <= 72, (len(s), s)
    assert s.startswith(f"{typ}({sid}): "), s
    assert s.endswith(f" (#{pr})"), s
    if len(f"{typ}({sid}): {title} (#{pr})") <= 72:
        assert s == f"{typ}({sid}): {title} (#{pr})", s
    else:
        assert "..." in s, s
print("ok", len(cases))
PY
}

given_paragraphs_lists_and_links_when_the_message_is_built_then_it_wraps_at_72_with_hanging_indents() {
    facts "$SCRATCH/f"
    python3 -I - "$SCRATCH/f/notes.md" <<'PY'
import sys
sys.dont_write_bytecode = True
p = sys.argv[1]
s = open(p, encoding="utf-8").read()
s = s.replace("- Added src/b.txt.", "- " + "word " * 30 + "end\n- Link: https://example.test/" + "a" * 90)
open(p, "w", encoding="utf-8").write(s)
PY
    given "a long list item, a long link, and a long paragraph"
    build "$SCRATCH/f"
    expect_rc 0
    local line
    while IFS= read -r line; do
        if ((${#line} > 72)) && [[ "$line" != *https://* ]]; then fail "line over 72 characters: $line"; fi
    done <"$SCRATCH/f/out/message.txt"
    grep -q '^  word word' "$SCRATCH/f/out/message.txt" || fail "no hanging indent on the wrapped list item"
    grep -qE '^- Link: https://example.test/a{90}$' "$SCRATCH/f/out/message.txt" || fail "the link was broken"
}

given_a_deviations_section_of_two_paragraphs_when_the_message_is_built_then_both_paragraphs_stay_apart() {
    facts "$SCRATCH/f"
    replace_in "$SCRATCH/f/notes.md" "## Deviations from the approved plan
none" "## Deviations from the approved plan
First paragraph.

Second paragraph."
    given "a Deviations section of two paragraphs"
    build "$SCRATCH/f"
    expect_rc 0
    then_ "the message keeps them as two paragraphs under the label"
    grep -qx 'Deviations from the story:' "$SCRATCH/f/out/message.txt" || { show "$(cat "$SCRATCH/f/out/message.txt")"; fail "the label is not on its own line"; }
    grep -qx 'First paragraph.' "$SCRATCH/f/out/message.txt" || fail "first paragraph lost"
    grep -qx 'Second paragraph.' "$SCRATCH/f/out/message.txt" || fail "second paragraph lost"
}

given_new_decisions_in_the_diff_when_the_message_is_built_then_they_are_marked_new() {
    facts "$SCRATCH/f"
    printf 'D-100\nD-101\n' >"$SCRATCH/f/decisions_added"
    build "$SCRATCH/f"
    expect_rc 0
    grep -qx 'Decisions: D-21, D-43, D-100 (new), D-101 (new)' "$SCRATCH/f/out/message.txt" || { show "$(cat "$SCRATCH/f/out/message.txt")"; fail "decisions line"; }
}

given_a_story_without_security_lines_and_a_plan_with_sources_when_the_message_is_built_then_it_says_so_and_lists_them() {
    facts "$SCRATCH/f"
    python3 -I - "$SCRATCH/f/story.md" "$SCRATCH/f/plan.md" <<'PY'
import sys
sys.dont_write_bytecode = True
s = open(sys.argv[1], encoding="utf-8").read()
s = s.replace('security:\n  - "Given an attacker, when they try, then it fails"\n', "")
open(sys.argv[1], "w", encoding="utf-8").write(s)
p = open(sys.argv[2], encoding="utf-8").read()
p = p.replace("Not a security story.", "| Source (URL) | Published / updated | Read on | What it changed |\n| --- | --- | --- | --- |\n| https://example.test/a | 2026-01-01 | 2026-12-07 | x |\n| https://example.test/b | 2026-02-02 | 2026-12-06 | y |")
open(sys.argv[2], "w", encoding="utf-8").write(p)
PY
    build "$SCRATCH/f"
    expect_rc 0
    grep -qx -- '- not at a trust boundary' "$SCRATCH/f/out/message.txt" || fail "no 'not at a trust boundary'"
    grep -qx 'Research: https://example.test/a (read 2026-12-07); https://example.test/b (read 2026-12-06)' "$SCRATCH/f/out/message.txt" || { show "$(cat "$SCRATCH/f/out/message.txt")"; fail "research line"; }
}

given_a_missing_or_not_approved_plan_verdict_or_missing_intent_when_the_message_is_built_then_it_names_the_section() {
    facts "$SCRATCH/f"
    sed -i '/^### Round 1/d' "$SCRATCH/f/plan.md"
    given "a plan with no verdict"
    build "$SCRATCH/f"
    expect_rc 1
    expect_out 'Plan review'
    facts "$SCRATCH/f"
    sed -i 's/^## Intent$/## Aim/' "$SCRATCH/f/story.md"
    given "a story with no Intent"
    build "$SCRATCH/f"
    expect_rc 1
    expect_out 'required section "Intent"'
}

given_verdict_lines_in_both_shapes_when_parsed_then_the_last_one_wins_and_ambiguity_is_refused() {
    py <<'PY'
import importlib.util, sys
sys.dont_write_bytecode = True
spec = importlib.util.spec_from_file_location("mr", sys.argv[2])
m = importlib.util.module_from_spec(spec); sys.modules["mr"] = m; spec.loader.exec_module(m)
v = m.parse_verdict("### Round 1: CHANGES (2026-12-07)\ntext\n### Round 1 response (x)\nmore\n### Round 2: APPROVE (2026-12-07)\n")
assert (v.round, v.word, v.tier) == (2, "APPROVE", None), v
v = m.parse_verdict("Round 2, APPROVE, top tier, 2026-12-07\n")
assert (v.round, v.word, v.tier) == (2, "APPROVE", "top tier"), v
v = m.parse_verdict("### Round 3: ESCALATE (mid tier, 2026-12-07)")
assert (v.round, v.word, v.tier) == (3, "ESCALATE", "mid tier"), v
assert m.parse_verdict("no verdicts here\nRound 1: finding 1 addressed\n") is None
assert m.parse_verdict("") is None
# 'changes' in prose, lower case, or inside a word is not a verdict word
assert m.parse_verdict("Round 1: the changes were applied\n") is None
try:
    m.parse_verdict("### Round 1: APPROVE or CHANGES (x)")
except m.AmbiguousVerdict:
    pass
else:
    raise SystemExit("ambiguous line accepted")
print("ok")
PY
}

given_every_real_plan_in_the_repo_when_parsed_then_none_is_ambiguous_and_merged_plans_end_approved() {
    py <<'PY'
import importlib.util, pathlib, subprocess, sys
sys.dont_write_bytecode = True
spec = importlib.util.spec_from_file_location("mr", sys.argv[2])
m = importlib.util.module_from_spec(spec); sys.modules["mr"] = m; spec.loader.exec_module(m)
root = pathlib.Path(sys.argv[2]).resolve().parents[3]
n = 0
for p in sorted((root / "development/backlog/plans").glob("*-*.md")):
    section = m.plan_review_section(p.read_text(encoding="utf-8"))
    v = m.parse_verdict(section)
    n += 1
    if p.name in ("PLAT-0003.md", "CTR-0001.md", "INFRA-0001.md"):
        assert v is not None and v.word == "APPROVE", (p.name, v)
print("ok", n)
PY
}

# PLAT-0014 PR 1 (D-324): every code review dated on or after the cut-over
# ends with a Not checked list, and the squash message carries it.
given_a_code_review_from_the_cut_over_on_without_a_not_checked_list_when_the_message_is_built_then_it_is_refused_naming_it() {
    facts "$SCRATCH/f"
    replace_in "$SCRATCH/f/notes.md" "### Round 1: APPROVE (mid tier, 2026-12-07)" "### Round 1: APPROVE (mid tier, 2026-12-13)"
    given "a code review dated on the cut-over day with no Not checked list"
    build "$SCRATCH/f"
    then_ "the message is refused, naming the list"
    expect_rc 1
    expect_out 'Not checked'
    [[ ! -e "$SCRATCH/f/out/message.txt" ]] || fail "a message was written for a refused build"
    facts "$SCRATCH/f"
    replace_in "$SCRATCH/f/notes.md" "### Round 1: APPROVE (mid tier, 2026-12-07)" "### Round 1: APPROVE (mid tier)"
    given "a code review with no date and no Not checked list"
    build "$SCRATCH/f"
    then_ "it is refused too, saying the missing date is why: a missing date never skips the rule"
    expect_rc 1
    expect_out 'Not checked' 'it has no date'
}

given_a_code_review_with_a_not_checked_list_when_the_message_is_built_then_the_reviews_carry_it() {
    facts "$SCRATCH/f"
    replace_in "$SCRATCH/f/notes.md" "### Round 1: APPROVE (mid tier, 2026-12-07)" "### Round 1: APPROVE (mid tier, 2026-12-14)
#### Not checked
- the live staging run (no Access token in this session)
- the shape of the provider's answer, taken from its docs"
    given "a code review with a two-item Not checked list"
    build "$SCRATCH/f"
    then_ "the message's Reviews part ends with the list"
    expect_rc 0
    OUT="$(cat "$SCRATCH/f/out/message.txt")"
    expect_out '^Code review: APPROVE in round 1, mid tier$' '^Not checked: the live staging run \(no Access token in this session\); the$' '^  shape of the provider.s answer, taken from its docs$'
    facts "$SCRATCH/f"
    replace_in "$SCRATCH/f/notes.md" "### Round 1: APPROVE (mid tier, 2026-12-07)" "### Round 1: APPROVE (mid tier, 2026-12-14)

#### Not checked
nothing"
    given "a code review whose list says nothing"
    build "$SCRATCH/f"
    then_ "it is accepted and says so"
    expect_rc 0
    OUT="$(cat "$SCRATCH/f/out/message.txt")"
    expect_out '^Not checked: nothing$'
    facts "$SCRATCH/f"
    replace_in "$SCRATCH/f/notes.md" "### Round 1: APPROVE (mid tier, 2026-12-07)" "### Round 1: APPROVE (mid tier, 2026-12-14)
#### Not checked
"
    given "a code review whose list is empty"
    build "$SCRATCH/f"
    then_ "it is refused: nothing must be written, not left blank"
    expect_rc 1
    expect_out 'Not checked'
}

given_a_code_review_before_the_cut_over_without_a_list_when_the_message_is_built_then_it_is_accepted_without_the_line() {
    facts "$SCRATCH/f"
    given "a code review dated before the cut-over, with no list"
    build "$SCRATCH/f"
    then_ "the message builds as before, with no Not checked line"
    expect_rc 0
    OUT="$(cat "$SCRATCH/f/out/message.txt")"
    expect_not_out '^Not checked'
}

given_not_checked_lists_in_several_rounds_when_parsed_then_only_the_last_rounds_list_counts() {
    py <<'PY'
import importlib.util, sys
sys.dont_write_bytecode = True
spec = importlib.util.spec_from_file_location("mr", sys.argv[2])
m = importlib.util.module_from_spec(spec); sys.modules["mr"] = m; spec.loader.exec_module(m)
two = "### Round 1: CHANGES (top tier, 2026-12-13)\n1. fix\n#### Not checked\n- old gap\n### Round 2: APPROVE (top tier, 2026-12-14)\n#### Not checked\n- new gap\n- second\n\n#### Notes\n- not part of it\n"
assert m.not_checked(two) == ["new gap", "second"], m.not_checked(two)
assert m.not_checked("### Round 2: APPROVE (top tier, 2026-12-14)\n#### Not checked\n- old\n### Round 3: APPROVE (top tier, 2026-12-15)\n") is None
assert m.not_checked("### Round 1: APPROVE (top tier, 2026-12-14)\n### Not checked\n* a gap\n") == ["a gap"]
assert m.not_checked("### Round 1: APPROVE\n#### Not checked\nNothing.\n") == ["nothing"]
assert m.not_checked("") is None
wrapped = "### Round 1: APPROVE (top tier, 2026-12-14)\n#### Not checked\n- the staging run, which needs\n  a token we lack\n  - a nested item\n1. a numbered item\r\n\nProse after the list is not an item.\n"
assert m.not_checked(wrapped) == ["the staging run, which needs a token we lack", "a nested item", "a numbered item"], m.not_checked(wrapped)
fenced = "### Round 1: APPROVE (top tier, 2026-12-14)\n#### Not checked\n- a gap\n```\n# not a heading\n```\n"
assert m.not_checked(fenced) == ["a gap"], m.not_checked(fenced)
assert m.review_date("### Round 2: APPROVE (top tier, 2026-12-14)") == "2026-12-14"
assert m.review_date("### Round 2: APPROVE (top tier)") is None
assert m.needs_not_checked("### Round 1: APPROVE (mid tier, 2026-12-12)") is False
assert m.needs_not_checked("### Round 1: APPROVE (mid tier, " + m.NOT_CHECKED_FROM + ")") is True
assert m.needs_not_checked("### Round 1: APPROVE (mid tier)") is True
print("ok")
PY
}

scenarios=(
    security_given_notes_with_a_session_link_an_email_a_robot_or_a_rule_line_when_the_message_is_built_then_it_is_refused
    security_given_trailers_when_the_message_is_built_then_only_exact_co_authored_by_lines_pass
    security_given_a_session_link_in_a_commit_when_the_message_is_built_then_it_is_never_copied
    given_a_title_of_any_length_when_the_subject_is_built_then_it_is_72_or_fewer_and_keeps_type_id_and_pr
    given_paragraphs_lists_and_links_when_the_message_is_built_then_it_wraps_at_72_with_hanging_indents
    given_a_deviations_section_of_two_paragraphs_when_the_message_is_built_then_both_paragraphs_stay_apart
    given_new_decisions_in_the_diff_when_the_message_is_built_then_they_are_marked_new
    given_a_story_without_security_lines_and_a_plan_with_sources_when_the_message_is_built_then_it_says_so_and_lists_them
    given_a_missing_or_not_approved_plan_verdict_or_missing_intent_when_the_message_is_built_then_it_names_the_section
    given_verdict_lines_in_both_shapes_when_parsed_then_the_last_one_wins_and_ambiguity_is_refused
    given_every_real_plan_in_the_repo_when_parsed_then_none_is_ambiguous_and_merged_plans_end_approved
    given_a_code_review_from_the_cut_over_on_without_a_not_checked_list_when_the_message_is_built_then_it_is_refused_naming_it
    given_a_code_review_with_a_not_checked_list_when_the_message_is_built_then_the_reviews_carry_it
    given_a_code_review_before_the_cut_over_without_a_list_when_the_message_is_built_then_it_is_accepted_without_the_line
    given_not_checked_lists_in_several_rounds_when_parsed_then_only_the_last_rounds_list_counts
)
(($# > 0)) && scenarios=("$@")
run_suite message "${scenarios[@]}"
