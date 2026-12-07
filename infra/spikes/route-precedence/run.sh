#!/usr/bin/env bash
# The whole route-precedence experiment as one idempotent run (INFRA-0001).
# CI ran it once from the temporary route-spike workflow, after Stephen
# approved the route-spike environment (deleted after the 2026-12-07 run;
# see FINDING.md, Runbook); it also runs from a laptop. Without --yes it
# only prints what it would do.
#
# Usage: run.sh HOST [--zone ZONE] [--budget-min N] [--yes]
#        run.sh --backstop HOST [--zone ZONE]
#
# In order: remove anything an earlier run left and wait until HOST is
# empty; take the "before" inventory; guard; then for each section (layout
# A prefix and exact, B prefix and exact, C prefix) deploy with a nonce,
# wait until every stand-in answers with that nonce, run check.sh (again
# 60 s later if anything FAILed, to tell propagation from precedence) and
# record it; tear down and wait for an empty host between layouts; take the
# "after" inventory and compare. An exit trap always tears everything down.
# No section starts unless it and a teardown (20 minutes, generously) fit in
# the budget (default 50 minutes). The report is printed between fixed markers, written to
# $SPIKE_REPORT_DIR/report.md (default .report/) and appended to
# $GITHUB_STEP_SUMMARY when set. Inventories are printed only as an
# allowlisted projection (lib/project.mjs): CI logs are public (D-06).
#
# Exit 0: every section became ready and every asserted case got an answer,
# whoever answered it (a wrong owner is a recorded FAIL, a result).
# Non-zero: a section never became ready, an asserted case was UNREACHABLE
# in layout A or B, check.sh broke (no summary line), another step broke, the budget ran out, the teardown left
# something, or the before and after inventories differ.
#
# --backstop only tears down and verifies (was the workflow's always() step).
# Needs CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID, as for deploy.sh.
set -euo pipefail
source "$(dirname "$0")/lib/common.sh"

usage() { sed -n '2,32p' "$0" | sed 's/^# \{0,1\}//' >&2; exit 2; }
mode=run
if [[ ${1:-} == --backstop ]]; then mode=backstop; shift; fi
[[ $# -ge 1 ]] || usage
host=$1
shift
zone=$(default_zone "$host") yes=false budget_min=50
while [[ $# -gt 0 ]]; do
  case $1 in
    --zone) zone=${2:?--zone needs a value}; shift ;;
    --budget-min) budget_min=${2:?--budget-min needs a value}; shift ;;
    --yes) yes=true ;;
    *) usage ;;
  esac
  shift
done
[[ $budget_min =~ ^[0-9]+$ ]] || usage

cf() { node "$spike_dir/lib/cf.mjs" "$@"; }

if [[ $mode == backstop ]]; then
  require_env CLOUDFLARE_API_TOKEN CLOUDFLARE_ACCOUNT_ID
  cf teardown "$host" "$zone" all
  exit 0
fi

SECTIONS=("A prefix" "A exact" "B prefix" "B exact" "C prefix")
echo "Plan: route-precedence run on $host (zone $zone), budget $budget_min min"
echo "  1. remove anything an earlier run left; wait until $host is empty"
echo "  2. inventory before (printed as a projection); guard"
echo "  3. sections: ${SECTIONS[*]/%/,}"
echo "     each: deploy with a nonce, wait for it, check.sh (and again after 60 s on a FAIL)"
echo "     tear down and wait for an empty host between layouts"
echo "  4. inventory after; compare with before"
echo "  an exit trap tears everything down on any path"
if [[ $yes != true ]]; then
  echo
  echo "Dry run. Add --yes to run."
  exit 0
fi
require_env CLOUDFLARE_API_TOKEN CLOUDFLARE_ACCOUNT_ID
require_install

run_id="${GITHUB_RUN_ID:-local$(date +%s)}-${GITHUB_RUN_ATTEMPT:-1}"
report_dir=${SPIKE_REPORT_DIR:-$spike_dir/.report}
rm -rf "$report_dir"
mkdir -p "$report_dir"
report=$report_dir/report.md
: >"$report"
t0=$SECONDS
budget=$((budget_min * 60))
section_need=$((20 * 60)) # one section (readiness <= 6 min, two checks, waits) and a teardown
failed_reason='' torn_down=false
summary=()

say() { printf '%s\n' "$*" | tee -a "$report"; }
fence() { { echo '```'; cat; echo '```'; } | tee -a "$report"; }
stop() { failed_reason=$1; say ""; say "**Run stopped: $1**"; exit 1; }

finish() {
  local rc=$?
  set +e
  if [[ $torn_down != true ]]; then
    echo "exit trap: tearing down everything the spike created on $host"
    if ! cf teardown "$host" "$zone" all; then
      say "**Exit teardown incomplete: check the log above.**"
      rc=1
    fi
  fi
  if [[ $rc -eq 0 && -n $failed_reason ]]; then rc=1; fi
  if ((${#summary[@]})); then
    say ""
    say "## Summary"
    say ""
    say "| Layout | Route set | Ready | Result |"
    say "| --- | --- | --- | --- |"
    for line in "${summary[@]}"; do say "$line"; done
  fi
  say ""
  local outcome=completed
  [[ $rc -eq 0 ]] || outcome=FAILED
  say "Run $outcome in $(((SECONDS - t0) / 60)) min."
  echo
  echo "----- BEGIN ROUTE-SPIKE REPORT -----"
  cat "$report"
  echo "----- END ROUTE-SPIKE REPORT -----"
  if [[ -n ${GITHUB_STEP_SUMMARY:-} ]]; then cat "$report" >>"$GITHUB_STEP_SUMMARY"; fi
  exit "$rc"
}
trap 'finish' EXIT

# Probe path per stand-in: one every route set and layout gives that Worker.
probe_path() {
  case $1 in
    rest) echo / ;;
    cadence) echo /mcp/ ;;
    fermata) echo /oauth/token ;;
    overture) echo /connect/grants ;;
  esac
}

# Polls until every stand-in deployed in this layout answers its probe with
# its own name and this deploy's nonce: 37 polls 10 s apart, each probe
# allowed 10 s, so 6 to 12 minutes in all (a Custom Domain's certificate
# takes minutes). Prints seconds waited, or
# "not ready". The nonce proves which Worker version answers, not that every
# route has caught up; check.sh's second run 60 s later covers that.
wait_ready() { # $1 layout, $2 nonce
  local -a workers=(cadence fermata overture)
  [[ $1 == C ]] || workers=(rest "${workers[@]}")
  local attempt w headers name deploy all
  for attempt in $(seq 0 36); do
    all=true
    for w in "${workers[@]}"; do
      headers=$(curl --path-as-is --silent --show-error --max-time 10 --output /dev/null --dump-header - "https://$host$(probe_path "$w")" 2>/dev/null) || { all=false; break; }
      headers=${headers//$'\r'/}
      name=$(awk -F': *' 'tolower($1)=="x-spike-worker" {print $2; exit}' <<<"$headers")
      deploy=$(awk -F': *' 'tolower($1)=="x-spike-deploy" {print $2; exit}' <<<"$headers")
      if [[ $name != "$w" || $deploy != "$2" ]]; then all=false; break; fi
    done
    if [[ $all == true ]]; then echo $((attempt * 10)); return; fi
    [[ $attempt -eq 36 ]] || nap 10
  done
  echo "not ready"
}

# Between layouts and at the end: delete everything and verify it through
# the API, then wait for an empty host. No probing: after layout C every
# request goes to an origin that may time out rather than answer, and the
# next layout's nonce wait already guards against stale state.
teardown_layout() {
  cf teardown "$host" "$zone" all || stop "teardown failed; the exit trap removes what is left"
  cf wait-empty "$host" "$zone" 18 10 || stop "$host did not become empty after teardown"
}

run_section() { # $1 layout, $2 routeset
  local layout=$1 routeset=$2 nonce="$1-$2-$run_id" ready first rc second='' final title
  "$spike_dir/deploy.sh" "$host" "$layout" "$routeset" --zone "$zone" --nonce "$nonce" --yes \
    || stop "deploy of layout $layout, $routeset failed"
  ready=$(wait_ready "$layout" "$nonce")
  nap 20
  set +e
  first=$("$(check_bin)" "$host" "$routeset" "$layout" 2>&1)
  rc=$?
  set -e
  final=$first
  if [[ $rc -ne 0 ]] && grep -qE ' FAIL$' <<<"$first"; then
    nap 60
    set +e
    second=$("$(check_bin)" "$host" "$routeset" "$layout" 2>&1)
    rc=$?
    set -e
    final=$second
  fi
  local result last
  last=$(tail -n 1 <<<"$final")
  if [[ $last != "route-precedence check: "* ]] || { [[ $rc -ne 0 ]] && ! grep -qE ' (FAIL|UNREACHABLE)$' <<<"$final"; }; then
    result="check.sh broke (exit $rc)"
    failed_reason="check.sh broke in layout $layout, $routeset"
  else
    result=$(sed -E 's/^route-precedence check: //; s/ \(host .*$//' <<<"$last")
  fi
  if [[ $ready == "not ready" ]]; then
    title="not ready after 37 polls (nonce never seen); $result"
    failed_reason="layout $layout, $routeset never became ready"
  else
    title=$result
  fi
  if [[ $layout != C ]] && grep -qE '^assert .* UNREACHABLE$' <<<"$final"; then
    failed_reason="layout $layout, $routeset had unreachable asserted cases"
  fi
  say ""
  say "### Layout $layout, $routeset: $title"
  say ""
  [[ $ready == "not ready" ]] || say "Ready after about $ready s (nonce \`$nonce\`)."
  fence <<<"$first"
  if [[ -n $second ]]; then
    say ""
    say "second check, 60 s later (a FAIL in both is precedence, not propagation):"
    fence <<<"$second"
  fi
  [[ $ready == "not ready" ]] || ready="$ready s"
  summary+=("| $layout | $routeset | $ready | $result |")
}

say "# Route-precedence run"
say ""
say "Host \`$host\`, run \`$run_id\`, started $(date -u +%Y-%m-%dT%H:%MZ)."
say ""
say "## Cleanup of earlier runs"
cf teardown "$host" "$zone" all 2>&1 | fence || stop "cleanup of an earlier run failed"
cf wait-empty "$host" "$zone" 18 10 2>&1 | fence || stop "$host is not empty, so the run can't use it"

say ""
say "## Inventory before"
cf inventory "$host" "$zone" "$report_dir/before.json" | fence || stop "the inventory failed"
cf guard "$host" "$zone" || stop "the guard refused $host"

prev=''
for section in "${SECTIONS[@]}"; do
  read -r layout routeset <<<"$section"
  if [[ -n $prev && $layout != "$prev" ]]; then teardown_layout; fi
  if ((SECONDS - t0 + section_need > budget)); then
    failed_reason="deadline"
    say ""
    say "**deadline: no time left in the $budget_min-minute budget for layout $layout, $routeset; stopping.**"
    break
  fi
  run_section "$layout" "$routeset"
  prev=$layout
done
if [[ -n $prev ]]; then teardown_layout; fi
torn_down=true

say ""
say "## Inventory after"
cf inventory "$host" "$zone" "$report_dir/after.json" | fence || stop "the inventory failed"
say ""
set +e
node "$spike_dir/lib/project.mjs" diff "$report_dir/before.json" "$report_dir/after.json" >"$report_dir/diff.txt"
diff_rc=$?
set -e
if [[ $diff_rc -eq 0 ]]; then say "$(cat "$report_dir/diff.txt")"; else
  fence <"$report_dir/diff.txt"
  failed_reason=${failed_reason:-"the inventory changed"}
fi
if [[ -n $failed_reason ]]; then exit 1; fi
