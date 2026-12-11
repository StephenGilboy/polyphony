#!/usr/bin/env bash
# A stand-in for `gh` in the merge-lane tests, like tests/merge/stub-gh.sh:
# only `gh api [-X METHOD] [--paginate] [--input FILE] PATH`. GETs come from
# $GH_FIXTURES/<path with / as _, no query>.json. Every call is logged to
# $GH_LOG as `METHOD PATH`; a --input body is appended after it as `  BODY`.
# The lock: $GH_LOCK_HELD holds the tag object the lock ref points at. While
# it exists, POST .../git/refs fails with HTTP 422; otherwise it records the
# body's sha there. GET .../git/ref/tags/merge-lane-lock reads it and DELETE
# removes it. A POST to .../git/tags answers a new sha; other writes, {}.
set -euo pipefail

: "${GH_FIXTURES:?}" "${GH_LOG:?}" "${GH_LOCK_HELD:?}"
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

case "$method $path" in
    "POST "*/git/refs)
        if [[ -e "$GH_LOCK_HELD" ]]; then echo "gh: Reference already exists (HTTP 422)" >&2; exit 1; fi
        python3 -I -c 'import json,sys; print(json.load(open(sys.argv[1]))["sha"])' "$input" >"$GH_LOCK_HELD"
        echo '{}'; exit 0 ;;
    "GET "*/git/ref/tags/merge-lane-lock)
        [[ -e "$GH_LOCK_HELD" ]] || { echo "gh: Not Found (HTTP 404)" >&2; exit 1; }
        echo "{\"object\":{\"sha\":\"$(cat "$GH_LOCK_HELD")\"}}"; exit 0 ;;
    "DELETE "*/git/refs/tags/merge-lane-lock) rm -f "$GH_LOCK_HELD"; exit 0 ;;
    "POST "*/git/tags) echo "{\"sha\":\"tag$(wc -l <"$GH_LOG" | tr -d ' ')\"}"; exit 0 ;;
    GET\ *) ;;
    *) echo '{}'; exit 0 ;;
esac
file="$GH_FIXTURES/${path//\//_}.json"
[[ -f "$file" ]] || { echo "gh: Not Found (HTTP 404)" >&2; exit 1; }
cat "$file"
