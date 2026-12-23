#!/usr/bin/env bash
# Scenarios that read this repository's own stories and plans. Apart from
# scope.test.sh and message.test.sh so a change to a story or a plan runs
# these two and nothing else (FU-960); affected.py finds them by the folders
# they list.
# Usage: backlog.test.sh [scenario-name ...]
set -euo pipefail
# shellcheck source=development/scripts/tests/merge/lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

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

# Both matchers compare folder by folder from the left, so once a plain folder
# differs, the rest of the path can't matter: one file stands for every other
# that differs at the same folder. All pairs took 48 seconds; these take 5.
def standing_for_all(g, files):
    plain = []
    for seg in g.lower().split("/"):
        if set(seg) & set("*?[{"):
            break
        plain.append(seg)
    seen = set()
    for f in files:
        segs = f.lower().split("/")
        k = next((i for i, (x, y) in enumerate(zip(plain, segs)) if x != y), None)
        if k is not None:
            if tuple(segs[: k + 1]) in seen:
                continue
            seen.add(tuple(segs[: k + 1]))
        yield f

pairs = 0
for g in sorted(globs):
    if lint.glob_problem(g):
        continue
    for f in standing_for_all(g, files):
        pairs += 1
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
print(f"{len(globs)} globs x {len(files)} files agree ({pairs} pairs compared)")
PY
}

given_every_real_plan_in_the_repo_when_parsed_then_none_is_ambiguous_and_merged_plans_end_approved() {
    python3 -I - "$ROOT" <<'PY'
import importlib.util, pathlib, sys
sys.dont_write_bytecode = True
root = pathlib.Path(sys.argv[1])
spec = importlib.util.spec_from_file_location("mr", root / "development/scripts/lib/merge_rules.py")
m = importlib.util.module_from_spec(spec); sys.modules["mr"] = m; spec.loader.exec_module(m)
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

scenarios=(
    given_every_glob_in_the_backlog_and_every_tracked_file_when_matched_then_the_scope_and_the_lint_agree_apart_from_case
    given_every_real_plan_in_the_repo_when_parsed_then_none_is_ambiguous_and_merged_plans_end_approved
)
(($# > 0)) && scenarios=("$@")
run_suite backlog "${scenarios[@]}"
