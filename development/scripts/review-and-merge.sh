#!/usr/bin/env bash
# The one way a story merges (D-21, PLAT-0004): checks a story PR against its
# story, plan, notes and CI, rebuilds its description, and squash-merges it.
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
set -euo pipefail

SCRIPTS="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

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
[[ "$id" =~ ^[A-Z]{2,5}-[0-9]{4}$ ]] || refuse "bad story id"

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

story_rel="$(git ls-tree --name-only "$base_tip" development/backlog/stories/ | grep -E "^development/backlog/stories/$id-[^/]+\.md$" || true)"
[[ -n "$story_rel" && "$(wc -l <<<"$story_rel")" -eq 1 ]] || refuse "no story file for $id on main: unknown story id"
plan_rel="development/backlog/plans/$id.md"
notes_rel="development/backlog/pr-notes/$id.md"
readiness_rel="development/backlog/readiness.md"

git diff --no-renames --name-only -z "$merge_base" "$head_sha" >"$facts/changed"
plans_changed="$(git diff --no-renames --name-only "$merge_base" "$head_sha" -- development/backlog/plans/ | grep -v -x "$plan_rel" || true)"
[[ -z "$plans_changed" ]] || problem "the branch changes a plan other than $plan_rel ($(head -n1 <<<"$plans_changed")); exactly one plan, the story's, may change"
[[ -n "$(git diff --no-renames --name-only "$merge_base" "$head_sha" -- "$plan_rel")" ]] || problem "the branch does not change its plan $plan_rel (the PR title names $id)"

# Commits oldest first. A merge commit is fine only when it brings in main,
# and it is judged like any other commit by what it adds itself: the paths
# whose merged content differs from every parent (`--cc`: content staged
# into the merge and conflict resolutions). A clean merge of main adds none.
n=0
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
    if ((${#ps[@]} > 1)); then
        for p in "${ps[@]:1}"; do
            git merge-base --is-ancestor "$p" "$base_tip" || problem "merge commit ${sha:0:7} merges ${p:0:7}, which is not on main; the order of work can't be checked"
        done
        git diff-tree --no-commit-id --cc --name-only -r -z --no-renames "$sha" >"$d/files"
    else
        git diff-tree --no-commit-id --name-only -r -z --no-renames "$sha" >"$d/files"
    fi
    git cat-file -e "$sha:$plan_rel" 2>/dev/null && git show "$sha:$plan_rel" >"$d/plan"
    git cat-file -e "$sha:$story_rel" 2>/dev/null && git show "$sha:$story_rel" >"$d/story"
    git cat-file -e "$sha:$notes_rel" 2>/dev/null && git show "$sha:$notes_rel" >"$d/notes"
done < <(git rev-list --reverse --topo-order --parents "$base_tip..$head_sha")

git cat-file -e "$merge_base:$readiness_rel" 2>/dev/null && git show "$merge_base:$readiness_rel" >"$work/base-readiness.md"
git cat-file -e "$head_sha:$readiness_rel" 2>/dev/null && git show "$head_sha:$readiness_rel" >"$work/head-readiness.md"

# What the message is built from: the head's files, new decisions, trailers.
git show "$head_sha:$story_rel" >"$facts/story.md" 2>/dev/null || true
git show "$head_sha:$plan_rel" >"$facts/plan.md" 2>/dev/null || true
git show "$head_sha:$notes_rel" >"$facts/notes.md" 2>/dev/null || true
printf '%s\n' "$story_rel" >"$facts/story_path"
# Entry files (PLAT-0011): requirements/decisions/D-<n>-*.md and
# development/backlog/followups/FU-<n>-*.md. entry_ids TREE prints the ids
# a tree holds, from the file names and from the old one-page files.
entry_dirs=(requirements/decisions/ development/backlog/followups/)
entry_ids() {
    {
        git ls-tree -r --name-only "$1" -- "${entry_dirs[@]}" | sed -nE 's#^.*/(D|FU)-0*([0-9]+)-[a-z0-9-]+\.md$#\1-\2#p'
        { git show "$1:requirements/decisions.md" 2>/dev/null || true; } | { grep -oE '^### D-[0-9]+' || true; } | sed 's/^### //'
        { git show "$1:development/backlog/followups.md" 2>/dev/null || true; } | { grep -oE '^\| FU-[0-9]+' || true; } | sed 's/^| //'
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
    [[ -z "$claims_out" ]] || printf '%s\n' "$claims_out" | sed 's/^numbers: //' >>"$work/problems"
fi
git log --no-merges --format=%B "$base_tip..$head_sha" | { grep -iE '^co-authored-by:' || true; } >"$facts/trailers"

# ------------------------------------------------------------------ the rules
rules_out="$("${PY[@]}" "$rules" check "$facts" "$id" "$story_rel" "$plan_rel" "$notes_rel")" && rc=0 || rc=$?
((rc <= 1)) || refuse "cannot read the facts gathered for PR #$pr"
[[ -z "$rules_out" ]] || printf '%s\n' "$rules_out" >>"$work/problems"

if [[ -f "$facts/frozen-story.md" ]]; then
    scope_args=(--story-file "$facts/frozen-story.md" --story-id "$id" --story-path "$story_rel")
    [[ ! -f "$work/base-readiness.md" ]] || scope_args+=(--base-readiness "$work/base-readiness.md")
    [[ ! -f "$work/head-readiness.md" ]] || scope_args+=(--head-readiness "$work/head-readiness.md")
    scope_out="$("${PY[@]}" "$SCRIPTS/changed-scope.py" "${scope_args[@]}" <"$facts/changed")" && rc=0 || rc=$?
    ((rc <= 1)) || refuse "the scope check failed to run"
    [[ -z "$scope_out" ]] || printf '%s\n' "$scope_out" >>"$work/problems"
fi

msg_out="$("${PY[@]}" "$SCRIPTS/build-merge-message.py" --dir "$facts" --out "$work/out" "${co_authors[@]}")" && rc=0 || rc=$?
((rc <= 1)) || refuse "the message builder failed to run"
[[ -z "$msg_out" ]] || printf '%s\n' "$msg_out" >>"$work/problems"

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

# ------------------------------------------------- write to GitHub (only now)
gh api -X PATCH "repos/$repo/pulls/$pr" --input "$work/out/patch.json" >/dev/null 2>"$work/err" ||
    refuse "GitHub would not update the PR: $(cat "$work/err")"
gh api -X PUT "repos/$repo/pulls/$pr/merge" --input "$work/out/merge.json" >/dev/null 2>"$work/err" ||
    refuse "GitHub refused the merge (the head moved or it is not mergeable; nothing was retried): $(cat "$work/err")"
echo "merged PR #$pr ($id) as a squash of ${head_sha:0:7}" >&2
