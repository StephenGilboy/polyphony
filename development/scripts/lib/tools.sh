#!/usr/bin/env bash
# Fetches the gate's tools (gitleaks, its default rules, shellcheck, zizmor,
# tofu, the Cloudflare provider, the wasm-bindgen CLI and cargo-deny) for
# this platform into target/gate/bin, refusing any file whose sha256 isn't the pinned one in tools.table. A .zip
# with member "-" is a provider package: it is kept whole in the provider
# mirror, target/gate/providers, where tofu installs it from (INFRA-0002). Archives are kept in target/gate/dl and re-verified on every
# run, so a cached archive that changed is refused too. Sourced by check.sh.

gate_platform() {
    local os arch
    case "$(uname -s)" in
        Linux) os=linux ;;
        Darwin) os=darwin ;;
        *) echo "unsupported OS: $(uname -s)" >&2; return 1 ;;
    esac
    case "$(uname -m)" in
        x86_64 | amd64) arch=x64 ;;
        aarch64 | arm64) arch=arm64 ;;
        *) echo "unsupported CPU: $(uname -m)" >&2; return 1 ;;
    esac
    printf '%s-%s\n' "$os" "$arch"
}

sha256_of() {
    if command -v sha256sum >/dev/null; then
        sha256sum "$1" | cut -d' ' -f1
    else
        shasum -a 256 "$1" | cut -d' ' -f1
    fi
}

# tools_expected_count <table>: the number of distinct tools in the table.
# Each tool has exactly one "any" row or exactly one row for each of the four
# platforms (a row whose sha256 is "none" says there is no release for that
# platform); otherwise it fails naming the tool and what is wrong. Computed,
# so two changes that each add a tool can't merge into a stale number.
tools_expected_count() {
    awk '
      /^[[:space:]]*(#|$)/ { next }
      {
        if (!($1 in rows)) order[++n] = $1
        rows[$1]++
        has[$1, $2]++
      }
      END {
        bad = 0
        split("linux-x64 linux-arm64 darwin-x64 darwin-arm64", plats, " ")
        for (i = 1; i <= n; i++) {
          t = order[i]
          if (has[t, "any"]) {
            if (rows[t] != 1) { print "tools.table: " t " has an any row and other rows" > "/dev/stderr"; bad = 1 }
            continue
          }
          for (j = 1; j <= 4; j++) {
            if (!has[t, plats[j]]) { print "tools.table: " t " has no row for " plats[j] " (each tool needs one any row or a row for every platform)" > "/dev/stderr"; bad = 1 }
            else if (has[t, plats[j]] > 1) { print "tools.table: " t " has " has[t, plats[j]] " rows for " plats[j] > "/dev/stderr"; bad = 1 }
          }
          if (rows[t] > 4) { print "tools.table: " t " has rows for unknown platforms" > "/dev/stderr"; bad = 1 }
        }
        if (bad) exit 1
        print n
      }' "$1"
}

# download <file> <url>: one file, for a caller that checks its sha256. A host
# that answers 5xx or 429, times out or refuses the connection gets 6 more tries, 1,
# 2, 4, 8, 16 and 32 seconds apart: about a minute, or two when it never
# answers. Anything else, such as a 404, fails at once.
download() { curl -fsSL --connect-timeout 10 --retry 6 --retry-connrefused -o "$1" "$2"; }

# gitleaks_rules_inside <gitleaks> <inside:gitleaks:bytes/name> <out>: gitleaks'
# default rules, cut out of its binary, which carries the file whole (FU-1065).
# It only finds the text: the caller checks the sha256, so a wrong cut is
# refused like a wrong download.
gitleaks_rules_inside() {
    local size="${2#inside:gitleaks:}"
    python3 -I - "$1" "${size%%/*}" "$3" <<'PY'
import sys
gitleaks, size, out = sys.argv[1:]
first = b"# This file has been auto-generated. Do not edit manually.\n# If you would like to contribute new rules"
with open(gitleaks, "rb") as f:
    data = f.read()
at = data.find(first)
if at < 0:
    sys.exit("gitleaks-rules: the pinned gitleaks doesn't hold its default rules where expected; see tools.table")
with open(out, "wb") as f:
    f.write(data[at : at + int(size)])
PY
}

# fetch_tools <repo-root>
fetch_tools() {
    local root="$1" platform table dl bin tool plat member sha url file actual found=0 expected
    platform="$(gate_platform)" || return 1
    table="$root/development/scripts/lib/tools.table"
    expected="$(tools_expected_count "$table")" || return 1
    dl="$root/target/gate/dl"
    bin="$root/target/gate/bin"
    mkdir -p "$dl" "$bin"
    local providers="$root/target/gate/providers/registry.opentofu.org/cloudflare/cloudflare"
    while read -r tool plat member sha url; do
        [[ -z "$tool" || "$tool" == \#* ]] && continue
        [[ "$plat" == "$platform" || "$plat" == any ]] || continue
        found=$((found + 1))
        if [[ "$sha" == none ]]; then
            rm -f "$bin/$tool" "$bin/$tool.sha256"
            echo "  $tool: no release for $platform; the steps that use it fail here"
            continue
        fi
        file="$dl/${url##*/}"
        if [[ "$url" == inside:* ]]; then
            # Cut out again on every run, so an older copy in dl is never used.
            gitleaks_rules_inside "$bin/gitleaks" "$url" "$file" || return 1
        elif [[ ! -f "$file" ]]; then
            download "$file.part" "$url" || { echo "download failed for $tool: $url" >&2; return 1; }
            mv "$file.part" "$file"
        fi
        actual="$(sha256_of "$file")"
        if [[ "$actual" != "$sha" ]]; then
            echo "sha256 mismatch for $tool ($platform): expected $sha, got $actual; refusing it" >&2
            rm -f "$bin/$tool"
            return 1
        fi
        if [[ "$file" == *.zip && "$member" == - ]]; then
            mkdir -p "$providers"
            # Only this tool's packages live in the mirror: an older pin's zip
            # is removed, so tofu can't pick it.
            find "$providers" -maxdepth 1 -type f -name '*.zip' ! -name "${url##*/}" -delete
            cp "$file" "$providers/${url##*/}.part"
            mv "$providers/${url##*/}.part" "$providers/${url##*/}"
            printf '%s\n' "$sha" >"$bin/$tool.sha256"
            echo "  $tool ok ($platform, provider mirror)"
            continue
        fi
        if [[ ! -x "$bin/$tool" || "$(cat "$bin/$tool.sha256" 2>/dev/null)" != "$sha" ]]; then
            case "$file" in
                *.tar.gz) tar --no-same-owner -xzf "$file" -C "$dl" "$member" ;;
                *.tar.xz) tar --no-same-owner -xJf "$file" -C "$dl" "$member" ;;
                *.whl) unzip -oq "$file" "$member" -d "$dl" ;;
                *.toml) cp "$file" "$dl/$member.extracted" && member="$member.extracted" ;;
                *) echo "unknown archive type: $file" >&2; return 1 ;;
            esac
            mv "$dl/$member" "$bin/$tool"
            [[ "$file" == *.toml ]] || chmod +x "$bin/$tool"
            printf '%s\n' "$sha" >"$bin/$tool.sha256"
        fi
        echo "  $tool ok ($platform)"
    done <"$table"
    ((found == expected)) || { echo "tools.table has $found tools for $platform, expected $expected" >&2; return 1; }
}

# tool_ok <repo-root> <tool>: re-hashes a fetched tool's source file against
# tools.table, so a file changed after fetching is refused at use, not only
# at fetch.
tool_ok() {
    local root="$1" want="$2" platform tool plat member sha url file
    platform="$(gate_platform)" || return 1
    while read -r tool plat member sha url; do
        [[ "$tool" == "$want" ]] || continue
        [[ "$plat" == "$platform" || "$plat" == any ]] || continue
        [[ "$sha" != none ]] || { echo "$tool has no release for $platform (tools.table); this step runs on CI" >&2; return 1; }
        file="$root/target/gate/dl/${url##*/}"
        # A provider package is used from the mirror, so that copy is checked too.
        [[ "$member" != - ]] || file="$root/target/gate/providers/registry.opentofu.org/cloudflare/cloudflare/${url##*/}"
        [[ -f "$file" && "$(sha256_of "$file")" == "$sha" && "$(cat "$root/target/gate/bin/$tool.sha256" 2>/dev/null)" == "$sha" ]] && return 0
        echo "$tool is missing or changed since it was fetched; run check.sh --only tools" >&2
        return 1
    done <"$root/development/scripts/lib/tools.table"
    echo "$want has no row in tools.table for $platform" >&2
    return 1
}

# tool_unreleased <repo-root> <tool>: true when tools.table says the tool has
# no release for this platform (a "none" row), as for cargo-deny on
# darwin-x64 (FU-302).
tool_unreleased() {
    local platform
    platform="$(gate_platform)" || return 1
    awk -v t="$2" -v p="$platform" '$1 == t && $2 == p && $4 == "none" { found = 1 } END { exit !found }' \
        "$1/development/scripts/lib/tools.table"
}

# ------------------------------------------------------------- advisories
# The advisories step's data (PLAT-0007, D-185), fetched by the tools step
# into target/advisories, outside target/gate, so the gate's scratch copies
# never carry it: the RustSec database (cloned by the pinned cargo-deny from
# the RustSec URL in the gate's own config) and, for every tracked pnpm and
# npm lockfile, the npm registry's audit answer, recorded against the
# lockfile's sha256, with the tool's effective config in the lockfile's
# directory and the tool's defaults (both from `config list --json`). The
# audits and every `config list` run in one environment (advisories_env):
# an empty HOME, PATH and the machine's own proxy and CA variables, so only
# tracked files can set the config, and the recorded config is the one the
# audit used. The advisories step judges all of it offline.

NPM_AUDIT_REGISTRY=https://registry.npmjs.org/

# advisories_env <home>: sets ADV_ENV, the command prefix every npm and pnpm
# call of the tools step runs under: `env -i` with PATH, the given (empty)
# HOME, and only the machine's network variables (proxy, no-proxy, extra CA
# bundle), which no tracked file can set and which `config list` doesn't
# report. Nothing else passes: no npm_config_*/pnpm_config_*, no
# NPM_CONFIG_USERCONFIG, no NODE_OPTIONS.
advisories_env() {
    local v
    ADV_ENV=(env -i "PATH=$PATH" "HOME=$1")
    for v in HTTPS_PROXY https_proxy HTTP_PROXY http_proxy NO_PROXY no_proxy NODE_EXTRA_CA_CERTS SSL_CERT_FILE; do
        if [[ -n "${!v:-}" ]]; then ADV_ENV+=("$v=${!v}"); fi
    done
}

# fetch_advisories <repo-root>
fetch_advisories() {
    local root="$1" adv py work
    adv="$root/target/advisories"
    py="$root/development/scripts/advisories/advisories.py"
    work="$(mktemp -d)"
    mkdir -p "$adv"
    # The stamp says when this step fetched the database, and at which HEAD;
    # the advisories step's 7-day bound is on it. A failed fetch leaves none.
    rm -f "$adv/db.fetched"
    if tool_unreleased "$root" cargo-deny; then
        echo "  cargo-deny has no release for $(gate_platform) (FU-302): RustSec database not fetched; the advisories step fails here"
    elif tool_ok "$root" cargo-deny 2>/dev/null; then
        python3 -I "$py" deny-config --root "$root" --db-path "$adv/db" --out "$work/deny.toml" >/dev/null &&
            [[ -s "$work/deny.toml" ]] || { echo "could not build the cargo-deny config" >&2; rm -rf "$work"; return 1; }
        env -u GIT_DIR -u GIT_WORK_TREE -u GIT_INDEX_FILE -u GIT_OBJECT_DIRECTORY -u GIT_ALTERNATE_OBJECT_DIRECTORIES \
            "$root/target/gate/bin/cargo-deny" --config "$work/deny.toml" fetch db ||
            { echo "could not fetch the RustSec database" >&2; rm -rf "$work"; return 1; }
        python3 -I "$py" stamp --root "$root" || { rm -rf "$work"; return 1; }
        echo "  RustSec database ok ($(git -C "$adv"/db/advisory-db-* log -1 --format='%h, %cI'), fetched now)"
    else
        echo "cargo-deny is missing or changed since it was fetched" >&2
        rm -rf "$work"
        return 1
    fi
    fetch_npm_advisories "$root" "$adv" "$work" || { rm -rf "$work"; return 1; }
    rm -rf "$work"
}

# fetch_npm_advisories <repo-root> <advisories-dir> <work-dir>: the npm half
# of fetch_advisories, for every tracked pnpm and npm lockfile.
fetch_npm_advisories() {
    local root="$1" adv="$2" work="$3" lock rc tool t audit=() pin=()
    # This file's own advisories.py, so the tests can run it on a scratch tree.
    local py
    py="$(cd "$(dirname "${BASH_SOURCE[0]}")/../advisories" && pwd)/advisories.py"
    rm -rf "$adv/npm"
    mkdir -p "$adv/npm" "$work/home" "$work/empty"
    advisories_env "$work/home"
    # pnpm_pin <tool>: the options that keep every pnpm call on the pnpm on
    # PATH. A project's packageManager or devEngines pin, with pmOnFail or
    # onFail set to download, would otherwise make `pnpm audit` fetch and run
    # another pnpm (one that honours `production`, say) while `config list`
    # still runs this one (D-185). On the command line it wins over every
    # config file, so a pin to another pnpm fails the step instead.
    # ${pin[@]+"${pin[@]}"}: macOS's bash 3.2 calls an empty array unbound under set -u.
    pnpm_pin() { if [[ "$1" == pnpm ]]; then pin=(--pm-on-fail=error); else pin=(); fi; }
    for t in pnpm npm; do
        pnpm_pin "$t"
        (cd "$work/empty" && "${ADV_ENV[@]}" "$t" config list --json ${pin[@]+"${pin[@]}"}) >"$work/baseline-$t.json" ||
            { echo "$t config list failed in an empty directory" >&2; return 1; }
    done
    while IFS= read -r lock; do
        rc=0
        case "$lock" in
            pnpm-lock.yaml | */pnpm-lock.yaml) tool=pnpm audit=(audit --json) ;;
            *) tool=npm audit=(audit --package-lock-only --json) ;;
        esac
        pnpm_pin "$tool"
        (cd "$root/$(dirname "$lock")" && "${ADV_ENV[@]}" "$tool" "${audit[@]}" --registry="$NPM_AUDIT_REGISTRY" ${pin[@]+"${pin[@]}"}) >"$work/report.json" || rc=$?
        (cd "$root/$(dirname "$lock")" && "${ADV_ENV[@]}" "$tool" config list --json ${pin[@]+"${pin[@]}"}) >"$work/config.json" ||
            { echo "$lock: $tool config list failed" >&2; return 1; }
        # Exit 1 means "advisories found"; the record keeps them for the
        # advisories step to judge. Anything else, or no report, fails here.
        python3 -I "$py" record --root "$root" --lockfile "$lock" --tool "$tool" --rc "$rc" --report "$work/report.json" \
            --config "$work/config.json" --baseline "$work/baseline-$tool.json" --out-dir "$adv/npm" ||
            return 1
    done < <(cd "$root" && git ls-files -- 'pnpm-lock.yaml' 'package-lock.json' ':(glob)**/pnpm-lock.yaml' ':(glob)**/package-lock.json' | sort -u)
}

# ---------------------------------------------------------------- browsers
# The a11y step's browsers (ACC-0001), fetched by the tools step from
# lib/browsers.table, never by Playwright's own downloader: every archive is
# refused unless its sha256 is the pinned one and its URL is exactly what the
# pinned Playwright asks for, and each extracted tree is re-hashed at use.
# Everything lives in target/browsers/{dl,trees}, outside target/gate, so the
# gate's scratch copies never carry it. Each function takes its paths as
# arguments, so gate.test.sh drives the offline ones with fixtures.

A11Y_TESTKIT=edge/packages/a11y-testkit
BROWSER_ENGINES=(chromium firefox webkit)

# browsers_host_platform <repo-root>: Playwright's own name for this host
# (ubuntu24.04-x64, mac15-arm64, ...), honouring
# PLAYWRIGHT_HOST_PLATFORM_OVERRIDE like Playwright does.
browsers_host_platform() {
    local root="$1"
    (cd "$root/$A11Y_TESTKIT" && node -e '
      const path = require("path");
      const from = (name, dir) => path.dirname(require.resolve(name + "/package.json", { paths: [dir] }));
      const pw = from("playwright", from("@playwright/test", process.cwd()));
      const core = from("playwright-core", pw);
      process.stdout.write(require(path.join(core, "lib/coreBundle.js")).utils.hostPlatform + "\n");
    ')
}

# browsers_dry_run <repo-root> <trees>: what the pinned Playwright would
# install, and from where, without installing anything.
browsers_dry_run() {
    local root="$1" trees="$2"
    (cd "$root/$A11Y_TESTKIT" && PLAYWRIGHT_BROWSERS_PATH="$trees" pnpm exec playwright install --dry-run --only-shell "${BROWSER_ENGINES[@]}")
}

# Reads --dry-run output: one line per download, "name revision url location".
# Only the primary "Download url:" line counts, never a fallback.
browsers_parse_dry_run() {
    awk '
      match($0, /\(playwright [^ ]+ v[0-9]+\)/) {
        s = substr($0, RSTART + 12, RLENGTH - 13); n = index(s, " v")
        name = substr(s, 1, n - 1); rev = substr(s, n + 2); loc = ""; next
      }
      /^  Install location:/ { loc = $0; sub(/^  Install location:[ ]+/, "", loc); next }
      /^  Download url:/ { print name, rev, $3, loc }
    ' "$1"
}

# browsers_plan <table> <dry-run-output> <host-platform>: prints the plan, one
# line per archive, "name platform revision sha256 url location". Fails naming every
# printed download without a row, and every row whose URL differs.
browsers_plan() {
    local table="$1" dry="$2" plat="$3" name rev url loc row_sha row_url bad=0 n=0 t_name t_plat t_rev t_sha t_url
    if ! awk -v p="$plat" '$1 !~ /^#/ && $2 == p { found = 1 } END { exit !found }' "$table"; then
        echo "no pinned browsers for $plat: run \`development/scripts/lib/tools.sh record-browsers $plat\` and get the rows reviewed" >&2
        return 1
    fi
    while read -r name rev url loc; do
        n=$((n + 1))
        row_sha="" row_url=""
        while read -r t_name t_plat t_rev t_sha t_url; do
            [[ -z "$t_name" || "$t_name" == \#* ]] && continue
            if [[ "$t_name" == "$name" && "$t_plat" == "$plat" && "$t_rev" == "$rev" ]]; then
                row_sha="$t_sha" row_url="$t_url"
            fi
        done <"$table"
        if [[ -z "$row_sha" ]]; then
            echo "no row for $name r$rev on $plat in browsers.table (a Playwright bump?): run \`development/scripts/lib/tools.sh record-browsers $plat\` and get the rows reviewed" >&2
            bad=1
            continue
        fi
        if [[ "$row_url" != "$url" ]]; then
            echo "URL mismatch for $name r$rev on $plat: browsers.table has $row_url, Playwright asks for $url" >&2
            bad=1
            continue
        fi
        printf '%s %s %s %s %s %s\n' "$name" "$plat" "$rev" "$row_sha" "$url" "$loc"
    done < <(browsers_parse_dry_run "$dry")
    ((n > 0)) || { echo "Playwright's dry run listed no downloads" >&2; return 1; }
    return "$bad"
}

browser_archive() { printf '%s/%s-%s-%s\n' "$1" "$2" "$3" "${4##*/}"; }

# browsers_download <plan> <dl>: the only part that uses the network.
browsers_download() {
    local plan="$1" dl="$2" name plat rev sha url loc file
    mkdir -p "$dl"
    while read -r name plat rev sha url loc; do
        file="$(browser_archive "$dl" "$name" "$rev" "$url")"
        [[ -f "$file" && "$(sha256_of "$file")" == "$sha" ]] && continue
        rm -f "$file"
        download "$file.part" "$url" || { echo "download failed for $name: $url" >&2; return 1; }
        mv "$file.part" "$file"
        echo "  downloaded $name r$rev"
    done <"$plan"
}

# The hash of an extracted tree: every file's sha256 and every link's target,
# sorted by path, Playwright's own marker files left out.
browser_tree_hash() {
    python3 -I - "$1" <<'PY'
import hashlib, os, sys
root = sys.argv[1]
skip = {"INSTALLATION_COMPLETE", "DEPENDENCIES_VALIDATED"}
lines = []
for d, dirs, files in os.walk(root):
    for name in dirs + files:
        p = os.path.join(d, name)
        rel = os.path.relpath(p, root)
        if os.path.islink(p):
            lines.append(f"link {rel} {os.readlink(p)}")
        elif os.path.isfile(p) and not (d == root and name in skip):
            h = hashlib.sha256()
            with open(p, "rb") as f:
                for chunk in iter(lambda: f.read(1 << 20), b""):
                    h.update(chunk)
            lines.append(f"file {rel} {h.hexdigest()} {os.stat(p).st_mode & 0o111 != 0}")
print(hashlib.sha256("\n".join(sorted(lines)).encode()).hexdigest())
PY
}

# browsers_install <plan> <dl> <trees>: refuses an archive whose sha256
# differs, extracts it (unzip restores no owners) into the install location
# Playwright expects under <trees>, writes Playwright's marker and the tree's
# manifest (beside <trees>, in manifests/: Playwright's installer deletes
# anything in <trees> it doesn't know as a browser). Offline.
browsers_install() {
    local plan="$1" dl="$2" trees="$3" name plat rev sha url loc file dir man actual
    mkdir -p "$trees"
    while read -r name plat rev sha url loc; do
        file="$(browser_archive "$dl" "$name" "$rev" "$url")"
        dir="$trees/${loc##*/}"
        man="$(dirname "$trees")/manifests/${loc##*/}"
        actual="$( [[ -f "$file" ]] && sha256_of "$file" || echo missing)"
        if [[ "$actual" != "$sha" ]]; then
            echo "sha256 mismatch for $name ($plat): expected $sha, got $actual; refusing it" >&2
            rm -rf "$dir" "$man"
            return 1
        fi
        if [[ -f "$dir/INSTALLATION_COMPLETE" && "$(head -1 "$man" 2>/dev/null)" == "$sha" ]]; then
            echo "  $name r$rev ok"
            continue
        fi
        rm -rf "$dir" "$man"
        mkdir -p "$dir" "$(dirname "$man")"
        unzip -q "$file" -d "$dir" || { echo "could not extract $name" >&2; rm -rf "$dir"; return 1; }
        : >"$dir/INSTALLATION_COMPLETE"
        printf '%s\n%s\n' "$sha" "$(browser_tree_hash "$dir")" >"$man"
        echo "  $name r$rev installed"
    done <"$plan"
}

# browsers_ok <plan> <dl> <trees>: at use, like tool_ok. Each archive still
# matches its row and each tree its manifest.
browsers_ok() {
    local plan="$1" dl="$2" trees="$3" name plat rev sha url loc file dir man
    while read -r name plat rev sha url loc; do
        file="$(browser_archive "$dl" "$name" "$rev" "$url")"
        dir="$trees/${loc##*/}"
        man="$(dirname "$trees")/manifests/${loc##*/}"
        if [[ ! -f "$file" || "$(sha256_of "$file")" != "$sha" || ! -f "$dir/INSTALLATION_COMPLETE" || ! -f "$man" ||
            "$(head -1 "$man")" != "$sha" || "$(sed -n 2p "$man")" != "$(browser_tree_hash "$dir")" ]]; then
            echo "$name changed since it was fetched; run check.sh --only tools" >&2
            return 1
        fi
    done <"$plan"
}

# browsers_os_deps <repo-root>: on CI (Linux) only, outside the network
# namespace and never inside the gate's own suites, installs the OS packages
# Playwright's engines need that apt says are missing (Playwright's own
# simulation, `install-deps --dry-run`), after apt-get update, then checks
# nothing is missing and records the versions it installed. On a laptop it
# does nothing: the a11y step's preflight names what is missing instead.
browsers_os_deps() {
    local root="$1" out missing=() rec
    rec="$root/target/browsers/os-deps.txt"
    [[ "${CI:-}" == true && -z "${GATE_IN_SUITES:-}" && "$(uname -s)" == Linux ]] || return 0
    mkdir -p "$root/target/browsers"
    if out="$(browsers_missing_os_deps "$root")"; then
        echo "  OS packages for the browsers: none missing"
        printf 'none missing on %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" >"$rec"
        return 0
    fi
    sudo -n apt-get update -qq
    if out="$(browsers_missing_os_deps "$root")"; then
        echo "  OS packages for the browsers: none missing after apt-get update"
        printf 'none missing after apt-get update on %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" >"$rec"
        return 0
    fi
    read -r -a missing <<<"$(sed -n 's/^  \([^ ]*\)$/\1/p' <<<"$out" | tr '\n' ' ')"
    ((${#missing[@]} > 0)) || { echo "could not read Playwright's missing OS packages:" >&2; printf '%s\n' "$out" >&2; return 1; }
    echo "  installing ${#missing[@]} OS packages: ${missing[*]}"
    sudo -n env DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends "${missing[@]}" >/dev/null
    out="$(browsers_missing_os_deps "$root")" || { echo "OS packages still missing after install:" >&2; printf '%s\n' "$out" >&2; return 1; }
    dpkg-query -W -f='${Package} ${Version}\n' "${missing[@]}" >"$rec"
    echo "  OS packages for the browsers installed (versions in target/browsers/os-deps.txt)"
}

# Succeeds when apt says nothing is missing; otherwise prints Playwright's
# list ("Missing system dependencies (n):" then one package per line).
browsers_missing_os_deps() {
    (cd "$1/$A11Y_TESTKIT" && pnpm exec playwright install-deps --dry-run "${BROWSER_ENGINES[@]}" 2>&1)
}

browsers_dirs() { printf '%s %s\n' "$1/target/browsers/dl" "$1/target/browsers/trees"; }

# browsers_current_plan <repo-root>: the plan for this host from the
# committed table and the pinned Playwright's dry run (offline).
browsers_current_plan() {
    local root="$1" dl trees work
    read -r dl trees <<<"$(browsers_dirs "$root")"
    BROWSERS_PLATFORM="$(browsers_host_platform "$root")" || return 1
    export BROWSERS_PLATFORM
    work="$(mktemp -d)"
    browsers_dry_run "$root" "$trees" >"$work/dry" || { rm -rf "$work"; return 1; }
    browsers_plan "$root/development/scripts/lib/browsers.table" "$work/dry" "$BROWSERS_PLATFORM" >"$root/target/browsers/plan" || { rm -rf "$work"; return 1; }
    rm -rf "$work"
}

# fetch_browsers <repo-root>: the tools step's part. Run after fetch_tools.
# D-127: on a pull request (GATE_A11Y_BASE set to its base commit) the
# browser step runs only when something it can see changed: any edge code
# (pages, views, shared packages, the testkit, the lockfile), the Node pin,
# the pinned pnpm, or the gate's own a11y plumbing. Without GATE_A11Y_BASE (main, a laptop)
# it always runs, and so does a PR whose base can't be read (fail safe).
# Prints why; returns 0 when needed, 1 when not.
# D-354: every a11y check is paused until the first production release
# (CAD-0005): the browsers step fetches no browsers and the a11y step runs
# nothing, on laptops and in CI alike. POLYPHONY_A11Y=1 runs them anyway (the
# gate's own scenarios for these steps set it). FU-724 removes this.
# Prints why; returns 0 when paused, 1 when not.
a11y_paused() {
    [[ "${POLYPHONY_A11Y:-}" == 1 ]] && return 1
    echo "  a11y: paused until production launch (D-354, FU-724); POLYPHONY_A11Y=1 runs it"
    return 0
}

A11Y_SCOPE_RE='^(edge/|\.node-version$|development/scripts/check\.sh$|development/scripts/lib/tools\.sh$|development/scripts/lib/browsers\.table$|development/scripts/lib/bootstrap/|\.github/workflows/check\.yml$)'
a11y_needed() {
    local root="$1" base="${GATE_A11Y_BASE:-}" changed hit
    [[ -n "$base" ]] || { echo "  a11y: no pull-request base, so it runs (D-127)"; return 0; }
    if ! changed="$(git -C "$root" diff --name-only --no-renames "$base...HEAD" 2>/dev/null)"; then
        echo "  a11y: can't diff against $base, so it runs (D-127)"
        return 0
    fi
    if hit="$(grep -E -m1 "$A11Y_SCOPE_RE" <<<"$changed")"; then
        echo "  a11y: $hit changed since $base, so it runs (D-127)"
        return 0
    fi
    echo "  a11y: skipped, no edge code or a11y plumbing changed since $base (D-127; main runs it on merge)"
    return 1
}

fetch_browsers() {
    local root="$1" dl trees out
    [[ -f "$root/$A11Y_TESTKIT/package.json" ]] || { echo "  no a11y testkit: no browsers to fetch"; return 0; }
    a11y_paused && return 0
    a11y_needed "$root" || return 0
    read -r dl trees <<<"$(browsers_dirs "$root")"
    mkdir -p "$dl" "$trees"
    browsers_current_plan "$root" || return 1
    browsers_download "$root/target/browsers/plan" "$dl" || return 1
    browsers_install "$root/target/browsers/plan" "$dl" "$trees" || return 1
    # Proof that nothing is left for Playwright to fetch: its own installer,
    # pointed at a host that refuses every connection, has nothing to do. It
    # must succeed and must not even start a download (a fallback host could
    # otherwise let one through).
    if ! out="$(cd "$root/$A11Y_TESTKIT" && PLAYWRIGHT_DOWNLOAD_HOST=http://127.0.0.1:9 PLAYWRIGHT_BROWSERS_PATH="$trees" \
        pnpm exec playwright install --only-shell "${BROWSER_ENGINES[@]}" 2>&1)" || grep -qi 'downloading' <<<"$out"; then
        echo "Playwright still wanted to download after the pinned install:" >&2
        printf '%s\n' "$out" >&2
        return 1
    fi
    browsers_os_deps "$root" || return 1
    cp "$root/target/browsers/plan" "$root/target/browsers/installed.txt"
    echo "  browsers ok ($BROWSERS_PLATFORM, recorded in target/browsers/installed.txt)"
}

# record_browsers <repo-root> <host-platform>: run by hand, never by the gate.
# Downloads what the pinned Playwright asks for on that host platform into a
# new empty directory and prints browsers.table rows for review.
record_browsers() {
    local root="$1" plat="$2" work name rev url loc
    [[ -n "$plat" ]] || { echo "usage: development/scripts/lib/tools.sh record-browsers <host-platform>" >&2; return 2; }
    work="$(mktemp -d)"
    PLAYWRIGHT_HOST_PLATFORM_OVERRIDE="$plat" browsers_dry_run "$root" "$work/trees" >"$work/dry" || { rm -rf "$work"; return 1; }
    mkdir "$work/dl"
    while read -r name rev url loc; do
        download "$work/dl/archive" "$url" || { echo "download failed: $url" >&2; rm -rf "$work"; return 1; }
        printf '%s %s %s %s %s\n' "$name" "$plat" "$rev" "$(sha256_of "$work/dl/archive")" "$url"
        rm -f "$work/dl/archive"
    done < <(browsers_parse_dry_run "$work/dry")
    rm -rf "$work"
}

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
    set -euo pipefail
    case "${1:-}" in
        record-browsers) record_browsers "$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)" "${2:-}" ;;
        *) echo "usage: development/scripts/lib/tools.sh record-browsers <host-platform>" >&2; exit 2 ;;
    esac
fi
