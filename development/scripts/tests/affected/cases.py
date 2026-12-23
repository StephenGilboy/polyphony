"""PLAT-0010 scenarios for affected.py (D-270), run by affected.test.sh: one
function per scenario, each on a scratch git repo with a small workspace
(crates a, b, c, w; edge packages p, q; Workers k, m) and a cargo metadata
file written to match, so no cargo is needed except in the self-check over
the real repository. Python stdlib only.

Usage: python3 -I cases.py <scenario> <scratch dir>
"""

from __future__ import annotations

import importlib.util
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[3]
SCRIPT = ROOT / "development/scripts/affected.py"
CHECK = ROOT / "development/scripts/check.sh"
sys.dont_write_bytecode = True


def load():
    spec = importlib.util.spec_from_file_location("affected", SCRIPT)
    mod = importlib.util.module_from_spec(spec)
    sys.modules["affected"] = mod
    spec.loader.exec_module(mod)
    return mod


def say(kind: str, text: str) -> None:
    print(f"    {kind} {text}")


def fail(msg: str) -> None:
    print(f"    FAIL: {msg}")
    sys.exit(1)


# ------------------------------------------------------------------ fixture

FILES = {
    "Cargo.toml": '[workspace]\nmembers = ["crates/*"]\n',
    "Cargo.lock": "# lock\n",
    "README.md": "# fixture\n",
    "SECURITY.md": "# security\n",
    "GLOSSARY.md": "# words\n",
    ".github/workflows/c.yml": "name: c\n",
    "infra/main.tf": "# tf\n",
    "requirements/decisions.md": "# decisions\n",
    "development/backlog/followups.md": "# followups\n",
    "development/backlog/stories/X.md": "# story\n",
    "development/threat-model.md": "# threats\n",
    "development/runbooks/r.md": "# runbook\n",
    "development/scripts/affected.py": "# stands in for the rules\n",
    "development/scripts/lib/e.mjs": 'import { x } from "../../../edge/packages/q/src/env.ts";\n',
    "development/scripts/tests/z/z.test.sh": (
        '#!/usr/bin/env bash\n'
        'grep FU-1 "$ROOT/development/backlog/followups.md"\n'
        'put "$b/requirements/decisions.md" "### D-1"\n'
        'echo "a story that lists D-99, which requirements/decisions.md does not have"\n'
    ),
    "crates/a/Cargo.toml": '[package]\nname = "a"\n',
    "crates/a/src/lib.rs": "//! a\n",
    "crates/b/Cargo.toml": '[package]\nname = "b"\n',
    "crates/b/src/lib.rs": "//! b\n",
    "crates/b/tests/v.json": "{}\n",
    "crates/c/Cargo.toml": '[package]\nname = "c"\n',
    "crates/c/src/lib.rs": "//! c\n",
    "crates/c/tests/read.rs": 'let p = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../edge/packages/q/test/fixtures/f.json");\n',
    "crates/w/Cargo.toml": '[package]\nname = "w"\n',
    "crates/w/src/lib.rs": "//! w\n",
    "edge/package.json": '{"name": "root", "private": true}\n',
    "edge/pnpm-lock.yaml": "lockfileVersion: '9.0'\n",
    "edge/pnpm-workspace.yaml": "packages:\n  - packages/*\n  - workers/*\n\nsavePrefix: ''\n",
    "edge/packages/p/package.json": '{"name": "@f/p"}\n',
    "edge/packages/p/src/index.ts": "export const p = 1;\n",
    "edge/packages/q/package.json": '{"name": "@f/q"}\n',
    "edge/packages/q/src/env.ts": "export const env = 1;\n",
    "edge/packages/q/src/x.ts": "export const x = 1;\n",
    "edge/packages/q/test/fixtures/f.json": "{}\n",
    "edge/packages/q/test/r.ts": 'const v = read("crates/b/tests/v.json");\n',
    "edge/workers/k/package.json": '{"name": "@f/k", "dependencies": {"@f/p": "workspace:*"}}\n',
    "edge/workers/k/wrangler.jsonc": "{}\n",
    "edge/workers/k/src/index.ts": "export default {};\n",
    "edge/workers/m/package.json": '{"name": "@f/m", "devDependencies": {"@f/q": "workspace:*"}}\n',
    "edge/workers/m/src/i.ts": 'import { x } from "../../../packages/q/src/x.ts";\n',
}


def metadata(root: Path, extra: dict | None = None) -> dict:
    def pkg(name, deps=(), cdylib=False, meta=None):
        d = f"{root}/crates/{name}"
        return {
            "name": name,
            "manifest_path": f"{d}/Cargo.toml",
            "dependencies": [{"name": x, "path": f"{root}/crates/{x}", "kind": k} for x, k in deps],
            "targets": [{"crate_types": ["cdylib", "rlib"] if cdylib else ["lib"]}],
            "metadata": meta,
        }

    pkgs = [
        pkg("a", [("a", "dev")]),  # a dev self-reference is not an edge
        pkg("b", [("a", None)]),
        pkg("c"),
        pkg("w", [("a", "build")], cdylib=True, meta={"polyphony": {"edge-package": "edge/packages/p"}}),
    ]
    out = {"workspace_root": str(root), "packages": pkgs}
    if extra:
        extra(out)
    return out


def git(root: Path, *args: str) -> str:
    env = dict(os.environ, GIT_AUTHOR_NAME="f", GIT_AUTHOR_EMAIL="f@example.invalid",
               GIT_COMMITTER_NAME="f", GIT_COMMITTER_EMAIL="f@example.invalid")
    for k in ("GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE"):
        env.pop(k, None)
    return subprocess.run(["git", "-c", "commit.gpgsign=false", "-c", "tag.gpgsign=false", "-C", str(root), *args], check=True, capture_output=True, text=True, env=env).stdout


def repo(scratch: Path, name: str = "r") -> tuple[Path, str]:
    root = scratch / name
    for rel, text in FILES.items():
        f = root / rel
        f.parent.mkdir(parents=True, exist_ok=True)
        f.write_text(text)
    git(root, "init", "-q", "-b", "main")
    git(root, "add", "-A")
    git(root, "commit", "-qm", "base")
    return root, git(root, "rev-parse", "HEAD").strip()


def change(root: Path, edits: dict[str, str | None]) -> None:
    for rel, text in edits.items():
        f = root / rel
        if text is None:
            f.unlink()
        else:
            f.parent.mkdir(parents=True, exist_ok=True)
            f.write_text(text)
    git(root, "add", "-A")
    git(root, "commit", "-qm", "change")


def plan(root: Path, base: str, meta: dict | None = None, mode_only: bool = False, summary: Path | None = None) -> dict:
    mfile = root.parent / f"{root.name}-meta.json"
    mfile.write_text(json.dumps(meta if meta is not None else metadata(root)))
    args = [sys.executable, "-I", str(SCRIPT), "plan", "--root", str(root), "--base", base, "--cargo-metadata", str(mfile)]
    if mode_only:
        args.append("--mode-only")
    if summary:
        args += ["--summary", str(summary)]
    r = subprocess.run(args, capture_output=True, text=True)
    if r.returncode != 0:
        fail(f"plan exited {r.returncode}: {r.stderr}")
    return json.loads(r.stdout)


def expect_affected(p: dict, crates: list[str], edge: list[str]) -> None:
    if p.get("mode") != "affected":
        fail(f"wanted an affected plan, got {json.dumps(p)}")
    if p.get("crates") != crates or p.get("edge") != edge:
        fail(f"wanted crates {crates} and edge {edge}, got {p.get('crates')} and {p.get('edge')}")


def expect_full(p: dict, why: str) -> None:
    if p.get("mode") != "full":
        fail(f"wanted a full plan ({why}), got {json.dumps(p)}")
    if not any(why in r for r in p.get("reasons", [])):
        fail(f"full, but not because {why!r}: {p.get('reasons')}")


def explain(plan_obj: dict | None, *only: str) -> list[str]:
    """check.sh --explain on the real repository with this plan."""
    env = {k: v for k, v in os.environ.items() if k != "GATE_AFFECTED_PLAN"}
    if plan_obj is not None:
        f = Path(os.environ["SCRATCH"]) / "explain-plan.json"
        f.write_text(json.dumps(plan_obj))
        env["GATE_AFFECTED_PLAN"] = str(f)
    args = [str(CHECK), "--explain"] + [x for s in only for x in ("--only", s)]
    r = subprocess.run(args, capture_output=True, text=True, env=env)
    return [r.returncode] + r.stdout.strip().split("\n")


RUNBOOK_SUITE = "runbook-check/runbook-check.test.sh"


def targeted(suites: object, release: object = False, **more) -> dict:
    """An affected plan that names suites (PLAT-0023)."""
    return {"mode": "affected", "paths": [], "crates": [], "edge": [], "suites": suites, "release": release, **more}


# ---------------------------------------------------------------- security


def security_given_a_pull_request_that_edits_the_rules_the_gate_scripts_or_the_workflows_then_everything_runs(s: Path):
    say("Given", "a pull request that edits affected.py, a gate script or a workflow")
    for rel in ("development/scripts/affected.py", "development/scripts/lib/e.mjs", ".github/workflows/c.yml"):
        root, base = repo(s, rel.replace("/", "_"))
        change(root, {rel: "# changed\n"})
        expect_full(plan(root, base), "the gate, CI, infra")
    say("Then", "each is a full run (CI also takes the rules from the base commit: the workflow scenario pins that)")


def security_given_a_plan_that_is_not_exactly_the_expected_shape_when_check_sh_reads_it_then_it_fails_before_any_step(s: Path):
    say("Given", "plans with an unknown mode, an unknown key, a crate or edge package not in the workspace, or a list that isn't one")
    bad = [
        ({"mode": "partial"}, "unknown mode"),
        ({"mode": "full", "skip": ["infra"]}, "unknown keys"),
        ({"mode": "affected", "paths": [], "crates": ["no-such-crate"], "edge": []}, "not a crate"),
        ({"mode": "affected", "paths": [], "crates": [], "edge": ["packages/nope"]}, "not an edge package"),
        ({"mode": "affected", "paths": [], "crates": [], "edge": [], "steps": {"infra": "skip"}}, "exactly mode"),
        ({"mode": "affected", "paths": [], "crates": "counterpoint", "edge": []}, "not a list"),
        (["mode", "full"], "not a JSON object"),
        (targeted([]), "suites is empty"),
        (targeted("deploy/deploy.test.sh"), "suites is not a list"),
        (targeted(["deploy/no-such.test.sh"]), "not a suite in this tree"),
        (targeted(["../tests/deploy/deploy.test.sh"]), "not a suite in this tree"),
        (targeted(["deploy/lib.sh"]), "not a suite in this tree"),
        (targeted([7]), "not a suite in this tree"),
        (targeted([RUNBOOK_SUITE, RUNBOOK_SUITE]), "named twice"),
        (targeted([RUNBOOK_SUITE], release="yes"), "release is not true or false"),
        ({"mode": "affected", "paths": [], "crates": [], "edge": [], "suites": [RUNBOOK_SUITE]}, "suites and release"),
        ({"mode": "affected", "paths": [], "crates": [], "edge": [], "release": True}, "suites and release"),
        ({"mode": "full", "reasons": [], "suites": [RUNBOOK_SUITE], "release": False}, "unknown keys"),
    ]
    for p, why in bad:
        out = explain(p)
        if out[0] == 0:
            fail(f"accepted {p}")
        if not any(why in line for line in out[1:]) or not any("the affected plan is refused" in line for line in out[1:]):
            fail(f"refused {p} for another reason: {out}")
    f = Path(os.environ["SCRATCH"]) / "junk.json"
    f.write_text("{not json")
    r = subprocess.run([str(CHECK), "--explain"], capture_output=True, text=True, env=dict(os.environ, GATE_AFFECTED_PLAN=str(f)))
    if r.returncode == 0 or "not readable JSON" not in r.stdout:
        fail(f"junk accepted or refused for another reason: {r.stdout}")
    say("Then", "check.sh refuses each before any step runs")


def security_given_an_affected_run_then_only_plannable_steps_are_narrowed_or_skipped_and_only_full_runs_join_the_offline_record(s: Path):
    say("Given", "an affected plan with one crate and no edge package")
    out = explain({"mode": "affected", "paths": [], "crates": ["subject-id"], "edge": []})
    if out[0] != 0:
        fail(f"explain failed: {out}")
    effects = dict(line.split(" ", 2)[:2] for line in out[2:])
    plannable = {"clippy", "test", "doc", "wasm32", "edge-wasm", "edge-typecheck", "edge-gen", "edge-test", "edge-lint", "infra", "shellcheck", "suites"}
    for step, e in effects.items():
        if e != "run" and step not in plannable:
            fail(f"{step} is {e}, but it isn't plannable")
    for step in ("backlog", "advisories", "fmt", "features", "edge-scripts", "workflows", "secrets", "owner-name"):
        if effects.get(step) != "run":
            fail(f"{step} must always run: {effects.get(step)}")
    say("Then", "every other step runs in full, the FU-111 features step included")
    text = CHECK.read_text()
    if 'if [[ "$net" == offline && "$effect" == run ]]' not in text:
        fail("check.sh records narrowed or skipped steps in the offline record")
    say("Then", "and only a step that ran in full joins the offline record")


def security_given_a_crate_cargo_toml_that_turns_on_counterpoints_edge_feature_then_the_features_check_still_runs(s: Path):
    root, base = repo(s)
    say("Given", "a pull request that changes only crates/b/Cargo.toml (turning on counterpoint/edge)")
    change(root, {"crates/b/Cargo.toml": '[package]\nname = "b"\n[dependencies]\ncounterpoint = { path = "../counterpoint", features = ["edge"] }\n'})
    p = plan(root, base)
    expect_affected(p, ["b", "c"], ["packages/q", "workers/m"])
    out = explain({"mode": "affected", "paths": [], "crates": ["arpeggio-core"], "edge": []}, "features", "edge-wasm")
    if out[1:] != ["mode affected", "features run", "edge-wasm skip"]:
        fail(f"features must run though edge-wasm doesn't: {out}")
    say("Then", "it is a crate change (b and its readers), and the features step (FU-111) runs though edge-wasm is not affected")


# -------------------------------------------------------------- acceptance


def given_a_change_to_one_crate_then_it_and_every_crate_and_package_downstream_are_affected(s: Path):
    root, base = repo(s)
    say("Given", "a change to crate a, which b and w depend on (w by a build dependency), and w builds edge package p's WASM")
    change(root, {"crates/a/src/lib.rs": "//! a2\n"})
    expect_affected(plan(root, base), ["a", "b", "c", "w"], ["packages/p", "packages/q", "workers/k", "workers/m"])
    say("Then", "a, b and w; p (the WASM link) and k (depends on p); q (reads b's file), m (imports q's) and c (reads q's fixture) are affected")


def given_a_change_to_a_leaf_crate_or_package_then_only_it_is_affected(s: Path):
    root, base = repo(s)
    say("Given", "a change to Worker k's source")
    change(root, {"edge/workers/k/src/index.ts": "export default {k: 1};\n"})
    expect_affected(plan(root, base), [], ["workers/k"])
    say("Then", "only k is affected")


def given_files_that_name_another_members_path_then_the_reader_depends_on_it_both_ways(s: Path):
    root, base = repo(s)
    say("Given", "crate c's test reads q's fixture (CARGO_MANIFEST_DIR join), q's test reads b's file (repo-rooted), and m imports q's source (relative)")
    change(root, {"edge/packages/q/test/fixtures/f.json": "{\"v\": 2}\n"})
    expect_affected(plan(root, base), ["c"], ["packages/q", "workers/m"])
    root2, base2 = repo(s, "r2")
    change(root2, {"crates/b/tests/v.json": "[]\n"})
    expect_affected(plan(root2, base2), ["b", "c"], ["packages/q", "workers/m"])
    say("Then", "a change on either side checks the reader too")


def given_only_crate_or_edge_source_changes_then_infra_shellcheck_and_the_suites_are_not_affected(s: Path):
    out = explain({"mode": "affected", "paths": [], "crates": ["subject-id"], "edge": ["workers/cadence"]})
    eff = {l.split(" ")[0]: l for l in out[2:]}
    for step in ("infra", "shellcheck", "suites"):
        if eff[step] != f"{step} skip":
            fail(f"{step}: {eff[step]}")
    if eff["clippy"] != "clippy narrow -p subject-id" or eff["edge-test"] != "edge-test narrow --filter @polyphony/cadence" or eff["edge-lint"] != "edge-lint narrow workers/cadence":
        fail(f"narrowing: {eff['clippy']} / {eff['edge-test']} / {eff['edge-lint']}")
    say("Then", "infra, shellcheck and suites are not affected; Rust steps get -p, edge steps one plain --filter per package (no '...'), edge-lint bundles only the affected Worker")


def given_a_docs_only_change_then_no_rust_edge_infra_or_suites_work_runs(s: Path):
    root, base = repo(s)
    say("Given", "a change to the requirements, a story and the threat model")
    change(root, {"requirements/decisions.md": "# d2\n", "development/backlog/stories/X.md": "# s2\n", "development/threat-model.md": "# t2\n"})
    p = plan(root, base)
    expect_affected(p, [], [])
    out = explain(p | {"crates": [], "edge": []})
    ran = sorted(l.split(" ")[0] for l in out[2:] if l.endswith(" run"))
    want = sorted(["pins", "fetch", "tools", "browsers", "backlog", "advisories", "fmt", "features", "edge-scripts", "edge-lint", "a11y", "workflows", "secrets", "owner-name"])
    lint = [l for l in out[2:] if l.startswith("edge-lint")]
    if ran != [x for x in want if x != "edge-lint"] or lint != ["edge-lint narrow "]:
        fail(f"steps that run: {ran}, {lint}")
    say("Then", "only the always-run steps run (edge-lint's repo-wide checks, bundling no Worker; a11y never runs on a pull request)")


def given_a_change_that_reaches_the_whole_workspace_then_everything_runs(s: Path):
    cases = {
        "Cargo.lock": "the root",
        "SECURITY.md": "a root-level file",
        "edge/pnpm-lock.yaml": "an edge workspace file",
        "infra/main.tf": "the gate, CI, infra",
        "development/runbooks/r.md": "the gate, CI, infra",
        "edge/workers/k/wrangler.jsonc": "Wrangler config",
        "edge/packages/p/package.json": "package.json",
        "edge/packages/q/src/env.ts": "the gate's scripts read",
        "notes/new.md": "don't place",
        "edge/packages/q/.npmrc": "package-manager config",
        "crates/c/Cargo.lock": "a lockfile",
    }
    for rel, why in cases.items():
        root, base = repo(s, rel.replace("/", "_"))
        change(root, {rel: "// changed\n" if not rel.endswith(".json") else "{\"name\": \"@f/p\", \"x\": 1}\n"})
        p = plan(root, base)
        if why == "the root":
            why = "a root-level file"
        expect_full(p, why)
    root, base = repo(s, "decisions")
    change(root, {"requirements/decisions.md": "# d3\n", "development/backlog/followups.md": "# f2\n", "README.md": "# r2\n"})
    expect_affected(plan(root, base), [], [])
    say("Then", "a lockfile, a root file, an edge workspace file, infra, runbooks, Wrangler config, package.json, files a script reads ($ROOT/... or relative) and unknown paths each run everything; a file named only in a suite's prose or fixture tree does not, nor do the root docs and followups.md (an accepted suite read, main is the backstop)")


# Quoted root-doc names in member files that read some other file of that
# name, each with what it reads.
NOT_THE_ROOT_DOC: dict[tuple[str, str], str] = {}


def given_a_doc_a_members_tests_read_then_that_member_is_checked(s: Path):
    a = load()
    say("Given", "GLOSSARY.md, whose Profile words tonic's schema test reads (DOCS_READ_BY)")
    ws = a.load_workspace(ROOT, None, with_reads=False)
    p = a.make_plan(["GLOSSARY.md"], ws, mode_only=False)
    expect_affected(p, [], ["packages/tonic", "workers/motif-tonic"])
    say("Then", "a GLOSSARY.md change checks tonic and its dependents, and nothing else")
    say("Given", "every tracked member file that names a root doc in quotes")
    names = ("README.md", "AGENTS.md", "CONTRIBUTING.md", "GLOSSARY.md")
    tracked = subprocess.run(["git", "-C", str(ROOT), "ls-files", "-z"], capture_output=True, check=True).stdout.decode().split("\0")
    tracked_set = set(tracked)
    for f in tracked:
        m = a.member_of(f, ws) if f else None
        if not m:
            continue
        try:
            text = (ROOT / f).read_text("utf-8")
        except (OSError, UnicodeDecodeError):
            continue
        root = a.member_root(m, ws)
        for n in names:
            if f'"{n}"' not in text and f"'{n}'" not in text:
                continue
            own = any(t.startswith(root + "/") and t.endswith("/" + n) for t in tracked_set)
            if own or (f, n) in NOT_THE_ROOT_DOC:
                continue  # the member's own file of that name, or another file's
            if a.DOCS_READ_BY.get(n, ("",))[0] != m:
                fail(f"{f} names {n} but {m} is not its DOCS_READ_BY reader")
    say("Then", "each is the reader DOCS_READ_BY names")


def given_no_base_an_all_zero_base_or_a_base_not_in_the_repository_then_everything_runs(s: Path):
    root, _ = repo(s)
    for base, why in (("", "no base"), ("0" * 40, "no base"), ("1" * 40, "not a commit")):
        expect_full(plan(root, base), why)
    out = explain(None)
    if out[1] != "mode full" or any(not l.endswith(" run") for l in out[2:]):
        fail(f"no plan must run everything: {out}")
    out = explain({"mode": "full", "reasons": ["push to main"]})
    if out[1] != "mode full" or any(not l.endswith(" run") for l in out[2:]):
        fail(f"a full plan must run everything: {out}")
    say("Then", "each is a full run, and so are no plan and a full plan")


def given_a_new_or_deleted_crate_or_edge_package_then_everything_runs(s: Path):
    root, base = repo(s)
    change(root, {"crates/n/Cargo.toml": '[package]\nname = "n"\n', "crates/n/src/lib.rs": "//! n\n"})
    def add_n(m):
        m["packages"].append({"name": "n", "manifest_path": f"{root}/crates/n/Cargo.toml", "dependencies": [], "targets": [{"crate_types": ["lib"]}], "metadata": None})
    p = plan(root, base, metadata(root, add_n))
    # A new crate also changes Cargo.lock in real life; on its own its files are
    # a current member, so the plan is still sound. The lockfile makes it full:
    change(root, {"Cargo.lock": "# lock 2\n"})
    expect_full(plan(root, base, metadata(root, add_n)), "a root-level file")
    root2, base2 = repo(s, "del")
    change(root2, {"edge/packages/q/src/x.ts": None, "edge/packages/q/src/env.ts": None, "edge/packages/q/test/r.ts": None, "edge/packages/q/test/fixtures/f.json": None, "edge/packages/q/package.json": None})
    expect_full(plan(root2, base2), "package.json")
    root3, base3 = repo(s, "delc")
    change(root3, {"crates/c/src/lib.rs": None, "crates/c/tests/read.rs": None, "crates/c/Cargo.toml": None})
    def drop_c(m):
        m["packages"] = [x for x in m["packages"] if x["name"] != "c"]
    expect_full(plan(root3, base3, metadata(root3, drop_c)), "not a current crate")
    say("Then", "a new member's lockfile and a deleted member each run everything")


def given_a_wasm_crate_without_its_edge_package_named_then_everything_runs(s: Path):
    root, base = repo(s)
    change(root, {"crates/c/src/lib.rs": "//! c2\n"})
    def unnamed(m):
        for x in m["packages"]:
            if x["name"] == "w":
                x["metadata"] = None
    expect_full(plan(root, base, metadata(root, unnamed)), "builds a cdylib")
    say("Then", "a cdylib crate with no edge-package makes the plan full")


def given_an_affected_run_then_the_summary_lists_each_path_and_why(s: Path):
    root, base = repo(s)
    change(root, {"edge/workers/k/src/index.ts": "export default {k: 2};\n", "requirements/decisions.md": "# d4\n"})
    summ = s / "summary.md"
    plan(root, base, summary=summ)
    text = summ.read_text()
    for want in ("Affected-only run", "| `edge/workers/k/src/index.ts` | edge | edge package @f/k |", "| `requirements/decisions.md` | docs | docs |", "Edge packages: workers/k", "Crates: none", "Not affected: infra, shellcheck, suites, clippy, test, doc, wasm32\n"):
        if want not in text:
            fail(f"summary lacks {want!r}:\n{text}")
    say("Then", "the job summary names each path, its class and why, and what was affected")


def given_mode_only_then_the_plan_needs_no_cargo_and_carries_no_lists(s: Path):
    root, base = repo(s)
    change(root, {"crates/a/src/lib.rs": "//! a3\n"})
    p = plan(root, base, meta={"workspace_root": "/nonexistent", "packages": []}, mode_only=True)
    if p.get("mode") != "affected" or "crates" in p or "edge" in p:
        fail(f"mode-only: {p}")
    out = explain(p, "edge-wasm", "suites")
    if out[1:] != ["mode affected", "edge-wasm run", "suites skip"]:
        fail(f"a suites leg with a mode-only plan: {out}")
    say("Then", "a suites leg's plan is the path classes alone, and its suites are not affected")


def security_given_a_member_file_a_script_reads_then_a_suites_leg_plans_the_same_mode_as_the_gate_job(s: Path):
    say("Given", "a change to an edge file a gate script imports, and nothing else")
    root, base = repo(s)
    change(root, {"edge/packages/q/src/env.ts": "export const env = 2;\n"})
    say("When", "the gate job plans with the graph, and a suites leg with path classes only")
    for mode_only in (False, True):
        expect_full(plan(root, base, mode_only=mode_only), "the gate's scripts read")
    say("Then", "both plan a full run, so the suites run")
    say("Given", "this repository, and each member file its scripts read, changed alone")
    a = load()
    ws, leg = a.load_workspace(ROOT, None, with_reads=True), a.load_paths(ROOT)
    if ws.script_reads != leg.script_reads:
        fail(f"a suites leg misses reads the gate job finds: {sorted(ws.script_reads ^ leg.script_reads)[:5]}")
    n = 0
    for f in sorted(f for f in ws.script_reads if a.member_of(f, ws)):
        gate, suites = a.make_plan([f], ws, mode_only=False), a.make_plan([f], leg, mode_only=True)
        if gate["mode"] != suites["mode"]:
            fail(f"{f}: the gate job plans {gate}, a suites leg {suites}")
        n += 1
    if not n:
        fail("no member file is read by a script")
    say("Then", f"the two agree on the mode for all {n}")


def given_a_plan_that_names_suites_when_check_sh_reads_it_then_it_runs_them_and_a_release_plan_adds_infra_shellcheck_and_the_wasm(s: Path):
    steps = ("clippy", "edge-wasm", "edge-test", "shellcheck", "infra", "suites")
    say("Given", "a plan that names one suite, with no crate or edge package, and isn't a release plan")
    out = explain(targeted([RUNBOOK_SUITE]), *steps)
    if out != [0, "mode affected", "clippy skip", "edge-wasm skip", "edge-test skip", "shellcheck skip", "infra skip", f"suites narrow {RUNBOOK_SUITE}"]:
        fail(f"a runbook plan: {out}")
    say("Then", "only that suite runs, beside the steps that always run")
    say("Given", "a release plan with no edge package affected")
    out = explain(targeted(["deploy/deploy.test.sh"], release=True), *steps)
    if out != [0, "mode affected", "clippy skip", "edge-wasm run", "edge-test skip", "shellcheck run", "infra run", "suites narrow deploy/deploy.test.sh"]:
        fail(f"a release plan: {out}")
    say("Then", "infra, shellcheck and the whole WASM build run too, because its suites load the WASM")
    say("Given", "the same plan with path classes only, as CI's suites legs read it")
    p = targeted(["deploy/deploy.test.sh"], release=True)
    del p["crates"], p["edge"]
    out = explain(p, "edge-wasm", "suites")
    if out != [0, "mode affected", "edge-wasm run", "suites narrow deploy/deploy.test.sh"]:
        fail(f"a leg's release plan: {out}")
    say("Then", "a leg builds the WASM and runs the named suites")
    if load().READS_SUITES != 1:
        fail("affected.py must declare that this tree's gate reads suites")
    say("Then", "and affected.py declares it, so main's planner can tell an older branch apart")


def given_the_real_repository_then_discovery_finds_the_known_cross_package_reads(s: Path):
    a = load()
    ws = a.load_workspace(ROOT, None, with_reads=True)
    if ws.problems:
        fail(f"problems: {ws.problems}")
    want = {
        "edge:packages/tonic": {"edge:workers/motif-tonic", "crate:arpeggio-core", "crate:fugue-core"},
        "crate:counterpoint": {"edge:packages/counterpoint"},
        "edge:packages/counterpoint": {"crate:counterpoint-wasm"},
        "edge:packages/fugue": {"crate:fugue-wasm"},
    }
    for member, deps in want.items():
        missing = deps - ws.deps.get(member, set())
        if missing:
            fail(f"{member} lacks {sorted(missing)}")
    # The edge packages' gen scripts read their crates' schemas by a computed
    # path (join(root, "crates", ...)) discovery can't see; the WASM link
    # covers them, and this pins that it does.
    for crate, edge in (("counterpoint", "edge:packages/counterpoint"), ("fugue-core", "edge:packages/fugue")):
        if edge not in a.dependents_closure({f"crate:{crate}"}, ws.deps):
            fail(f"a change to crate {crate}'s schema does not reach {edge}")
    if "edge/packages/testkit/src/environments.ts" not in ws.script_reads:
        fail("the gate scripts' read of testkit's environments.ts was not found")
    say("Then", "tonic reads motif-tonic, arpeggio-core and fugue-core; counterpoint's tests read its edge package's fixtures; the WASM crates feed their edge packages; scripts read testkit's environments.ts")


def given_a_plan_in_the_environment_when_a_step_starts_a_gate_of_its_own_then_that_gate_does_not_inherit_it(s: Path):
    # The shell suites start gates on fixtures of their own; each must check its
    # fixture in full, so no step may see the outer run's plan. A stub cargo on
    # PATH records what the fmt step's child process sees.
    f = s / "full-plan.json"
    f.write_text(json.dumps({"mode": "full", "reasons": ["a suites leg"]}))
    seen = s / "seen"
    stub = s / "bin"
    stub.mkdir()
    real = shutil.which("cargo")
    if real is None:
        fail("no cargo on PATH")
    (stub / "cargo").write_text(
        f'#!/usr/bin/env bash\n[[ "$1" == metadata ]] && exec "{real}" "$@"\n'
        f'printf %s "${{GATE_AFFECTED_PLAN-unset}}" >"{seen}"\n')
    (stub / "cargo").chmod(0o755)
    env = dict(os.environ, GATE_AFFECTED_PLAN=str(f), PATH=f"{stub}:{os.environ['PATH']}")
    r = subprocess.run([str(CHECK), "--only", "fmt"], capture_output=True, text=True, env=env)
    if r.returncode != 0 or not seen.exists():
        fail(f"check.sh --only fmt with a stub cargo: {r.returncode}\n{r.stdout[-1500:]}{r.stderr[-500:]}")
    if seen.read_text() != "unset":
        fail(f"the fmt step's child saw GATE_AFFECTED_PLAN={seen.read_text()}")
    say("Then", "a step's child processes, and so any gate a suite starts on its own fixture, do not see the plan")


def given_random_change_sets_then_the_affected_set_holds_every_changed_member_and_is_closed_under_dependents(s: Path):
    import random
    a = load()
    ws = a.load_workspace(ROOT, None, with_reads=True)
    members = [f"crate:{c}" for c in ws.crates] + [f"edge:{d}" for d in ws.edge]
    rng = random.Random(10)
    for _ in range(200):
        changed = set(rng.sample(members, rng.randint(1, 3)))
        hit = a.dependents_closure(changed, ws.deps)
        if not changed <= hit:
            fail(f"{changed} not all in {hit}")
        for x, deps in ws.deps.items():
            if deps & hit and x not in hit:
                fail(f"{x} depends on an affected member but is not affected ({changed})")
    say("Then", "for 200 seeded change sets of the real graph, the affected set holds the changes and every dependent")


if __name__ == "__main__":
    name, scratch = sys.argv[1], Path(sys.argv[2])
    globals()[name](scratch)
