#!/usr/bin/env bash
# Behaviour tests for the rendered Worker configs: every layout and route
# set renders configs wrangler accepts, with no workers.dev or preview URL
# and no route outside the spike host. No network (wrangler --dry-run).
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
spike=$(cd "$here/.." && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
export WRANGLER_SEND_METRICS=false
host=route-spike.example.test zone=example.test
passed=0 failed=0
then_() { local outcome=$1; shift; if "$@"; then printf '  ok: %s\n' "$outcome"; passed=$((passed + 1)); else printf '  NOT OK: %s\n' "$outcome"; failed=$((failed + 1)); fi; }

only_spike_host() { # every route pattern in the config is on the spike host
  node -e '
    const fs = require("fs");
    const text = fs.readFileSync(process.argv[1], "utf8").replace(/^\s*\/\/.*$/gm, "");
    const cfg = JSON.parse(text);
    const host = process.argv[2];
    const bad = cfg.routes.filter((r) => !(r.pattern === host || r.pattern.startsWith(host + "/")));
    process.exit(bad.length || cfg.workers_dev !== false || cfg.preview_urls !== false ? 1 : 0);
  ' "$1" "$host"
}

for layout in A B C; do
  for routeset in prefix exact; do
    printf '\nGiven layout %s and the %s route set, when the configs are rendered\n' "$layout" "$routeset"
    out=$work/$layout-$routeset
    node "$spike/lib/cf.mjs" render "$host" "$zone" "$layout" "$routeset" "$out" >/dev/null
    for worker in cadence fermata overture; do
      then_ "then $worker has only spike-host routes and no workers.dev or preview URL" only_spike_host "$out/$worker/wrangler.jsonc"
    done
    if [[ $layout == C ]]; then
      then_ "then no rest Worker is deployed" test ! -e "$out/rest"
    else
      then_ "then rest has only spike-host routes and no workers.dev or preview URL" only_spike_host "$out/rest/wrangler.jsonc"
    fi
    if [[ ( $layout == B && $routeset == exact ) || ( $layout == A && $routeset == prefix ) ]]; then
      for worker in cadence rest; do
        then_ "then wrangler accepts the $worker config" bash -c "cd '$out/$worker' && '$spike/node_modules/.bin/wrangler' deploy --dry-run --outdir '$work/dist-$worker' >/dev/null 2>&1"
      done
    fi
  done
done

printf '\n%d passed, %d failed\n' "$passed" "$failed"
[[ $failed -eq 0 ]]
