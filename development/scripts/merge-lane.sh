#!/usr/bin/env bash
# The merge lane (PLAT-0012, D-310..D-314): merges the open PRs labelled
# merge-ready, one at a time, oldest first, through review-and-merge.sh.
#
# Usage: merge-lane.sh [--repo OWNER/NAME] [--dry-run] [--break-stale-lock]
#
# Stops first if main's check is red (exit 4: fix main, runbook). Holds the
# tag merge-lane-lock while it runs; exit 3 if another lane holds it
# (--break-stale-lock takes one older than 30 minutes). Owner paths get
# needs-owner, never a merge (D-313). Conflicts, drafts, stale stacks and rule
# refusals lose merge-ready, get merge-blocked and one comment; brief GitHub
# errors keep the label for the next run. --dry-run prints the queue only.
# Exit 0 run finished, 1 error, 3 lock held, 4 main red. Steward's side
# (red main, reverts): development/runbooks/merge-lane.md.
set -euo pipefail

SCRIPTS="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PY=(python3 -I)
LANE=("${PY[@]}" "$SCRIPTS/lib/merge_lane.py")

die() { echo "merge lane: $*" >&2; exit 1; }
usage() { sed -n '2,14p' "${BASH_SOURCE[0]}" >&2; exit 2; }

# Merging is a person's act (D-312); a workflow must never run this.
if [[ -n "${CI:-}" || -n "${GITHUB_ACTIONS:-}" ]]; then
    die "refusing to run inside CI or a workflow; run the lane from a person's or agent's session"
fi

repo="" dry=0 break_stale=0
while (($# > 0)); do
    case "$1" in
        --repo) (($# >= 2)) || usage; repo="$2"; shift 2 ;;
        --dry-run) dry=1; shift ;;
        --break-stale-lock) break_stale=1; shift ;;
        *) usage ;;
    esac
done
for tool in gh git python3; do command -v "$tool" >/dev/null 2>&1 || die "$tool is not installed"; done
git rev-parse --git-dir >/dev/null 2>&1 || die "run this inside the repository"
if [[ -z "$repo" ]]; then
    url="$(git remote get-url origin 2>/dev/null || true)"
    repo="$(sed -nE 's#^.*github\.com[:/]([^/]+/[^/]+)$#\1#p' <<<"$url")"
    repo="${repo%.git}"
fi
[[ "$repo" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]] || die "cannot tell the repository; pass --repo OWNER/NAME"

work="$(mktemp -d)"
my_tag="" started=0
merged=() blocked=() owner=() waiting=() retry=() by_hand=()
summary() {
    echo "merge lane: merged ${merged[*]:-none}; blocked ${blocked[*]:-none}; needs owner ${owner[*]:-none}; waiting ${waiting[*]:-none}; retry ${retry[*]:-none}; by hand ${by_hand[*]:-none}"
    ((${#merged[@]} == 0)) || echo "merge lane: watch main's check for the commits above (development/runbooks/merge-lane.md)"
}
# jget KEY.PATH: one field of the JSON on stdin.
jget() { "${PY[@]}" -c 'import json,sys
v = json.load(sys.stdin)
for k in sys.argv[1].split("."):
    v = v[k]
print(v)' "$1"; }
lock_points_at() { [[ "$(gh api "repos/$repo/git/ref/tags/merge-lane-lock" 2>/dev/null | jget object.sha 2>/dev/null)" == "$1" ]]; }
cleanup() {
    # Remove the lock only while it is still ours (a stale-lock breaker may own it now).
    if [[ -n "$my_tag" ]] && lock_points_at "$my_tag"; then
        gh api -X DELETE "repos/$repo/git/refs/tags/merge-lane-lock" >/dev/null 2>&1 ||
            echo "merge lane: could not remove the lock tag merge-lane-lock; delete it before the next run" >&2
    fi
    ((started == 0)) || summary
    git for-each-ref --format='%(refname)' refs/merge-lane/ | while read -r r; do git update-ref -d "$r"; done 2>/dev/null || true
    rm -rf "$work"
}
trap cleanup EXIT

# body NAME JSON: a request body for gh's --input.
body() { printf '%s' "$2" >"$work/$1.json"; printf '%s' "$work/$1.json"; }
jstr() { "${PY[@]}" -c 'import json,sys; print(json.dumps(sys.argv[1]))' "$1"; }

main_sha="$(gh api "repos/$repo/git/ref/heads/main" 2>"$work/err" | jget object.sha)" || die "cannot read main: $(cat "$work/err")"

# ----------------------------------------------- main first: red stops the line
gh api --paginate "repos/$repo/commits/$main_sha/check-runs?per_page=100" >"$work/main-checks.json" 2>"$work/err" ||
    die "cannot read main's checks: $(cat "$work/err")"
"${LANE[@]}" main-red "$work/main-checks.json" && red=0 || red=$?
((red <= 1)) || die "cannot read main's checks"
if ((red == 0)); then
    echo "merge lane: main's check is red at ${main_sha:0:7}; merging nothing until main is green (development/runbooks/merge-lane.md)" >&2
    exit 4
fi

# ------------------------------------------------------------------- the lock
take_lock() {
    local tag
    tag="$(gh api -X POST "repos/$repo/git/tags" \
        --input "$(body tag "{\"tag\":\"merge-lane-lock\",\"message\":\"merge lane running since $(date -u +%Y-%m-%dT%H:%M:%SZ)\",\"object\":\"$main_sha\",\"type\":\"commit\"}")" 2>"$work/err" | jget sha)" ||
        die "cannot make the lock tag: $(cat "$work/err")"
    if gh api -X POST "repos/$repo/git/refs" --input "$(body ref "{\"ref\":\"refs/tags/merge-lane-lock\",\"sha\":\"$tag\"}")" >/dev/null 2>"$work/err"; then
        my_tag="$tag"
        return 0
    fi
    grep -q 'HTTP 422' "$work/err" || die "cannot take the lock: $(cat "$work/err")"
    return 1
}
if ((!dry)) && ! take_lock; then
    taken=0
    if ((break_stale)) &&
        stale_tag="$(gh api "repos/$repo/git/ref/tags/merge-lane-lock" 2>/dev/null | jget object.sha)" &&
        gh api "repos/$repo/git/tags/$stale_tag" >"$work/lock.json" 2>/dev/null &&
        "${LANE[@]}" stale "$work/lock.json" "$(date +%s)" &&
        lock_points_at "$stale_tag"; then
        gh api -X DELETE "repos/$repo/git/refs/tags/merge-lane-lock" >/dev/null 2>&1 || true
        echo "merge lane: took over a stale lock" >&2
        take_lock && taken=1
    fi
    ((taken)) || { echo "merge lane: another lane holds the lock (tag merge-lane-lock); stopping" >&2; exit 3; }
fi
t0="$(date +%s)"

# ------------------------------------------------------------------ the queue
gh api --paginate "repos/$repo/pulls?state=open&per_page=100" >"$work/pulls.json" 2>"$work/err" ||
    die "cannot list open PRs: $(cat "$work/err")"
mkdir -p "$work/q"
"${LANE[@]}" labelled "$work/pulls.json" >"$work/labelled"
git fetch -q origin "+refs/heads/main:refs/merge-lane/main" 2>"$work/err" || die "cannot fetch main: $(cat "$work/err")"
while read -r n; do
    git fetch -q origin "+refs/pull/$n/head:refs/merge-lane/pr/$n" 2>"$work/err" || die "cannot fetch PR #$n: $(cat "$work/err")"
    git rev-parse "refs/merge-lane/pr/$n" >"$work/q/$n.head"
    # Judged on this head, from git (no API page limit); the merge is pinned to it.
    git diff -z --no-renames --name-only "$(git merge-base refs/merge-lane/main "refs/merge-lane/pr/$n")" "refs/merge-lane/pr/$n" >"$work/q/$n.files"
    git log --no-merges --format=%s "refs/merge-lane/main..refs/merge-lane/pr/$n" >"$work/q/$n.subjects"
done <"$work/labelled"
"${LANE[@]}" queue "$work/pulls.json" "$work/q" >"$work/queue"

if ((dry)); then
    echo "merge lane (dry run): the queue, in order"
    if [[ -s "$work/queue" ]]; then sed 's/^/  /' "$work/queue"; else echo "  (nothing labelled merge-ready)"; fi
    exit 0
fi
started=1

gh api --paginate "repos/$repo/labels?per_page=100" >"$work/labels.json" 2>"$work/err" || die "cannot list labels: $(cat "$work/err")"
for l in merge-ready merge-blocked needs-owner; do
    grep -q "\"name\": *\"$l\"" "$work/labels.json" && continue
    gh api -X POST "repos/$repo/labels" --input "$(body label "{\"name\":\"$l\",\"color\":\"5319e7\",\"description\":\"Merge lane (PLAT-0012)\"}")" >/dev/null 2>"$work/err" ||
        die "cannot make the label $l: $(cat "$work/err")"
done

say_on() { # say_on PR KIND [DETAIL_FILE]
    "${LANE[@]}" comment "$2" ${3:+"$3"} >"$work/text"
    gh api -X POST "repos/$repo/issues/$1/comments" --input "$(body comment "{\"body\":$(jstr "$(cat "$work/text")")}")" >/dev/null 2>"$work/err" ||
        die "cannot comment on PR #$1: $(cat "$work/err")"
}
relabel() { # relabel PR NEW_LABEL
    gh api -X DELETE "repos/$repo/issues/$1/labels/merge-ready" >/dev/null 2>"$work/err" || die "cannot unlabel PR #$1: $(cat "$work/err")"
    gh api -X POST "repos/$repo/issues/$1/labels" --input "$(body labels "{\"labels\":[\"$2\"]}")" >/dev/null 2>"$work/err" ||
        die "cannot label PR #$1: $(cat "$work/err")"
}
block() { relabel "$1" merge-blocked; say_on "$@"; blocked+=("#$1"); }

while read -r verdict n; do
    case "$verdict" in
        wait) waiting+=("#$n"); continue ;;
        by-hand) by_hand+=("#$n"); continue ;;
        owner)
            "${LANE[@]}" owner-paths "$work/q/$n.files" >"$work/detail"
            relabel "$n" needs-owner; say_on "$n" owner "$work/detail"; owner+=("#$n"); continue ;;
        draft | base-gone | rebase) block "$n" "$verdict"; continue ;;
        merge) ;;
        *) die "unknown verdict $verdict for #$n" ;;
    esac
    # Before each merge: still our lock, and well inside the stale age (D-314).
    if ! lock_points_at "$my_tag"; then
        my_tag=""
        die "the lock is no longer ours; stopping before PR #$n"
    fi
    if (($(date +%s) - t0 > 20 * 60)); then retry+=("#$n"); continue; fi
    git fetch -q origin "+refs/heads/main:refs/merge-lane/main" 2>"$work/err" || { retry+=("#$n"); continue; }
    head="$(cat "$work/q/$n.head")"
    if ! git merge-tree --write-tree --name-only --no-messages refs/merge-lane/main "$head" >"$work/mt" 2>"$work/err"; then
        [[ -s "$work/mt" ]] || die "git merge-tree failed for PR #$n: $(cat "$work/err")"
        tail -n +2 "$work/mt" | sort -u >"$work/detail"
        block "$n" conflict "$work/detail"
        continue
    fi
    if "$SCRIPTS/review-and-merge.sh" --repo "$repo" --expect-head "$head" "$n" </dev/null >"$work/detail" 2>&1; then
        now="$(gh api "repos/$repo/git/ref/heads/main" 2>/dev/null | jget object.sha)" || now=unknown
        merged+=("#$n@${now:0:7}")
    elif "${LANE[@]}" refusal "$work/detail"; then
        block "$n" refused "$work/detail"
    else
        retry+=("#$n")
    fi
done <"$work/queue"
