#!/usr/bin/env bash
# Gives an agent's cloud session the tools this repo pins (FU-542): Node from
# .node-version, pnpm from its lockfile (lib/bootstrap), and the clone's full
# history. Safe to run again: what is already right is left alone.
#
# Usage: development/scripts/session/setup.sh [--browser-libs]
#   --browser-libs  also the OS packages Playwright's browsers need (apt)
#
# The cloud environment's setup script (environment.sh, beside this) runs
# main's copy with --browser-libs, and its result is kept for about two days.
# So after a pin changes, run this by hand; the gate's pins step says when.
#
# Each part is tried even if another fails. Exit 1 names the ones that did.
# Node's sha256 comes from node.sha256, whose lines are copied from the
# release's SHASUMS256.txt after checking its signature (runbook local-gate.md). The gate's pins step
# fails when .node-version has no line there.
set -uo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/../../.." && pwd)"
# shellcheck source=development/scripts/lib/tools.sh
source "$ROOT/development/scripts/lib/tools.sh"

libs=0
case "${1:-}" in
    "") ;;
    --browser-libs) libs=1 ;;
    *) echo "unknown argument: $1" >&2; exit 2 ;;
esac

platform="$(gate_platform)" || exit 1
[[ "$platform" == linux-* ]] || { echo "this is for Linux cloud sessions; on $platform install the versions in .node-version and edge/package.json yourself" >&2; exit 1; }
# Before /opt/node22/bin on a session's PATH.
BIN="$HOME/.local/bin"
TOOLS="$HOME/.local/share/polyphony-tools"
mkdir -p "$BIN" "$TOOLS" || exit 1
work="$(mktemp -d "$TOOLS/work.XXXXXX")" || exit 1
trap 'rm -rf "$work"' EXIT

setup_node() {
    local version name sha dest
    version="$(tr -d '[:space:]' <"$ROOT/.node-version")" || return 1
    name="node-v$version-$platform.tar.gz"
    dest="$TOOLS/node-v$version"
    if [[ "$("$dest/bin/node" --version 2>/dev/null)" != "v$version" ]]; then
        sha="$(awk -v n="$name" '$2 == n { print $1 }' "$HERE/node.sha256")"
        [[ -n "$sha" ]] || { echo "  node.sha256 has no line for $name" >&2; return 1; }
        download "$work/$name" "https://nodejs.org/dist/v$version/$name" || { echo "  download failed: $name" >&2; return 1; }
        [[ "$(sha256_of "$work/$name")" == "$sha" ]] || { echo "  sha256 mismatch for $name; refusing it" >&2; return 1; }
        mkdir "$work/node" && tar -xzf "$work/$name" -C "$work/node" --strip-components=1 || return 1
        rm -rf "$dest" && mv "$work/node" "$dest" || return 1
    fi
    ln -sfn "$dest/bin/node" "$BIN/node" && ln -sfn "$dest/bin/npm" "$BIN/npm" && ln -sfn "$dest/bin/npx" "$BIN/npx" || return 1
    echo "  node $("$BIN/node" --version)"
}

# As CI installs it: npm ci checks every package against the lockfile's hashes.
setup_pnpm() {
    local version dest bins from="$ROOT/development/scripts/lib/bootstrap" b
    version="$(python3 -I -c 'import json, sys; print(json.load(open(sys.argv[1]))["packageManager"].split("@")[1])' "$ROOT/edge/package.json")" || return 1
    dest="$TOOLS/pnpm-$version"
    bins="$dest/node_modules/.bin"
    if [[ "$(cd "$TOOLS" && "$bins/pnpm" --version 2>/dev/null)" != "$version" ]]; then
        mkdir "$work/pnpm" && cp "$from/package.json" "$from/package-lock.json" "$work/pnpm/" || return 1
        npm ci --prefix "$work/pnpm" --no-audit --no-fund --no-update-notifier --loglevel=error >/dev/null || { echo "  npm ci failed for pnpm" >&2; return 1; }
        rm -rf "$dest" && mv "$work/pnpm" "$dest" || return 1
    fi
    for b in pnpm pnpx; do ln -sfn "$bins/$b" "$BIN/$b" || return 1; done
    [[ "$(cd "$TOOLS" && "$BIN/pnpm" --version)" == "$version" ]] || { echo "  lib/bootstrap doesn't install pnpm $version, the pin in edge/package.json" >&2; return 1; }
    echo "  pnpm $version"
}

# A session's clone holds only the newest commits. Its start fetches that
# way every time, so this can't be done once for all sessions.
setup_history() {
    if [[ "$(git -C "$ROOT" rev-parse --is-shallow-repository 2>/dev/null)" == true ]]; then
        git -C "$ROOT" fetch -q --unshallow origin || return 1
        echo "  full history fetched"
    fi
}

# From browser-libs.txt, not by asking Playwright as CI does: this runs as
# root and its result reaches later sessions, so nothing from edge/ runs here
# (only the Owner merges what does). The packages come from Ubuntu's signed lists.
setup_browser_libs() {
    local pkgs
    read -r -d '' -a pkgs < <(grep -v '^#' "$HERE/browser-libs.txt")
    ((${#pkgs[@]} > 0)) || return 1
    sudo -n apt-get update -qq || echo "  apt-get update failed; trying with the lists it has" >&2
    sudo -n env DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends --no-upgrade "${pkgs[@]}" >"$work/apt.log" 2>&1 ||
        { tail -5 "$work/apt.log" >&2; return 1; }
    echo "  the browsers' OS packages: ${#pkgs[@]}"
}

export PATH="$BIN:$PATH"
failed=()
setup_node || failed+=(node)
setup_pnpm || failed+=(pnpm)
setup_history || failed+=(history)
if ((libs)); then setup_browser_libs || failed+=(browser-libs); fi
if ((${#failed[@]} > 0)); then
    echo "session setup: failed: ${failed[*]}" >&2
    exit 1
fi
echo "session setup: ok"
