#!/usr/bin/env bash
# Gives a story its own worktree: .worktrees/<branch>, on a new branch cut
# from the fetched main (PLAT-0004).
#
# Usage: new-worktree.sh <ID> [--branch NAME] [--base REF] [--no-fetch]
#
# <ID> is a story id such as PLAT-0004 and must have a story file on the base
# (default origin/main, fetched first unless --no-fetch). The branch is the
# story's `branch:` field unless --branch names another (agent sessions use
# claude/...). It must be a valid branch name that does not exist yet, and
# .worktrees/<branch> must not exist. Any refusal creates nothing; exit 1.
set -euo pipefail

die() {
    echo "new-worktree.sh: $*" >&2
    exit 1
}

id="" branch="" base="origin/main" fetch=1
while (($# > 0)); do
    case "$1" in
        --branch) (($# >= 2)) || die "--branch needs a name"; branch="$2"; shift 2 ;;
        --base) (($# >= 2)) || die "--base needs a ref"; base="$2"; shift 2 ;;
        --no-fetch) fetch=0; shift ;;
        -h | --help) sed -n '2,12p' "$0"; exit 0 ;;
        -*) die "unknown option: $1" ;;
        *) [[ -z "$id" ]] || die "one story id only"; id="$1"; shift ;;
    esac
done

[[ "$id" =~ ^[A-Z]{2,5}-[0-9]{4}$ ]] || die "'$id' is not a story id (like PLAT-0004)"
root="$(git rev-parse --show-toplevel 2>/dev/null)" || die "not inside a git repository"
cd "$root"

if ((fetch)) && [[ "$base" == origin/* ]]; then
    git fetch -q origin "${base#origin/}" || die "cannot fetch $base"
fi
git rev-parse --verify -q "$base^{commit}" >/dev/null || die "unknown base: $base"

stories="$(git ls-tree --name-only "$base" development/backlog/stories/ | grep -E "^development/backlog/stories/$id-[^/]+\.md$" || true)"
[[ -n "$stories" && "$(wc -l <<<"$stories")" -eq 1 ]] || die "no single story file for $id on $base: unknown story id"

if [[ -z "$branch" ]]; then
    branch="$(git show "$base:$stories" | awk 'NR==1 && $0!="---"{exit} NR>1 && $0=="---"{exit} /^branch: /{sub(/^branch: /,""); print; exit}')"
    [[ -n "$branch" ]] || die "$stories has no branch: field; pass --branch"
fi
git check-ref-format --branch "$branch" >/dev/null 2>&1 || die "'$branch' is not a valid branch name"
[[ "$branch" != -* ]] || die "'$branch' starts with -"
if git show-ref --verify -q "refs/heads/$branch"; then die "branch $branch already exists"; fi
path="$root/.worktrees/$branch"
[[ ! -e "$path" ]] || die "$path already exists"

git worktree add -q -b "$branch" "$path" "$base"
echo "worktree: $path (branch $branch, from $base)"
