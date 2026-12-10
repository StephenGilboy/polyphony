#!/usr/bin/env bash
# A stand-in for `gh` in the merge-lane tests, like tests/merge/stub-gh.sh:
# only `gh api [-X METHOD] [--paginate] [--input FILE] PATH`. GETs come from
# $GH_FIXTURES/<path with / as _, no query>.json. Every call is logged to
# $GH_LOG as `METHOD PATH`; a --input body is appended after it as `  BODY`.
#
# The lock (FU-604) is the label merge-lane-locked on the open issue titled
# `merge-lane lock`, modelled under $GH_LOCK_DIR: `issue` holds its number
# once made (POST .../issues makes it, as 900), `held` exists while the label
# is on, and `timeline.json` is its timeline: label adds and removals (only
# when they change something, as GitHub) and comments, in order, each with a
# created_at. The git data API answers 403, as the steward's proxy does.
# $GH_RACE=label puts another lane's label add and claim just before our
# add; $GH_RACE=claim puts its claim (its add changed nothing) just before
# ours. `gh other-lane-takes-the-lock` stands for a stale-lock breaker
# taking the lock from whoever holds it.
set -euo pipefail

: "${GH_FIXTURES:?}" "${GH_LOG:?}" "${GH_LOCK_DIR:?}"
LOCK_LABEL=merge-lane-locked

# event KIND [BODY [CREATED_AT]]: append to the lock issue's timeline.
event() {
    python3 -I - "$GH_LOCK_DIR/timeline.json" "$LOCK_LABEL" "$@" <<'PY'
import json, sys, time
from pathlib import Path
p, label, kind = Path(sys.argv[1]), sys.argv[2], sys.argv[3]
items = json.loads(p.read_text()) if p.exists() else []
at = sys.argv[5] if len(sys.argv) > 5 else time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
n = len(items) + 1
if kind == "commented":
    items.append({"event": "commented", "id": 5000 + n, "body": sys.argv[4], "created_at": at})
else:
    items.append({"event": kind, "id": 7000 + n, "label": {"name": label}, "created_at": at})
p.write_text(json.dumps(items))
print(json.dumps({"id": items[-1]["id"]}))
PY
}
label_on() { [[ -e "$GH_LOCK_DIR/held" ]] || { touch "$GH_LOCK_DIR/held"; event labeled >/dev/null; }; }
other_claim() { event commented "merge-lane lock taken by run 0123456789abcdef at $(date -u +%Y-%m-%dT%H:%M:%SZ)" >/dev/null; }

mkdir -p "$GH_LOCK_DIR"
if [[ "${1:-}" == other-lane-takes-the-lock ]]; then
    [[ ! -e "$GH_LOCK_DIR/held" ]] || { rm "$GH_LOCK_DIR/held"; event unlabeled >/dev/null; }
    label_on
    other_claim
    exit 0
fi
[[ "${1:-}" == api ]] || { echo "stub gh: only 'gh api' is supported" >&2; exit 2; }
shift
method=GET path="" input=""
while (($# > 0)); do
    case "$1" in
        -X | --method) method="$2"; shift 2 ;;
        --input) input="$2"; shift 2 ;;
        --paginate) shift ;;
        -*) echo "stub gh: unsupported flag $1" >&2; exit 2 ;;
        *) path="$1"; shift ;;
    esac
done
path="${path%%\?*}"
printf '%s %s\n' "$method" "$path" >>"$GH_LOG"
[[ -z "$input" ]] || { printf '  '; tr '\n' ' ' <"$input"; echo; } >>"$GH_LOG"

issue="$(cat "$GH_LOCK_DIR/issue" 2>/dev/null || echo none)"
case "$method $path" in
    *" "*/git/tags* | "POST "*/git/refs* | "DELETE "*/git/refs*)
        echo "gh: Write access to this GitHub API path is not permitted through this proxy (HTTP 403)" >&2; exit 1 ;;
    "GET "*/issues)
        if [[ "$issue" == none ]]; then echo '[]'; else echo "[{\"number\":$issue,\"title\":\"merge-lane lock\",\"state\":\"open\"}]"; fi
        exit 0 ;;
    "POST "*/issues)
        [[ "$issue" != none ]] || echo 900 >"$GH_LOCK_DIR/issue"
        echo '{"number":900}'; exit 0 ;;
    "GET "*/issues/"$issue"/timeline)
        cat "$GH_LOCK_DIR/timeline.json" 2>/dev/null || echo '[]'; exit 0 ;;
    "POST "*/issues/"$issue"/labels)
        if [[ "${GH_RACE:-}" == label ]]; then label_on; other_claim; fi
        label_on
        echo "[{\"name\":\"$LOCK_LABEL\"}]"; exit 0 ;;
    "DELETE "*/issues/"$issue"/labels/"$LOCK_LABEL")
        [[ -e "$GH_LOCK_DIR/held" ]] || { echo "gh: Label does not exist (HTTP 404)" >&2; exit 1; }
        rm "$GH_LOCK_DIR/held"; event unlabeled >/dev/null; echo '[]'; exit 0 ;;
    "POST "*/issues/"$issue"/comments)
        if [[ "${GH_RACE:-}" == claim ]]; then other_claim; fi
        event commented "$(python3 -I -c 'import json,sys; print(json.load(open(sys.argv[1]))["body"])' "$input")"
        exit 0 ;;
    GET\ *) ;;
    *) echo '{}'; exit 0 ;;
esac
file="$GH_FIXTURES/${path//\//_}.json"
[[ -f "$file" ]] || { echo "gh: Not Found (HTTP 404)" >&2; exit 1; }
cat "$file"
