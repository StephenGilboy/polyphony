#!/usr/bin/env bash
# Behaviour tests for the deploy guard (the spike never takes over a host
# that something else already serves) and for teardown's final check. The Cloudflare API is a stub
# (tests/stub/fetch.mjs); no network, no real credentials.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
spike=$(cd "$here/.." && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
host=route-spike.example.test zone=example.test
export STUB_API=$work/api.json STUB_LOG=$work/log
export CLOUDFLARE_API_TOKEN=stub-token CLOUDFLARE_ACCOUNT_ID=stub-account
passed=0 failed=0
then_() { local outcome=$1; shift; if "$@"; then printf '  ok: %s\n' "$outcome"; passed=$((passed + 1)); else printf '  NOT OK: %s\n' "$outcome"; failed=$((failed + 1)); fi; }
has() { grep -qE "$1" <<<"$out"; }
no_writes() { ! grep -qvE '^GET ' "$STUB_LOG"; }

api() { # $1 dns records JSON, $2 custom domains JSON, $3 routes JSON
  printf '{"/zones?name=":[{"id":"z1"}],"/zones/z1/dns_records":%s,"/accounts/stub-account/workers/domains":%s,"/zones/z1/workers/routes":%s}\n' "$1" "$2" "$3" >"$STUB_API"
  : >"$STUB_LOG"
}
deploy() { # layout; sets out and status
  set +e
  out=$(NODE_OPTIONS="--import $here/stub/fetch.mjs" "$spike/deploy.sh" "$host" "$1" prefix --yes 2>&1); status=$?
  set -e
}
guard() {
  set +e
  out=$(NODE_OPTIONS="--import $here/stub/fetch.mjs" node "$spike/lib/cf.mjs" guard "$host" "$zone" 2>&1); status=$?
  set -e
}

for layout in A B C; do
  printf '\nGiven %s already has a DNS record the spike did not create, when deploy.sh runs layout %s\n' "$host" "$layout"
  api "[{\"type\":\"A\",\"name\":\"$host\",\"content\":\"192.0.2.1\",\"proxied\":true}]" '[]' '[]'
  deploy "$layout"
  then_ "then it refuses" test "$status" -ne 0
  then_ "then it names the record" has "DNS A $host"
  then_ "then it changed nothing" no_writes
done

printf '\nGiven another Worker is the Custom Domain on %s, when deploy.sh runs layout A\n' "$host"
api '[]' "[{\"hostname\":\"$host\",\"service\":\"real-site\"}]" '[]'
deploy A
then_ "then it refuses" test "$status" -ne 0
then_ "then it names the Custom Domain" has "Custom Domain $host -> real-site"
then_ "then it changed nothing" no_writes

printf '\nGiven a zone-wide route sends every host to another Worker, when deploy.sh runs layout B\n'
api '[]' '[]' '[{"pattern":"*example.test/*","script":"real-site"}]'
deploy B
then_ "then it refuses" test "$status" -ne 0
then_ "then it names the route" has 'Workers route \*example.test/\* -> real-site'
then_ "then it changed nothing" no_writes

printf '\nGiven a route with no Worker covers %s, when the guard runs\n' "$host"
api '[]' '[]' "[{\"pattern\":\"$host/static/*\"}]"
guard
then_ "then it refuses" test "$status" -ne 0

printf '\nGiven a route on another host in the zone, when the guard runs\n'
api '[]' '[]' '[{"pattern":"www.example.test/*","script":"real-site"}]'
guard
then_ "then it allows the deploy" test "$status" -eq 0

printf '\nGiven only what the spike itself created is on %s, when the guard runs\n' "$host"
api "[{\"type\":\"AAAA\",\"name\":\"$host\",\"content\":\"100::\",\"proxied\":true,\"comment\":\"INFRA-0001 route-precedence spike\"}]" "[{\"hostname\":\"$host\",\"service\":\"route-spike-rest\"}]" "[{\"pattern\":\"$host/mcp*\",\"script\":\"route-spike-cadence\"}]"
guard
then_ "then it allows the deploy" test "$status" -eq 0
then_ "then it only read" no_writes

printf '\nGiven the DNS record that a spike Custom Domain created on %s (no spike comment), when the guard runs\n' "$host"
api "[{\"type\":\"AAAA\",\"name\":\"$host\",\"content\":\"100::\",\"proxied\":true}]" "[{\"hostname\":\"$host\",\"service\":\"route-spike-rest\"}]" '[]'
guard
then_ "then it allows the next deploy (A exact after A prefix)" test "$status" -eq 0

printf '\nGiven an unmarked DNS record on %s and a Custom Domain on another host, when the guard runs\n' "$host"
api "[{\"type\":\"A\",\"name\":\"$host\",\"content\":\"192.0.2.1\",\"proxied\":true}]" '[{"hostname":"other.example.test","service":"route-spike-rest"}]' '[]'
guard
then_ "then it refuses" test "$status" -ne 0

printf '\nGiven a wildcard DNS record serves %s today, when the guard runs\n' "$host"
printf '{"/zones?name=":[{"id":"z1"}],"/zones/z1/dns_records?name=*.":[{"type":"A","name":"*.example.test","content":"192.0.2.1","proxied":true}],"/zones/z1/dns_records":[],"/accounts/stub-account/workers/domains":[],"/zones/z1/workers/routes":[]}\n' >"$STUB_API"; : >"$STUB_LOG"
guard
then_ "then it refuses" test "$status" -ne 0
then_ "then it names the wildcard record" has 'DNS A \*\.example\.test'

printf '\nGiven the guard sees the apex, when deploy.sh targets it with layout A\n'
host=example.test
api "[{\"type\":\"AAAA\",\"name\":\"example.test\",\"content\":\"2001:db8::1\",\"proxied\":true}]" '[]' '[]'
deploy A
then_ "then it refuses before any write" no_writes
then_ "then it exits non-zero" test "$status" -ne 0

teardown_all() {
  set +e
  out=$(NODE_OPTIONS="--import $here/stub/fetch.mjs" node "$spike/lib/cf.mjs" teardown "$host" "$zone" all 2>&1); status=$?
  set -e
}
host=route-spike.example.test

printf '\nGiven every spike resource deletes cleanly, when a full teardown runs\n'
api '[]' '[]' '[]'
teardown_all
then_ "then it verifies nothing is left" has 'verified: no spike Worker'
then_ "then it exits 0" test "$status" -eq 0

printf '\nGiven a spike Worker survives its deletion, when a full teardown runs\n'
printf '{"/zones?name=":[{"id":"z1"}],"/zones/z1/dns_records":[],"/accounts/stub-account/workers/domains":[],"/zones/z1/workers/routes":[],"/accounts/stub-account/workers/scripts/route-spike-rest":{}}\n' >"$STUB_API"; : >"$STUB_LOG"
teardown_all
then_ "then it reports the teardown incomplete" has 'teardown incomplete.*'
then_ "then it names the Worker" has 'Worker route-spike-rest'
then_ "then it exits non-zero" test "$status" -ne 0

printf '\n%d passed, %d failed\n' "$passed" "$failed"
[[ $failed -eq 0 ]]
