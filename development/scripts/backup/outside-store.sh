#!/usr/bin/env bash
# The Owner's one step for the backups' copy outside Cloudflare (OPS-0005
# PR 5, D-399): makes a locked Backblaze B2 bucket for staging and for
# production, and the keys the backup Worker, a restore and the daily check
# use, and stores each key straight in GitHub. Run it once, on your own
# machine; running it again changes nothing that is in place.
# It asks for your Backblaze master key without showing it, and keeps it nowhere.
# Usage: development/scripts/backup/outside-store.sh [--rotate]
#   --rotate  replace every key (after a leak); deploy both environments next.
#             If it stops part-way, run it again with --rotate
# See development/runbooks/restore.md, "The copy at Backblaze".
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
if [[ -n "${CI:-}" || -n "${GITHUB_ACTIONS:-}" ]]; then
    echo "outside-store: refusing to run on CI; it runs only on the Owner's machine" >&2
    exit 1
fi
missing=()
[[ -t 0 && -t 1 ]] || missing+=("a terminal (it asks for a key)")
command -v gh >/dev/null || missing+=("gh (https://cli.github.com), logged in with admin on the repo")
command -v node >/dev/null || missing+=("node (the version in .node-version)")
if ((${#missing[@]})); then
    echo "outside-store: missing:" >&2
    printf -- '- %s\n' "${missing[@]}" >&2
    exit 2
fi
cd "$here"
exec node "$here/lib/outside-store.mjs" "$@"
