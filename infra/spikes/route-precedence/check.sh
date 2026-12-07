#!/usr/bin/env bash
# Route-precedence check (INFRA-0001).
#
# Requests every case below against a spike host and reports which spike
# Worker answered. The expected owners are the behaviour this spike pins:
# given the rest of the host is served elsewhere, when a client requests
# each Polyphony path, then the owning Worker answers, and every other path
# is answered by the rest of the host.
#
# Usage:
#   check.sh --dry-run ROUTESET            print the cases, no network
#   check.sh HOST ROUTESET LAYOUT          run the cases against HOST
#   check.sh --expect-none HOST            after teardown of the Polyphony
#                                          Workers: no case may reach one
# ROUTESET is "prefix" or "exact"; LAYOUT is A, B or C (see FINDING.md).
#
# Owners: cadence, fermata, overture (the Polyphony stand-ins) and rest
# (the rest of the host). In layouts A and B the rest of the host is the
# "rest" Worker, so an asserted rest case passes only when it answers with
# x-spike-worker: rest; an origin error or anything without the header is a
# FAIL there, so a missing rest Worker can't pass silently. In layout C,
# for observe-only cases and for --expect-none, any HTTP answer without a
# spike header (shown as rest(<status>)) counts as the rest of the host.
#
# Results: PASS, FAIL (asserted case answered by the wrong owner),
# OBSERVED (the docs don't settle it; recorded, never fails), UNREACHABLE
# (DNS or connection failure; fails asserted cases and --expect-none).
set -euo pipefail

# kind | method | scheme | path | expected with prefix routes | expected with exact routes
# kind "assert": documented behaviour; kind "observe": recorded only.
CASES='
assert|GET|https|/|rest|rest
assert|GET|https|/about|rest|rest
assert|GET|https|/mcp|cadence|cadence
assert|GET|https|/mcp/|cadence|cadence
assert|GET|https|/mcp?x=1|cadence|rest
assert|GET|https|/mcpx|cadence|rest
assert|GET|https|/MCP|rest|rest
assert|GET|https|/oauth|fermata|rest
assert|GET|https|/oauth/authorize?client_id=x|fermata|fermata
assert|POST|https|/oauth/token|fermata|fermata
assert|GET|https|/connect|overture|overture
assert|GET|https|/connect/grants|overture|overture
assert|GET|https|/chat|overture|overture
assert|GET|https|/chat?x=1|overture|rest
assert|GET|https|/chatter|overture|rest
assert|GET|https|/.well-known/oauth-protected-resource/mcp|cadence|cadence
assert|GET|https|/.well-known/oauth-protected-resource/mcp/|cadence|cadence
assert|GET|https|/.well-known/oauth-protected-resource|rest|rest
assert|GET|https|/.well-known/oauth-authorization-server|fermata|fermata
assert|GET|https|/.well-known/oauth-authorization-server/oauth|fermata|fermata
assert|GET|https|/.well-known/openid-configuration|fermata|fermata
assert|GET|https|/.well-known/openid-configuration/oauth|fermata|fermata
assert|GET|https|/oauth/.well-known/openid-configuration|fermata|fermata
observe|GET|http|/mcp|?|?
observe|HEAD|https|/mcp|?|?
observe|OPTIONS|https|/mcp|?|?
observe|GET|https|/%6Dcp|?|?
observe|GET|https|//mcp|?|?
observe|GET|https|/x/../mcp|?|?
observe|GET|https|/mcp%2Fx|?|?
observe|GET|https|/%2Fmcp|?|?
observe|GET|https|/.well-known/oauth-protected-resource%2Fmcp|?|?
observe|GET|https|/oauth/|?|?
observe|GET|https|/connect/|?|?
observe|GET|https|/chat/|?|?
observe|GET|https|/OAUTH/token|?|?
observe|HEAD|https|/oauth/token|?|?
observe|OPTIONS|https|/oauth/token|?|?
observe|HEAD|https|/.well-known/oauth-authorization-server|?|?
observe|OPTIONS|https|/.well-known/oauth-authorization-server|?|?
'

usage() {
  sed -n '2,25p' "$0" | sed 's/^# \{0,1\}//' >&2
  exit 2
}

expected_for() { # $1 routeset, $2 prefix-expected, $3 exact-expected
  if [[ $1 == prefix ]]; then printf '%s' "$2"; else printf '%s' "$3"; fi
}

# Prints the owner of one response: a spike Worker's name, rest(<status>)
# for any other HTTP answer, or UNREACHABLE.
owner_of() { # $1 method, $2 url
  local method=$1 url=$2 headers status worker
  local -a args=(--path-as-is --silent --show-error --max-time 15 --output /dev/null --dump-header -)
  case $method in
    HEAD) args+=(--head) ;;
    OPTIONS) args+=(--request OPTIONS --header 'Origin: https://example.org' --header 'Access-Control-Request-Method: POST') ;;
    *) args+=(--request "$method") ;;
  esac
  if ! headers=$(curl "${args[@]}" "$url" 2>/dev/null); then
    printf 'UNREACHABLE'
    return
  fi
  headers=${headers//$'\r'/}
  worker=$(printf '%s\n' "$headers" | awk -F': *' 'tolower($1)=="x-spike-worker" {print $2; exit}')
  status=$(printf '%s\n' "$headers" | awk 'NR==1 {print $2}')
  case $worker in
    cadence|fermata|overture|rest) printf '%s' "$worker" ;;
    *) printf 'rest(%s)' "${status:-?}" ;;
  esac
}

matches() { # $1 expected, $2 actual; rest_kind decides what "rest" means
  if [[ $1 != rest ]]; then [[ $2 == "$1" ]]; return; fi
  case $rest_kind in
    worker) [[ $2 == rest ]] ;;        # layouts A, B: the rest Worker must answer
    origin) [[ $2 == rest\(* ]] ;;     # layout C: an origin, never a leftover rest Worker
    *) [[ $2 == rest || $2 == rest\(* ]] ;;
  esac
}

mode=run label='' layout='' rest_kind=any
if [[ ${1:-} == --dry-run ]]; then mode=dry; shift
elif [[ ${1:-} == --expect-none ]]; then mode=none; shift
fi

if [[ $mode == dry ]]; then
  [[ $# -eq 1 ]] || usage
  host=HOST routeset=$1
elif [[ $mode == none ]]; then
  [[ $# -eq 1 ]] || usage
  host=$1 routeset=prefix label=expect-none
else
  [[ $# -eq 3 ]] || usage
  host=$1 routeset=$2 layout=$3 label="$2, layout $3"
  [[ $layout == A || $layout == B || $layout == C ]] || usage
  if [[ $layout == C ]]; then rest_kind=origin; else rest_kind=worker; fi
fi
[[ $routeset == prefix || $routeset == exact ]] || usage

printf '%-8s %-7s %-60s %-9s %-14s %s\n' KIND METHOD URL EXPECTED ACTUAL RESULT
failures=0
while IFS='|' read -r kind method scheme path exp_prefix exp_exact; do
  [[ -n $kind ]] || continue
  url="$scheme://$host$path"
  if [[ $mode == none ]]; then expected=rest; else expected=$(expected_for "$routeset" "$exp_prefix" "$exp_exact"); fi
  if [[ $mode == dry ]]; then
    printf '%-8s %-7s %-60s %-9s\n' "$kind" "$method" "$url" "$expected"
    continue
  fi
  actual=$(owner_of "$method" "$url")
  if [[ $actual == UNREACHABLE ]]; then
    if [[ $kind == assert || $mode == none ]]; then result=UNREACHABLE; failures=$((failures + 1)); else result=OBSERVED; fi
  elif [[ $kind == observe && $mode != none ]]; then
    result=OBSERVED
  elif matches "$expected" "$actual"; then
    result=PASS
  else
    result=FAIL; failures=$((failures + 1))
  fi
  printf '%-8s %-7s %-60s %-9s %-14s %s\n' "$kind" "$method" "$url" "$expected" "$actual" "$result"
done <<<"$CASES"

if [[ $mode != dry ]]; then
  if [[ $failures -gt 0 ]]; then
    printf '\nroute-precedence check: %d case(s) failed (host %s, %s)\n' "$failures" "$host" "$label"
    exit 1
  fi
  printf '\nroute-precedence check: all asserted cases passed (host %s, %s)\n' "$host" "$label"
fi
