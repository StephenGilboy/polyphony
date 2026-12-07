#!/usr/bin/env bash
# Behaviour tests for the printed inventory (lib/project.mjs, INFRA-0001 CI
# run). CI logs of this repository are public (D-06), so the inventory prints
# an allowlisted projection: what the finding needs, and nothing private.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
spike=$(cd "$here/.." && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
passed=0 failed=0
then_() { local outcome=$1; shift; if "$@"; then printf '  ok: %s\n' "$outcome"; passed=$((passed + 1)); else printf '  NOT OK: %s\n' "$outcome"; failed=$((failed + 1)); fi; }
has() { grep -qF -- "$1" <<<"$out"; }
lacks() { ! grep -qiF -- "$1" <<<"$out"; }

cat >"$work/inv.json" <<'EOF'
{
  "zone": "example.test",
  "host": "route-spike.example.test",
  "wildcard": "*.example.test",
  "dns": {
    "example.test": [
      { "type": "A", "content": "198.51.100.7", "proxied": true, "comment": "home router, ask Pat" },
      { "type": "AAAA", "content": "2001:db8::7", "proxied": true },
      { "type": "TXT", "content": "v=spf1 include:mail.private-provider.test ~all", "proxied": false }
    ],
    "route-spike.example.test": [
      { "type": "AAAA", "content": "100::", "proxied": true, "comment": "INFRA-0001 route-precedence spike" }
    ],
    "*.example.test": [
      { "type": "CNAME", "content": "origin.secret-host.test", "proxied": false }
    ]
  },
  "routes": [
    { "pattern": "example.test/blog*", "script": "personal-blog-renderer" },
    { "pattern": "internal-admin.example.test/*", "script": "admin-panel" },
    { "pattern": "route-spike.example.test/mcp*", "script": "route-spike-cadence" }
  ],
  "domains": [
    { "hostname": "example.test", "service": "homepage-worker" },
    { "hostname": "vault.example.test", "service": "password-sync" }
  ],
  "rules": {
    "http_request_dynamic_redirect": { "status": 200, "rules": [
      { "action": "redirect", "enabled": true, "expression": "(http.host eq \"example.test\" and starts_with(http.request.uri.path, \"/old-blog\"))" },
      { "action": "redirect", "enabled": false, "expression": "(ip.src in {203.0.113.0/24 2001:db8:abcd::/48} and http.cookie contains \"session=letmein\")" },
      { "action": "redirect", "enabled": true, "expression": "(http.request.uri.path eq \"/mcp\")" }
    ] },
    "http_request_transform": { "status": 404 },
    "http_request_origin": { "status": 403 }
  },
  "pageRules": { "status": 200, "list": [
    { "status": "active", "targets": [{ "constraint": { "value": "*example.test/*" } }] },
    { "status": "active", "targets": [{ "constraint": { "value": "shop.example.test/checkout*" } }] }
  ] },
  "settings": {
    "always_use_https": { "status": 200, "value": "on" },
    "url_normalization": { "status": 200, "type": "cloudflare", "scope": "incoming" }
  }
}
EOF

printf '\nGiven an inventory holding private details, when it is projected for a public log\n'
out=$(node "$spike/lib/project.mjs" print "$work/inv.json")
then_ "then no IPv4 address appears" lacks '198.51.100.7'
then_ "then no IPv6 address appears" lacks '2001:db8'
then_ "then no CIDR appears" lacks '203.0.113.0'
then_ "then no DNS comment appears" lacks 'ask Pat'
then_ "then no TXT content appears" lacks 'spf1'
then_ "then no CNAME target appears" lacks 'secret-host'
then_ "then no private subdomain appears" lacks 'internal-admin'
then_ "then no Custom Domain on another host appears" lacks 'vault'
then_ "then no foreign Worker name appears" lacks 'personal-blog-renderer'
then_ "then no other foreign Worker name appears" lacks 'homepage-worker'
then_ "then no rule literal appears" lacks 'letmein'
then_ "then no rule path literal appears" lacks 'old-blog'
then_ "then no other host's Page Rule target appears" lacks 'shop.'
then_ "then the apex's record types and proxy status appear" has 'DNS example.test A proxied=true'
then_ "then the spike's own record appears with its content" has 'DNS route-spike.example.test AAAA proxied=true 100:: (spike)'
then_ "then a route covering the apex appears with the Worker hidden" has 'Workers route example.test/blog* -> <worker>'
then_ "then a spike route appears with its Worker" has 'Workers route route-spike.example.test/mcp* -> route-spike-cadence'
then_ "then the apex Custom Domain appears with the Worker hidden" has 'Custom Domain example.test -> <worker>'
then_ "then a rule scoped to the apex is labelled so" has 'http_request_dynamic_redirect: redirect enabled=true applies to apex'
then_ "then a rule for every host that touches a spike path is flagged" has 'http_request_dynamic_redirect: redirect enabled=true applies to all hosts, mentions a spike path'
then_ "then an unreadable phase says so" has 'http_request_origin: (could not read: HTTP 403)'
then_ "then a phase with no rules says so" has 'http_request_transform: (no rules)'
then_ "then a zone-wide Page Rule is flagged" has 'Page Rule active applies to all hosts'
then_ "then zone settings appear" has 'Always Use HTTPS: on'
then_ "then URL normalization appears" has 'URL normalization: type=cloudflare scope=incoming'

printf '\nGiven two inventories that differ only in unprinted fields, when they are compared\n'
node -e '
  const fs = require("fs");
  const a = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
  a.dns["example.test"][0].comment = "changed";
  fs.writeFileSync(process.argv[2], JSON.stringify(a));
' "$work/inv.json" "$work/inv2.json"
set +e; out=$(node "$spike/lib/project.mjs" diff "$work/inv.json" "$work/inv2.json"); status=$?; set -e
then_ "then the difference is reported without its content" has 'differs in unprinted fields: dns (1)'
then_ "then the changed value stays hidden" lacks 'changed'
then_ "then the comparison fails" test "$status" -ne 0

printf '\nGiven two identical inventories, when they are compared\n'
set +e; out=$(node "$spike/lib/project.mjs" diff "$work/inv.json" "$work/inv.json"); status=$?; set -e
then_ "then they are reported identical" has 'Inventory before and after: identical'
then_ "then the comparison passes" test "$status" -eq 0

printf '\nGiven a spike route added between the inventories, when they are compared\n'
node -e '
  const fs = require("fs");
  const a = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
  a.routes.push({ pattern: "route-spike.example.test/oauth*", script: "route-spike-fermata" });
  fs.writeFileSync(process.argv[2], JSON.stringify(a));
' "$work/inv.json" "$work/inv3.json"
set +e; out=$(node "$spike/lib/project.mjs" diff "$work/inv.json" "$work/inv3.json"); status=$?; set -e
then_ "then the printed difference names it" has '+ Workers route route-spike.example.test/oauth* -> route-spike-fermata'
then_ "then the comparison fails" test "$status" -ne 0

printf '\n%d passed, %d failed\n' "$passed" "$failed"
[[ $failed -eq 0 ]]
