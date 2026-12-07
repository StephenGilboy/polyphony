#!/usr/bin/env bash
# A stand-in for `gh` in the merge tests. It understands only
#   gh api [-X METHOD] [--paginate] [--input FILE] PATH
# and nothing else (any other flag, such as -f or -F, fails, so the script
# under test must pass its data as JSON files). GETs are served from
# $GH_FIXTURES/<path with / as _, no query>.json. Every call is appended to
# $GH_LOG as `METHOD PATH`; a --input file is copied to $GH_LOG.<line>.
# $GH_WRITE_FAIL, as METHOD:STATUS (for example PUT:405), makes that write
# fail with that HTTP status; every other write answers {"merged":true}.
set -euo pipefail

: "${GH_FIXTURES:?}" "${GH_LOG:?}"
[[ "${1:-}" == api ]] || { echo "stub gh: only 'gh api' is supported" >&2; exit 2; }
shift

method=GET
path=""
input=""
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
if [[ -n "$input" ]]; then
    cp "$input" "$GH_LOG.$(wc -l <"$GH_LOG" | tr -d ' ')"
fi

if [[ "$method" != GET ]]; then
    if [[ "${GH_WRITE_FAIL:-}" == "$method":* ]]; then
        echo "gh: stub write refused (HTTP ${GH_WRITE_FAIL#*:})" >&2
        exit 1
    fi
    echo '{"merged":true}'
    exit 0
fi

file="$GH_FIXTURES/${path//\//_}.json"
if [[ ! -f "$file" ]]; then
    echo "gh: Not Found (HTTP 404)" >&2
    exit 1
fi
cat "$file"
