#!/usr/bin/env bash
# Behaviour tests for the route-precedence check (check.sh), with a stub
# curl on PATH so no network is used.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
check="$here/../check.sh"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
export PATH="$here/stub:$PATH" STUB_RULES="$work/rules"
passed=0 failed=0

scenario() { printf '\n%s\n' "$1"; }
ok() { printf '  ok: %s\n' "$1"; passed=$((passed + 1)); }
not_ok() { printf '  NOT OK: %s\n' "$1"; failed=$((failed + 1)); }
then_() { # $1 outcome, rest: command that must succeed
  local outcome=$1; shift
  if "$@"; then ok "$outcome"; else not_ok "$outcome"; fi
}
has() { grep -qE "$1" <<<"$out"; }
lacks() { ! grep -qE "$1" <<<"$out"; }
exits() { [[ $status -eq $1 ]]; }

# Writes stub rules that answer every case exactly as check.sh expects for
# a route set, so a host "behaving as documented" can be simulated.
rules_matching_expectations() { # $1 routeset
  "$check" --dry-run "$1" | awk 'NR>1 {
      owner=$4; if (owner=="?") owner="rest"
      url=$3; sub(/^https?:\/\/HOST/, "", url)
      gsub(/[][?*]/, "\\\\&", url)   # escape glob characters in the path
      printf "%s *://spike.test%s\t%s\n", $2, url, owner
    }'
}

run_check() { # args...; sets out and status
  set +e; out=$("$check" "$@" 2>&1); status=$?; set -e
}

for routeset in prefix exact; do
  scenario "Given a host that routes every case as documented for the $routeset route set, when the check runs"
  rules_matching_expectations "$routeset" >"$STUB_RULES"
  run_check spike.test "$routeset" B
  then_ "then it exits 0" exits 0
  then_ "then no case fails" lacks 'FAIL|UNREACHABLE'
  then_ "then asserted cases report PASS" has '^assert .* PASS$'
  then_ "then observe-only cases report OBSERVED" has '^observe .* OBSERVED$'
done

scenario "Given /mcp?x=1 is answered by the rest of the host, when the check runs with the prefix route set"
{ printf 'GET https://spike.test/mcp\\?x=1\trest\n'; rules_matching_expectations prefix; } >"$STUB_RULES"
run_check spike.test prefix B
then_ "then it exits 1" exits 1
then_ "then that case reports FAIL" has 'mcp\?x=1 +cadence +rest +FAIL$'

scenario "Given layout C, where the rest of the host is an origin that answers / with a redirect and no spike header, when the check runs"
{ printf 'GET https://spike.test/\tstatus:301\n'; rules_matching_expectations prefix; } >"$STUB_RULES"
run_check spike.test prefix C
then_ "then it counts as the rest of the host" has 'https://spike.test/ +rest +rest\(301\) +PASS$'

scenario "Given layout C, but a rest Worker left over from layout B still answers, when the check runs"
rules_matching_expectations prefix >"$STUB_RULES"
run_check spike.test prefix C
then_ "then it exits 1" exits 1
then_ "then a rest-expected case reports FAIL" has 'https://spike.test/ +rest +rest +FAIL$'

scenario "Given layout B and the rest Worker is missing, so the placeholder origin answers with 522, when the check runs"
{ "$check" --dry-run prefix | awk 'NR>1 && $4=="rest" {u=$3; sub(/^https?:\/\/HOST/, "", u); gsub(/[][?*]/, "\\\\&", u); printf "%s *://spike.test%s\tstatus:522\n", $2, u}'; rules_matching_expectations prefix; } >"$STUB_RULES"
run_check spike.test prefix B
then_ "then it exits 1" exits 1
then_ "then a rest-expected case reports FAIL" has 'https://spike.test/MCP +rest +rest\(522\) +FAIL$'
then_ "then the root protected-resource URL reports FAIL" has 'oauth-protected-resource +rest +rest\(522\) +FAIL$'

scenario "Given layout A and a Polyphony stand-in throws (Cloudflare 1101 as a 500 with no spike header), when the check runs"
{ printf 'GET https://spike.test/mcpx\tstatus:500\n'; rules_matching_expectations exact; } >"$STUB_RULES"
run_check spike.test exact A
then_ "then it exits 1" exits 1
then_ "then that case reports FAIL rather than counting as the rest of the host" has 'https://spike.test/mcpx +rest +rest\(500\) +FAIL$'

scenario "Given an unknown layout, when the check runs"
run_check spike.test prefix D
then_ "then it refuses with usage" exits 2

scenario "Given the host does not resolve, when the check runs"
printf '*\tunreachable\n' >"$STUB_RULES"
run_check spike.test exact A
then_ "then it exits 1" exits 1
then_ "then asserted cases report UNREACHABLE" has '^assert .* UNREACHABLE +UNREACHABLE$'
then_ "then observe-only cases are recorded, not failed" has '^observe .* UNREACHABLE +OBSERVED$'

scenario "Given only the rest of the host answers after teardown, when the check runs with --expect-none"
printf '*\trest\n' >"$STUB_RULES"
run_check --expect-none spike.test
then_ "then it exits 0" exits 0

scenario "Given a Polyphony Worker still answers one observe-only case after teardown, when the check runs with --expect-none"
printf 'HEAD https://spike.test/mcp\tcadence\n*\trest\n' >"$STUB_RULES"
run_check --expect-none spike.test
then_ "then it exits 1" exits 1
then_ "then that case reports FAIL" has 'HEAD .*/mcp +rest +cadence +FAIL$'

scenario "Given the host stopped resolving, when the check runs with --expect-none"
printf '*\tunreachable\n' >"$STUB_RULES"
run_check --expect-none spike.test
then_ "then it fails rather than passing on silence" exits 1

scenario "Given no host, when the check runs with --dry-run"
run_check --dry-run prefix
then_ "then it exits 0" exits 0
then_ "then it prints the asserted cases" has '^assert +GET +https://HOST/mcp +cadence'

printf '\n%d passed, %d failed\n' "$passed" "$failed"
[[ $failed -eq 0 ]]
