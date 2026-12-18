#!/usr/bin/env bash
# Decision and follow-up numbers (PLAT-0011): one file per entry, numbers
# claimed from the `number ledger` issue when the file is written.
#
# Usage: numbers.sh [--repo OWNER/NAME] <command>
#   claim D|FU --for <ID>|self [--count N]   claim the next number(s); <ID> is the
#                                            one in the PR title's parentheses,
#                                            self for a fix(FU-n) PR filing FU-n
#   index decisions|followups [--open] [--full] [--release [ID]]   print every entry in order (--release: follow-ups tied to a release, D-371)
#   carry                                    while merging main into a PR that added
#                                            to the old decisions.md/followups.md:
#                                            move its entries into files
#   split                                    the one-time migration (PLAT-0011 PR 2)
#   make-ledger --floor D-<n> FU-<m>         once, at cutover: make and lock the ledger
#   floor D-<n> FU-<m>                       compact the ledger above every claim
#   check-claims --for <ID> --taken FILE D-n|FU-n...   the merge check: refuse new
#                                            numbers not claimed for <ID>, or in FILE
#                                            (the ids on main, one per line)
# Exit 0 done, 1 refused, 2 usage. Reads GitHub with `gh api`, paged by hand.
set -euo pipefail

SCRIPTS="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
LIB=(python3 -I "$SCRIPTS/lib/number_ledger.py")
TITLE="number ledger"

die() { echo "numbers: $*" >&2; exit 1; }
usage() { sed -n '2,19p' "${BASH_SOURCE[0]}" >&2; exit 2; }
jget() { python3 -I -c 'import json,sys; print(json.load(sys.stdin)[sys.argv[1]])' "$1"; }

repo=""
if [[ "${1:-}" == --repo ]]; then repo="${2:-}"; shift 2 || usage; fi
cmd="${1:-}"
(($# > 0)) && shift
root="$(git rev-parse --show-toplevel 2>/dev/null)" || die "run this inside the repository"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

case "$cmd" in
    index) exec "${LIB[@]}" index "$root" "$@" ;;
    split) exec "${LIB[@]}" split "$root" ;;
    carry)
        cd "$root"
        git rev-parse -q --verify MERGE_HEAD >/dev/null || die "carry runs while merging main in: git merge origin/main first"
        base="$(git merge-base HEAD MERGE_HEAD)"
        for pair in D:requirements/decisions.md FU:development/backlog/followups.md; do
            kind="${pair%%:*}" file="${pair#*:}"
            git show "$base:$file" >"$work/base" 2>/dev/null || continue
            git show "HEAD:$file" >"$work/mine" 2>/dev/null || continue
            "${LIB[@]}" carry "$root" "$kind" "$work/base" "$work/mine" && rc=0 || rc=$?
            ((rc == 0 || rc == 3)) || die "carry failed for $file"
            ((rc == 0)) || clash=1
            git checkout MERGE_HEAD -- "$file"
        done
        git add -A requirements/decisions development/backlog/followups
        [[ -z "${clash:-}" ]] || die "entries moved, except those named above: main changed them too; merge each by hand into its file, then commit the merge"
        echo "numbers: entries moved into files; check them, resolve anything else, then commit the merge" >&2
        exit 0 ;;
    claim | make-ledger | floor | check-claims) ;;
    *) usage ;;
esac

# ------------------------------------------------------------ GitHub commands
for tool in gh git python3; do
    command -v "$tool" >/dev/null 2>&1 || die "$tool is not installed"
done
if [[ -z "$repo" ]]; then
    repo="$(git remote get-url origin | sed -nE 's#^.*github\.com[:/]([^/]+/[^/]+)$#\1#p')"
    repo="${repo%.git}"
fi
[[ "$repo" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]] || die "cannot tell the repository; pass --repo OWNER/NAME"
login="$(gh api user | jget login)" || die "cannot read the GitHub login"

# pages PATH OUT: every page of a list, 100 at a time, as one JSON array
# (--paginate can stop after the first page in agent sessions).
pages() {
    local p=1 n sep='?'
    [[ "$1" != *\?* ]] || sep='&'
    echo '[]' >"$2"
    while :; do
        gh api "$1${sep}per_page=100&page=$p" >"$work/page" 2>"$work/err" || die "cannot read $1: $(cat "$work/err")"
        n="$(python3 -I -c 'import json,sys; a=json.load(open(sys.argv[1])); b=json.load(open(sys.argv[2])); json.dump(a+b, open(sys.argv[1],"w")); print(len(b))' "$2" "$work/page")"
        ((n == 100)) || return 0
        p=$((p + 1))
    done
}
# ledgers: the numbers of open issues titled $TITLE made by $login.
ledgers() {
    pages "repos/$repo/issues?state=open&creator=$login" "$work/issues.json"
    python3 -I -c 'import json,sys
for i in json.load(open(sys.argv[1])):
    if i.get("title") == sys.argv[2] and "pull_request" not in i: print(i["number"])' "$work/issues.json" "$TITLE"
}
the_ledger() {
    local found
    found="$(ledgers)" || exit 1
    [[ -n "$found" ]] || die "no open \"$TITLE\" issue by $login; the steward makes it once with make-ledger (development/runbooks/merge-lane.md)"
    (($(wc -l <<<"$found") == 1)) || die "more than one open \"$TITLE\" issue by $login ($(tr '\n' ' ' <<<"$found")); close all but the oldest"
    echo "$found"
}
comment() { # ISSUE TEXT -> the new comment's id
    python3 -I -c 'import json,sys; json.dump({"body": sys.argv[1]}, open(sys.argv[2],"w"))' "$2" "$work/body.json"
    gh api -X POST "repos/$repo/issues/$1/comments" --input "$work/body.json" 2>"$work/err" | jget id || die "cannot comment on #$1: $(cat "$work/err")"
}
# main_tree: the entries on origin/main, extracted into $work/main.
main_tree() {
    local p
    git fetch -q origin main 2>"$work/err" || die "cannot fetch main: $(cat "$work/err")"
    mkdir -p "$work/main"
    for p in requirements/decisions.md requirements/decisions development/backlog/followups.md development/backlog/followups; do
        if git cat-file -e "FETCH_HEAD:$p" 2>/dev/null; then git archive FETCH_HEAD "$p" | tar -x -C "$work/main"; fi
    done
}
# floor_check D-n FU-m LEDGER_JSON: refuse a floor that would hide a number in use.
floor_check() {
    main_tree
    "${LIB[@]}" floor-ok "$work/main" "$3" "$login" "${1#D-}" "${2#FU-}" || die "refused"
}
floor_text() {
    [[ "${1:-}" =~ ^D-[0-9]+$ && "${2:-}" =~ ^FU-[0-9]+$ ]] || usage
    echo "floor $1 $2"
}

case "$cmd" in
    make-ledger)
        [[ "${1:-}" == --floor ]] || usage
        text="$(floor_text "${2:-}" "${3:-}")"
        existing="$(ledgers)" || die "cannot list the open issues; nothing made"
        [[ -z "$existing" ]] || die "a \"$TITLE\" issue is open already (#$existing); make-ledger runs once"
        echo '[]' >"$work/ledger.json"
        floor_check "$2" "$3" "$work/ledger.json"
        python3 -I -c 'import json,sys; json.dump({"title": sys.argv[1], "body": "Decision and follow-up numbers (PLAT-0011). Claim with development/scripts/numbers.sh claim; never edit or delete a comment here."}, open(sys.argv[2],"w"))' "$TITLE" "$work/issue.json"
        n="$(gh api -X POST "repos/$repo/issues" --input "$work/issue.json" 2>"$work/err" | jget number)" || die "cannot make the ledger: $(cat "$work/err")"
        echo '{"lock_reason":"resolved"}' >"$work/lock.json"
        gh api -X PUT "repos/$repo/issues/$n/lock" --input "$work/lock.json" >/dev/null 2>"$work/err" || die "made #$n but cannot lock it: $(cat "$work/err")"
        comment "$n" "$text" >/dev/null
        echo "numbers: ledger #$n made, locked, $text" >&2 ;;
    floor)
        text="$(floor_text "${1:-}" "${2:-}")"
        n="$(the_ledger)"
        pages "repos/$repo/issues/$n/comments" "$work/ledger.json"
        floor_check "$1" "$2" "$work/ledger.json"
        comment "$n" "$text" >/dev/null ;;
    check-claims)
        key="" taken=""
        while [[ "${1:-}" == --* ]]; do
            case "$1" in
                --for) key="${2:-}"; shift 2 || usage ;;
                --taken) taken="${2:-}"; shift 2 || usage ;;
                *) usage ;;
            esac
        done
        [[ "$key" =~ ^([A-Z]{2,5}-[0-9]{4}|(D|FU)-[0-9]+)$ && -f "$taken" && $# -gt 0 ]] || usage
        for a in "$@"; do [[ "$a" =~ ^(D|FU)-[0-9]+$ ]] || usage; done
        n="$(the_ledger)"
        pages "repos/$repo/issues/$n/comments" "$work/ledger.json"
        "${LIB[@]}" check "$key" "$work/ledger.json" "$login" "$taken" "$@" && rc=0 || rc=$?
        ((rc <= 1)) || die "cannot check the claims"
        exit "$rc" ;;
    claim)
        kind="${1:-}" key="" count=1
        [[ "$kind" == D || "$kind" == FU ]] || usage
        shift
        while (($# > 0)); do
            case "$1" in
                --for) key="${2:-}"; shift 2 || usage ;;
                --count) count="${2:-}"; shift 2 || usage ;;
                *) usage ;;
            esac
        done
        [[ "$key" == self || "$key" =~ ^([A-Z]{2,5}-[0-9]{4}|(D|FU)-[0-9]+)$ ]] || die "--for takes the ID in the PR title's parentheses, or self"
        [[ "$count" =~ ^[1-9][0-9]?$ ]] || usage
        [[ "$key" != self || "$count" == 1 ]] || die "--for self claims one number: the fix PR's own"
        n="$(the_ledger)"
        main_tree
        for ((i = 0; i < count; i++)); do
            for ((try = 0; ; try++)); do
                ((try < 20)) || die "lost 20 races in a row; try again later"
                pages "repos/$repo/issues/$n/comments" "$work/ledger.json"
                num="$("${LIB[@]}" next "$work/main" "$kind" "$work/ledger.json" "$login")"
                k="$key"; [[ "$k" != self ]] || k="$kind-$num"
                id="$(comment "$n" "claim $kind-$num for $k")"
                pages "repos/$repo/issues/$n/comments" "$work/ledger.json"
                "${LIB[@]}" won "$kind" "$num" "$id" "$work/ledger.json" "$login" && rc=0 || rc=$?
                if ((rc == 0)); then
                    echo "$kind-$num"
                    break
                fi
                ((rc == 1)) || die "cannot tell who won $kind-$num (claim comment $id is posted; read the ledger before claiming again)"
                echo "numbers: $kind-$num went to an earlier claim; trying the next" >&2
            done
        done ;;
esac
