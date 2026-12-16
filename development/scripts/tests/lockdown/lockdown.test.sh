#!/usr/bin/env bash
# FER-0009 PR 6 (D-37, D-360; acceptance 5): lockdown.sh, the terminal path.
# It never runs on CI or without a terminal, checks the Owner's SubjectId
# before building any SQL, and sends one literal SQL text through wrangler.
# A stub wrangler records each call; the text it got is then run against
# Fermata's real migrations in SQLite, so the triggers and CHECKs judge it.
# Nothing here reaches Cloudflare or GitHub.
# Usage: lockdown.test.sh [scenario-name ...]
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/../../../.." && pwd)"
LOCKDOWN="$ROOT/development/scripts/lockdown/lockdown.sh"
MIGRATIONS="$ROOT/edge/workers/fermata/migrations"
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

# A made-up SubjectId, 43 base64url characters, nobody's.
SUBJECT="$(printf 'S%.0s' {1..21})_$(printf 'u%.0s' {1..21})"

# new_stub: a stub wrangler and gh in $STUB; each wrangler call writes its
# arguments (one per line), its directory and that directory's listing to
# $STUB/call.N, and the text after --command to $STUB/sql.N.
new_stub() {
    STUB="$(mktemp -d "$SCRATCH/stub.XXXXXX")"
    cat >"$STUB/wrangler" <<'STUB'
#!/usr/bin/env bash
n=$(($(find "$STUB_DIR" -name 'call.*' | wc -l) + 1))
{ printf '%s\n' "$@"; echo "pwd=$PWD"; echo "files=$(ls -A)"; } >"$STUB_DIR/call.$n"
while (($#)); do
    if [[ "$1" == --command ]]; then printf '%s' "$2" >"$STUB_DIR/sql.$n"; fi
    shift
done
[[ -z "${STUB_FAIL:-}" ]] || { echo "lockdown turns on and off in turn" >&2; exit 1; }
echo "stub wrangler ran $n"
STUB
    cat >"$STUB/gh" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$*" >>"$STUB_DIR/gh.log"
printf '%s\n' "$STUB_GH_SUBJECT"
STUB
    chmod +x "$STUB/wrangler" "$STUB/gh"
}

# run_tty: lockdown.sh in a pseudo-terminal, as the Owner would run it.
run_tty() {
    OUT="$(env -u CI -u GITHUB_ACTIONS STUB_DIR="$STUB" LOCKDOWN_WRANGLER="$STUB/wrangler" LOCKDOWN_GH="$STUB/gh" STUB_GH_SUBJECT="$SUBJECT" "$@" \
        python3 -I -c 'import pty, sys; sys.exit(pty.spawn(sys.argv[1:]) >> 8)' "$LOCKDOWN" "${ARGS[@]}" 2>&1 </dev/null)" && RC=0 || RC=$?
}

calls() { find "$STUB" -name 'call.*' | wc -l | tr -d ' '; }

# db_with: a fresh SQLite file with every migration, a live Pending owner
# hold, an unused OAuth link, an unused Grants link and a used OAuth link.
db_with() {
    DB="$(mktemp "$SCRATCH/db.XXXXXX")"
    python3 -I - "$DB" "$MIGRATIONS" "$SUBJECT" <<'PY'
import glob, os, sqlite3, sys, time
db, migrations, subject = sys.argv[1:]
c = sqlite3.connect(db)
for m in sorted(glob.glob(os.path.join(migrations, "*.sql"))):
    c.executescript(open(m).read())
now = int(time.time())
h = lambda ch: ch * 64
c.execute("INSERT INTO pending_owner_grants (cookie_hash, owner_subject, auth_query, client_id, client_name, redirect_host, scopes, created_at) VALUES (?, ?, 'response_type=code', 'client-fixture-1', 'Fixture Client', 'client.example.test', 'owner:read', ?)", (h("1"), subject, now - 30))
for token, used in ((h("a"), None), (h("b"), None), (h("c"), now - 5)):
    c.execute("INSERT INTO sign_in_links (token_hash, email, created_at, used_at) VALUES (?, 'someone@example.test', ?, ?)", (token, now - 10, used))
c.execute("INSERT INTO sign_in_link_requests (token_hash, auth_query, browser_hash) VALUES (?, 'client_id=x', ?)", (h("a"), h("d")))
c.execute("INSERT INTO grants_link_requests (token_hash, browser_hash) VALUES (?, ?)", (h("b"), h("e")))
c.execute("INSERT INTO sign_in_link_requests (token_hash, auth_query, browser_hash) VALUES (?, 'client_id=x', ?)", (h("c"), h("f")))
c.commit()
PY
}

# apply: run the SQL text the stub got in call N against $DB, as one script;
# prints SQLite's refusal and fails when it refuses.
apply() {
    python3 -I - "$DB" "$STUB/sql.$1" <<'PY'
import sqlite3, sys
c = sqlite3.connect(sys.argv[1])
try:
    c.executescript(open(sys.argv[2]).read())
except sqlite3.DatabaseError as e:
    print(e)
    sys.exit(1)
PY
}

query() { python3 -I -c 'import sqlite3, sys; print("\n".join("|".join("" if v is None else str(v) for v in r) for r in sqlite3.connect(sys.argv[1]).execute(sys.argv[2])))' "$DB" "$1"; }

security_given_ci_or_github_actions_then_lockdown_refuses() {
    local v
    new_stub
    for v in CI GITHUB_ACTIONS; do
        given "$v=true"
        when "lockdown.sh on staging runs"
        OUT="$(env "$v=true" STUB_DIR="$STUB" LOCKDOWN_WRANGLER="$STUB/wrangler" POLYPHONY_OWNER_SUBJECT_ID="$SUBJECT" "$LOCKDOWN" on staging 2>&1)" && fail "it ran"
        then_ "it refuses and calls no wrangler"
        grep -q "CI" <<<"$OUT" || { show "$OUT"; fail "wrong refusal"; }
        [[ "$(calls)" == 0 ]] || fail "wrangler was called"
    done
}

security_given_no_terminal_then_lockdown_refuses() {
    new_stub
    given "stdin and stdout are not a terminal"
    when "lockdown.sh on staging runs"
    OUT="$(env -u CI -u GITHUB_ACTIONS STUB_DIR="$STUB" LOCKDOWN_WRANGLER="$STUB/wrangler" POLYPHONY_OWNER_SUBJECT_ID="$SUBJECT" "$LOCKDOWN" on staging 2>&1 </dev/null | cat)" || true
    then_ "it refuses and calls no wrangler"
    grep -q "terminal" <<<"$OUT" || { show "$OUT"; fail "wrong refusal"; }
    [[ "$(calls)" == 0 ]] || fail "wrangler was called"
}

given_a_wrong_state_or_environment_then_it_shows_the_usage_and_calls_nothing() {
    local a
    new_stub
    for a in "maybe staging" "on dev" "on" "on staging extra" "ON staging"; do
        given "arguments: $a"
        read -r -a ARGS <<<"$a"
        when "lockdown.sh runs in a terminal"
        run_tty POLYPHONY_OWNER_SUBJECT_ID="$SUBJECT"
        then_ "it exits 2 with the usage and calls no wrangler"
        ((RC == 2)) || { show "$OUT"; fail "exit $RC"; }
        grep -q "usage: lockdown.sh on|off staging|production" <<<"$OUT" || { show "$OUT"; fail "no usage"; }
        [[ "$(calls)" == 0 ]] || fail "wrangler was called"
    done
}

security_given_a_subject_id_of_any_other_shape_then_no_sql_is_built() {
    local bad
    new_stub
    for bad in "x'); DELETE FROM lockdown_events; --" "$SUBJECT " " $SUBJECT" "${SUBJECT:0:42}" "${SUBJECT}A" "$(printf 'a%.0s' {1..64})" "${SUBJECT:0:20} ${SUBJECT:21}" "${SUBJECT:0:20}'${SUBJECT:21}"; do
        given "POLYPHONY_OWNER_SUBJECT_ID='$bad'"
        ARGS=(on staging)
        when "lockdown.sh on staging runs"
        run_tty POLYPHONY_OWNER_SUBJECT_ID="$bad"
        then_ "it refuses before building any SQL and calls no wrangler"
        ((RC == 1)) || { show "$OUT"; fail "exit $RC"; }
        grep -q "43 base64url" <<<"$OUT" || { show "$OUT"; fail "wrong refusal"; }
        [[ "$(calls)" == 0 ]] || fail "wrangler was called"
    done
}

given_lockdown_is_off_when_the_owner_presses_from_the_terminal_then_one_sql_text_writes_the_row_the_audit_entry_and_the_ends() {
    new_stub
    db_with
    given "Lockdown off, a live hold, an unused OAuth link, an unused Grants link and a used OAuth link"
    ARGS=(on staging)
    when "lockdown.sh on staging runs in a terminal"
    run_tty POLYPHONY_OWNER_SUBJECT_ID="$SUBJECT"
    ((RC == 0)) || { show "$OUT"; fail "exit $RC"; }
    then_ "it writes with one remote d1 execute on staging's database, from an empty directory, then reads the state"
    [[ "$(calls)" == 2 ]] || { show "$OUT"; fail "expected 2 wrangler calls, got $(calls)"; }
    [[ "$(sed -n 1,4p "$STUB/call.1" | tr '\n' ' ')" == "d1 execute polyphony-fermata-staging --remote " ]] || { show "$(cat "$STUB/call.1")"; fail "write call"; }
    grep -qx "files=" "$STUB/call.1" || { show "$(cat "$STUB/call.1")"; fail "wrangler ran in a directory with files"; }
    grep -q "^pwd=$ROOT" "$STUB/call.1" && fail "wrangler ran inside the repo"
    grep -q "SELECT" "$STUB/sql.2" || fail "no read after"
    grep -q "stub wrangler ran 2" <<<"$OUT" || { show "$OUT"; fail "the state after isn't printed"; }
    then_ "the text, run on the real migrations, writes the cli row and lockdown_on, ends the hold and the OAuth link, and leaves the Grants link and the used link"
    apply 1 || fail "SQLite refused the text"
    [[ "$(query "SELECT state, via FROM lockdown_events")" == "on|cli" ]] || fail "row: $(query "SELECT state, via FROM lockdown_events")"
    [[ "$(query "SELECT event, subject_id, grant_id FROM audit_log")" == "lockdown_on|$SUBJECT|" ]] || fail "audit: $(query "SELECT event, subject_id, grant_id FROM audit_log")"
    [[ "$(query "SELECT end_reason, ended_at >= created_at FROM pending_owner_grants")" == "expired|1" ]] || fail "hold: $(query "SELECT * FROM pending_owner_grants")"
    [[ "$(query "SELECT substr(token_hash, 1, 1), used_at IS NOT NULL FROM sign_in_links ORDER BY token_hash")" == "$(printf 'a|1\nb|0\nc|1')" ]] || fail "links: $(query "SELECT token_hash, used_at FROM sign_in_links")"
    then_ "the read is plain SQL that runs too"
    apply 2 >/dev/null || fail "SQLite refused the read"
}

given_lockdown_is_on_when_the_owner_clears_from_the_terminal_then_the_row_and_lockdown_off_are_written_and_nothing_else() {
    new_stub
    db_with
    python3 -I -c 'import sqlite3, sys; c = sqlite3.connect(sys.argv[1]); c.execute("INSERT INTO lockdown_events (state, via) VALUES (?, ?)", ("on", "web")); c.commit()' "$DB"
    given "Lockdown on, a live hold and an unused OAuth link"
    ARGS=(off production)
    when "lockdown.sh off production runs in a terminal"
    run_tty POLYPHONY_OWNER_SUBJECT_ID="$SUBJECT"
    ((RC == 0)) || { show "$OUT"; fail "exit $RC"; }
    then_ "it targets production's database, and the text writes off via cli and lockdown_off only"
    [[ "$(sed -n 3p "$STUB/call.1")" == polyphony-fermata-production ]] || fail "database: $(sed -n 3p "$STUB/call.1")"
    apply 1 || fail "SQLite refused the text"
    [[ "$(query "SELECT state, via FROM lockdown_events ORDER BY id")" == "$(printf 'on|web\noff|cli')" ]] || fail "rows"
    [[ "$(query "SELECT event FROM audit_log")" == lockdown_off ]] || fail "audit: $(query "SELECT event FROM audit_log")"
    [[ "$(query "SELECT count(*) FROM pending_owner_grants WHERE ended_at IS NULL")" == 1 ]] || fail "the clear ended a hold"
    [[ "$(query "SELECT count(*) FROM sign_in_links WHERE used_at IS NULL")" == 2 ]] || fail "the clear used up a link"
}

security_given_lockdown_is_already_on_then_the_triggers_refuse_the_text_whole() {
    new_stub
    db_with
    python3 -I -c 'import sqlite3, sys; c = sqlite3.connect(sys.argv[1]); c.execute("INSERT INTO lockdown_events (state, via) VALUES (?, ?)", ("on", "web")); c.commit()' "$DB"
    given "Lockdown already on"
    ARGS=(on staging)
    when "lockdown.sh on staging runs"
    run_tty POLYPHONY_OWNER_SUBJECT_ID="$SUBJECT"
    then_ "the text's first statement is refused by the alternation trigger, so nothing after it runs"
    apply 1 >/dev/null && fail "SQLite took a second on"
    [[ "$(query "SELECT count(*) FROM audit_log")" == 0 ]] || fail "an Audit entry was written"
    [[ "$(query "SELECT count(*) FROM pending_owner_grants WHERE ended_at IS NULL")" == 1 ]] || fail "a hold was ended"
}

given_wrangler_refuses_then_lockdown_says_nothing_changed_and_exits_1() {
    new_stub
    ARGS=(on staging)
    given "a wrangler that refuses"
    when "lockdown.sh on staging runs"
    run_tty POLYPHONY_OWNER_SUBJECT_ID="$SUBJECT" STUB_FAIL=1
    then_ "it exits 1, passes wrangler's reason through and says Lockdown is unchanged"
    ((RC == 1)) || { show "$OUT"; fail "exit $RC"; }
    grep -q "turns on and off in turn" <<<"$OUT" || { show "$OUT"; fail "reason lost"; }
    grep -q "unchanged" <<<"$OUT" || { show "$OUT"; fail "no unchanged line"; }
}

given_no_subject_id_in_the_environment_then_it_reads_the_environment_s_variable_with_gh() {
    new_stub
    ARGS=(on production)
    given "POLYPHONY_OWNER_SUBJECT_ID unset"
    when "lockdown.sh on production runs"
    run_tty
    ((RC == 0)) || { show "$OUT"; fail "exit $RC"; }
    then_ "it reads the production environment's variable with gh and uses it"
    grep -q "variable get POLYPHONY_OWNER_SUBJECT_ID --env production" "$STUB/gh.log" || { show "$(cat "$STUB/gh.log")"; fail "gh call"; }
    grep -q "$SUBJECT" "$STUB/sql.1" || fail "the SubjectId isn't in the text"
}

scenarios=(
    security_given_ci_or_github_actions_then_lockdown_refuses
    security_given_no_terminal_then_lockdown_refuses
    given_a_wrong_state_or_environment_then_it_shows_the_usage_and_calls_nothing
    security_given_a_subject_id_of_any_other_shape_then_no_sql_is_built
    given_lockdown_is_off_when_the_owner_presses_from_the_terminal_then_one_sql_text_writes_the_row_the_audit_entry_and_the_ends
    given_lockdown_is_on_when_the_owner_clears_from_the_terminal_then_the_row_and_lockdown_off_are_written_and_nothing_else
    security_given_lockdown_is_already_on_then_the_triggers_refuse_the_text_whole
    given_wrangler_refuses_then_lockdown_says_nothing_changed_and_exits_1
    given_no_subject_id_in_the_environment_then_it_reads_the_environment_s_variable_with_gh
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
echo "lockdown: $passed passed, $failed failed"
((failed == 0)) || { printf '  %s\n' "${failures[@]}"; exit 1; }
