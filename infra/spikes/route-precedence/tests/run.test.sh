#!/usr/bin/env bash
# Behaviour tests for the automated run (run.sh, INFRA-0001 CI run). The
# Cloudflare API, the edge and wrangler are fakes sharing one state file
# (tests/stub/cloudflare.mjs, tests/stub-edge/{curl,wrangler}); no network,
# no real credentials, no waiting (SPIKE_TIME_SCALE=0).
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
spike=$(cd "$here/.." && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
host=route-spike.example.test zone=example.test
export PATH="$here/stub-edge:$PATH"
export CLOUDFLARE_API_TOKEN=stub-token CLOUDFLARE_ACCOUNT_ID=stub-account
export SPIKE_WRANGLER="$here/stub-edge/wrangler" SPIKE_TIME_SCALE=0
export GITHUB_RUN_ID=77 GITHUB_RUN_ATTEMPT=1
unset CI GITHUB_ACTIONS SPIKE_CHECK STUB_EDGE_SWAP STUB_EDGE_DOWN STUB_EDGE_UNREACHABLE STUB_EDGE_ORIGIN_DOWN STUB_WRANGLER_FAIL STUB_WRANGLER_NO_NONCE STUB_DNS_LAG
passed=0 failed=0
then_() { local outcome=$1; shift; if "$@"; then printf '  ok: %s\n' "$outcome"; passed=$((passed + 1)); else printf '  NOT OK: %s\n' "$outcome"; failed=$((failed + 1)); fi; }
has() { grep -qE -- "$1" <<<"$out"; }
lacks() { ! grep -qE -- "$1" <<<"$out"; }
report_has() { grep -qE -- "$1" <<<"$report"; }

world() { # $1 optional JSON fragment merged into an empty world
  export STUB_STATE=$work/state-$RANDOM$RANDOM
  mkdir -p "$STUB_STATE"
  node -e '
    const base = { zone: process.argv[1], records: [], workers: {}, lag: {}, foreign: { domains: [], routes: [] } };
    const extra = process.argv[2] ? JSON.parse(process.argv[2]) : {};
    require("fs").writeFileSync(process.argv[3], JSON.stringify({ ...base, ...extra }));
  ' "$zone" "${1:-}" "$STUB_STATE/cf.json"
  : >"$STUB_STATE/api.log"
  : >"$STUB_STATE/wrangler.log"
  export SPIKE_REPORT_DIR=$STUB_STATE/report GITHUB_STEP_SUMMARY=$STUB_STATE/summary.md
  : >"$GITHUB_STEP_SUMMARY"
}
run() { # args...; sets out, status, report
  set +e
  out=$(NODE_OPTIONS="--import $here/stub/cloudflare.mjs" "$spike/run.sh" "$@" 2>&1); status=$?
  set -e
  report=$(sed -n '/^----- BEGIN ROUTE-SPIKE REPORT -----$/,/^----- END ROUTE-SPIKE REPORT -----$/p' <<<"$out")
}
nothing_left() { # no spike Worker, Custom Domain, route or DNS record in the fake world
  node -e '
    const s = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
    const left = Object.keys(s.workers).filter((w) => w.startsWith("route-spike-")).length
      + s.records.filter((r) => r.comment === "INFRA-0001 route-precedence spike").length;
    process.exit(left ? 1 : 0);
  ' "$STUB_STATE/cf.json"
}
no_writes() { ! grep -qvE '^GET ' "$STUB_STATE/api.log"; }
no_deploys() { [[ ! -s $STUB_STATE/wrangler.log ]]; }

printf '\nGiven an empty spike host, when run.sh runs without --yes\n'
world
run "$host"
then_ "then it prints the plan" has 'Plan: route-precedence run on route-spike.example.test'
then_ "then it changes nothing and deploys nothing" no_writes
then_ "then it deploys nothing" no_deploys
then_ "then it exits 0" test "$status" -eq 0

printf '\nGiven an empty spike host whose routing behaves as documented, when the run executes\n'
world
run "$host" --yes
then_ "then it exits 0" test "$status" -eq 0
then_ "then the report sits between fixed markers" report_has '^----- END ROUTE-SPIKE REPORT -----$'
for section in "A, prefix" "A, exact" "B, prefix" "B, exact" "C, prefix"; do
  then_ "then the report has layout $section, all asserted cases passing" report_has "^### Layout ${section}: all asserted cases passed"
done
then_ "then every section waited for its own deploy nonce" grep -q 'deploy route-spike-cadence C-prefix-77-1' "$STUB_STATE/wrangler.log"
then_ "then the before and after inventories are identical" report_has 'Inventory before and after: identical'
then_ "then nothing the spike created is left" nothing_left
then_ "then the job summary carries the report" grep -q '### Layout A, prefix' "$GITHUB_STEP_SUMMARY"

printf '\nGiven an edge where a Polyphony path is answered by the rest of the host, when the run executes\n'
world
STUB_EDGE_SWAP=/mcp run "$host" --yes
then_ "then the wrong owner is recorded as a FAIL" report_has 'FAIL'
then_ "then the check is repeated once to tell lag from precedence" report_has 'second check, 60 s later'
then_ "then the run still exits 0, because a FAIL is a result" test "$status" -eq 0
then_ "then nothing is left" nothing_left

printf '\nGiven a deploy whose nonce never shows at the edge, when the run executes\n'
world
STUB_WRANGLER_NO_NONCE=1 run "$host" --yes
then_ "then the section is reported not ready" report_has 'not ready'
then_ "then the run fails" test "$status" -ne 0
then_ "then nothing is left" nothing_left

printf '\nGiven a host that is unreachable, when the run executes\n'
world
STUB_EDGE_DOWN=1 run "$host" --yes
then_ "then the run fails" test "$status" -ne 0
then_ "then nothing is left" nothing_left

printf '\nGiven one asserted path that is unreachable while every stand-in is live, when the run executes\n'
world
STUB_EDGE_UNREACHABLE=/about run "$host" --yes
then_ "then the unreachable case is in the report" report_has 'UNREACHABLE'
then_ "then the run fails, because layouts A and B were not really checked" test "$status" -ne 0
then_ "then nothing is left" nothing_left

printf '\nGiven the C origin times out instead of answering, when the run executes\n'
world
STUB_EDGE_ORIGIN_DOWN=1 run "$host" --yes
then_ "then layout C records the unreachable cases" report_has '^### Layout C, prefix: .*failed'
then_ "then the run still exits 0, because C is observe-only for reachability" test "$status" -eq 0
then_ "then the teardown after C does not depend on reaching the host" report_has 'Inventory before and after: identical'
then_ "then nothing is left" nothing_left

printf '\nGiven check.sh breaks without a summary line, when the run executes\n'
world
printf '#!/usr/bin/env bash\necho "KIND METHOD URL"\nexit 2\n' >"$STUB_STATE/check-broken"
chmod +x "$STUB_STATE/check-broken"
SPIKE_CHECK=$STUB_STATE/check-broken run "$host" --yes
then_ "then the section says check.sh broke" report_has 'check.sh broke'
then_ "then the run fails" test "$status" -ne 0
then_ "then nothing is left" nothing_left

printf '\nGiven check.sh dies part-way after printing a FAIL row but no summary line, when the run executes\n'
world
printf '#!/usr/bin/env bash\necho "KIND METHOD URL"\necho "assert GET https://x/mcp cadence rest FAIL"\nexit 1\n' >"$STUB_STATE/check-dies"
chmod +x "$STUB_STATE/check-dies"
SPIKE_CHECK=$STUB_STATE/check-dies run "$host" --yes
then_ "then the section says check.sh broke" report_has 'check.sh broke \(exit 1\)'
then_ "then the run fails" test "$status" -ne 0
then_ "then nothing is left" nothing_left

printf '\nGiven a deploy that breaks part-way, when the run executes\n'
world
STUB_WRANGLER_FAIL=fermata run "$host" --yes
then_ "then the run fails" test "$status" -ne 0
then_ "then the exit teardown still removes everything" nothing_left
then_ "then the report is still printed" report_has 'stopped'

printf '\nGiven leftovers from an aborted earlier run, when the run executes again\n'
world "{\"records\":[{\"id\":\"old\",\"type\":\"AAAA\",\"name\":\"$host\",\"content\":\"100::\",\"proxied\":true,\"comment\":\"INFRA-0001 route-precedence spike\"}],\"workers\":{\"route-spike-cadence\":{\"routes\":[{\"pattern\":\"$host/mcp*\"}]},\"route-spike-rest\":{\"routes\":[{\"pattern\":\"$host/*\"}]}}}"
run "$host" --yes
then_ "then it cleans up before taking the first inventory, and exits 0" test "$status" -eq 0
then_ "then the inventories still match" report_has 'Inventory before and after: identical'
then_ "then nothing is left" nothing_left

printf '\nGiven Cloudflare removes a Custom Domain'"'"'s DNS record a little after the domain, when the run moves from layout A to B\n'
world
STUB_DNS_LAG=3 run "$host" --yes
then_ "then it waits the record out instead of refusing" test "$status" -eq 0
then_ "then layout B ran" report_has '^### Layout B, prefix'

printf '\nGiven no time left in the budget, when the run executes\n'
world
run "$host" --yes --budget-min 0
then_ "then it starts no section" no_deploys
then_ "then it says the deadline stopped it" report_has 'deadline'
then_ "then it fails" test "$status" -ne 0

printf '\nGiven something else already serves the spike host, when the run executes\n'
world "{\"records\":[{\"id\":\"site\",\"type\":\"A\",\"name\":\"$host\",\"content\":\"192.0.2.1\",\"proxied\":true}]}"
run "$host" --yes
then_ "then it refuses" test "$status" -ne 0
then_ "then it changed nothing" no_writes
then_ "then it deployed nothing" no_deploys

printf '\nGiven a clean host, when the backstop teardown runs\n'
world
run --backstop "$host"
then_ "then it verifies nothing is left" has 'verified: no spike Worker'
then_ "then it exits 0" test "$status" -eq 0

printf '\nGiven a CI runner, when a test hook would swap the wrangler binary\n'
world
CI=true run "$host" --yes
then_ "then it refuses" has 'SPIKE_WRANGLER is a test hook'
then_ "then it exits 2" test "$status" -eq 2
then_ "then it made no API call" test ! -s "$STUB_STATE/api.log"

printf '\nGiven a CI runner, when a test hook would swap check.sh\n'
world
unset SPIKE_WRANGLER
CI=true SPIKE_CHECK=/bin/true SPIKE_TIME_SCALE='' run "$host" --yes
then_ "then it refuses" has 'SPIKE_CHECK is a test hook'
then_ "then it exits 2" test "$status" -eq 2
then_ "then it made no API call" test ! -s "$STUB_STATE/api.log"
export SPIKE_WRANGLER="$here/stub-edge/wrangler"

printf '\n%d passed, %d failed\n' "$passed" "$failed"
[[ $failed -eq 0 ]]
