#!/usr/bin/env bash
# A stand-in for `gh` in the numbers tests: `gh api [-X M] [--input F] PATH`.
# State in $GH_STATE: issues.json and comments.json (arrays). GETs of a list
# serve the page asked for (?page=N, 100 a page). POST comments appends one
# by $GH_LOGIN; with $GH_RIVAL=KEY, the first POST is beaten by a claim of
# the same number for KEY with a lower id. Issue lists honour state and
# creator; $GH_FAIL_ISSUES makes them fail. Every call goes to $GH_LOG.
set -euo pipefail
: "${GH_STATE:?}" "${GH_LOG:?}" "${GH_LOGIN:?}"
[[ "${1:-}" == api ]] || exit 2
shift
method=GET path="" input=""
while (($# > 0)); do
    case "$1" in
        -X) method="$2"; shift 2 ;;
        --input) input="$2"; shift 2 ;;
        -*) echo "stub gh: unsupported flag $1" >&2; exit 2 ;;
        *) path="$1"; shift ;;
    esac
done
printf '%s %s\n' "$method" "$path" >>"$GH_LOG"
exec python3 -I - "$method" "$path" "$input" <<'PY'
import json, os, re, sys
method, path, inp = sys.argv[1:4]
st = os.environ["GH_STATE"]
def load(n):
    p = os.path.join(st, n)
    return json.load(open(p)) if os.path.exists(p) else []
def save(n, v): json.dump(v, open(os.path.join(st, n), "w"))
base, _, q = path.partition("?")
page = int((re.search(r"(?:^|&)page=(\d+)", q) or [0, 1])[1])
body = json.load(open(inp)) if inp else {}
if base == "user":
    print(json.dumps({"login": os.environ["GH_LOGIN"]})); sys.exit()
m = re.fullmatch(r"repos/[^/]+/[^/]+/issues(?:/(\d+)(/comments|/lock)?)?", base)
if not m: print(f"stub gh: unknown path {path}", file=sys.stderr); sys.exit(1)
if m.group(2) == "/comments":
    cs = load("comments.json")
    if method == "GET":
        print(json.dumps(cs[(page - 1) * 100 : page * 100])); sys.exit()
    nid = max([c["id"] for c in cs] + [1000]) + 10
    rival = os.environ.get("GH_RIVAL")
    if rival and not os.path.exists(os.path.join(st, "rival-done")):
        open(os.path.join(st, "rival-done"), "w").close()
        first = body["body"].split(" for ")[0]
        cs.append({"id": nid - 5, "user": {"login": os.environ["GH_LOGIN"]}, "body": f"{first} for {rival}"})
    c = {"id": nid, "user": {"login": os.environ["GH_LOGIN"]}, "body": body["body"]}
    cs.append(c); save("comments.json", cs); print(json.dumps(c)); sys.exit()
if m.group(2) == "/lock":
    print("{}"); sys.exit()
iss = load("issues.json")
if method == "GET" and os.environ.get("GH_FAIL_ISSUES"):
    print("stub gh: HTTP 502", file=sys.stderr); sys.exit(1)
qs = dict(kv.split("=", 1) for kv in q.split("&") if "=" in kv)
iss_seen = [i for i in iss if i.get("state", "open") == qs.get("state", i.get("state", "open"))
            and (i.get("user") or {}).get("login") == qs.get("creator", (i.get("user") or {}).get("login"))]
if method == "POST":
    i = {"number": 900 + len(iss), "title": body["title"], "user": {"login": os.environ["GH_LOGIN"]}}
    iss.append(i); save("issues.json", iss); print(json.dumps(i)); sys.exit()
print(json.dumps(iss_seen[(page - 1) * 100 : page * 100]))
PY
