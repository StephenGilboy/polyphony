#!/usr/bin/env bash
# Shared by the merge checks (sourced, not run).

# write_tree <tree-ish> <dir>: writes a tree's files into a new folder as a
# checkout would, through an index of its own; the caller's index and working
# tree are not touched, and nothing in the tree runs. Not `git archive`: that
# leaves out whatever the tree's own .gitattributes marks export-ignore, so a
# check would miss files a real checkout has (FU-930).
write_tree() {
    local gitdir
    gitdir="$(git rev-parse --absolute-git-dir)" || return 1
    mkdir "$2" || return 1
    (
        cd "$2" || exit 1
        export GIT_DIR="$gitdir" GIT_WORK_TREE="$PWD" GIT_INDEX_FILE="$PWD.index"
        git read-tree "$1" && git checkout-index --all --quiet
    ) || return 1
    rm -f "$2.index"
}
