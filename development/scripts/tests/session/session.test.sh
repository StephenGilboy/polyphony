#!/usr/bin/env bash
# FU-542: a cloud session gets the pinned Node and pnpm, or starts without
# them. Offline: a scratch tree pins a made-up Node, curl hands out its
# archive, and that archive's npm "installs" a made-up pnpm. Security
# scenarios first (D-35).
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../../.." && pwd)"
SCRATCH="$(mktemp -d)"
trap 'rm -rf "$SCRATCH"' EXIT
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@example.invalid GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@example.invalid

scenario() { echo "  $1"; }
fail() { echo "    FAIL: $*"; printf '%s\n' "${OUT:-}" | sed 's/^/      | /'; exit 1; }
expect_out() { grep -Fq -- "$1" <<<"$OUT" || fail "output lacks: $1"; }

[[ "$(uname -s)" == Linux ]] || { echo "  skipped: setup.sh is for Linux cloud sessions"; exit 0; }
case "$(uname -m)" in aarch64 | arm64) ARCH=arm64 ;; *) ARCH=x64 ;; esac

# The made-up Node 99.0.0 and its npm, and curl, which logs what it is asked
# for and copies the archive to its -o.
mkdir -p "$SCRATCH/node/bin" "$SCRATCH/stubs"
printf '#!/bin/sh\necho v99.0.0\n' >"$SCRATCH/node/bin/node"
cat >"$SCRATCH/node/bin/npm" <<'NPM'
#!/bin/sh
# npm ci --prefix <dir> ...
[ -f "$3/package-lock.json" ] || exit 1
mkdir -p "$3/node_modules/.bin"
for b in pnpm pnpx; do printf '#!/bin/sh\necho 88.0.0\n' >"$3/node_modules/.bin/$b"; chmod +x "$3/node_modules/.bin/$b"; done
NPM
cp "$SCRATCH/node/bin/npm" "$SCRATCH/node/bin/npx"
chmod +x "$SCRATCH"/node/bin/*
tar -czf "$SCRATCH/node.tar.gz" -C "$SCRATCH" node
cat >"$SCRATCH/stubs/curl" <<'CURL'
#!/usr/bin/env bash
echo "$*" >>"$CURL_LOG"
while (($# > 1)); do [[ "$1" != -o ]] || out="$2"; shift; done
cp "$ARCHIVE" "$out"
CURL
chmod +x "$SCRATCH/stubs/curl"
export ARCHIVE="$SCRATCH/node.tar.gz" CURL_LOG="$SCRATCH/curl.log" PATH="$SCRATCH/stubs:$PATH"
SHA="$(sha256sum "$ARCHIVE" | cut -d' ' -f1)"

# world <name>: a home, and a clone named polyphony whose main has the
# session scripts and the made-up pins.
world() {
    W="$SCRATCH/$1"
    C="$W/polyphony"
    export HOME="$W/home"
    mkdir -p "$HOME" "$C/development/scripts/lib/bootstrap" "$C/edge"
    cp -R "$ROOT/development/scripts/session" "$C/development/scripts/"
    cp "$ROOT/development/scripts/lib/tools.sh" "$C/development/scripts/lib/"
    echo 99.0.0 >"$C/.node-version"
    echo "$SHA  node-v99.0.0-linux-$ARCH.tar.gz" >"$C/development/scripts/session/node.sha256"
    echo '{"packageManager": "pnpm@88.0.0"}' >"$C/edge/package.json"
    echo '{}' | tee "$C/development/scripts/lib/bootstrap/package.json" >"$C/development/scripts/lib/bootstrap/package-lock.json"
    git init -q -b main "$C"
    git -C "$C" remote add origin "$W/nowhere.git"
    commit
    : >"$CURL_LOG"
}
commit() {
    git -C "$C" add -A
    git -C "$C" commit -q --allow-empty -m c
    git -C "$C" update-ref refs/remotes/origin/main HEAD
}
setup() { RC=0 && OUT="$("$C/development/scripts/session/setup.sh" 2>&1)" || RC=$?; }
environment() { RC=0 && OUT="$(cd "$W" && bash "$ROOT/development/scripts/session/environment.sh" 2>&1)" || RC=$?; }

scenario "a Node archive with another sha256 is refused, and nothing of it is installed"
world tampered
echo "${SHA//[0-9]/a}  node-v99.0.0-linux-$ARCH.tar.gz" >"$C/development/scripts/session/node.sha256"
setup
((RC == 1)) || fail "exit $RC"
expect_out "sha256 mismatch"
expect_out "failed: node"
[[ ! -e "$HOME/.local/bin/node" && ! -e "$HOME/.local/share/polyphony-tools/node-v99.0.0" ]] || fail "it was installed"

scenario "a Node pin with no sha256 is refused before any download"
world nohash
: >"$C/development/scripts/session/node.sha256"
setup
((RC == 1)) || fail "exit $RC"
expect_out "node.sha256 has no line for node-v99.0.0-linux-$ARCH.tar.gz"
[[ ! -s "$CURL_LOG" ]] || fail "it downloaded something"

scenario "the environment's script runs main's setup.sh, never the checked-out branch's"
world branch
printf 'echo "the branch ran"\n' >"$C/development/scripts/session/setup.sh"
git -C "$C" checkout -q -b b
git -C "$C" commit -qam b
environment
((RC == 0)) || fail "exit $RC"
expect_out "node v99.0.0"
! grep -q "the branch ran" <<<"$OUT" || fail "it ran the branch's copy"

scenario "... and it fetches main first, when the clone's copy is old or missing"
for ref in old missing; do
    world "$ref"
    git -C "$C" clone -q --bare . "$W/nowhere.git"
    if [[ "$ref" == old ]]; then
        git -C "$C" rm -q development/scripts/session/setup.sh
        git -C "$C" commit -qm "before setup.sh"
        git -C "$C" update-ref refs/remotes/origin/main HEAD
    else
        git -C "$C" update-ref -d refs/remotes/origin/main
    fi
    environment
    ((RC == 0)) || fail "$ref: exit $RC"
    expect_out "node v99.0.0"
done

scenario "... and uses the clone's copy, and says so, when main can't be fetched"
world nofetch
environment
((RC == 0)) || fail "exit $RC"
expect_out "could not fetch main; using the copy in the clone"
expect_out "node v99.0.0"

scenario "browser-libs.txt has every OS package the pinned Playwright asks apt for"
# Playwright's own simulation, with an apt-get that only writes down what it is asked for.
OUT=""
mkdir -p "$SCRATCH/apt"
# shellcheck disable=SC2016 # the stub expands these when it runs
printf '#!/bin/sh\nprintf "%%s\\n" "$@" >>"$APT_LOG"\n' >"$SCRATCH/apt/apt-get"
chmod +x "$SCRATCH/apt/apt-get"
testkit="$ROOT/edge/packages/a11y-testkit"
[[ -d "$testkit/node_modules" ]] || fail "edge/ isn't installed; run check.sh --only fetch first"
OUT="$(cd "$testkit" && APT_LOG="$SCRATCH/apt.log" PATH="$SCRATCH/apt:$PATH" PLAYWRIGHT_HOST_PLATFORM_OVERRIDE="ubuntu24.04-$ARCH" \
    pnpm exec playwright install-deps --dry-run chromium firefox webkit 2>&1)" || fail "playwright install-deps failed"
wants="$(grep -Ev '^(-.*|install|update)$' "$SCRATCH/apt.log" | sort -u)"
grep -qx libwoff1 <<<"$wants" || fail "this doesn't read Playwright's list any more: $wants"
missing="$(comm -23 <(printf '%s\n' "$wants") <(grep -v '^#' "$ROOT/development/scripts/session/browser-libs.txt" | sort -u))"
[[ -z "$missing" ]] || fail "not in browser-libs.txt: $missing"$'\n'"the whole list: $wants"

scenario "both pins are installed, and a second run downloads nothing"
world right
setup
((RC == 0)) || fail "exit $RC"
[[ "$("$HOME/.local/bin/node" --version) $("$HOME/.local/bin/pnpm" --version)" == "v99.0.0 88.0.0" ]] || fail "not the pins"
: >"$CURL_LOG"
setup
((RC == 0)) || fail "exit $RC"
[[ ! -s "$CURL_LOG" ]] || fail "it downloaded again"

scenario "a lockfile that installs another pnpm than edge/package.json pins fails"
world otherpnpm
echo '{"packageManager": "pnpm@77.0.0"}' >"$C/edge/package.json"
setup
((RC == 1)) || fail "exit $RC"
expect_out "failed: pnpm"

scenario "a shallow clone gets its full history"
world history
commit
git clone -q --bare "$C" "$W/origin.git"
git clone -q --depth 1 --no-local "$W/origin.git" "$W/shallow" 2>/dev/null
C="$W/shallow"
setup
((RC == 0)) || fail "exit $RC"
[[ "$(git -C "$C" rev-parse --is-shallow-repository)" == false ]] || fail "still shallow"

scenario "the environment's script exits 0 and logs why when the setup fails"
world broken
ARCHIVE="$SCRATCH/none" environment
((RC == 0)) || fail "exit $RC"
expect_out "Polyphony setup failed"
grep -q "failed: node" "$HOME/polyphony-setup.log" || fail "the log doesn't say why"

scenario "... and when there is no polyphony folder"
rm -rf "$C"
environment
((RC == 0)) || fail "exit $RC"
expect_out "Polyphony setup failed"
