"""PLAT-0010 scenarios for affected.py (D-270), run by affected.test.sh: one
function per scenario, each on a scratch git repo with a small workspace
(crates a, b, c, w; edge packages p, q; Workers k, m) and a cargo metadata
file written to match, so no cargo is needed except in the self-check over
the real repository. Python stdlib only.

Usage: python3 -I cases.py <scenario> <scratch dir>
"""

from __future__ import annotations

import collections
import importlib.util
import json
import os
import re
import shutil
import subprocess
import sys
import types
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
    "development/threat-proofs.toml": "# proofs\n",
    "development/runbooks/r.md": "# runbook\n",
    "development/scripts/affected.py": "# stands in for the rules\n",
    "development/scripts/lib/e.mjs": 'import { x } from "../../../edge/packages/q/src/env.ts";\n',
    "development/scripts/tests/z/z.test.sh": (
        '#!/usr/bin/env bash\n'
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
    say("Given", "a change to the requirements, a story, the threat model and its proofs")
    change(root, {"requirements/decisions.md": "# d2\n", "development/backlog/stories/X.md": "# s2\n", "development/threat-model.md": "# t2\n", "development/threat-proofs.toml": "# p2\n"})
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
        "infra/main.tf": "can't read a plan that names suites",  # this fixture's affected.py predates them
        "development/runbooks/r.md": "can't read a plan that names suites",
        "edge/workers/k/wrangler.jsonc": "can't read a plan that names suites",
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
    say("Then", "a lockfile, a root file, an edge workspace file, infra, runbooks, Wrangler config, package.json, files a script reads ($ROOT/... or relative) and unknown paths each run everything; a file named only in a suite's prose or fixture tree does not, nor do the root docs and followups.md")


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
    sample = "development/samples/antiphon-vocabulary.json"
    say("Given", "the sample Vocabulary, which antiphon-wasm's tests and motif-antiphon's Vitest config read")
    p = a.make_plan([sample], a.load_workspace(ROOT, None, with_reads=True), mode_only=False)
    if p["mode"] != "affected" or "antiphon-wasm" not in p["crates"] or "workers/motif-antiphon" not in p["edge"] or "suites" in p:
        fail(f"the sample Vocabulary: {p}")
    say("Then", "a change to it checks both, with the crate's dependents, and runs no suite")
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


def security_given_a_member_file_a_script_reads_then_a_suites_leg_plans_the_same_suites_as_the_gate_job(s: Path):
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
        if any(gate.get(k) != suites.get(k) for k in ("mode", "suites", "release")):
            fail(f"{f}: the gate job plans {gate}, a suites leg {suites}")
        n += 1
    if not n:
        fail("no member file is read by a script")
    say("Then", f"the two agree on the mode and the suites for all {n}")


def security_given_a_change_that_deletes_or_renames_a_file_a_script_reads_then_both_plans_run_what_a_change_to_it_would(s: Path):
    env = "edge/packages/q/src/env.ts"
    limits = "edge/workers/k/src/limits.ts"
    moves = {"deletes": lambda to: {}, "renames": lambda to: {to: "export const moved = 1;\n"}}
    for how, new in moves.items():
        say("Given", f"a change that only {how} an edge file a gate script imports")
        root, base = repo(s, f"script-{how}")
        change(root, {env: None, **new("edge/packages/q/src/env2.ts")})
        for mode_only in (False, True):
            expect_full(plan(root, base, mode_only=mode_only), f"{env}: a file the gate's scripts read")
        say("Given", f"one that only {how} an edge file a deploy script imports")
        root, base = targeted_repo(s, f"release-{how}", {
            limits: "export const l = 1;\n",
            "development/scripts/deploy/l.mjs": 'import { l } from "../../../edge/workers/k/src/limits.ts";\n',
        })
        change(root, {limits: None, **new("edge/workers/k/src/limits2.ts")})
        p, leg = plan(root, base), plan(root, base, mode_only=True)
        expect_targeted(p, ("release",), [], ["workers/k"])
        if (leg.get("suites"), leg.get("release")) != (p["suites"], p["release"]):
            fail(f"a CI leg plans other suites: {leg}")
    say("Given", "one that deletes a document a suite opens")
    root, base = targeted_repo(s, "doc", {"development/scripts/tests/z/z.test.sh": 'cat "$ROOT/requirements/decisions.md"\n'})
    change(root, {"requirements/decisions.md": None})
    for mode_only in (False, True):
        expect_full(plan(root, base, mode_only=mode_only), "requirements/decisions.md: a file the gate's scripts read")
    say("Then", "both plans run everything, or the release suites for the deploy script's file")
    say("Given", "this repository, with every member file its scripts read gone")
    a = load()
    ws = a.load_workspace(ROOT, None, with_reads=True)
    reads = {f for f in ws.script_reads if a.member_of(f, ws)}
    left = [f for f in a.git(ROOT, "ls-files", "-z").decode().split("\0") if f and f not in reads]
    gone = a.Workspace(crates=ws.crates, edge=ws.edge)
    a.add_discovered(gone, left, ws.reach.read_text, sorted(reads))
    for kind in ("script_reads", "beyond_release"):
        lost = getattr(ws, kind) - getattr(gone, kind)
        if lost:
            fail(f"{kind} no longer holds {sorted(lost)[:5]}")
    if not reads:
        fail("no member file is read by a script")
    say("Then", f"all {len(reads)} still count as read")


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


def targeted_repo(s: Path, name: str, more: dict[str, str] | None = None) -> tuple[Path, str]:
    """The fixture with a gate that reads suites, every suite an area names,
    a suite outside them, and members that read release files."""
    a = load()
    suites = {x for area in a.AREAS.values() for x in area.suites} | {a.DRIFT_SUITE, "z/z.test.sh"}
    root, _ = repo(s, name)
    change(root, {
        "development/scripts/affected.py": "READS_SUITES = 1\n",
        **{a.SUITES + x: "#!/usr/bin/env bash\n" for x in suites},
        "development/scripts/deploy/lib/d.mjs": 'import { r } from "../../environments/lib/rules.mjs";\n',
        "development/scripts/deploy/held.json": "{}\n",
        "development/scripts/environments/lib/rules.mjs": "export const r = 1;\n",
        "development/live/k.mjs": "export const k = 1;\n",
        "development/scripts/deploy/s.json": "{}\n",
        "edge/packages/p/vitest.config.ts": 'read(join(edge, "../development/scripts/deploy/s.json"));\n',
        ".github/workflows/deploy.yml": "name: deploy\n",
        ".github/workflows/check.yml": "name: check\n",
        # q's test builds the path in pieces, p's names it whole, k's source reads it
        "edge/packages/q/test/pieces.test.ts": 'const lib = join(repo, "development", "scripts", "deploy", "lib");\nawait import(join(lib, "d.mjs"));\n',
        "edge/packages/p/test/whole.test.ts": 'import { k } from "../../../../development/live/k.mjs";\n',
        "edge/packages/q/src/reads.ts": 'export const h = new URL("../../../../development/scripts/deploy/held.json", import.meta.url);\n',
        **(more or {}),
    })
    return root, git(root, "rev-parse", "HEAD").strip()


def expect_targeted(p: dict, area_names: tuple[str, ...], crates: list[str], edge: list[str], extra: tuple[str, ...] = ()) -> None:
    a = load()
    expect_affected(p, crates, edge)
    want = sorted({x for n in area_names for x in a.AREAS[n].suites} | {a.DRIFT_SUITE, *extra})
    if p.get("suites") != want or p.get("release") != ("release" in area_names):
        fail(f"wanted the suites of {area_names} {extra}, got release={p.get('release')} {p.get('suites')}")


def given_a_change_to_one_area_or_two_then_it_runs_the_suites_that_read_them_and_the_members_that_read_the_file(s: Path):
    cases = [
        ("a runbook", ["development/runbooks/r.md"], ("runbook",), [], []),
        ("a release workflow", [".github/workflows/deploy.yml"], ("release",), [], []),
        ("infra", ["infra/main.tf"], ("release",), [], []),
        ("both areas", ["development/runbooks/r.md", "infra/main.tf"], ("runbook", "release"), [], []),
        ("a runbook and a crate", ["development/runbooks/r.md", "crates/c/src/lib.rs"], ("runbook",), ["c"], []),
        ("a file p's test names whole; k depends on p and isn't affected", ["development/live/k.mjs"], ("release",), [], ["packages/p"]),
        ("a file q's test reaches through a path in pieces and an import", ["development/scripts/environments/lib/rules.mjs"], ("release",), [], ["packages/q"]),
        ("a file p's test runner config reads; not p's dependents", ["development/scripts/deploy/s.json"], ("release",), [], ["packages/p"]),
        ("a file q's source reads: q's dependents too", ["development/scripts/deploy/held.json"], ("release",), ["c"], ["packages/q", "workers/m"]),
    ]
    for i, (what, paths, areas, crates, edge) in enumerate(cases):
        say("Given", what)
        root, base = targeted_repo(s, f"r{i}")
        change(root, {p: "# changed\n" for p in paths})
        p = plan(root, base)
        expect_targeted(p, areas, crates, edge)
        m = plan(root, base, mode_only=True)
        if (m.get("suites"), m.get("release"), "crates" in m) != (p["suites"], p["release"], False):
            fail(f"a CI leg plans other suites: {m}")
    say("Then", "each runs its areas' suites and the drift test, the readers, and the same suites in CI's legs")
    say("Given", "a release file that is deleted, and a new suite file in the release area")
    root, base = targeted_repo(s, "deleted")
    change(root, {"development/live/k.mjs": None, "development/scripts/tests/deploy/new.test.sh": "#!/usr/bin/env bash\n"})
    expect_targeted(plan(root, base), ("release",), [], ["packages/p"], extra=("deploy/new.test.sh",))
    say("Then", "the member that names the deleted file is still checked, and the new suite runs")


def security_given_a_change_that_also_touches_what_needs_everything_or_a_gate_that_cant_read_suites_then_everything_runs(s: Path):
    cases = {
        "development/scripts/check.sh": "the gate, CI, infra",
        "development/scripts/affected.py": "the gate, CI, infra",
        ".github/workflows/check.yml": "the gate, CI, infra",
        "development/scripts/tests/z/z.test.sh": "the gate, CI, infra",
        "Cargo.lock": "a root-level file",
        "infra/spikes/x/pnpm-lock.yaml": "the gate, CI, infra",
        "infra/spikes/x/package.json": "the gate, CI, infra",
        "infra/spikes/x/pnpm-workspace.yaml": "the gate, CI, infra",
        "infra/spikes/x/npm-shrinkwrap.json": "the gate, CI, infra",
        "infra/spikes/x/bun.lock": "the gate, CI, infra",
        "infra/spikes/x/bun.lockb": "the gate, CI, infra",
        "development/live/.yarnrc.yml": "the gate, CI, infra",
        "development/live/.cargo/config.toml": "the gate, CI, infra",
        "development/live/.tool-versions": "the gate, CI, infra",
        "infra/roots/x/.terraform.lock.hcl": "the gate, CI, infra",
        "infra/.nvmrc": "the gate, CI, infra",
        "development/live/.npmrc": "the gate, CI, infra",
        "edge/packages/p/package.json": "package.json",
        "edge/workers/m/wrangler.jsonc": "Wrangler config added or deleted",
        "notes/new.md": "don't place",
    }
    for i, (rel, why) in enumerate(cases.items()):
        root, base = targeted_repo(s, f"r{i}")
        text = '{"name": "@f/p", "x": 1}\n' if rel == "edge/packages/p/package.json" else "READS_SUITES = 1\n# changed\n"
        change(root, {rel: text, "development/runbooks/r.md": "# changed\n"})
        expect_full(plan(root, base), why)
        expect_full(plan(root, base, mode_only=True), why)
    say("Then", "a runbook edit beside any of these is a full run, a lockfile or version file under infra/ included")
    root, base = targeted_repo(s, "deleted-config")
    change(root, {"edge/workers/k/wrangler.jsonc": None})
    expect_full(plan(root, base), "Wrangler config added or deleted")
    say("Then", "so is deleting a Wrangler config")
    root, base = targeted_repo(s, "old")
    change(root, {"development/scripts/affected.py": "# predates suites\n"})
    base = git(root, "rev-parse", "HEAD").strip()
    change(root, {"development/runbooks/r.md": "# changed\n"})
    expect_full(plan(root, base), "can't read a plan that names suites")
    root, base = targeted_repo(s, "lacks")
    change(root, {"development/scripts/tests/merge/reach.test.sh": None})
    base = git(root, "rev-parse", "HEAD").strip()
    change(root, {"infra/main.tf": "# changed\n"})
    expect_full(plan(root, base), "without the suite merge/reach.test.sh")
    say("Then", "and a branch whose gate can't read suites, or that lacks one the plan names, runs everything")


def given_a_wrangler_config_or_a_member_file_release_scripts_read_then_its_member_and_the_release_suites_run(s: Path):
    root, base = targeted_repo(s, "config")
    say("Given", "an edit to Worker k's Wrangler config")
    change(root, {"edge/workers/k/wrangler.jsonc": '{"x": 1}\n'})
    expect_targeted(plan(root, base), ("release",), [], ["workers/k"])
    root, base = targeted_repo(s, "read", {
        "edge/workers/k/src/limits.ts": "export const l = 1;\n",
        "development/scripts/deploy/l.mjs": 'import { l } from "../../../edge/workers/k/src/limits.ts";\n',
        "development/scripts/tests/merge/merge.test.sh": "put edge/workers/k/src/limits.ts x\n",
        "development/scripts/lib/merge_rules.py": 'X = ("edge/workers/k/src/limits.ts",)\n',
    })
    say("Given", "a member's file a deploy script imports, which the merge suite only names as a fixture")
    change(root, {"edge/workers/k/src/limits.ts": "export const l = 2;\n"})
    expect_targeted(plan(root, base), ("release",), [], ["workers/k"])
    say("Then", "each checks its member and the release suites")
    change(root, {"development/scripts/tests/merge/merge.test.sh": 'cat "$ROOT/edge/workers/k/src/limits.ts"\n', "edge/workers/k/src/limits.ts": "export const l = 1;\n"})
    base = git(root, "rev-parse", "HEAD").strip()
    change(root, {"edge/workers/k/src/limits.ts": "export const l = 3;\n"})
    expect_full(plan(root, base), "the gate's scripts read")
    say("Then", "and once the merge suite opens the real file, a change to it runs everything")
    a = load()
    ws = a.load_workspace(ROOT, None, with_reads=True)
    say("Given", "this repository")
    p = a.make_plan(["development/scripts/environments/lib/rules.mjs"], ws, mode_only=False)
    # At least these: a Worker whose tests start to read it joins by itself.
    five = {f"workers/{w}" for w in ("cadence", "fermata", "motif-fugue", "motif-repertoire", "motif-tonic")}
    if p["mode"] != "affected" or not p.get("release") or not five <= set(p["edge"]):
        fail(f"rules.mjs: {p}")
    p = a.make_plan(["edge/workers/mail-capture/wrangler.jsonc"], ws, mode_only=False)
    if p["mode"] != "affected" or not {"packages/backup", "workers/cadence", "workers/fermata", "workers/mail-capture"} <= set(p["edge"]):
        fail(f"a Wrangler config: {p}")
    p = a.make_plan(["edge/workers/cadence/src/domain/limits.ts"], ws, mode_only=False)
    if p["mode"] != "affected" or "workers/cadence" not in p["edge"] or not p.get("release"):
        fail(f"Cadence's limits.ts: {p}")
    expect_full(a.make_plan(["edge/packages/a11y-testkit/src/findings.ts"], ws, mode_only=False), "the gate's scripts read")
    say("Then", "rules.mjs selects the Workers whose tests read it; a Wrangler config its Worker and the members that read them all; limits.ts Cadence and the release suites; a file the gate suite reads, everything")


def both_plans(root: Path, base: str) -> dict:
    """The gate job's plan, after checking a CI leg plans the same suites."""
    p, leg = plan(root, base), plan(root, base, mode_only=True)
    if any(p.get(k) != leg.get(k) for k in ("mode", "suites", "release")):
        fail(f"the gate job plans {p}, a CI leg {leg}")
    return p


# One change to a listed folder of each kind: (what, edits).
def folder_changes(folder: str, name: str, new: str) -> list[tuple[str, dict[str, str | None]]]:
    return [
        ("adds a file to", {f"{folder}/{new}": "-- new\n"}),
        ("edits a file in", {f"{folder}/{name}": "-- edited\n"}),
        ("deletes a file from", {f"{folder}/{name}": None}),
        ("renames a file in", {f"{folder}/{name}": None, f"{folder}/{new}": "-- first\n"}),
    ]


def security_given_a_member_folder_a_script_lists_when_a_file_in_it_changes_then_both_plans_run_what_a_named_file_would(s: Path):
    folder = "edge/workers/k/migrations"
    unit = "development/scripts/tests/deploy/unit/k.test.mjs"
    forms = {
        "by its path": (unit, f'const dir = join(REPO, "{folder}");\nreaddirSync(dir);\n'),
        "with the Worker in a variable": (unit, "readdirSync(join(REPO, `edge/workers/${worker}/migrations`));\n"),
        "after the root in a template": (unit, "readdirSync(`${root}/edge/workers/k/migrations`);\n"),
        "from a shell variable": ("development/scripts/tests/lockdown/lockdown.test.sh", f'M="$ROOT/{folder}"\npython3 x.py "$M"\n'),
        "under a shell variable that holds the Worker": ("development/scripts/tests/lockdown/lockdown.test.sh", 'w="$ROOT/edge/workers/k"\nls "$w/migrations"\n'),
        "by a glob at any depth": (unit, 'globSync(join(REPO, "edge/workers/*/**/*.sql"));\n'),
        "by a glob, the quote closed early": ("development/scripts/tests/lockdown/lockdown.test.sh", f'cat "$ROOT"/{folder}/*.sql\n'),
    }
    for i, (form, (reader, text)) in enumerate(forms.items()):
        say("Given", f"a release suite that lists a Worker's migrations {form}")
        root, first = targeted_repo(s, f"f{i}", {f"{folder}/0001_a.sql": "-- first\n", reader: text})
        # Every kind of change for the first form; the others differ only in how the folder is found.
        for what, edits in folder_changes(folder, "0001_a.sql", "0002_b.sql")[: None if i == 0 else 1]:
            git(root, "checkout", "-q", "-B", "main", first)
            change(root, edits)
            p = both_plans(root, first)
            if p.get("suites") is None or p["edge"] != ["workers/k"]:
                fail(f"a change that {what} it: {p}")
            expect_targeted(p, ("release",), [], ["workers/k"])
    git(root, "checkout", "-q", "-B", "main", first)
    change(root, {"edge/workers/k/src/index.ts": "export default {k: 3};\n"})
    p = both_plans(root, first)
    expect_affected(p, [], ["workers/k"])
    if "suites" in p:
        fail(f"a file outside the folder: {p}")
    say("Then", "a file added, edited, deleted or renamed there runs its member and the release suites; one beside the folder only its member")
    say("Given", "a pattern with ** and one with a variable for a folder")
    depths = {f"edge/workers/k/{x}" for x in ("src/a.ts", "src/b/a.ts", "src/b/c/a.ts", "src/a.css", "a.ts", "test/src/a.ts")}
    listed = load().Listed(load().Workspace(), depths)
    for pattern, want in {
        "edge/workers/*/src/**/*.ts": {"src/a.ts", "src/b/a.ts", "src/b/c/a.ts"},
        "edge/workers/k/src/**": {"src/a.ts", "src/b/a.ts", "src/b/c/a.ts", "src/a.css"},
        "edge/workers/k/src/*/a.ts": {"src/b/a.ts"},
        "edge/workers/k/src/${d}/a.ts": {"src/b/a.ts", "src/b/c/a.ts"},
    }.items():
        if (got := listed.matching(pattern)) != {f"edge/workers/k/{x}" for x in want}:
            fail(f"{pattern}: {sorted(got)}")
    say("Then", "** is any number of folders, none included, and the variable one or more")
    say("Given", "a suite outside the release row that lists the folder")
    root, first = targeted_repo(s, "full", {f"{folder}/0001_a.sql": "-- first\n", Z: f'ls "$ROOT/{folder}"\n'})
    change(root, {f"{folder}/0002_b.sql": "-- new\n"})
    expect_full(both_plans(root, first), "a file the gate's scripts read")
    say("Then", "a new file there runs everything")


def security_given_a_file_a_suite_names_in_a_copy_of_the_repository_when_it_changes_then_both_plans_run_everything(s: Path):
    forms = {
        "after the copy's variable": 'f="$ws/edge/packages/q/src/x.ts"\n[[ -f "$f" ]]\n',
        "in a second copy": 'sed -i s/x/y/ "$ws.2/edge/packages/q/src/x.ts"\n',
        "through a variable set to its package": 'q="$ws/edge/packages/q"\ndom="$q/src"\nprintf x >>"$dom/x.ts"\n',
        "by the package's name": "printf 'import { x } from \"@f/q/src/x.ts\";' >\"$dom/bad.ts\"\n",
    }
    for i, (form, text) in enumerate(forms.items()):
        say("Given", f"a gate suite that names a package's file {form}")
        root, first = targeted_repo(s, f"c{i}", {Z: text})
        for edits in ({"edge/packages/q/src/x.ts": "export const x = 2;\n"}, {"edge/packages/q/src/x.ts": None}):
            git(root, "checkout", "-q", "-B", "main", first)
            change(root, edits)
            expect_full(both_plans(root, first), "edge/packages/q/src/x.ts: a file the gate's scripts read")
    say("Then", "editing or deleting it runs everything")
    say("Given", "a suite that only writes in a package's folder in the copy, or names files of its own there")
    root, first = targeted_repo(s, "writes", {Z: 'mkdir -p "$ws/edge/packages/q/src"\nput crates/$c/src/lib.rs "$ws/crates/$c/src/new.rs"\n'})
    change(root, {"edge/packages/q/src/x.ts": "export const x = 2;\n", "crates/c/src/lib.rs": "//! c2\n"})
    p = both_plans(root, first)
    if p["mode"] != "affected" or "suites" in p:
        fail(f"a folder the suite writes in: {p}")
    say("Then", "a change there runs no suite")


def given_a_folder_of_documents_a_suite_lists_when_one_changes_then_that_suite_runs_and_no_other(s: Path):
    stories = "development/backlog/stories"
    one = {"mode": "affected", "suites": ["z/z.test.sh"], "release": False}

    def expect_one(p: dict, what: str) -> None:
        if {k: p.get(k) for k in one} != one:
            fail(f"{what}: {p}")

    forms = {
        "a Python heredoc": f'python3 - "$ROOT" <<PY\nfor p in (root / "{stories}").glob("*.md"):\nPY\n',
        "a variable": f'D="$ROOT/{stories}"\nls "$D"\n',
        "a wildcard": f'cat "$ROOT"/{stories}/X*.md\n',
    }
    for i, (form, text) in enumerate(forms.items()):
        say("Given", f"a suite that lists the stories with {form}")
        root, first = targeted_repo(s, f"d{i}", {Z: text})
        for what, edits in folder_changes(stories, "X.md", "X2.md")[: None if i == 0 else 1]:
            git(root, "checkout", "-q", "-B", "main", first)
            change(root, edits)
            p = both_plans(root, first)
            expect_one(p, f"a change that {what} it")
            expect_affected(p, [], [])
    say("Then", "a story added, edited, deleted or renamed runs that suite alone: not the release suites, infra or the drift test")
    git(root, "checkout", "-q", "-B", "main", first)
    change(root, {f"{stories}/X.md": "# s2\n", "crates/c/src/lib.rs": "//! c2\n"})
    p = both_plans(root, first)
    expect_one(p, "a story and a crate")
    expect_affected(p, ["c"], [])
    say("Then", "with a crate beside it, the crate is checked too")
    change(root, {"development/runbooks/r.md": "# changed\n"})
    expect_targeted(both_plans(root, first), ("runbook",), ["c"], [], extra=("z/z.test.sh",))
    say("Then", "and with a runbook, the runbook suites join it")
    change(root, {"development/scripts/check.sh": "# changed\n"})
    expect_full(both_plans(root, first), "the gate, CI, infra")
    git(root, "checkout", "-q", "-B", "main", first)
    change(root, {"requirements/decisions.md": "# d2\n"})
    if "suites" in both_plans(root, first):
        fail("a document in another folder ran the suite")
    say("Then", "a change that needs everything still runs it, and a document elsewhere runs no suite")
    say("Given", "a branch whose gate can't read a plan that names suites")
    change(root, {"development/scripts/affected.py": "# predates suites\n"})
    old = git(root, "rev-parse", "HEAD").strip()
    change(root, {f"{stories}/X.md": "# s3\n"})
    p = both_plans(root, old)
    if p["mode"] != "affected" or "suites" in p:
        fail(f"an older branch: {p}")
    say("Then", "a story there is planned as before, not refused")
    say("Given", "a suite that names the folder in a scratch tree or in a message")
    root, first = targeted_repo(s, "prose", {Z: f'mkdir -p "$d/{stories}"\nls "$d"/{stories}/X*.md\nput {stories}/T.md x\nstory "{stories}/**"\n'})
    change(root, {f"{stories}/X.md": "# s2\n"})
    if "suites" in both_plans(root, first):
        fail("a scratch tree's folder counted")
    say("Then", "a story runs no suite")


def security_given_this_repository_when_a_folder_or_copy_its_suites_read_changes_then_those_suites_run_and_every_listing_call_is_placed(s: Path):
    a = load()
    workers = ("fermata", "motif-antiphon", "motif-fugue", "motif-repertoire")
    new = {w: f"edge/workers/{w}/migrations/9999_new.sql" for w in workers}
    ws = a.load_workspace(ROOT, None, with_reads=True, changed=list(new.values()))
    say("Given", "a new migration in each Worker that has them, and Fermata's Lockdown migration deleted")
    for w, f in [*new.items(), ("fermata", "edge/workers/fermata/migrations/0011_lockdown.sql")]:
        p = a.make_plan([f], ws, mode_only=False, moved=frozenset([f]))
        if p["mode"] != "affected" or f"workers/{w}" not in p["edge"] or not {"deploy/deploy.test.sh", "lockdown/lockdown.test.sh"} <= set(p.get("suites", ())):
            fail(f"{f}: {p}")
    say("Then", "each runs its Worker, the deploy suite and the Lockdown suite")
    for f in ("crates/counterpoint/schema/scope_claims.schema.json", "edge/packages/counterpoint/src/generated/scope_claims.ts",
              "edge/packages/fugue/src/generated/facts_wire.ts", "edge/packages/tonic/src/domain/json.ts"):
        expect_full(a.make_plan([f], ws, mode_only=False), "a file the gate's scripts read")
    say("Then", "each file the gate suite names in its copies runs everything")
    fu = next(f for f in ws.reach.files if "/followups/FU-0152-" in f)
    for f, suite in ((fu, RUNBOOK_SUITE), ("development/backlog/stories/PLAT-0023-only-the-suites-that-read-the-change.md", "merge/backlog.test.sh"), ("development/backlog/plans/PLAT-0023.md", "merge/backlog.test.sh")):
        if f not in ws.reach.files:
            fail(f"{f} isn't there any more")
        p = a.make_plan([f], ws, mode_only=False)
        if p.get("suites") != [suite] or p["release"] or p["crates"] or p["edge"]:
            fail(f"{f}: {p}")
    say("Then", "FU-152's file runs the runbook check's suite, a story or a plan the backlog suite, and nothing else")
    if bad := unlisted(a, ws, LISTINGS):
        fail("\n      ".join(["write the folder as join(REPO, \"its/path\") in the call or in a const whose name no line between them has, or give the call a reason in LISTINGS:", *bad]))
    gone = [f for f in a.PATTERN_TABLES if f not in ws.reach.files]
    if gone:
        fail(f"the tables name what isn't there any more: {gone}")
    say("Then", "every call in a script that lists a folder lists one whose changes run it, or has a reason")
    known = 'const dir = join(REPO, "edge/workers/motif-fugue/migrations");\n'
    at = {"js": "development/scripts/tests/deploy/unit/zz.test.mjs", "py": "development/scripts/deploy/zz.py", "gate": "development/scripts/tests/gate/zz.mjs"}
    say("Given", "each way of giving a folder that the check reads, planted in a release script")
    for f, text in READ_FORMS:
        if bad := planted(a, ws, at[f], text.replace("KNOWN", known)):
            fail(f"named, though its files run the script: {text!r}: {bad}")
    say("Then", "none is named")
    say("Given", "other ways, each of which could hide a folder")
    for f, text in UNREAD_FORMS:
        if not planted(a, ws, at[f], text.replace("KNOWN", known)):
            fail(f"not named: {text!r}")
    say("Then", "each is named")
    reason = {(at["js"], "readdirSync(d)"): "one call"}
    for n in (0, 2):
        if len(planted(a, ws, at["js"], "readdirSync(d);\n" * n, reason)) != 1:
            fail(f"a reason for one call, with {n} there, isn't named")
    say("Then", "so is a reason whose call has gone, or is there twice")
    plants = {
        "a folder of a package, in pieces": ("development/scripts/tests/z/l.py", 'files = sorted((ROOT / "edge" / "packages" / "q" / "src").iterdir())\n', "l.py:1 lists a folder, and a change to edge/packages/q/src/"),
        "documents, in a script the suites run": ("development/scripts/lib/l.mjs", 'const dir = join(repo, "requirements");\nreaddirSync(join(repo, "development/backlog/stories"));\n', "l.mjs:2 lists a folder, and a change to development/backlog/stories/X.md"),
    }
    for i, (what, (f, text, want)) in enumerate(plants.items()):
        root, _ = targeted_repo(s, f"p{i}")
        meta = root.parent / f"p{i}-meta.json"
        meta.write_text(json.dumps(metadata(root)))
        if bad := unlisted(a, a.load_workspace(root, str(meta), with_reads=True)):
            fail(f"the fixture fails before the plant: {bad}")
        say("Given", f"a script that lists {what}")
        change(root, {f: text})
        bad = unlisted(a, a.load_workspace(root, str(meta), with_reads=True))
        if len(bad) != 1 or want not in bad[0]:
            fail(f"not named: {bad}")
    say("Then", "each is named, with its line")


# Lines of member files that name development/, infra/ or .github/ in a
# message, not to read it.
MEMBER_MESSAGES = {
    ("edge/packages/a11y-testkit/src/browser/preflight.ts", "run development/scripts/check.sh --only tools"),
    ("edge/packages/a11y-testkit/src/snapshot.ts", "SNAPSHOT_HELP = `development/backlog/stories/"),
    ("edge/workers/fermata/src/domain/sign_in/volume.ts", 'follow "Sign-in emails" in development/runbooks/alerts.md'),
    ("edge/workers/fermata/test/oauth/sign_in_volume_mail.test.ts", 'follow "Sign-in emails" in development/runbooks/alerts.md'),
}
# The same for lines a suite reaches that name an area.
SUITE_MESSAGES = {
    ("development/scripts/backup/copies.mjs", 'WAY_OUT = "See development/runbooks/restore.md'),
    ("development/scripts/backup/lib/last-step.mjs", '". See development/runbooks/restore.md'),
    ("development/scripts/backup/lib/losses.mjs", 'RUNBOOK = "See development/runbooks/restore.md'),
    ("development/scripts/backup/lib/recovery-keys.mjs", 'WAY_OUT = "see development/runbooks/bootstrap.md'),
    ("development/scripts/lib/workflow-policy.mjs", "wrangler is named in a workflow; it runs only through the guard"),
    ("development/scripts/lib/workflow-policy.mjs", "run: may only call development/scripts/deploy/*.sh"),
    ("development/scripts/merge-lane.sh", "watch main's check for the commits above"),
    ("development/scripts/merge-lane.sh", "merging nothing until main is green"),
    ("development/scripts/merge-lane.sh", '"title":"merge-lane lock"'),
    ("development/scripts/numbers.sh", "the steward makes it once with make-ledger"),
    # Not messages, but no read either: the list the shellcheck step checks,
    # which a release plan runs, and a made-up change list.
    ("development/scripts/check.sh", "git ls-files -- 'development/scripts/*.sh'"),
    ("development/scripts/tests/review-map/review-map.test.sh", 'ml.comment("owner", "infra/x.tf'),
}


AREA_PATH = re.compile(r"(?<![\w-])(?:development|infra|\.github/workflows)/[\w.@+/-]*")


def named_areas(a, ws, t: str) -> list[tuple[int, str, str]]:
    """Lines of a file that name an area's path the walk doesn't take as a
    read: (line number, line, path)."""
    folders = "|".join(a.RELEASE_DIRS)
    joined = re.compile(rf"""[\w)\]]\s*[,/]\s*["'](?:\.\./)*(?:(?:development/)?scripts/)?({folders})(?=["'/])""")
    out = []
    for n, line in enumerate((ws.reach.read_text(t) or "").split("\n"), 1):
        if re.match(r"\s*(//|/?\*|#(?!!))", line):
            continue
        code = re.sub(r"\s(?://|#) .*", "", line)
        paths = {m.group(0).rstrip("/.") for m in AREA_PATH.finditer(code)} | {f"development/scripts/{m.group(1)}" for m in joined.finditer(code)}
        for p in sorted(paths):
            if not (a.area_of(p) or a.area_of(p + "/x")) or (t, p) in a.ACCEPTED_READS or (t, p + "/") in a.ACCEPTED_READS:
                continue
            if not any(q == p or q.startswith(p + "/") for q in ws.reach.reads(t)):
                out.append((n, line, p))
    return out


def drift(a, ws, messages=frozenset()) -> list[str]:
    """What reaches an area without being selected by a change to it."""
    out = []
    unfollowed: dict[str, dict[str, None]] = {}
    lines: dict[str, list[tuple[int, str, str]]] = {}
    for x in sorted(ws.suites):
        # The suite, and what its folder holds beside other suites.
        d = a.SUITES + x.split("/")[0] + "/"
        starts = [a.SUITES + x] + [t for t in ws.reach.files if t.startswith(d) and not t.endswith(".test.sh")]
        via = ws.reach.followed(starts)
        for name, area in a.AREAS.items():
            if x in area.suites or x == a.DRIFT_SUITE:
                continue
            hit = sorted(q for q in via if a.area_of(q) == name)
            if hit:
                out.append(f"suite {x} reaches {hit[0]} (from {via[hit[0]]}), and a change to {name} files doesn't run it")
        # Then what the walk can't follow: a line that names an area's path in
        # some other way, or joins a release folder's name to a variable.
        for t in sorted({*starts, *via}):
            if not t.endswith(a.CODE) or a.member_of(t, ws) or a.area_of(t) or t in a.PATH_TABLES or t in a.FIXTURE_NAMES:
                continue
            if t not in lines:
                lines[t] = named_areas(a, ws, t)
            for n, line, p in lines[t]:
                name = a.area_of(p) or a.area_of(p + "/x")
                if x in a.AREAS[name].suites or x == a.DRIFT_SUITE or any(t == f and m in line for f, m in messages):
                    continue
                unfollowed.setdefault(f"{t}:{n} names a {name} file", {})[x] = None
    out += [f"{what} in a way affected.py can't follow, so a change there may not run {', '.join(xs)}" for what, xs in unfollowed.items()]
    # Members are selected by the same walk, so look apart for what it can't
    # follow: a line that names a top folder and gives no path the walk knows.
    top = re.compile(r"""(?:^|[^\w.-])(?:development|infra|\.github)(?=["'`/])""")
    for t in sorted(ws.reach.files):
        m = a.member_of(t, ws)
        text = ws.reach.read_text(t) if m and t.endswith(a.CODE) else None
        if text and "wrangler.json" in text and re.search(r"\b(?:readdir|glob)(?:Sync)?\([^;\n]{0,60}workers", text) and m not in a.WRANGLER_LISTERS:
            out.append(f"{t} lists the Workers and names wrangler.json, so {m} belongs in WRANGLER_LISTERS")
        for n, line in enumerate((text or "").split("\n"), 1):
            code = re.sub(r"\s//.*", "", line)
            if re.match(r"\s*(//|/?\*|#(?!!))", line) or not top.search(code) or any(t == f and x in line for f, x in messages):
                continue
            _, sure = a.mentioned_paths(line, os.path.dirname(t), a.member_root(m, ws))
            found = {p for p, _ in a.built_paths(line, ws.reach.known)} | {p for p in sure if ws.reach.known(p)}
            if not any("/" in p and p.split("/")[0] in a.REPO_TOPS for p in found):
                out.append(f"{t}:{n} names a repo folder in a way affected.py can't follow, so a change there may not check {m}")
    return out


# Calls in the scripts that list a folder this repository's plan can't tell
# from the text, or one whose documents it leaves out: (file, part of the
# line) -> why a change there needs no more than it gets.
LISTINGS: dict[tuple[str, str], str | tuple[int, str]] = {
    ("development/scripts/advisories/advisories.py", "os.listdir(db_root)"): (2, "the fetched advisory database, not the repository"),
    ("development/scripts/backlog-lint.py", "os.scandir(d)"): "the backlog step, which always runs",
    ("development/scripts/backlog-lint.py", "notes.iterdir()"): "the backlog step, which always runs",
    ("development/scripts/backup/drill/restore.mjs", "readdirSync(dir)"): "a Worker's migrations; tests/deploy/unit/restore-drill.test.mjs lists them by name, so a new one runs it",
    ("development/scripts/backup/drill/site.mjs", "readdirSync(dir)"): (2, "a build it just made"),
    ("development/scripts/deploy/lib/workers.mjs", "readdirSync(workersDir)"): "the Workers; adding or removing one runs everything",
    ("development/scripts/edge/bundle.mjs", "readdirSync(out)"): "a build it just made",
    ("development/scripts/edge/console-check.mjs", "readdirSync(dir)"): "the edge-lint step, which always checks the whole of edge/",
    ("development/scripts/edge/console-check.mjs", "readdirSync(top)"): "the edge-lint step, which always checks the whole of edge/",
    ("development/scripts/edge/domain-imports.mjs", "readdirSync(src, { recursive: true })"): "a Worker's own src/; a change there runs that Worker's edge-lint step, which runs this",
    ("development/scripts/edge/test-limit-check.mjs", "readdirSync(dir, { withFileTypes: true })"): "the edge-lint step, which always checks the whole of edge/",
    ("development/scripts/environments/lib/overture.mjs", "readdirSync(dir, { withFileTypes: true })"): "counts the Rust tests for the home page; any number will do",
    ("development/scripts/environments/lib/overture.mjs", "readdirSync(join(root, \"requirements/decisions\"))"): "counts the decisions for the home page; any number will do",
    ("development/scripts/environments/lib/parity.mjs", "readdirSync(dirs[m[1]])"): "whether a decision or follow-up exists; review-and-merge.sh refuses a change that loses one",
    ("development/scripts/environments/lib/tree.mjs", "of readdirSync(dir).sort()"): "the Workers; adding or removing one runs everything",
    ("development/scripts/environments/lib/tree.mjs", "of readdirSync(d)"): "a Worker's assets folder: only a symlink or a _headers, _redirects or similar file there is refused, and the deploy runs this check itself",
    ("development/scripts/environments/wrangler.mjs", "of readdirSync(d)"): "looks for .env files, which are never committed",
    ("development/scripts/infra/lib/queue-use.mjs", "readdirSync(dir, { withFileTypes: true })"): "the Workers, for their Wrangler configs; adding or removing one runs everything, and an edited config runs the release suites",
    ("development/scripts/infra/lib/static-checks.mjs", "readdirSync(dir)"): "walks infra/, a release area",
    ("development/scripts/lib/local_gate.py", "Path(\"/proc\").iterdir()"): "the machine's processes",
    ("development/scripts/lib/number_ledger.py", "(root / d).glob("): "a tool a person runs; the backlog step, which always runs, checks the same entries",
    ("development/scripts/lib/number_ledger.py", "p.glob(\"*.md\")"): "a tool a person runs; the backlog step, which always runs, checks the same entries",
    ("development/scripts/lib/number_ledger.py", "d.glob(f"): "a tool a person runs; the backlog step, which always runs, checks the same entries",
    ("development/scripts/lib/tools.sh", "os.walk(root)"): "a fetched browser, not the repository",
    ("development/scripts/owner-name-check.mjs", "readdirSync(dir)"): "the owner-name step, which always runs",
    ("development/scripts/runbook-check.py", "self.root.glob(pattern)"): "the backlog step, which always runs",
    ("development/scripts/runbook-check.py", "os.walk(root)"): "the backlog step, which always runs",
    ("development/scripts/runbook-check.py", "(root / STORIES).glob(\"*.md\")"): "the backlog step, which always runs",
    ("development/scripts/runbook-check.py", "(root / PR_NOTES).glob(\"*.md\")"): "the backlog step, which always runs",
    ("development/scripts/runbook-check.py", "(root / INCIDENTS).glob(\"*.md\")"): "the backlog step, which always runs",
    ("development/scripts/tests/backlog-lint/proof_cases.py", "copytree(HERE / \"fixtures/base\""): "the suite's own fixtures; a change there runs everything",
    ("development/scripts/tests/deploy/unit/fermata.test.mjs", 'readdirSync(join(REPO, "edge/workers"))'): "the Workers; adding or removing one runs everything",
    ("development/scripts/tests/deploy/unit/fugue.test.mjs", 'readdirSync(join(REPO, "edge/workers"))'): "the Workers; adding or removing one runs everything",
    ("development/scripts/tests/deploy/unit/private-config.test.mjs", "readdirSync(s.dir)"): (2, "the test's own scratch folder, not the repository"),
    ("development/scripts/tests/deploy/unit/repertoire-storage.test.mjs", 'readdirSync(join(REPO, "edge/workers"))'): "the Workers; adding or removing one runs everything",
    ("development/scripts/tests/environments/unit/assets.test.mjs", "cpSync(GOOD, t"): "the suite's own fixtures",
    ("development/scripts/tests/gate/gate.test.sh", "glob.glob(os.path.join(root, pat))"): "the crates' folders; adding or removing one changes Cargo.lock, which runs everything",
    ("development/scripts/tests/gate/gate.test.sh", "os.walk(root)"): "looks for .cargo/ config; a crate or edge package has none, and one elsewhere runs everything",
    ("development/scripts/tests/lockdown/lockdown.test.sh", "os.path.join(migrations, \"*.sql\")"): "$MIGRATIONS, which the script sets to a path the planner reads",
    ("development/scripts/tests/merge-lane/merge-lane.test.sh", 'deploy.rglob("*.mjs")'): "the deploy scripts, a release area; the suite is in its row",
    ("development/scripts/tests/merge-lane/merge-lane.test.sh", 'deploy.rglob("*.sh")'): "the deploy scripts, a release area; the suite is in its row",
    ("development/scripts/tests/workspace/workspace.test.sh", "fs.readdirSync(d,"): (2, "looks for package.json files; a package's own runs everything"),
}
LISTING = r"(?:read_dir|(?:readdir|opendir|r?glob|scandir|cp)(?:Sync)?|iglob|iterdir|listdir|copytree|walk)"
LISTING_CALL = re.compile(rf"(?<!def )(?:\.|\b(?!walk\b|cp\b)){LISTING}\s*\(")
# One of those functions kept under another name, or handed to a call.
LISTING_NAME = re.compile(r"\b(?:readdir(?:Sync)?|opendir(?:Sync)?|globSync|cpSync|rglob|iglob|scandir|iterdir|listdir|copytree|os\.walk)\b(?!\s*\()|\bfrom (?:os|glob) import\b.*\b(?:walk|glob as)\b")
IMPORT = re.compile(r"\s*import \{(?:(?! as )[^}])*\} from ")
NOT_CODE = re.compile(r"\s*(?://|\*(?:[\s/]|$)|/\*(?!.*\*/\s*\S))")
NOT_CODE_HASH = re.compile(r"\s*#")

# The ways to give a folder that unlisted() reads. It reads nothing else: a
# call in any other form is named, so that a new form is a failure to look at
# and not a folder missed in silence.
_WORD = r"[A-Za-z_][\w.]*"
_STRING = r"""(?:"[^"\\{}$]*"|'[^'\\{}$]*')"""
_TEMPLATE = r"`(?:[^`\\{}$]|\$\{\w+\})*`"
_PART = rf"(?:{_STRING}|{_TEMPLATE}|{_WORD})"
# join(REPO, "edge/workers/x", "src") and `${root}/edge/workers/x/src`
JOINED = re.compile(rf"(?:os\.path\.|path\.)?join\(\s*{_WORD}((?:\s*,\s*{_PART})+)\s*\)")
ROOTED = re.compile(r"`\$\{\w+\}/((?:[^`\\{}$]|\$\{\w+\})*)`")
# (ROOT / "edge/workers/x" / "src").glob("*.ts")
DIVIDED = re.compile(rf"(?<![\w.)\]])\(\s*{_WORD}((?:\s*/\s*(?:{_STRING}|{_WORD}))+)\s*\)$")
PATTERN = re.compile(rf"\s*(?:\)|{_STRING}\s*\))")
PARTS = re.compile(rf"({_STRING}|{_TEMPLATE})|({_WORD})")
CONST = r"(\s*)(?:export )?const {name} = (.+?);?\s*"


# Planted alone in a release script: what unlisted() must leave alone, and
# what it must name. KNOWN is a const for a folder the release suites list.
READ_FORMS = [
    ("js", 'readdirSync(join(REPO, "edge/workers/motif-fugue/migrations"));'),
    ("js", 'readdirSync(join(REPO, "edge/workers", "motif-fugue", "migrations"), { withFileTypes: true });'),
    ("js", "readdirSync(`${root}/edge/workers/${w}/migrations`);"),
    ("js", "KNOWNfor (const f of readdirSync(dir).sort()) read(join(dir, f));"),
    ("js", "test(1, () => {\n  KNOWN  if (x) {\n    readdirSync(dir);\n  }\n});"),
    ("js", 'globSync(join(REPO, "edge/workers/*/migrations/**/*.sql"));'),
    ("js", 'readdirSync(join(REPO, "infra/roots", root));'),
    ("js", '// readdirSync(dir)\nimport { readdirSync } from "node:fs";'),
    ("py", 'sorted((ROOT / "edge" / "workers/motif-fugue" / "migrations").glob("*.sql"))'),
    ("py", 'os.listdir(os.path.join(ROOT, "edge/workers/motif-fugue/migrations"))'),
]
UNREAD_FORMS = [
    # the path is split where the planner can't follow, or stops at a package's folder or above it
    ("js", 'readdirSync(join(REPO, "edge/workers", w, "src/shell"));'),
    ("js", 'readdirSync(join(REPO, "edge/workers"));'),
    ("js", 'readdirSync(join(REPO, "edge/workers/motif-fugue"));'),
    ("js", 'const w = join(REPO, "edge/workers/motif-fugue");\nreaddirSync(join(w, "src/shell"));'),
    ("js", 'const w = join(REPO, "edge/workers/motif-fugue");\nreaddirSync(`${w}/src/shell`);'),
    ("js", 'readdirSync(join(REPO, "edge/workers/motif-fugue/migrations", "../src"));'),
    ("js", 'readdirSync(join(REPO, "edge/workers/motif-fugue/migrations") + more);'),
    ("js", 'readdirSync(pick ? join(REPO, "edge/workers/motif-fugue/migrations") : b);'),
    ("js", 'readdirSync(join(REPO, "edge/workers/motif-fugue/nothing"));'),
    ("js", 'readdirSync(\n  join(REPO, "edge/workers/motif-fugue/src"),\n);'),
    # a script outside the release area, for a folder only release scripts read
    ("gate", 'readdirSync(join(REPO, "edge/workers/motif-fugue/migrations"));'),
    # a glob no form here reads, or one that says where it starts elsewhere
    ("js", 'globSync(join(REPO, "edge/workers/*/src/**/*.ts"));'),
    ("js", 'globSync(join(REPO, "edge/workers/{motif-fugue,cadence}/migrations"));'),
    ("js", 'globSync("migrations/*.sql", { cwd: join(REPO, "edge/workers/motif-fugue") });'),
    # a name that also holds a known folder
    ("js", "KNOWNconst names = (dir) => readdirSync(dir);"),
    ("js", "KNOWNconst names = (\n  dir,\n) => readdirSync(dir);"),
    ("js", "KNOWNconst names = (dir, o = opts()) => readdirSync(dir);"),
    ("js", "KNOWNconst x = {\n  list(dir) {\n    return readdirSync(dir);\n  },\n};"),
    ("js", "KNOWNconst f = ({\n  dir,\n}) => readdirSync(dir);"),
    ("js", "KNOWNfor (const dir of dirs) readdirSync(dir);"),
    ("js", "KNOWNconst dir: string = other;\nreaddirSync(dir);"),
    ("js", "KNOWNreaddirSync(pick ? dir : other);"),
    ("js", 'let dir = join(REPO, "edge/workers/motif-fugue/migrations");\nreaddirSync(dir);'),
    ("js", "test(1, () => {\n  KNOWN});\ntest(2, () => {\n  readdirSync(dir);\n});"),
    # Python's variables
    ("py", 'd = ROOT / "edge/workers/motif-fugue/migrations"\nd: Path = other\nd.glob("*")'),
    ("py", 'd = ROOT / "edge/workers/motif-fugue/migrations"\nd, e = pair\nd.iterdir()'),
    ("py", 'names = lambda d: os.listdir(d)'),
    ("py", 'files = [*d.rglob("*.ts")]'),
    ("py", '*d.rglob("*.ts"),'),
    ("py", '(ROOT / "edge/workers/motif-fugue/migrations").glob("../src/*")'),
    ("py", 'Path(ROOT / "edge/workers/motif-fugue/migrations").parent.iterdir()'),
    ("py", "shutil.copytree(src, dst)"),
    # the function under another name
    ("js", 'import { readdirSync as list } from "node:fs";'),
    ("js", "const list = fs.readdirSync;"),
    ("py", "names = map(os.listdir, dirs)"),
    ("py", "from os import walk"),
    ("py", "from glob import glob as g"),
]


def planted(a, ws, path: str, text: str, reasons=None) -> list[str]:
    """What unlisted() says of one script's text, with the reads of `ws`."""
    reach = types.SimpleNamespace(files={*ws.reach.files, path}, read_text=lambda p: text if p == path else "")
    return unlisted(a, types.SimpleNamespace(**{**vars(ws), "reach": reach, "crate_by_dir": ws.crate_by_dir}), reasons)


def written(text: str) -> str | None:
    """The path at the start of a call's arguments, its variables as ${name},
    when it is one of the forms above and is all of the first argument."""
    for form in (JOINED, ROOTED):
        if (m := form.match(text)) and re.match(r"\s*(?:$|[,)])", text[m.end():]):
            return parts_of(m.group(1)) if form is JOINED else m.group(1)
    return None


def parts_of(text: str) -> str:
    return "/".join(a[1:-1].strip("/") if a else f"${{{b.replace('.', '_')}}}" for a, b in PARTS.findall(text))


def held(name: str, at: int, lines: list[str], before: str) -> str | None:
    """The path of a JavaScript constant a call lists. The nearest line above
    that has the name must be the one that sets it, in a block still open at
    the call, so a parameter, a loop or an outer variable of the same name is
    never taken for it."""
    word = re.compile(rf"(?<![\w$]){name}(?![\w$])")
    if word.search(before):
        return None
    for i in range(at - 1, -1, -1):
        if word.search(lines[i]):
            m = re.fullmatch(CONST.format(name=name), lines[i])
            inside = m and all(len(x) - len(x.lstrip()) >= len(m.group(1)) for x in lines[i:at + 1] if x.strip())
            return written(m.group(2)) if inside else None
    return None


def listed_by(line: str, m: re.Match, at: int, lines: list[str]) -> str | None:
    """The folder a call lists, as a path from the repository's root, or None
    when it isn't written in a form this check reads."""
    before, args = line[: m.start()], line[m.end():]
    if m.group(0).startswith(".") and (d := DIVIDED.search(before)):
        found = PATTERN.match(args)
        return parts_of(d.group(1)) if found and ".." not in found.group(0) else None
    if one := re.match(r"\s*([A-Za-z_]\w*)\s*[,)]", args):
        return held(one.group(1), at, lines, before)
    return written(args.lstrip())


def unlisted(a, ws, reasons=None) -> list[str]:
    """Each call in a script that lists a folder, unless it is in a form this
    check can read in full and every file in that folder runs what lists it.
    It reads the folder itself, apart from the planner, so what the planner
    counts is compared with what the call lists. A call it can't read, or a
    listing function used under another name, needs a reason."""
    reasons = {} if reasons is None else reasons
    out, excused = [], collections.Counter()
    listed = a.Listed(ws, ws.reach.files)
    for t in sorted(ws.reach.files):
        if not t.startswith("development/scripts/") or not t.endswith(a.CODE) or t in a.PATH_TABLES or t in a.PATTERN_TABLES:
            continue
        reads = ws.script_reads if a.is_release_script(t) else ws.beyond_release
        suites = a.suites_of(t, ws) if t.startswith(a.SUITES) else set()
        lines = (ws.reach.read_text(t) or "").split("\n")
        for i, x in enumerate(lines):
            if NOT_CODE.match(x) or (t.endswith((".sh", ".py")) and NOT_CODE_HASH.match(x)):
                continue
            calls = list(LISTING_CALL.finditer(x))
            named = LISTING_NAME.search(x) and not IMPORT.match(x)
            if not calls and not named:
                continue
            if mine := [k for k in reasons if k[0] == t and k[1] in x]:
                excused[mine[0]] += len(calls)
                continue
            if named:
                out.append(f"{t}:{i + 1} uses a function that lists folders in a way this check can't read: {x.strip()[:120]}")
            for m in calls:
                p = listed_by(x, m, i, lines)
                files = listed.matching(p) if p else set()
                if not files:
                    out.append(f"{t}:{i + 1} lists a folder this check can't tell, so a change there may not run what lists it: {x.strip()[:120]}")
                    continue
                # infra/, workflows and the scripts themselves: drift's to judge.
                missed = [
                    f for f in files
                    if (a.member_of(f, ws) and not a.is_wrangler_config(f) and f not in reads)
                    or (a.classify(f, ws)[0] == a.DOCS and not ws.suite_reads.get(f, set()) & suites)
                ]
                if missed:
                    out.append(f"{t}:{i + 1} lists a folder, and a change to {min(missed)} doesn't run what lists it")
    # A reason is for the calls it was written for, not for the next one like them.
    for k, why in reasons.items():
        n = why[0] if isinstance(why, tuple) else 1
        if excused[k] != n:
            out.append(f"LISTINGS gives {k[0]}: {k[1]} a reason for {n} call(s) and there are {excused[k]}")
    return out


# Ways a suite reaches an area, each planted alone: (what, z.test.sh, other
# files, the file the drift scenario must name).
Z = "development/scripts/tests/z/z.test.sh"
SHELL_ROOT = 'HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"\nROOT="$(cd "$HERE/../../../.." && pwd)"\n'
SUITE_PLANTS = [
    ("through a variable its lib.sh sets", 'source "$HERE/lib.sh"\nbash "$SCRIPTS/deploy/lib/d.mjs"\n',
     {"development/scripts/tests/z/lib.sh": SHELL_ROOT + 'SCRIPTS="$ROOT/development/scripts"\n'}, "development/scripts/deploy/lib/d.mjs"),
    ("through its own variable", SHELL_ROOT + 'S="$ROOT/development/scripts"\ncat "$S/deploy/lib/d.mjs"\n', {}, "development/scripts/deploy/lib/d.mjs"),
    ("through a variable of a script it runs", '"$ROOT/development/scripts/lib/r.sh"\n',
     {"development/scripts/lib/r.sh": 'S="$(cd "$(dirname "$0")/.." && pwd)"\ncat "${S}/deploy/lib/d.mjs"\n'}, "development/scripts/deploy/lib/d.mjs"),
    ("a folder", 'grep -rq x "$ROOT/development/runbooks"\n', {}, "development/runbooks/r.md"),
    ("a glob", 'cat "$ROOT"/development/runbooks/*.md\n', {}, "development/runbooks/r.md"),
    ("a folder that holds an area", 'cp -R "$ROOT/development" "$t/"\n', {}, "development/"),
    ("a whole area", 'cp -R "$ROOT/infra" "$t/"\n', {}, "infra/main.tf"),
    ("a release workflow", 'cat "$ROOT/.github/workflows/deploy.yml"\n', {}, ".github/workflows/deploy.yml"),
    ("with the quote closed early", 'cat "$ROOT"/development/runbooks/r.md\n', {}, "development/runbooks/r.md"),
    ("with Python's /", 'python3 "$ROOT/development/scripts/tests/z/c.py"\n',
     {"development/scripts/tests/z/c.py": 'P = ROOT / "development" / "runbooks"\n'}, "development/runbooks/r.md"),
    ("with a template literal", 'node "$ROOT/development/scripts/tests/z/t.mjs"\n',
     {"development/scripts/tests/z/t.mjs": "read(`${root}/development/runbooks/r.md`);\n"}, "development/runbooks/r.md"),
    ("a folder by URL", 'node "$ROOT/development/scripts/tests/z/u.mjs"\n',
     {"development/scripts/tests/z/u.mjs": 'readdirSync(new URL("../../../runbooks/", import.meta.url));\n'}, "development/runbooks/r.md"),
]


def security_given_a_suite_or_member_that_starts_to_read_an_area_that_would_not_select_it_then_the_drift_test_names_it(s: Path):
    a = load()
    say("Given", "this repository")
    ws = a.load_workspace(ROOT, None, with_reads=True)
    if bad := drift(a, ws, MEMBER_MESSAGES | SUITE_MESSAGES):
        fail("\n      ".join(["add the suite to its area's row in affected.py, or give the read a reason there (ACCEPTED_READS):", *bad]))
    # Suites the walk doesn't find: they read an area as committed or through
    # git, so only this list keeps them in their rows.
    for name, x in (("release", "hygiene/repo.test.sh"), ("release", "runbook-check/runbook-check.test.sh"), ("runbook", "backlog-lint/backlog-lint.test.sh")):
        if x not in a.AREAS[name].suites:
            fail(f"{x} left the {name} row")
    gone = [x for area in a.AREAS.values() for x in area.suites if x not in ws.suites]
    gone += [f for area in a.AREAS.values() for f in area.files if f not in ws.reach.files]
    gone += [f for f in (*a.PATH_TABLES, *a.RELEASE_READERS, *a.FIXTURE_NAMES) if f not in ws.reach.files]
    gone += [f for pair in a.ACCEPTED_READS for f in pair if not ws.reach.known(f.rstrip("/"))]
    gone += [m for m in a.WRANGLER_LISTERS if m.split(":", 1)[1] not in ws.edge]
    gone += [f"{f}: {m}" for f, m in MEMBER_MESSAGES | SUITE_MESSAGES if m not in (ws.reach.read_text(f) or "")]
    if gone:
        fail(f"affected.py or this file names what isn't there any more: {gone}")
    say("Then", "no suite outside an area's row reaches a file in it, every suite's and member's read can be followed, and the tables name only what exists")
    plants = {
        "a suite that reads a runbook": ({"development/scripts/tests/z/z.test.sh": 'cat "$ROOT/development/runbooks/r.md"\n'}, "suite z/z.test.sh reaches development/runbooks/r.md"),
        "a suite that reaches a release file through a script it runs": (
            {"development/scripts/tests/z/z.test.sh": '"$ROOT/development/scripts/lib/e.mjs"\n', "development/scripts/lib/e.mjs": 'import "../deploy/lib/d.mjs";\n'},
            "suite z/z.test.sh reaches development/scripts/deploy/lib/d.mjs"),
        **{f"a suite that reads {what}": ({Z: text, **more}, f"suite z/z.test.sh reaches {hit}") for what, text, more, hit in SUITE_PLANTS},
        "a suite that names a runbook in a way the walk can't follow": ({Z: 'cd "$ROOT"\ncat development/runbooks/r.md\n'}, f"{Z}:2 names a runbook file"),
        "a suite that joins a scripts folder's variable to a release folder": (
            {Z: 'node "$ROOT/development/scripts/tests/z/j.mjs"\n', "development/scripts/tests/z/j.mjs": 'read(join(SCRIPTS, "deploy", f));\n'},
            "development/scripts/tests/z/j.mjs:1 names a release file"),
        "a member that reads every Worker's config": ({"edge/workers/k/test/c.ts": 'readdirSync(join(edge, "workers")).map((d) => read(join(w, d, "wrangler.jsonc")));\n'}, "edge/workers/k/test/c.ts lists the Workers and names wrangler.json"),
        "a member whose path can't be followed": ({"edge/workers/k/test/t.ts": 'const root = join(repo, "development");\n'}, "edge/workers/k/test/t.ts:1 names a repo folder"),
    }
    for i, (what, (files, want)) in enumerate(plants.items()):
        root, _ = targeted_repo(s, f"p{i}")
        fresh = lambda: a.load_workspace(root, str(meta), with_reads=True)  # noqa: E731
        meta = root.parent / f"p{i}-meta.json"
        meta.write_text(json.dumps(metadata(root)))
        if bad := drift(a, fresh()):
            fail(f"the fixture drifts before the plant: {bad}")
        say("Given", what)
        change(root, files)
        bad = drift(a, fresh())
        if len(bad) < 1 or not any(want in b for b in bad):
            fail(f"not named: {bad}")
    say("Then", "each is named, with the file")
    for what, text in (("folder with a last slash", 'readdirSync(new URL("../../../../development/scripts/deploy/", import.meta.url));\n'), ("whole", 'import "../../../../development/scripts/deploy/lib/d.mjs";\n'), ("in pieces", 'join(repo, "development", "scripts", "deploy", "lib", f);\n'), ("from edge/", 'join(edge, "../development/scripts/deploy/lib/d.mjs");\n')):
        root, _ = targeted_repo(s, "member-" + re.sub(r"\W", "-", what))
        change(root, {"edge/workers/k/test/t.ts": text})
        base = git(root, "rev-parse", "HEAD").strip()
        change(root, {"development/scripts/deploy/lib/d.mjs": "// changed\n"})
        expect_targeted(plan(root, base), ("release",), [], ["packages/q", "workers/k"])
    for what, text, touched in (
        ("infra", 'readdirSync(new URL("../../../../infra/", import.meta.url));\n', "infra/main.tf"),
        ("workflows", 'readdirSync(new URL("../../../../.github/workflows/", import.meta.url));\n', ".github/workflows/deploy.yml"),
    ):
        root, _ = targeted_repo(s, f"member-lists-{what}")
        change(root, {"edge/workers/k/test/t.ts": text})
        base = git(root, "rev-parse", "HEAD").strip()
        change(root, {touched: "# changed\n"})
        expect_targeted(plan(root, base), ("release",), [], ["workers/k"])
    say("Then", "and a member that starts to read a release file, by a whole path or in pieces, is checked when it changes")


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
