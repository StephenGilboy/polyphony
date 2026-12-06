#!/usr/bin/env bash
# Behaviour tests for the CI credential's permission groups (lib/permissions.mjs,
# INFRA-0001 CI run): the token gets exactly what the run needs, by name,
# preferring Cloudflare's current Workers role, and never anything that
# would let wrangler print account or user details into a public log.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
spike=$(cd "$here/.." && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
passed=0 failed=0
then_() { local outcome=$1; shift; if "$@"; then printf '  ok: %s\n' "$outcome"; passed=$((passed + 1)); else printf '  NOT OK: %s\n' "$outcome"; failed=$((failed + 1)); fi; }
has() { grep -qF -- "$1" <<<"$out"; }
lacks() { ! grep -qF -- "$1" <<<"$out"; }

scopes_of() { # Z zone, A account, U user
  case $1 in
    Z) printf '["com.cloudflare.api.account.zone"]' ;;
    A) printf '["com.cloudflare.api.account"]' ;;
    U) printf '["com.cloudflare.api.user"]' ;;
  esac
}
groups() { # names... as "scope:name"
  local first=1
  printf '['
  for g in "$@"; do
    local scope=${g%%:*} name=${g#*:}
    [[ $first -eq 1 ]] || printf ','
    first=0
    printf '{"id":"id-%s","name":"%s","scopes":%s}' "${name// /-}" "$name" "$(scopes_of "$scope")"
  done
  printf ']'
}
select_() { # sets out, status
  set +e; out=$(node "$spike/lib/permissions.mjs" "$work/groups.json" 2>&1); status=$?; set -e
}
everything=(
  "Z:Zone Read" "Z:DNS Write" "Z:Workers Routes Write" "Z:Zone Settings Read" "Z:Page Rules Read"
  "Z:Transform Rules Read" "Z:Dynamic URL Redirects Read" "Z:Config Settings Read" "Z:Origin Read"
  "A:Workers Admin" "A:Workers Scripts Write" "A:Account Settings Read" "A:Memberships Read"
  "U:User Details Read" "U:Memberships Read" "U:API Tokens Write" "Z:Zone Write" "Z:DNS Read"
)

printf '\nGiven every group the run needs exists, including the current Workers Admin role\n'
groups "${everything[@]}" >"$work/groups.json"
select_
then_ "then selection succeeds" test "$status" -eq 0
then_ "then the zone policy has Zone Read" has 'zone: Zone Read (id-Zone-Read)'
then_ "then the zone policy has DNS Write" has 'zone: DNS Write'
then_ "then the zone policy has Workers Routes Write" has 'zone: Workers Routes Write'
then_ "then the account policy prefers Workers Admin" has 'account: Workers Admin'
then_ "then the legacy Workers Scripts Write is not also granted" lacks 'Workers Scripts Write'
then_ "then the optional rule reads are included" has 'zone: Origin Read'
then_ "then it never grants User Details Read" lacks 'User Details'
then_ "then it never grants Memberships Read" lacks 'Memberships'
then_ "then it never grants API token rights" lacks 'API Tokens'
then_ "then it never grants Zone Write" lacks 'Zone Write'
then_ "then it never grants Account Settings Read" lacks 'Account Settings'

printf '\nGiven only the legacy Workers permission exists\n'
groups "Z:Zone Read" "Z:DNS Write" "Z:Workers Routes Write" "A:Workers Scripts Write" >"$work/groups.json"
select_
then_ "then selection succeeds" test "$status" -eq 0
then_ "then it uses Workers Scripts Write and says so" has 'account: Workers Scripts Write'
then_ "then it warns about each missing optional read" has 'warning: optional group not found: Page Rules Read'

printf '\nGiven groups named the older "Edit" way\n'
groups "Z:Zone Read" "Z:DNS Edit" "Z:Workers Routes Edit" "A:Workers Scripts Edit" >"$work/groups.json"
select_
then_ "then selection succeeds" test "$status" -eq 0
then_ "then it uses the Edit names" has 'zone: DNS Edit'

printf '\nGiven a required group is missing\n'
groups "Z:Zone Read" "Z:Workers Routes Write" "A:Workers Admin" >"$work/groups.json"
select_
then_ "then selection fails" test "$status" -ne 0
then_ "then it names the missing group" has 'required group not found: DNS Write'

printf '\nGiven a group with the right name but the wrong scope\n'
groups "Z:Zone Read" "U:DNS Write" "Z:Workers Routes Write" "A:Workers Admin" >"$work/groups.json"
select_
then_ "then it is not used" test "$status" -ne 0

printf '\n%d passed, %d failed\n' "$passed" "$failed"
[[ $failed -eq 0 ]]
