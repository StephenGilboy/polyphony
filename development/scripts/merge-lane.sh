#!/usr/bin/env bash
# The merge lane (PLAT-0012, D-310..D-314): merges the open PRs labelled
# merge-ready, one at a time, oldest first, through review-and-merge.sh.
#
# Usage: merge-lane.sh [--repo OWNER/NAME] [--dry-run] [--break-stale-lock]
#
# Stops first if main's check is red (exit 4: fix main, runbook). Holds the
# label merge-lane-locked on its own login's issue "merge-lane lock" while it
# runs; exit 3 if another lane holds it (--break-stale-lock takes one older
# than 30 minutes). Owner paths get needs-owner, never a merge (D-313). Conflicts,
# drafts, stale stacks and rule refusals lose merge-ready, get merge-blocked
# and one comment; brief GitHub errors keep the label for the next run.
# --dry-run prints the queue only.
# Exit 0 run finished, 1 error, 3 lock held, 4 main red. Steward's side
# (red main, reverts): development/runbooks/merge-lane.md.
set -euo pipefail

SCRIPTS="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PY=(python3 -I)
LANE=("${PY[@]}" "$SCRIPTS/lib/merge_lane.py")

die() { echo "merge lane: $*" >&2; exit 1; }
usage() { sed -n '2,15p' "${BASH_SOURCE[0]}" >&2; exit 2; }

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
LOCK_LABEL=merge-lane-locked
lock_issue="" login="" mine=0 started=0 lock_st="" lock_run=""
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
# lock_read: the lock's state and owner from the lock issue's timeline
# (FU-604; merge_lane.py lock_state says how a holder is told apart).
lock_read() {
    local line
    gh api --paginate "repos/$repo/issues/$lock_issue/timeline?per_page=100" >"$work/timeline.json" 2>"$work/err" || return 1
    line="$("${LANE[@]}" lock "$work/timeline.json" "$(date +%s)" "$login")" || return 1
    lock_st="${line%% *}" lock_run="${line#* }"
}
# lock_issue_open: a closed lock issue is no lock (another lane would reopen it).
lock_issue_open() { [[ "$(gh api "repos/$repo/issues/$lock_issue" 2>"$work/err" | jget state)" == open ]]; }
lock_is_ours() { lock_issue_open && lock_read && [[ "$lock_st" != free && "$lock_run" == "$run_id" ]]; }
cleanup() {
    # Remove the lock only while it is still ours (a stale-lock breaker may own it now).
    if ((mine)) && lock_is_ours; then
        gh api -X DELETE "repos/$repo/issues/$lock_issue/labels/$LOCK_LABEL" >/dev/null 2>&1 ||
            echo "merge lane: could not remove the label $LOCK_LABEL from issue #$lock_issue; remove it before the next run" >&2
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
# The lock (FU-604, D-314, D-315) uses only the issues API: the steward's
# proxy refuses git data writes. A lane adds the label, posts a claim with
# its run id, then reads the timeline: the first claim by the lane's login
# made in or after the label's second, the previous holder's excepted, owns
# the lock (FU-669: GitHub may list a claim before a label of the same
# second), so a lane that lost a race leaves the winner's label alone. The issue is the oldest one the lane's login
# opened, open or closed: an issue or claim by anyone else counts for nothing.
list_lock_issues() {
    gh api --paginate "repos/$repo/issues?state=all&creator=$("${PY[@]}" -c 'import sys, urllib.parse; print(urllib.parse.quote(sys.argv[1]))' "$login")&per_page=100" \
        >"$work/issues.json" 2>"$work/err"
}
find_lock_issue() {
    local found made
    login="$(gh api user 2>"$work/err" | jget login)" && [[ -n "$login" ]] || die "cannot tell the lane's GitHub login: $(cat "$work/err")"
    list_lock_issues || die "cannot list issues for the lock: $(cat "$work/err")"
    if ! found="$("${LANE[@]}" lock-issue "$work/issues.json" "$login")"; then
        made="$(gh api -X POST "repos/$repo/issues" --input "$(body issue '{"title":"merge-lane lock","body":"The merge lane'"'"'s lock (development/runbooks/merge-lane.md). Keep this issue open. The label merge-lane-locked is on while a lane runs."}')" 2>"$work/err" | jget number)" ||
            die "cannot make the lock issue: $(cat "$work/err")"
        # Two first runs may each make one: every lane takes the lowest.
        list_lock_issues && found="$("${LANE[@]}" lock-issue "$work/issues.json" "$login")" || found="$made open"
    fi
    lock_issue="${found%% *}"
    if [[ "${found#* }" != open ]]; then
        gh api -X PATCH "repos/$repo/issues/$lock_issue" --input "$(body reopen '{"state":"open"}')" >/dev/null 2>"$work/err" ||
            die "cannot reopen the lock issue #$lock_issue: $(cat "$work/err")"
        echo "merge lane: reopened the lock issue #$lock_issue" >&2
    fi
}
take_lock() {
    lock_read || die "cannot read the lock: $(cat "$work/err")"
    [[ "$lock_st" == free ]] || return 1
    gh api -X POST "repos/$repo/issues/$lock_issue/labels" --input "$(body lock "{\"labels\":[\"$LOCK_LABEL\"]}")" >/dev/null 2>"$work/err" ||
        die "cannot take the lock: $(cat "$work/err")"
    gh api -X POST "repos/$repo/issues/$lock_issue/comments" \
        --input "$(body claim "{\"body\":\"merge-lane lock taken by run $run_id at $(date -u +%Y-%m-%dT%H:%M:%SZ)\"}")" >/dev/null 2>"$work/err" ||
        die "cannot claim the lock: $(cat "$work/err")"
    lock_read || die "cannot read the lock: $(cat "$work/err")"
    if [[ "$lock_run" == - ]]; then
        # Our own claim isn't in the timeline yet (FU-669): read once more before deciding.
        sleep "${MERGE_LANE_REREAD_SECONDS:-2}"
        lock_read || die "cannot read the lock: $(cat "$work/err")"
    fi
    [[ "$lock_run" == "$run_id" ]] || return 1 # another lane claimed first: its lock
    lock_issue_open || die "the lock issue #$lock_issue was closed while the lock was taken; run again"
    mine=1
}
if ((!dry)); then
    run_id="$("${PY[@]}" -c 'import secrets; print(secrets.token_hex(8))')"
    find_lock_issue
    if ! take_lock; then
        taken=0
        if ((break_stale)) && [[ "$lock_st" == stale ]]; then
            gh api -X DELETE "repos/$repo/issues/$lock_issue/labels/$LOCK_LABEL" >/dev/null 2>&1 || true
            # Into the next second (FU-669): a claim in the release's second could be read as the old cycle's.
            sleep "${MERGE_LANE_REREAD_SECONDS:-1}"
            echo "merge lane: took over a stale lock" >&2
            take_lock && taken=1
        fi
        ((taken)) || { echo "merge lane: another lane holds the lock (label $LOCK_LABEL on issue #$lock_issue); stopping" >&2; exit 3; }
    fi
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
    git rev-list --count --merges "refs/merge-lane/main..refs/merge-lane/pr/$n" >"$work/q/$n.merges"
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
to_owner() { # to_owner PR FILES
    "${LANE[@]}" owner-paths "$2" >"$work/detail"
    relabel "$1" needs-owner; say_on "$1" owner "$work/detail"; owner+=("#$1")
}
block() { relabel "$1" merge-blocked; say_on "$@"; blocked+=("#$1"); }

while read -r verdict n; do
    case "$verdict" in
        wait) waiting+=("#$n"); continue ;;
        by-hand) by_hand+=("#$n"); continue ;;
        owner)
            to_owner "$n" "$work/q/$n.files"; continue ;;
        draft | base-gone | rebase) block "$n" "$verdict"; continue ;;
        merge) ;;
        *) die "unknown verdict $verdict for #$n" ;;
    esac
    # Before each merge: still our lock, and well inside the stale age (D-314).
    if ! lock_is_ours; then
        mine=0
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
    # Where main moved a file the PR edits, the edit lands at the new path,
    # which the queue's list doesn't hold (FU-946).
    git diff -z --no-renames --name-only refs/merge-lane/main "$(head -n1 "$work/mt")" >"$work/lands" || die "cannot read what PR #$n changes on main"
    "${LANE[@]}" owner-paths "$work/lands" >"$work/owned" || die "cannot tell whose paths PR #$n changes on main"
    if grep -q . "$work/owned"; then
        to_owner "$n" "$work/lands"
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
