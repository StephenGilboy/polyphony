#!/usr/bin/env bash
# Would main's pnpm lockfiles still install after this PR merges (FU-891)?
# Two PRs can be green alone and break a lockfile together, with no conflict.
#
# Usage: merged-lockfile.sh <PR number>            fetches main and the PR's head
#        merged-lockfile.sh --commits <main> <head>  two commits already here
#
# Merges the two commits as objects (the working tree is not touched) and asks
# pnpm for a frozen, lockfile-only, offline install of each workspace whose
# manifests or lockfile the PR changes. That takes well under a second: it
# resolves and downloads nothing, and runs none of the PR's code. A PR that
# changes none of them passes at once. The branch need not be up to date.
#
# review-and-merge.sh runs it for every merge; run it yourself just before a
# merge by hand (development/runbooks/merge-lane.md).
#
# Exit 0 fine, 1 the merge would break a lockfile (or conflicts), 2 usage,
# 3 could not check.
set -euo pipefail

SCRIPTS="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BOOTSTRAP=development/scripts/lib/bootstrap
# shellcheck source=development/scripts/lib/merge_tree.sh
source "$SCRIPTS/lib/merge_tree.sh"

usage() { sed -n '5,6p' "${BASH_SOURCE[0]}" | sed 's/^# //' >&2; exit 2; }
cannot() { echo "could not check the merged lockfile: $*" >&2; exit 3; }

pr="" main="" head=""
case "$#:${1:-}" in
    3:--commits) main="$2" head="$3" ;;
    1:*) [[ "$1" =~ ^[0-9]+$ ]] || usage; pr="$1" ;;
    *) usage ;;
esac
for tool in git tar python3; do command -v "$tool" >/dev/null 2>&1 || cannot "$tool is not installed"; done

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

if [[ -n "$pr" ]]; then
    git fetch -q origin main 2>"$work/err" || cannot "$(cat "$work/err")"
    main="$(git rev-parse FETCH_HEAD)"
    git fetch -q origin "pull/$pr/head" 2>"$work/err" || cannot "$(cat "$work/err")"
    head="$(git rev-parse FETCH_HEAD)"
fi
main="$(git rev-parse -q --verify "$main^{commit}")" || cannot "main is not a commit here"
head="$(git rev-parse -q --verify "$head^{commit}")" || cannot "the head is not a commit here"
base="$(git merge-base "$main" "$head")" || cannot "the branch shares no history with main"
at="${pr:+PR #$pr at }${head:0:7} on main ${main:0:7}"

git diff --no-renames --name-only -z "$base" "$head" >"$work/changed"
inputs=()
while IFS= read -r -d '' f; do
    case "${f##*/}" in package.json | pnpm-lock.yaml | pnpm-workspace.yaml) inputs+=("$f") ;; esac
done <"$work/changed"
if ((${#inputs[@]} == 0)); then
    echo "$at: changes no pnpm manifest or lockfile"
    exit 0
fi

tree="$(git merge-tree --write-tree "$main" "$head" 2>"$work/err")" && rc=0 || rc=$?
if ((rc == 1)); then
    echo "$at: does not merge cleanly onto main"
    exit 1
fi
((rc == 0)) || cannot "git merge-tree failed: $(cat "$work/err")"

# The workspaces of the merged tree that hold a changed input.
roots=()
git ls-tree -r -z --name-only "$tree" >"$work/files"
while IFS= read -r -d '' f; do
    [[ "${f##*/}" == pnpm-lock.yaml ]] || continue
    dir="${f%pnpm-lock.yaml}"
    for i in "${inputs[@]}"; do
        if [[ "$i" == "$dir"* ]]; then roots+=("$dir"); break; fi
    done
done <"$work/files"
# A lockfile main has may go only with its whole workspace.
bad=0
git ls-tree -r -z --name-only "$main" >"$work/main-files"
while IFS= read -r -d '' f; do
    [[ "${f##*/}" == pnpm-lock.yaml ]] || continue
    if ! git cat-file -e "$tree:$f" 2>/dev/null && git cat-file -e "$tree:${f%pnpm-lock.yaml}package.json" 2>/dev/null; then
        bad=1
        echo "$at: $f is gone after this merge, but ${f%pnpm-lock.yaml}package.json stays; put the lockfile back"
    fi
done <"$work/main-files"
if ((${#roots[@]} == 0)); then
    ((bad == 0)) || exit 1
    echo "$at: changes no manifest of a pnpm workspace"
    exit 0
fi

# main's pinned pnpm, never one the PR chose: the one on PATH if it is that
# version, else installed from main's own lockfile, as CI does.
git archive "$main" "$BOOTSTRAP" 2>"$work/err" | tar -x -C "$work" 2>/dev/null || cannot "main has no $BOOTSTRAP"
pin="$(python3 -I -c 'import json,sys; print(json.load(open(sys.argv[1]))["dependencies"]["pnpm"])' "$work/$BOOTSTRAP/package.json" 2>/dev/null)" ||
    cannot "main's pnpm pin can't be read"
pnpm="$(command -v pnpm || true)"
if [[ -z "$pnpm" || "$(cd "$work" && "$pnpm" --version 2>/dev/null)" != "$pin" ]]; then
    npm ci --prefix "$work/$BOOTSTRAP" --no-audit --no-fund >"$work/err" 2>&1 || cannot "pnpm $pin did not install: $(tail -n 5 "$work/err")"
    pnpm="$work/$BOOTSTRAP/node_modules/.bin/pnpm"
fi

# The merged tree is data from a PR: pnpm gets no environment but PATH and an
# empty home, no network, no pnpmfile and no scripts. --trust-lockfile skips
# only the registry look-up of release ages, which the PR's own gate did.
mkdir "$work/home"
write_tree "$tree" "$work/tree" 2>"$work/err" || cannot "the merged tree can't be read: $(cat "$work/err")"
for dir in "${roots[@]}"; do
    if out="$(cd "$work/tree/$dir" && env -i PATH="$PATH" HOME="$work/home" "$pnpm" install \
        --frozen-lockfile --lockfile-only --offline --trust-lockfile \
        --ignore-scripts --ignore-pnpmfile --pm-on-fail=ignore 2>&1)"; then
        echo "$at: ${dir}pnpm-lock.yaml installs"
    else
        bad=1
        # One line, so a caller can list it as one problem.
        echo "$at: ${dir}pnpm-lock.yaml would not install on main after this merge; merge main in, make the versions agree, run pnpm install --lockfile-only --fix-lockfile there and push ($(tr -s '[:space:]' ' ' <<<"$out" | cut -c1-600))"
    fi
done
exit "$bad"
