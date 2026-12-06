#!/usr/bin/env bash
# Fetches the gate's tools (gitleaks, shellcheck, zizmor) for this platform
# into target/gate/bin, refusing any archive whose sha256 isn't the pinned one
# in tools.table. Archives are kept in target/gate/dl and re-verified on every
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

# fetch_tools <repo-root>
fetch_tools() {
    local root="$1" platform table dl bin tool plat member sha url file actual found=0
    platform="$(gate_platform)" || return 1
    table="$root/development/scripts/lib/tools.table"
    dl="$root/target/gate/dl"
    bin="$root/target/gate/bin"
    mkdir -p "$dl" "$bin"
    while read -r tool plat member sha url; do
        [[ -z "$tool" || "$tool" == \#* || "$plat" != "$platform" ]] && continue
        found=$((found + 1))
        file="$dl/${url##*/}"
        if [[ ! -f "$file" ]]; then
            curl -fsSL --retry 3 -o "$file.part" "$url" || { echo "download failed for $tool: $url" >&2; return 1; }
            mv "$file.part" "$file"
        fi
        actual="$(sha256_of "$file")"
        if [[ "$actual" != "$sha" ]]; then
            echo "sha256 mismatch for $tool ($platform): expected $sha, got $actual; refusing it" >&2
            rm -f "$bin/$tool"
            return 1
        fi
        if [[ ! -x "$bin/$tool" || "$(cat "$bin/$tool.sha256" 2>/dev/null)" != "$sha" ]]; then
            case "$file" in
                *.tar.gz) tar --no-same-owner -xzf "$file" -C "$dl" "$member" ;;
                *.tar.xz) tar --no-same-owner -xJf "$file" -C "$dl" "$member" ;;
                *.whl) unzip -oq "$file" "$member" -d "$dl" ;;
                *) echo "unknown archive type: $file" >&2; return 1 ;;
            esac
            mv "$dl/$member" "$bin/$tool"
            chmod +x "$bin/$tool"
            printf '%s\n' "$sha" >"$bin/$tool.sha256"
        fi
        echo "  $tool ok ($platform)"
    done <"$table"
    ((found == 3)) || { echo "tools.table has $found tools for $platform, expected 3" >&2; return 1; }
}
