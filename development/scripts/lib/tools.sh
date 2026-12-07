#!/usr/bin/env bash
# Fetches the gate's tools (gitleaks, its default rules, shellcheck, zizmor,
# tofu and the Cloudflare provider) for this platform into target/gate/bin,
# refusing any file whose sha256 isn't the pinned one in tools.table. A .zip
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

# fetch_tools <repo-root>
fetch_tools() {
    local root="$1" platform table dl bin tool plat member sha url file actual found=0
    platform="$(gate_platform)" || return 1
    table="$root/development/scripts/lib/tools.table"
    dl="$root/target/gate/dl"
    bin="$root/target/gate/bin"
    mkdir -p "$dl" "$bin"
    local providers="$root/target/gate/providers/registry.opentofu.org/cloudflare/cloudflare"
    while read -r tool plat member sha url; do
        [[ -z "$tool" || "$tool" == \#* ]] && continue
        [[ "$plat" == "$platform" || "$plat" == any ]] || continue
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
    ((found == 6)) || { echo "tools.table has $found tools for $platform, expected 6" >&2; return 1; }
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
