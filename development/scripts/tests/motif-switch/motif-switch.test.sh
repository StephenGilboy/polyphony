#!/usr/bin/env bash
# CAD-0008 PR 4 (D-433): motif-switch.sh, the Owner's command that shows
# which Motifs are up and Disables or Enables one. A stand-in edge/ folder
# holds a wrangler that records each command, and a getPlatformProxy that
# records the config it was given and each call to OwnerSwitch. So every
# refusal can be shown to come before anything is asked, uploaded or called.
# Nothing here reaches Cloudflare. Security scenarios first (D-35).
# Usage: motif-switch.test.sh [scenario-name ...]
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/../../../.." && pwd)"
SWITCH="$ROOT/development/scripts/motif-switch/motif-switch.sh"
SCRATCH="$(mktemp -d)"
trap 'rm -rf "$SCRATCH"' EXIT

passed=0
failed=0
failures=()

say() { printf '    %s\n' "$*"; }
given() { say "Given $*"; }
when() { say "When $*"; }
then_() { say "Then $*"; }
fail() {
    say "FAIL: $*"
    exit 1
}
show() { printf '%s\n' "$1" | sed 's/^/      | /'; }

# Made-up accounts, a name and an address, nobody's: none may ever be printed.
ACC_A="account-with-cadence-0001"
ACC_B="account-without-it-0002"
ACC_C="account-that-fails-0003"
PRIVATE='account-with|account-without|account-that|Zqx Holdings|someone@example.test|zqxmarker'

# new_stub: a stand-in edge/ folder in $STUB/edge.
#   STUB_WHO     the account ids whoami lists, or "out" when not logged in
#   STUB_HAS     the accounts that have the Worker; STUB_ERR the ones that fail
#   STUB_CONNECT ok, throw or hang; STUB_CALL a JSON answer,
#                throw, hang, interrupt (Ctrl-C) or crash (a fault nobody caught)
#   STUB_CLOSE   ok, hang, interrupt or crash
new_stub() {
    STUB="$(mktemp -d "$SCRATCH/stub.XXXXXX")"
    mkdir -p "$STUB/edge/node_modules/.bin" "$STUB/edge/node_modules/wrangler" "$STUB/tmp"
    printf '{"devDependencies":{"wrangler":"9.9.9"}}\n' >"$STUB/edge/package.json"
    printf '{"name":"wrangler","version":"9.9.9","main":"index.js"}\n' >"$STUB/edge/node_modules/wrangler/package.json"
    cat >"$STUB/edge/node_modules/.bin/wrangler" <<'EOF'
#!/usr/bin/env bash
config=none
for ((i = 1; i < $#; i++)); do
    if [[ "${!i}" == --config ]]; then next=$((i + 1)); config="$(cat "${!next}")"; fi
done
echo "wrangler $* config=$config account=${CLOUDFLARE_ACCOUNT_ID:-} log=${WRANGLER_LOG:-} files=$(ls -A) pwd=$PWD env=${CLOUDFLARE_ENV:-}" >>"$STUB_DIR/log"
echo "Zqx Holdings someone@example.test ${CLOUDFLARE_ACCOUNT_ID:-}" >&2
if [[ "$1" == whoami ]]; then
    if [[ "$STUB_WHO" == out ]]; then echo '{"loggedIn":false}'; exit 1; fi
    list=""
    for a in $STUB_WHO; do list+="${list:+,}{\"id\":\"$a\",\"name\":\"Zqx Holdings\"}"; done
    echo "{\"loggedIn\":true,\"email\":\"someone@example.test\",\"accounts\":[$list]}"
    exit 0
fi
if [[ " $STUB_HAS " == *" $CLOUDFLARE_ACCOUNT_ID "* ]]; then echo '[]'; exit 0; fi
if [[ " ${STUB_ERR:-} " == *" $CLOUDFLARE_ACCOUNT_ID "* ]]; then echo "${STUB_ERR_TEXT:-server error [code: 10013]}" >&2; exit 1; fi
# As Wrangler does: the code is written only when its errors are on.
if [[ "${WRANGLER_LOG:-}" == error ]]; then echo "This Worker does not exist on your account. [code: 10007]" >&2; fi
exit 1
EOF
    chmod +x "$STUB/edge/node_modules/.bin/wrangler"
    cat >"$STUB/edge/node_modules/wrangler/index.js" <<'EOF'
const fs = require("node:fs");
const log = (l) => fs.appendFileSync(`${process.env.STUB_DIR}/log`, `${l}\n`);
const never = () => new Promise(() => setInterval(() => {}, 1000));
const fault = () => Promise.reject(new Error("zqxmarker account-with-cadence-0001 https://example.test/?token=zqxmarker"));
exports.getPlatformProxy = async (options) => {
  log(`connect ${JSON.stringify({ ...options, configPath: undefined })} log=${process.env.WRANGLER_LOG} logfile=${process.env.WRANGLER_WRITE_LOGS}`);
  fs.copyFileSync(options.configPath, `${process.env.STUB_DIR}/config.json`);
  if (process.env.STUB_CONNECT === "throw") return fault();
  if (process.env.STUB_CONNECT === "hang") return never();
  const call = (name) => (...args) => {
    log(`call ${name} ${JSON.stringify(args)}`);
    const a = process.env.STUB_CALL;
    if (a === "interrupt") process.kill(process.pid, "SIGINT");
    if (a === "crash") setTimeout(() => fault(), 1); // nobody waits for this one
    return a === "throw" ? fault() : ["hang", "interrupt", "crash"].includes(a) ? never() : Promise.resolve(a);
  };
  return {
    env: { CADENCE: { status: call("status"), disable: call("disable"), enable: call("enable") } },
    dispose: async () => {
      log("close");
      const c = process.env.STUB_CLOSE ?? "ok";
      if (c === "interrupt") process.kill(process.pid, "SIGINT");
      if (c === "crash") setTimeout(() => fault(), 1);
      return c === "ok" ? undefined : never();
    },
  };
};
EOF
}

# run_tty [NAME=value ...] -- <args>: motif-switch.sh in a pseudo-terminal, as
# the Owner would run it, with no account set unless the scenario sets one.
run_tty() {
    local vars=()
    while [[ "$1" != -- ]]; do vars+=("$1"); shift; done
    shift
    OUT="$(env -u CI -u GITHUB_ACTIONS -u CLOUDFLARE_ACCOUNT_ID STUB_DIR="$STUB" MOTIF_SWITCH_EDGE="$STUB/edge" TMPDIR="$STUB/tmp" \
        STUB_WHO="$ACC_A" STUB_HAS="$ACC_A" "${vars[@]}" \
        python3 -I -c 'import pty, sys; sys.exit(pty.spawn(sys.argv[1:]) >> 8)' "$SWITCH" "$@" 2>&1 </dev/null)" && RC=0 || RC=$?
    # Whatever the scenario: nothing private printed, nothing left behind.
    if grep -qE "$PRIVATE" <<<"$OUT"; then show "$OUT"; fail "it printed an account, a name, an address or Wrangler's own words"; fi
    [[ -z "$(ls -A "$STUB/tmp")" ]] || fail "it left a file behind: $(ls -A "$STUB/tmp")"
}

logged() { if [[ -f "$STUB/log" ]]; then grep -c "$1" "$STUB/log" || true; else echo 0; fi; }
exits() { ((RC == $1)) || { show "$OUT"; fail "exit $RC, not $1"; }; }
prints() { grep -qF -- "$1" <<<"$OUT" || { show "$OUT"; fail "it doesn't say: $1"; }; }
silent_on() { if grep -qiE -- "$1" <<<"$OUT"; then show "$OUT"; fail "it says: $1"; fi; }
nothing_ran() { [[ ! -f "$STUB/log" ]] || { show "$(cat "$STUB/log")"; fail "Wrangler ran"; }; }
nothing_uploaded() { [[ "$(logged '^connect')" == 0 && "$(logged '^call')" == 0 ]] || { show "$(cat "$STUB/log")"; fail "it connected"; }; }

done_() { printf '{"ok":true,"motif":"%s","state":"%s","changed":%s,"fresh_secs":41,"max_age_secs":977}' "$1" "$2" "$3"; }
no() { printf '{"ok":false,"reason":"%s"}' "$1"; }

security_given_ci_or_no_terminal_then_it_refuses_before_node_or_wrangler_starts() {
    local v
    new_stub
    mkdir "$STUB/bin"
    printf '#!/usr/bin/env bash\necho node >>"%s/log"\n' "$STUB" >"$STUB/bin/node"
    chmod +x "$STUB/bin/node"
    for v in CI GITHUB_ACTIONS; do
        given "$v=true, in a terminal"
        run_tty "$v=true" PATH="$STUB/bin:$PATH" -- disable staging echo
        exits 1
        prints "refusing to run on CI"
    done
    given "no terminal"
    OUT="$(env -u CI -u GITHUB_ACTIONS PATH="$STUB/bin:$PATH" STUB_DIR="$STUB" MOTIF_SWITCH_EDGE="$STUB/edge" "$SWITCH" disable staging echo 2>&1 </dev/null | cat)" || true
    prints "run this in a terminal"
    then_ "neither Node nor Wrangler started"
    nothing_ran
}

security_given_cadence_a_look_alike_or_a_name_with_shell_or_json_characters_then_it_is_refused_before_anything_starts() {
    local name
    new_stub
    for name in cadence site Echo ECHO "еcho" "éa" "echo " " echo" "" "echo;id" "\$(id)" "echo\"}" "../echo" "1echo" "echo-x" "$(printf 'a%.0s' {1..33})" $'echo\nvault'; do
        given "the Motif name '$name'"
        run_tty LANG=en_US.UTF-8 -- disable staging "$name"
        exits 1
        prints "nothing was sent"
    done
    then_ "Wrangler never ran"
    nothing_ran
}

given_wrong_arguments_then_it_shows_the_usage_and_nothing_starts() {
    local a args
    new_stub
    for a in "" "status" "status dev" "status staging echo" "disable staging" "enable production" "toggle staging echo" "disable dev echo" "disable staging echo vault" "Disable staging echo" "--help staging"; do
        given "arguments: '$a'"
        read -r -a args <<<"$a"
        run_tty -- "${args[@]}"
        exits 2
        prints "usage: motif-switch.sh status staging|production"
    done
    nothing_ran
}

security_given_the_account_isnt_clearly_the_one_then_it_stops_before_anything_is_uploaded() {
    new_stub
    given "one account of three that a server error keeps from answering, and one that has Cadence"
    run_tty STUB_WHO="$ACC_B $ACC_C $ACC_A" STUB_ERR="$ACC_C" -- disable staging echo
    exits 1
    prints "1 of this login's 3 accounts couldn't be asked"
    prints "Nothing was changed."
    given "a login that is refused for the only account"
    run_tty STUB_HAS="" STUB_ERR="$ACC_A" STUB_ERR_TEXT="Authentication error [code: 10000]" -- disable staging echo
    exits 1
    prints "couldn't be asked"
    given "no account with this Cadence"
    run_tty STUB_WHO="$ACC_B" STUB_HAS="" -- disable staging echo
    exits 1
    prints "None of this login's accounts has staging's Cadence"
    given "a login with no account"
    run_tty STUB_WHO="" -- status staging
    exits 1
    prints "None of this login's accounts"
    given "two accounts with this Cadence"
    run_tty STUB_WHO="$ACC_A $ACC_B" STUB_HAS="$ACC_A $ACC_B" -- disable staging echo
    exits 1
    prints "2 of this login's accounts have staging's Cadence"
    prints "CLOUDFLARE_ACCOUNT_ID"
    given "nobody logged in"
    run_tty STUB_WHO=out -- status staging
    exits 1
    prints "no working Cloudflare login"
    prints "Check your connection first"
    then_ "it never connected"
    nothing_uploaded
}

security_given_an_account_set_by_hand_then_only_that_one_is_asked_and_a_wrong_one_uploads_nothing() {
    new_stub
    given "CLOUDFLARE_ACCOUNT_ID left over from other work, on a login that also has the right account"
    run_tty CLOUDFLARE_ACCOUNT_ID="$ACC_B" STUB_WHO="$ACC_A $ACC_B" -- disable staging echo
    exits 1
    prints "The account in CLOUDFLARE_ACCOUNT_ID doesn't have staging's Cadence"
    given "one that can't be asked"
    run_tty CLOUDFLARE_ACCOUNT_ID="$ACC_C" STUB_ERR="$ACC_C" -- disable staging echo
    exits 1
    prints "The account in CLOUDFLARE_ACCOUNT_ID couldn't be asked"
    nothing_uploaded
    given "the right one, on a login with two that have it"
    run_tty CLOUDFLARE_ACCOUNT_ID="$ACC_A" STUB_HAS="$ACC_A $ACC_B" STUB_CALL="$(done_ echo Disabled true)" -- disable staging echo
    exits 0
    [[ "$(logged ' whoami')" == 0 && "$(logged "account=$ACC_B log=error")" == 1 ]] || { show "$(cat "$STUB/log")"; fail "it asked about another account"; }
}

security_given_a_disable_then_the_config_names_one_binding_under_a_random_name_and_wrangler_reads_nothing_else() {
    local first where lookups=0
    new_stub
    printf 'CLOUDFLARE_API_TOKEN=zqxmarker\n' >"$STUB/.env"
    cd "$STUB"
    for where in production staging; do
        rm -f "$STUB/log"
        given "$where, an account without its Cadence beside the one with it, and a Wrangler environment set in the shell"
        run_tty CLOUDFLARE_ENV=other WRANGLER_LOG=debug WRANGLER_WRITE_LOGS=true STUB_WHO="$ACC_B $ACC_A" STUB_CALL="$(done_ echo Disabled true)" -- disable "$where" echo
        exits 0
        then_ "each lookup is read-only, asks for $where's Cadence, and runs in a directory of its own outside the repo"
        lookups="$(logged '^wrangler')"
        [[ "$lookups" == 3 ]] || { show "$(cat "$STUB/log")"; fail "expected 3 lookups, not $lookups"; }
        [[ "$(logged '^wrangler whoami --json --config ')" == 1 ]] || { show "$(cat "$STUB/log")"; fail "whoami"; }
        [[ "$(logged "^wrangler deployments list --name polyphony-cadence-$where --json --config ")" == 2 ]] || { show "$(cat "$STUB/log")"; fail "lookups"; }
        then_ "each is given the command's own config, with no account in it: without one, Wrangler takes a config from any folder above, and its account wins"
        [[ "$(logged " --config $STUB/tmp/[^ ]*/lookup.json config={} account=")" == 3 ]] || { show "$(cat "$STUB/log")"; fail "a lookup's config"; }
        [[ "$(logged "files=lookup.json pwd=$STUB/tmp/.* env=\$")" == 3 ]] || { show "$(cat "$STUB/log")"; fail "a lookup saw another file, another directory or CLOUDFLARE_ENV"; }
        then_ "the binding's config is exactly this, nothing is kept on disk, and Wrangler prints and logs nothing"
        grep -qx 'connect {"persist":false} log=none logfile=false' "$STUB/log" || { show "$(cat "$STUB/log")"; fail "options"; }
        python3 -I - "$STUB/config.json" "$ACC_A" "polyphony-cadence-$where" <<'PY' || fail "config: $(cat "$STUB/config.json")"
import json, re, sys
c = json.load(open(sys.argv[1]))
assert re.fullmatch(r"motif-switch-[0-9a-f]{16}", c.pop("name"))
assert c == {"account_id": sys.argv[2], "compatibility_date": "2026-12-01", "workers_dev": False, "preview_urls": False,
             "services": [{"binding": "CADENCE", "service": sys.argv[3], "entrypoint": "OwnerSwitch", "remote": True}]}
PY
        first="$(cat "$STUB/config.json")"
        run_tty STUB_CALL="$(done_ echo Disabled false)" -- disable "$where" echo
        [[ "$first" != "$(cat "$STUB/config.json")" ]] || fail "the same name twice"
        then_ "each run makes its one call and closes"
        [[ "$(logged '^call')" == 2 && "$(logged '^call disable \["echo"\]$')" == 2 && "$(logged '^close')" == 2 ]] || { show "$(cat "$STUB/log")"; fail "calls"; }
    done
}

security_given_no_answer_a_lost_one_or_one_it_cant_use_then_it_never_says_done_and_says_the_state_is_not_known() {
    local a how
    new_stub
    for how in disable enable; do
        for a in throw hang interrupt crash "$(no state_unknown)" "$(no zqxmarker)" "" "null" "true" "[]" "{}" '{"ok":"yes"}' '{"ok":true}' \
            "$(done_ vault Disabled true)" "$(done_ echo $'zqxmarker\\u001b[2J' true)" '{"ok":true,"motif":"echo","state":"Disabled","changed":true}'; do
            given "$how, and the answer: ${a:-(nothing)}"
            run_tty MOTIF_SWITCH_LIMIT_MS=400 STUB_CALL="$a" -- "$how" staging echo
            exits 1
            prints "the state is not known"
            prints "motif-switch.sh status staging"
            silent_on "done:|already so|nothing was changed"
        done
    done
    then_ "each run called once: nothing was tried again"
    [[ "$(logged '^call')" == 32 ]] || fail "$(logged '^call') calls for 32 runs"
}

security_given_the_state_read_back_isnt_the_one_asked_for_then_it_never_says_done() {
    new_stub
    given "a Disable read back as Online, and an Enable read back as Disabled"
    run_tty STUB_CALL="$(done_ echo Online true)" -- disable staging echo
    exits 1
    prints "read echo back as Online"
    silent_on "done:|already so"
    run_tty STUB_CALL="$(done_ echo Disabled false)" -- enable staging echo
    exits 1
    prints "read echo back as Disabled"
    silent_on "done:|already so"
}

security_given_it_cant_connect_then_no_call_is_made_and_it_says_so() {
    local c how
    new_stub
    for c in throw hang; do
        for how in "disable staging echo" "status staging"; do
            given "$how, and a connection that ends in: $c"
            read -r -a args <<<"$how"
            run_tty MOTIF_SWITCH_LIMIT_MS=400 STUB_CONNECT="$c" -- "${args[@]}"
            exits 1
            prints "Couldn't connect"
            prints "this run changed nothing"
            prints "The state is not known"
        done
    done
    [[ "$(logged '^call')" == 0 ]] || fail "it called"
}

given_cadence_refuses_then_it_gives_the_reason_and_says_nothing_was_changed() {
    local reason text
    new_stub
    while IFS='|' read -r reason text; do
        given "the refusal $reason"
        run_tty STUB_CALL="$(no "$reason")" -- disable staging echo
        exits 1
        prints "$text"
        prints "Nothing was changed."
        silent_on "done:|already so|not known"
    done <<'EOF'
unknown_motif|has no Motif called echo
refused|Cadence refused the change
policy_unusable|its Health policy setting can't be used
registry_unavailable|couldn't read its Motif registry
EOF
}

given_a_disable_then_it_prints_the_state_read_back_both_times_and_that_a_running_write_may_finish() {
    new_stub
    given "echo Online"
    run_tty STUB_CALL="$(done_ echo Disabled true)" -- disable staging echo
    exits 0
    prints "Done: echo on staging now reads Disabled."
    prints "normally stop within 41 seconds"
    prints "at worst within 977 seconds"
    prints "write that was already running may still finish"
    given "echo Disabled already"
    run_tty STUB_CALL="$(done_ echo Disabled false)" -- disable staging echo
    exits 0
    prints "Already so: echo on staging was Disabled"
    prints "at worst within 977 seconds"
    silent_on "done:"
}

given_an_enable_then_it_says_calls_come_back_after_the_next_accepted_probe() {
    new_stub
    given "echo Disabled"
    run_tty STUB_CALL="$(done_ echo Offline true)" -- enable production echo
    exits 0
    prints "Done: echo on production is no longer Disabled. It now reads Offline."
    prints "after the next probe that Cadence accepts"
    [[ "$(logged '^call enable \["echo"\]$')" == 1 ]] || fail "call"
    given "echo Online already"
    run_tty STUB_CALL="$(done_ echo Online false)" -- enable production echo
    exits 0
    prints "Already so: echo on production wasn't Disabled. It reads Online."
    silent_on "done:|next probe"
}

given_a_status_then_it_prints_each_motif_with_its_state_time_and_reason() {
    local a
    new_stub
    given "echo Online and vault Disabled"
    run_tty STUB_CALL='{"ok":true,"status":{"motifs":[{"motif":"echo","state":"Online","last_change_at":"2026-12-22T10:00:00Z","detail":{"reason":"ProbeRecovered","digest":null,"history":[]}},{"motif":"vault","state":"Disabled","last_change_at":"2026-12-23T11:00:00Z","detail":{"reason":"OwnerDisabled","digest":null,"history":[]}}]}}' -- status staging
    exits 0
    prints "echo: Online since 2026-12-22T10:00:00Z (ProbeRecovered)"
    prints "vault: Disabled since 2026-12-23T11:00:00Z (OwnerDisabled)"
    [[ "$(logged '^call status \[\]$')" == 1 && "$(logged '^call')" == 1 ]] || fail "calls"
    given "an empty registry"
    run_tty STUB_CALL='{"ok":true,"status":{"motifs":[],"note":"zqxmarker"}}' -- status staging
    exits 0
    prints "No Motif has reported on staging yet"
    for a in throw hang "{}" '{"ok":true}' '{"ok":true,"status":{"motifs":[{"motif":"zqxmarker"}]}}'; do
        given "the answer: $a"
        run_tty MOTIF_SWITCH_LIMIT_MS=400 STUB_CALL="$a" -- status staging
        exits 1
        prints "Which Motifs are up is not known"
    done
}

given_a_connection_that_wont_close_then_the_answer_still_counts() {
    local c
    new_stub
    for c in hang interrupt crash; do
        given "a confirmed Disable, and a close that ends in: $c"
        run_tty MOTIF_SWITCH_LIMIT_MS=400 STUB_CLOSE="$c" STUB_CALL="$(done_ echo Disabled true)" -- disable staging echo
        exits 0
        prints "Done: echo on staging now reads Disabled."
        silent_on "not known|before an answer|nothing was changed"
        if [[ "$c" == hang ]]; then prints "didn't close cleanly"; fi
    done
    given "a refusal, and Ctrl-C while it closes"
    run_tty STUB_CLOSE=interrupt STUB_CALL="$(no unknown_motif)" -- disable staging echo
    exits 1
    prints "has no Motif called echo"
    silent_on "not known|before an answer"
}

given_wrangler_isnt_installed_or_isnt_the_pinned_one_then_it_says_what_to_run_first() {
    new_stub
    given "another Wrangler than edge/package.json pins"
    printf '{"name":"wrangler","version":"9.9.8","main":"index.js"}\n' >"$STUB/edge/node_modules/wrangler/package.json"
    run_tty -- disable staging echo
    exits 1
    prints "Wrangler 9.9.8 is installed, not the pinned 9.9.9: run pnpm install in edge/"
    given "none"
    rm -r "$STUB/edge/node_modules"
    run_tty -- disable staging echo
    exits 1
    prints "Wrangler isn't installed: run pnpm install in edge/"
    prints "login and account can't be checked before that"
    nothing_ran
}

scenarios=(
    security_given_ci_or_no_terminal_then_it_refuses_before_node_or_wrangler_starts
    security_given_cadence_a_look_alike_or_a_name_with_shell_or_json_characters_then_it_is_refused_before_anything_starts
    security_given_the_account_isnt_clearly_the_one_then_it_stops_before_anything_is_uploaded
    security_given_an_account_set_by_hand_then_only_that_one_is_asked_and_a_wrong_one_uploads_nothing
    security_given_a_disable_then_the_config_names_one_binding_under_a_random_name_and_wrangler_reads_nothing_else
    security_given_no_answer_a_lost_one_or_one_it_cant_use_then_it_never_says_done_and_says_the_state_is_not_known
    security_given_the_state_read_back_isnt_the_one_asked_for_then_it_never_says_done
    security_given_it_cant_connect_then_no_call_is_made_and_it_says_so
    given_wrong_arguments_then_it_shows_the_usage_and_nothing_starts
    given_cadence_refuses_then_it_gives_the_reason_and_says_nothing_was_changed
    given_a_disable_then_it_prints_the_state_read_back_both_times_and_that_a_running_write_may_finish
    given_an_enable_then_it_says_calls_come_back_after_the_next_accepted_probe
    given_a_status_then_it_prints_each_motif_with_its_state_time_and_reason
    given_a_connection_that_wont_close_then_the_answer_still_counts
    given_wrangler_isnt_installed_or_isnt_the_pinned_one_then_it_says_what_to_run_first
)
(($# > 0)) && scenarios=("$@")

for s in "${scenarios[@]}"; do
    echo "scenario: $s"
    set +e
    (set -e; "$s")
    rc=$?
    set -e
    if ((rc == 0)); then
        echo "  ok"
        passed=$((passed + 1))
    else
        echo "  FAILED"
        failed=$((failed + 1))
        failures+=("$s")
    fi
done

echo
echo "motif-switch: $passed passed, $failed failed"
((failed == 0)) || { printf '  %s\n' "${failures[@]}"; exit 1; }
