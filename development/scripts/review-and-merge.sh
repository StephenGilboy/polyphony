#!/usr/bin/env bash
# The one way a story merges (D-21, PLAT-0004): checks a story PR against its
# story, plan, notes and CI, rebuilds its description, and squash-merges it.
# A follow-up's `fix(FU-<n>)` PR (FU-804) is checked against its follow-up
# file (filed, marked done), its notes' Code review, CI and its paths (no
# owner path, plan or story) instead.
#
# Usage: review-and-merge.sh [--repo OWNER/NAME] [--co-author "Name <addr>"]...
#                            [--dry-run] [--expect-head SHA] <PR number>
#
# Run by a person's session, never by a workflow. It reads GitHub with
# `gh api` and the branch with git (objects only: it never touches the
# working tree and has no push), lists every problem it finds, and writes to
# GitHub only when there are none: first the PR's title and description, then
# the squash merge, sent with the head sha so GitHub refuses if the head
# moved. --expect-head refuses unless the PR's head is SHA (the merge lane
# pins the head it judged, PLAT-0012). --dry-run prints the squash message and stops. Exit 0 merged (or
# dry run clean), 1 refused, 2 usage.
#
# Pure rules: lib/merge_rules.py, changed-scope.py, build-merge-message.py.
# The pnpm lockfiles as main would hold them: merged-lockfile.sh (FU-891).
set -euo pipefail

SCRIPTS="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=development/scripts/lib/merge_tree.sh
source "$SCRIPTS/lib/merge_tree.sh"

refuse() {
    echo "refused: $*" >&2
    exit 1
}

usage() {
    sed -n '2,15p' "${BASH_SOURCE[0]}" >&2
    exit 2
}

# Merging is a person's act; a workflow must never run this.
if [[ -n "${CI:-}" || -n "${GITHUB_ACTIONS:-}" ]]; then
    refuse "this script does not run inside CI or a workflow; merge from a person's session"
fi

repo="" dry=0 pr="" expect_head=""
co_authors=()
while (($# > 0)); do
    case "$1" in
        --repo) (($# >= 2)) || usage; repo="$2"; shift 2 ;;
        --co-author) (($# >= 2)) || usage; co_authors+=(--co-author "$2"); shift 2 ;;
        --dry-run) dry=1; shift ;;
        --expect-head) (($# >= 2)) || usage; expect_head="$2"; shift 2 ;;
        -h | --help) usage ;;
        -*) usage ;;
        *) [[ -z "$pr" ]] || usage; pr="$1"; shift ;;
    esac
done
[[ "$pr" =~ ^[0-9]+$ ]] || usage
for tool in gh git python3; do
    command -v "$tool" >/dev/null 2>&1 || refuse "$tool is not installed"
done
git rev-parse --git-dir >/dev/null 2>&1 || refuse "run this inside the repository"

if [[ -z "$repo" ]]; then
    url="$(git remote get-url origin 2>/dev/null || true)"
    repo="$(sed -nE 's#^.*github\.com[:/]([^/]+/[^/]+)$#\1#p' <<<"$url")"
    repo="${repo%.git}"
fi
[[ "$repo" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]] || refuse "cannot tell the repository; pass --repo OWNER/NAME"
owner="${repo%%/*}"

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
facts="$work/facts"
mkdir -p "$facts/commits"
: >"$work/problems"
# read_file <commit> <path> <out>: writes the file as of that commit; 1, and
# no <out>, when the commit has no such file. Anything git can't read refuses:
# a failed read must never look like "there is nothing there" (FU-793).
read_file() {
    local entry
    rm -f "$3"
    entry="$(git ls-tree --full-tree "$1" -- "$2" 2>"$work/err")" || refuse "cannot read $2 at ${1:0:7}: $(cat "$work/err")"
    [[ -n "$entry" ]] || return 1
    git show "$1:$2" >"$3" 2>"$work/err" || refuse "cannot read $2 at ${1:0:7}: $(cat "$work/err")"
}
# plan_approved <plan file>: whether its last Plan review is an APPROVE. The
# rules answer yes or no; anything else is a failure to read it, and refuses.
plan_approved() {
    case "$("${PY[@]}" "$rules" plan-approved "$1" 2>"$work/err" || true)" in
        yes) return 0 ;;
        no) return 1 ;;
        *) refuse "cannot tell whether the plan is approved: $(tail -n1 "$work/err")" ;;
    esac
}
problem() { printf '%s\n' "$*" >>"$work/problems"; }

PY=(python3 -I)
rules="$SCRIPTS/lib/merge_rules.py"

# json_get FILE KEY.PATH: one field of a JSON file.
json_get() {
    "${PY[@]}" -c 'import json,sys
v = json.load(open(sys.argv[1]))
for k in sys.argv[2].split("."):
    v = v[k]
print(v)' "$@"
}

# ----------------------------------------------------- read GitHub (GET only)
gh api "repos/$repo/pulls/$pr" >"$facts/pr.json" 2>"$work/err" || refuse "cannot read PR #$pr: $(cat "$work/err")"
title="$(json_get "$facts/pr.json" title)" || refuse "cannot read PR #$pr's title"
head_sha="$(json_get "$facts/pr.json" head.sha)" || refuse "cannot read PR #$pr's head"
[[ "$head_sha" =~ ^[0-9a-f]{40}$ ]] || refuse "the PR's head is not a commit id"
# The merge lane (PLAT-0012) pins the head it judged; a push since then refuses.
[[ -z "$expect_head" || "$expect_head" == "$head_sha" ]] || refuse "the PR's head moved to ${head_sha:0:7} since the lane read ${expect_head:0:7}; run again"

if ! parsed="$("${PY[@]}" "$rules" title "$title")"; then
    refuse "$parsed"
fi
id="${parsed#* }"
fix=0
if [[ "$id" =~ ^FU-[1-9][0-9]*$ ]]; then
    fix=1
else
    [[ "$id" =~ ^[A-Z]{2,5}-[0-9]{4}$ ]] || refuse "bad story id"
fi

gh api --paginate "repos/$repo/pulls/$pr/reviews?per_page=100" >"$facts/reviews.json" 2>"$work/err" || refuse "cannot read the PR's reviews: $(cat "$work/err")"
gh api --paginate "repos/$repo/commits/$head_sha/check-runs?per_page=100" >"$facts/checks.json" 2>"$work/err" || refuse "cannot read the check runs: $(cat "$work/err")"
printf '%s\n' "$owner" >"$facts/owner"
printf '%s\n' "$repo" >"$facts/repo"

# ------------------------------------------------------- read the branch (git)
git fetch -q origin main 2>"$work/err" || refuse "cannot fetch main: $(cat "$work/err")"
base_tip="$(git rev-parse FETCH_HEAD)"
git fetch -q origin "pull/$pr/head" 2>"$work/err" || refuse "cannot fetch the PR's head: $(cat "$work/err")"
fetched="$(git rev-parse FETCH_HEAD)"
[[ "$fetched" == "$head_sha" ]] || refuse "the PR's head moved while reading it (fetched ${fetched:0:7}, PR says ${head_sha:0:7}); run again"
merge_base="$(git merge-base "$base_tip" "$head_sha")" || refuse "the branch shares no history with main"

notes_rel="development/backlog/pr-notes/$id.md"
readiness_rel="development/backlog/readiness.md"
story_rel="" plan_rel="" fu_rel=""
git diff --no-renames --name-only -z "$merge_base" "$head_sha" >"$facts/changed" 2>"$work/err" || refuse "cannot read what the branch changes: $(cat "$work/err")"
# git's `diff` leaves a submodule out when the checkout's .gitmodules says so,
# and then no list below would name it. This repo has none.
git ls-tree -r "$head_sha" >"$work/tree" 2>"$work/err" || refuse "cannot list the branch's files: $(cat "$work/err")"
links="$(awk -F '\t' '/^160000 / { print $2 }' "$work/tree")"
[[ -z "$links" ]] || problem "the branch holds a submodule, which the checks can't follow: $(paste -sd' ' <<<"$links")"
# The merge git makes by itself, whatever this checkout's attributes say about
# merging or the local settings about moved files.
own_merge=(env "GIT_ATTR_SOURCE=$base_tip" git -c merge.renames=true -c merge.directoryRenames=conflict merge-tree --write-tree)
# What the merge changes on main counts too: where main moved a file since the
# branch began, git puts the branch's edit at the new path (FU-946).
merged="$("${own_merge[@]}" "$base_tip" "$head_sha" 2>"$work/err")" && rc=0 || rc=$?
if ((rc == 0)); then
    git diff --no-renames --name-only -z "$base_tip" "$merged" >"$work/merged-changes" 2>"$work/err" || refuse "cannot read what the merge changes: $(cat "$work/err")"
    sort -zu "$facts/changed" "$work/merged-changes" >"$work/changed"
    mv "$work/changed" "$facts/changed"
else
    merged=""
    if ((rc == 1)); then
        problem "the branch does not merge into main without a conflict; merge main and settle it there"
    else
        problem "git can't merge the branch into main: $(cat "$work/err")"
    fi
fi
if ((fix)); then
    # A fix PR: no story or plan. Its follow-up file is read at the head (the
    # PR may file it) and must be the only one with its number.
    git ls-tree --name-only "$head_sha" development/backlog/followups/ >"$work/names" 2>"$work/err" || refuse "cannot list the follow-ups at ${head_sha:0:7}: $(cat "$work/err")"
    fu_rel="$(grep -E "^development/backlog/followups/FU-0*${id#FU-}-[a-z0-9-]+\.md$" "$work/names" || true)"
    [[ -z "$fu_rel" || "$(wc -l <<<"$fu_rel")" -eq 1 ]] || refuse "more than one follow-up file for $id at the head"
    [[ -z "$fu_rel" ]] || git show "$head_sha:$fu_rel" >"$facts/followup.md"
    [[ -n "$(git diff --no-renames --name-only "$merge_base" "$head_sha" -- "$notes_rel")" ]] || problem "the branch does not change its PR notes $notes_rel (the PR title names $id)"
    # What the jobs holding secrets run (lib/merge_reach.py), on main's tree,
    # the head's and the merged one: a fix PR may change none of it, even a file a story PR
    # brought into reach that FIX_ALLOWED_EXCEPT doesn't name yet. The trees
    # are read as data (lib/merge_tree.sh); nothing in them runs.
    : >"$facts/reached"
    : >"$facts/reach-problems"
    for tree in "$base_tip" "$head_sha" ${merged:+"$merged"}; do
        tdir="$work/tree-${tree:0:12}"
        rm -rf "$tdir"
        write_tree "$tree" "$tdir" || refuse "cannot read the tree of ${tree:0:7}"
        out="$("${PY[@]}" "$SCRIPTS/lib/merge_reach.py" reached "$tdir")" && rc=0 || rc=$?
        ((rc <= 1)) || refuse "the reach of the jobs that hold secrets could not be read at ${tree:0:7}"
        grep -v '^problem: ' <<<"$out" >>"$facts/reached" || true
        { grep '^problem: ' <<<"$out" || true; } | sed "s/^problem: /at ${tree:0:7}: /" >>"$facts/reach-problems"
        ((rc == 0)) || [[ -s "$facts/reach-problems" ]] || refuse "the reach check failed without naming a problem"
        rm -rf "$tdir"
    done
else
    git ls-tree --name-only "$base_tip" development/backlog/stories/ >"$work/names" 2>"$work/err" || refuse "cannot list the stories on main: $(cat "$work/err")"
    story_rel="$(grep -E "^development/backlog/stories/$id-[^/]+\.md$" "$work/names" || true)"
    [[ -n "$story_rel" && "$(wc -l <<<"$story_rel")" -eq 1 ]] || refuse "no story file for $id on main: unknown story id"
    plan_rel="development/backlog/plans/$id.md"

    plans_changed="$(tr '\0' '\n' <"$facts/changed" | { grep '^development/backlog/plans/' || true; } | { grep -v -x -F "$plan_rel" || true; })"
    [[ -z "$plans_changed" ]] || problem "the branch changes a plan other than $plan_rel ($(head -n1 <<<"$plans_changed")); exactly one plan, the story's, may change"
    # A chain PR after its plan PR merged (FU-774): main's plan already carries a
    # Plan review APPROVE, so the branch need not change the plan, but it must
    # change its PR notes. Main at the merge base then stands before the branch's
    # first commit in the order walk below (merge_rules.check_order, `base`).
    base_plan_approved=0
    if read_file "$merge_base" "$plan_rel" "$facts/base-plan.md" && plan_approved "$facts/base-plan.md"; then
        base_plan_approved=1
    fi
    # A branch cut before its plan merged, and never caught up, would be judged
    # as if main had no plan, by the branch's own copy of it (FU-793).
    if read_file "$base_tip" "$plan_rel" "$facts/main-tip-plan.md" && ((!base_plan_approved)) &&
        plan_approved "$facts/main-tip-plan.md"; then
        problem "main has an approved plan for this story that the branch hasn't merged; merge main and run again"
    fi
    if ((base_plan_approved)); then
        mkdir -p "$facts/base-commit"
        printf '%s\n' "$merge_base" >"$facts/base-commit/sha"
        cp "$facts/base-plan.md" "$facts/base-commit/plan"
        read_file "$merge_base" "$story_rel" "$facts/base-commit/story" || true
        [[ -n "$(git diff --no-renames --name-only "$merge_base" "$head_sha" -- "$notes_rel")" ]] || problem "the branch changes neither its plan $plan_rel nor its PR notes $notes_rel (the PR title names $id)"
    else
        [[ -n "$(git diff --no-renames --name-only "$merge_base" "$head_sha" -- "$plan_rel")" ]] || problem "the branch does not change its plan $plan_rel (the PR title names $id)"
    fi
fi

# walk <out> <rev-list argument>...: lists commits into a file. A list git
# broke off refuses; read from a pipe, the commits it lacks would go unseen.
walk() {
    local out="$1"
    shift
    git rev-list "$@" >"$out" 2>"$work/err" || refuse "cannot list the branch's commits: $(cat "$work/err")"
}

# A caught-up stacked PR (PLAT-0015, D-361): its base PR squash-merged, so
# its branch carries commits that are not on main. It is judged by content:
# the head must be main plus exactly the change its Code review approved,
# measured from the base that review recorded (`base <sha>`, read from the
# verdict commit's own notes). Then the base PRs' history is left out of the
# commit walk below. Anything short of that is refused.
stack_work="$work/stack"
mkdir -p "$stack_work"
merged_pulls="$stack_work/merged.jsonl"
parent_owners="$stack_work/owners"
: >"$merged_pulls"
: >"$parent_owners"
declare -A seen_pull=()
walk_excl=()
stacked="" stacked_ok=0

# merged_pulls_of <commit>: the merged PRs GitHub lists for a commit, as
# "number head squash" lines (GitHub's record, never the branch's word).
merged_pulls_of() {
    gh api "repos/$repo/commits/$1/pulls" >"$stack_work/p.json" 2>/dev/null || echo '[]' >"$stack_work/p.json"
    "${PY[@]}" -c 'import json,sys
for x in json.load(open(sys.argv[1])):
    if x.get("merged_at") and x.get("merge_commit_sha"):
        print(x["number"], x["head"]["sha"], x["merge_commit_sha"], sep="\t")' "$stack_work/p.json"
}
# record_pull <number> <head> <squash>: one merged PR for the facts.
record_pull() {
    [[ -z "${seen_pull[$1]:-}" ]] || return 0
    seen_pull[$1]=1
    local on_main=false in_head=false
    git merge-base --is-ancestor "$3" "$base_tip" && on_main=true
    git merge-base --is-ancestor "$3" "$head_sha" && in_head=true
    printf '{"number": %s, "head": "%s", "squash": "%s", "squash_on_main": %s, "squash_in_head": %s}\n' \
        "$1" "$2" "$3" "$on_main" "$in_head" >>"$merged_pulls"
}

foreign=()
ours_merge=""
walk "$work/walk" --merges --parents "$base_tip..$head_sha"
while read -r mc first rest; do
    for p in $rest; do
        if ! git merge-base --is-ancestor "$p" "$base_tip"; then
            foreign+=("$p")
            continue
        fi
        for t in "$mc" "$first"; do
            git rev-parse "$t^{tree}" >"$work/tree-$t" 2>"$work/err" || refuse "cannot read merge commit ${mc:0:7}: $(cat "$work/err")"
        done
        if cmp -s "$work/tree-$mc" "$work/tree-$first" && ! git merge-base --is-ancestor "$p" "$first"; then
            # A merge of a main commit that took nothing from it: the
            # `-s ours` catch-up past a base's squash. The branch carries a
            # base PR's commits, even when it has no foreign parent.
            ours_merge="$mc"
        fi
    done
done <"$work/walk"
for p in "${foreign[@]}"; do
    while IFS=$'\t' read -r num phead psquash; do
        [[ -n "$num" ]] || continue
        git cat-file -e "$phead^{commit}" 2>/dev/null || git fetch -q origin "pull/$num/head" 2>/dev/null || continue
        git cat-file -e "$psquash^{commit}" 2>/dev/null || continue
        git merge-base --is-ancestor "$p" "$phead" || continue
        printf '%s\t%s\n' "$p" "$num" >>"$parent_owners"
        record_pull "$num" "$phead" "$psquash"
        walk_excl+=("^$phead")
    done < <(merged_pulls_of "$p")
done

# The notes main already holds, at the merge base and at its tip: an APPROVE in
# them reviewed another PR, never this one (FU-863). The tip's catch a verdict
# copied from main by a branch that never merged it (FU-872).
read_file "$merge_base" "$notes_rel" "$facts/main-notes.md" || true
read_file "$base_tip" "$notes_rel" "$facts/main-tip-notes.md" || true
# The notes at every commit of main that changed them, oldest first: rounds that
# came with one commit landed as one PR (FU-946).
mkdir -p "$facts/main-notes-log"
walk "$work/walk" --reverse --first-parent "$base_tip" -- "$notes_rel"
n=0
while read -r c; do
    read_file "$c" "$notes_rel" "$(printf '%s/main-notes-log/%05d' "$facts" "$n")" || true
    n=$((n + 1))
done <"$work/walk"

# The PR's own commits (none of the merged bases'), oldest first, and the
# one that added the latest Code review APPROVE, with its verdict line.
own=()
own_notes=()
walk "$work/walk" --reverse --topo-order "$base_tip..$head_sha" "${walk_excl[@]}"
while read -r c; do
    own+=("$c")
    if read_file "$c" "$notes_rel" "$stack_work/n-${#own[@]}"; then
        own_notes+=("$stack_work/n-${#own[@]}")
    else
        own_notes+=("-")
    fi
done <"$work/walk"
approved="" verdict_line=""
if ((${#own[@]} > 0)); then
    got="$("${PY[@]}" "$SCRIPTS/lib/stack_check.py" approved "${own_notes[@]}")"
    if [[ -n "$got" ]]; then
        approved="${own[${got%%$'\t'*}]}"
        verdict_line="${got#*$'\t'}"
    fi
fi
reviewed="$(grep -oE '\bbase [0-9a-f]{7,40}\b' <<<"$verdict_line" | head -n1 | cut -d' ' -f2 || true)"
base_sha=""
[[ -z "$reviewed" ]] || base_sha="$(git rev-parse -q --verify "$reviewed^{commit}" 2>/dev/null || true)"

# Stacked: a merge brings in commits not on main, a merge took nothing from
# main (the `-s ours` catch-up past a squash), or the review was of a change
# against a base that is not on main. Otherwise nothing here applies.
is_stacked=0
((${#foreign[@]} == 0)) || is_stacked=1
[[ -z "$ours_merge" ]] || is_stacked=1
if [[ -n "$reviewed" ]] && { [[ -z "$base_sha" ]] || ! git merge-base --is-ancestor "$base_sha" "$base_tip"; }; then
    is_stacked=1
fi
if ((is_stacked)); then
    base_on_main=false base_in_approved=false merge_clean=false tree_expected="" differing="" base_owner=""
    if [[ -n "$base_sha" ]]; then
        git merge-base --is-ancestor "$base_sha" "$base_tip" && base_on_main=true
        # The reviewed base may be a merged PR's final head, or an earlier
        # head of it when the base pushed more after this review.
        while IFS=$'\t' read -r num phead psquash; do
            [[ -n "$num" ]] || continue
            git cat-file -e "$phead^{commit}" 2>/dev/null || git fetch -q origin "pull/$num/head" 2>/dev/null || continue
            git cat-file -e "$psquash^{commit}" 2>/dev/null || continue
            git merge-base --is-ancestor "$base_sha" "$phead" || continue
            record_pull "$num" "$phead" "$psquash"
            base_owner="$num"
        done < <(merged_pulls_of "$base_sha")
        if [[ -n "$approved" ]] && git merge-base --is-ancestor "$base_sha" "$approved"; then
            base_in_approved=true
            if tree_expected="$(git merge-tree --write-tree --merge-base="$base_sha" "$merge_base" "$approved" 2>/dev/null | head -n1)"; then
                merge_clean=true
                differing="$(git diff --no-renames --name-only "$tree_expected" "$head_sha^{tree}" | head -n 50)"
            else
                tree_expected=""
            fi
        fi
    fi
    "${PY[@]}" -c 'import json,sys
a = sys.argv
owners = dict(l.rstrip("\n").split("\t") for l in open(a[3]) if l.strip())
json.dump({
    "reviewed_base": a[4] or None, "base_sha": a[5] or None,
    "base_on_main": a[6] == "true", "base_in_approved": a[7] == "true",
    "foreign_parents": a[8].split(), "parent_owner": owners,
    "merged": [json.loads(l) for l in open(a[2]) if l.strip()],
    "merge_clean": a[9] == "true", "tree_expected": a[10] or None, "tree_head": a[11],
    "differing": [x for x in a[12].split("\n") if x],
    "git_version": [int(x) for x in a[13].split(".")[:2]],
    "main_base": a[14], "approved": a[15] or "0" * 40,
    "base_owner": int(a[16]) if a[16] else None,
}, open(a[1], "w"))' "$stack_work/facts.json" "$merged_pulls" "$parent_owners" "$reviewed" "$base_sha" \
        "$base_on_main" "$base_in_approved" "${foreign[*]}" "$merge_clean" "$tree_expected" \
        "$(git rev-parse "$head_sha^{tree}")" "$differing" "$(git --version | grep -oE '[0-9]+\.[0-9]+' | head -n1)" \
        "$merge_base" "$approved" "$base_owner"
    if judged="$("${PY[@]}" "$SCRIPTS/lib/stack_check.py" judge "$stack_work/facts.json")"; then
        stacked_ok=1
        stacked="${judged#ok$'\t'}"
        # No line when the reviewed base is already on main: the ordinary
        # squash message says it all.
        [[ -z "$stacked" ]] || printf '%s\n' "$stacked" >"$facts/stacked"
        walk_excl+=("^$base_sha")
    else
        printf '%s\n' "$judged" | sed 's/^/stacked PR: /' >>"$work/problems"
        walk_excl=()
    fi
else
    walk_excl=()
fi

# Commits oldest first. A merge commit is fine only when it brings in main,
# and it is judged like any other commit by what it adds itself: every path
# where it differs from the merge git makes of the same two parents by itself,
# and every path git reports a conflict on (FU-946). So git's own merge adds
# none, even when it combined both sides' edits to one file, and any other
# content does: a hand edit, a conflict resolved either way, a change of
# main's left out. A caught-up stacked PR keeps the `--cc` list (paths that
# differ from every parent): its catch-up merges differ by design, and its
# whole content was compared above. What such a merge adds beside git's own is
# still listed apart (differs), for the rule that an APPROVE keeps its round
# and label.
#
# conflict_paths FIELD...: the paths `merge-tree -z --name-only` reports after
# the tree, NUL-ended: the conflicted files, an empty field, then messages of
# a count, that many paths, a kind and a text. A folder that main split in two
# is a conflict that only a message names.
conflict_paths() {
    local count
    while (($# > 0)) && [[ -n "$1" ]]; do
        printf '%s\0' "$1"
        shift
    done
    shift || true
    while (($# > 0)); do
        count="$1"
        shift
        [[ "${*:count+1:1}" != CONFLICT* ]] || printf '%s\0' "${@:1:count}"
        shift "$((count + 2))"
    done
}
n=0
walk "$work/walk" --reverse --topo-order --parents "$base_tip..$head_sha" "${walk_excl[@]}"
while read -r sha parents; do
    read -ra ps <<<"$parents"
    if ((${#ps[@]} == 0)); then
        problem "root commit ${sha:0:7} in the branch"
        continue
    fi
    d="$(printf '%s/commits/%04d' "$facts" "$n")"
    n=$((n + 1))
    mkdir -p "$d"
    printf '%s\n' "$sha" >"$d/sha"
    : >"$d/differs"
    if ((${#ps[@]} > 1)); then
        : >"$d/merge"
        for p in "${ps[@]:1}"; do
            git merge-base --is-ancestor "$p" "$base_tip" || ((stacked_ok)) || problem "merge commit ${sha:0:7} merges ${p:0:7}, which is not on main; the order of work can't be checked"
        done
        list=files
        if ((stacked_ok)); then
            git diff-tree --no-commit-id --cc --name-only -r -z --no-renames "$sha" >"$d/files"
            list=differs
        fi
        if ((${#ps[@]} > 2)); then
            problem "merge commit ${sha:0:7} has ${#ps[@]} parents; merge main on its own"
            : >"$d/files"
        else
            "${own_merge[@]}" -z --name-only "${ps[0]}" "${ps[1]}" >"$work/redone" 2>"$work/err" && rc=0 || rc=$?
            mapfile -d '' -t redone <"$work/redone"
            ((rc <= 1 && ${#redone[@]} > 0)) || refuse "git can't redo merge commit ${sha:0:7}: $(cat "$work/err")"
            git diff --no-renames --name-only -z "${redone[0]}" "$sha^{tree}" >"$d/$list"
            # Exit 1 is a conflict. Only one in a text file leaves marks in the
            # tree; for a deleted, renamed or binary file git keeps a side
            # whole, so the paths come from git's own report as well.
            ((rc == 0)) || conflict_paths "${redone[@]:1}" >>"$d/$list"
        fi
    else
        git diff-tree --no-commit-id --name-only -r -z --no-renames "$sha" >"$d/files"
    fi
    on_main="$(git merge-base "$base_tip" "$sha")" || refuse "commit ${sha:0:7} shares no history with main"
    read_file "$on_main" "$notes_rel" "$d/main-notes" || true
    if ((!fix)); then
        read_file "$on_main" "$plan_rel" "$d/main-plan" || true
        read_file "$sha" "$plan_rel" "$d/plan" || true
        read_file "$sha" "$story_rel" "$d/story" || true
    fi
    read_file "$sha" "$notes_rel" "$d/notes" || true
done <"$work/walk"

read_file "$merge_base" "$readiness_rel" "$work/base-readiness.md" || true
read_file "$head_sha" "$readiness_rel" "$work/head-readiness.md" || true

# What the message is built from: the head's files, new decisions, trailers.
# A fix PR's message comes from its follow-up file in place of a story and plan.
if ((fix)); then
    [[ -z "$fu_rel" ]] || printf '%s\n' "$fu_rel" >"$facts/followup_path"
else
    read_file "$head_sha" "$story_rel" "$facts/story.md" || : >"$facts/story.md"
    read_file "$head_sha" "$plan_rel" "$facts/plan.md" || : >"$facts/plan.md"
    printf '%s\n' "$story_rel" >"$facts/story_path"
fi
read_file "$head_sha" "$notes_rel" "$facts/notes.md" || : >"$facts/notes.md"
# Entry files (PLAT-0011): requirements/decisions/D-<n>-*.md and
# development/backlog/followups/FU-<n>-*.md. entry_ids TREE prints the ids
# a tree holds, from the file names and from the old one-page files.
entry_dirs=(requirements/decisions/ development/backlog/followups/)
entry_ids() {
    {
        git ls-tree -r --name-only "$1" -- "${entry_dirs[@]}" | sed -nE 's#^.*/(D|FU)-0*([0-9]+)-[a-z0-9-]+\.md$#\1-\2#p'
        { ! read_file "$1" requirements/decisions.md "$work/page" || cat "$work/page"; } | { grep -oE '^### D-[0-9]+' || true; } | sed 's/^### //'
        { ! read_file "$1" development/backlog/followups.md "$work/page" || cat "$work/page"; } | { grep -oE '^\| FU-[0-9]+' || true; } | sed 's/^| //'
    } | sed -E 's/^(D|FU)-0*([0-9])/\1-\2/'
}
entry_ids "$merge_base" | sort -u >"$work/ids-base"
entry_ids "$base_tip" | sort -u >"$work/ids-main"
# The branch's new numbers: the ids of the entry files it adds, less those
# main's merge base had (a moved entry keeps its number).
git diff --no-renames --name-only --diff-filter=A "$merge_base" "$head_sha" -- "${entry_dirs[@]}" |
    sed -nE 's#^.*/(D|FU)-0*([0-9]+)-[a-z0-9-]+\.md$#\1-\2#p' | sort -u |
    comm -23 - "$work/ids-base" >"$work/ids-new"
# New decisions for the message: added ### D- headings in the old file, and
# the new decision files, less the ids the merge base had.
{
    git diff --no-renames -U0 "$merge_base" "$head_sha" -- requirements/decisions.md |
        { grep -oE '^\+### D-[0-9]+' || true; } | sed 's/^+### //'
    { grep -E '^D-' "$work/ids-new" || true; }
} | awk 'NR == FNR { had[$0] = 1; next } !had[$0] && !seen[$0]++' "$work/ids-base" - >"$facts/decisions_added"
# Every new number must be claimed on the ledger for this PR's ID and not be
# on main already (numbers.sh check-claims; D-341).
if [[ -s "$work/ids-new" ]]; then
    mapfile -t new_ids <"$work/ids-new"
    claims_out="$("$SCRIPTS/numbers.sh" --repo "$repo" check-claims --for "$id" --taken "$work/ids-main" "${new_ids[@]}" 2>&1)" && rc=0 || rc=$?
    ((rc <= 1)) || refuse "the number check failed to run: $claims_out"
    ((rc == 0)) || [[ -n "$claims_out" ]] || refuse "the number check failed without naming a problem"
    [[ -z "$claims_out" ]] || printf '%s\n' "$claims_out" | sed 's/^numbers: //' >>"$work/problems"
fi
git log --no-merges --format=%B "$base_tip..$head_sha" | { grep -iE '^co-authored-by:' || true; } >"$facts/trailers"

# ------------------------------------------------------------------ the rules
if ((fix)); then
    rules_out="$("${PY[@]}" "$rules" check-fix "$facts" "$id" "${fu_rel:--}" "$notes_rel")" && rc=0 || rc=$?
else
    rules_out="$("${PY[@]}" "$rules" check "$facts" "$id" "$story_rel" "$plan_rel" "$notes_rel")" && rc=0 || rc=$?
fi
((rc <= 1)) || refuse "cannot read the facts gathered for PR #$pr"
# A crash also exits 1 (Python's uncaught error), with nothing on stdout: that
# is a failure to judge, never a pass (FU-804).
((rc == 0)) || [[ -n "$rules_out" ]] || refuse "the merge rules failed without naming a problem"
[[ -z "$rules_out" ]] || printf '%s\n' "$rules_out" >>"$work/problems"

# A path a chain PR adds is main's for the next PR, so the reviewer sees it even
# when this PR changes no file under it.
if [[ -s "$facts/added-paths" ]]; then
    echo "note: this PR adds $(paste -sd ' ' "$facts/added-paths") to the story's paths with no new Plan review" >&2
fi
if [[ -f "$facts/frozen-story.md" ]]; then
    scope_args=(--story-file "$facts/frozen-story.md" --story-id "$id" --story-path "$story_rel")
    [[ ! -f "$work/base-readiness.md" ]] || scope_args+=(--base-readiness "$work/base-readiness.md")
    [[ ! -f "$work/head-readiness.md" ]] || scope_args+=(--head-readiness "$work/head-readiness.md")
    # Files the story's paths gained after the work began pass only when the
    # Code review APPROVE names them (FU-863), judged on that commit's story.
    [[ ! -f "$facts/reviewed-story.md" ]] || scope_args+=(--reviewed-story-file "$facts/reviewed-story.md" --late-files "$facts/late-files")
    scope_out="$("${PY[@]}" "$SCRIPTS/changed-scope.py" "${scope_args[@]}" <"$facts/changed")" && rc=0 || rc=$?
    ((rc <= 1)) || refuse "the scope check failed to run"
    ((rc == 0)) || [[ -n "$scope_out" ]] || refuse "the scope check failed without naming a problem"
    if [[ -n "$scope_out" ]]; then
        printf '%s\n' "$scope_out" >>"$work/problems"
        # Other scope problems (a name that can't be read) don't turn on it.
        [[ "$scope_out" != *"story's paths"* ]] ||
            problem "for the files above, the story's paths count as of $(cat "$facts/frozen-at")"
    fi
fi

msg_out="$("${PY[@]}" "$SCRIPTS/build-merge-message.py" --dir "$facts" --out "$work/out" "${co_authors[@]}")" && rc=0 || rc=$?
((rc <= 1)) || refuse "the message builder failed to run"
((rc == 0)) || [[ -n "$msg_out" ]] || refuse "the message builder failed without naming a problem"
[[ -z "$msg_out" ]] || printf '%s\n' "$msg_out" >>"$work/problems"

# Green alone is not green together: the pnpm lockfiles as main would hold
# them after this merge (FU-891).
lock_out="$("$SCRIPTS/merged-lockfile.sh" --commits "$base_tip" "$head_sha" 2>"$work/err")" && rc=0 || rc=$?
# Being unable to check stops the merge, but never hides a rule already broken.
((rc <= 1)) || [[ -s "$work/problems" ]] || refuse "$(cat "$work/err")"
((rc != 1)) || [[ -n "$lock_out" ]] || refuse "the lockfile check failed without naming a problem"
((rc != 1)) || { grep -v ': [^ ]*pnpm-lock\.yaml installs$' <<<"$lock_out" || true; } >>"$work/problems"

if [[ -s "$work/problems" ]]; then
    echo "refused: PR #$pr ($id) is not ready to merge:" >&2
    sed 's/^/  - /' "$work/problems" >&2
    exit 1
fi

echo "PR #$pr ($id): every check passed" >&2
if ((dry)); then
    cat "$work/out/message.txt"
    exit 0
fi

# A fix PR was judged against what main's secret-holding jobs reach. If main
# moved since, a story may have brought one of its files into reach (FU-817).
if ((fix)); then
    git fetch -q origin main 2>"$work/err" || refuse "cannot fetch main: $(cat "$work/err")"
    now="$(git rev-parse FETCH_HEAD)"
    [[ "$now" == "$base_tip" ]] || refuse "main moved from ${base_tip:0:7} to ${now:0:7} while this fix PR was checked; run again"
fi

# ------------------------------------------------- write to GitHub (only now)
gh api -X PATCH "repos/$repo/pulls/$pr" --input "$work/out/patch.json" >/dev/null 2>"$work/err" ||
    refuse "GitHub would not update the PR: $(cat "$work/err")"
gh api -X PUT "repos/$repo/pulls/$pr/merge" --input "$work/out/merge.json" >/dev/null 2>"$work/err" ||
    refuse "GitHub refused the merge (the head moved or it is not mergeable; nothing was retried): $(cat "$work/err")"
echo "merged PR #$pr ($id) as a squash of ${head_sha:0:7}" >&2
