#!/usr/bin/env bash
# The screen-reader jobs' only commands (ACC-0003, plan Approach 7), on a
# hosted Mac (VoiceOver) or Windows machine (NVDA, through Git Bash).
#
# Usage: screen-readers.sh <setup|run|outputs> <voiceover|nvda>
#   setup    install edge/ from the lockfile, then Guidepup's setup and the
#            reader (each retried once); on macOS also the gate's pinned,
#            hash-checked browsers. A failure writes an outside-cause results
#            file, so the run counts as "could not run", not a page finding.
#   run      every package's screen-readers script, with READER set, then the
#            transcripts into the log.
#   outputs  checks the results files and writes the job outputs (passed,
#            failed, outside) and the job summary.
#
# The only calls that change the machine are Guidepup's own setup and
# install; nothing else touches a system setting.
set -euo pipefail

cmd="${1:-}"
reader="${2:-}"
case "$cmd" in setup | run | outputs) ;; *) echo "usage: screen-readers.sh <setup|run|outputs> <voiceover|nvda>" >&2; exit 2 ;; esac
case "$reader" in voiceover | nvda) ;; *) echo "usage: screen-readers.sh <setup|run|outputs> <voiceover|nvda>" >&2; exit 2 ;; esac

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../../.." && pwd)"
TESTKIT="$ROOT/edge/packages/a11y-testkit"
OUT="$ROOT/target/a11y/screen-readers/$reader"

# twice <command...>: runs it, and once more after a pause if it fails.
twice() {
    "$@" && return 0
    echo "  failed; trying once more in 10 s: $*" >&2
    sleep 10
    "$@"
}

# could_not_run <cause>: a finished results file holding only an outside cause.
could_not_run() {
    mkdir -p "$OUT/setup"
    printf '{"complete":true,"reader":"%s","passed":[],"failed":[],"outside":[{"reader":"%s","cause":"%s"}]}\n' "$reader" "$reader" "$1" >"$OUT/setup/results.json"
    echo "could not set up $reader: $1" >&2
    exit 1
}

# Guidepup's setup log stays outside the uploaded folder (it is not scanned
# for credential shapes); the job log shows it through tee.
guidepup_setup() {
    local dir="$ROOT/target/a11y/screen-readers-setup/$reader" status=0
    local log="$dir/guidepup.log"
    mkdir -p "$dir"
    (cd "$TESTKIT" && pnpm exec guidepup setup --ci) 2>&1 | tee "$log" || status=$?
    if ((status != 0)) && grep -qiE 'not supported|unsupported|no (matching )?asset' "$log"; then
        echo "image:unsupported"
        return 2
    fi
    return "$status"
}

setup() {
    twice pnpm --dir "$ROOT/edge" install --frozen-lockfile || could_not_run setup:failed
    local status=0
    guidepup_setup || status=$?
    if ((status == 2)); then could_not_run image:unsupported; fi
    if ((status != 0)); then
        sleep 10
        status=0
        guidepup_setup || status=$?
        if ((status == 2)); then could_not_run image:unsupported; fi
        ((status == 0)) || could_not_run setup:failed
    fi
    (cd "$TESTKIT" && twice pnpm exec guidepup install "$reader") || could_not_run setup:failed
    if [[ "$reader" == voiceover ]]; then
        # Playwright's WebKit, from the gate's pinned and hash-checked trees
        # (the gate's browsers step; its tools step fetches nothing this job uses).
        twice "$ROOT/development/scripts/check.sh" --only browsers || could_not_run browser:not-started
    fi
    rm -rf "$OUT/setup"
}

run() {
    local status=0
    READER="$reader" pnpm --dir "$ROOT/edge" -r --if-present run screen-readers || status=$?
    local f
    for f in "$OUT"/*/*.txt; do
        [[ -f "$f" ]] || continue
        echo "::group::${f#"$ROOT"/}"
        cat "$f"
        echo "::endgroup::"
    done
    return "$status"
}

outputs() {
    node "$TESTKIT/scripts/outputs.mjs" "$reader" "$ROOT/target/a11y/screen-readers"
}

"$cmd"
