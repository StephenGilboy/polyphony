"""PLAT-0024 scenarios for the threat model's proofs (threat-proofs.py),
run through the backlog lint's own command line. Each case copies the base
fixture, writes a few files, runs the lint with --root and looks for the
finding that names the boundary, the guard and the file, so a refusal for
some other reason can't pass. Run by backlog-lint.test.sh.
Usage: python3 -I proof_cases.py [case ...]"""

from __future__ import annotations

import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[3]
LINT = REPO / "development/scripts/backlog-lint.py"

MODEL = "development/threat-model.md"
PROOFS = "development/threat-proofs.toml"
TEST = "edge/workers/demo/test/security.test.ts"
MJS = "development/scripts/tests/demo/unit/demo.test.mjs"
RUST = "crates/demo/src/limits.rs"
LIVE = "development/live/demo/index.mjs"
WRANGLER = "edge/workers/demo/wrangler.jsonc"
ROOT_TF = "infra/roots/demo/main.tf"
MODULE_TF = "infra/modules/demo-limit/main.tf"

TITLE = "given a token past its time, then it is refused"


def model(*boundaries: str) -> str:
    rows = "".join(f"| {b} | Internet → Demo | Requests | flooding | A limit |\n" for b in boundaries)
    return f"# Threat model\n\n## Trust boundaries\n\n| # | Boundary | Crosses it | Main threats | Guarded by |\n| --- | --- | --- | --- | --- |\n{rows}\n## Accepted risks\n"


def entry(boundary: str = "B1", guard: str = "expired tokens", **fields: str) -> str:
    lines = [f"[[{boundary}]]", f"guard = {quoted(guard)}"]
    return "\n".join(lines + [f"{k} = {quoted(v)}" for k, v in fields.items()]) + "\n"


def quoted(s: str) -> str:
    return '"' + s.replace("\\", "\\\\").replace('"', '\\"').replace("\n", "\\n") + '"'


def test_entry(path: str = TEST, name: str = TITLE) -> str:
    return entry(test=path, name=name)


def followup(status: str, number: str = "0007") -> dict[str, str]:
    return {
        f"development/backlog/followups/FU-{number}-a-gap.md": f'---\nid: FU-{int(number):03d}\npicked_up_by: "TST-0002"\nstatus: "{status}"\n---\n\nA gap.\n'
    }


class Proofs(unittest.TestCase):
    def setUp(self) -> None:
        self.dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.dir.cleanup)
        self.root = Path(self.dir.name) / "repo"
        shutil.copytree(HERE / "fixtures/base", self.root)

    def write(self, files: dict[str, str]) -> None:
        for rel, text in files.items():
            p = self.root / rel
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_text(text, encoding="utf-8")

    def lint(self) -> tuple[int, list[str]]:
        run = subprocess.run([sys.executable, "-I", str(LINT), "--root", str(self.root)], capture_output=True, text=True, check=False)
        self.assertEqual(run.stderr, "")
        return run.returncode, run.stdout.splitlines()

    def clean(self, files: dict[str, str]) -> None:
        self.write(files)
        self.assertEqual(self.lint(), (0, []))

    def finds(self, files: dict[str, str], *words: str) -> None:
        """Exit 1, with one finding on the proofs that holds all the words."""
        self.write(files)
        code, lines = self.lint()
        hits = [x for x in lines if x.startswith(f"{PROOFS}: ") and all(w in x for w in words)]
        self.assertEqual(code, 1, lines)
        self.assertTrue(hits, f"no finding holds {words}: {lines}")

    def config(self, setting: str, environment: str = "production") -> str:
        return entry(config=WRANGLER, environment=environment, setting=setting)

    # ------------------------------------------------ every boundary, both ways

    def test_given_a_boundary_with_no_entry_then_it_is_named(self) -> None:
        self.finds({MODEL: model("B1", "B2")}, "B2", "no entry")

    def test_given_an_entry_for_no_boundary_then_it_is_named(self) -> None:
        self.finds({PROOFS: entry("B9", rust=RUST, name="x")}, "B9", "isn't a boundary")

    def test_given_no_threat_model_or_no_proofs_then_the_lint_does_not_pass(self) -> None:
        for gone in (MODEL, PROOFS):
            with self.subTest(gone):
                kept = (self.root / gone).read_text(encoding="utf-8")
                (self.root / gone).unlink()
                run = subprocess.run([sys.executable, "-I", str(LINT), "--root", str(self.root)], capture_output=True, text=True, check=False)
                self.assertEqual(run.returncode, 2)
                self.assertIn(gone, run.stderr)
                self.write({gone: kept})

    def test_given_a_model_whose_table_has_no_boundary_then_it_is_a_finding(self) -> None:
        self.finds({MODEL: "# Threat model\n", PROOFS: ""}, "no boundary")

    def test_given_a_boundary_row_that_is_not_a_plain_number_then_it_is_a_finding(self) -> None:
        for odd in ("**B2**", "[B2](#b2)", "B2a", ""):
            with self.subTest(odd):
                self.finds({MODEL: model("B1", odd)}, "write a boundary's row")

    def test_given_a_boundary_still_to_come_then_it_needs_no_entry_but_may_not_have_one(self) -> None:
        base = (self.root / PROOFS).read_text(encoding="utf-8")
        self.clean({MODEL: model("B1", "B2"), PROOFS: 'still_to_come = ["B2"]\n' + base})
        self.finds({PROOFS: 'still_to_come = ["B1", "B2"]\n' + base}, "B1", "still_to_come")
        self.finds({PROOFS: 'still_to_come = ["B2", "B7"]\n' + base}, "B7", "isn't a boundary")

    def test_given_an_entry_with_a_missing_or_unknown_field_then_it_is_a_finding(self) -> None:
        self.finds({PROOFS: "[[B1]]\nguard = \"a\"\n"}, "B1", "one of test, rust, live, config or unproven")
        self.finds({PROOFS: entry(test=TEST, unproven="FU-007", name="x")}, "one of test, rust, live, config or unproven")
        self.finds({PROOFS: entry(test=TEST)}, "name")
        self.finds({PROOFS: entry(test=TEST, name="x", note="y")}, "note")
        self.finds({PROOFS: f"[[B1]]\ntest = {quoted(TEST)}\nname = \"x\"\n"}, "B1", "guard")
        self.finds({PROOFS: "[[B1]\n"}, "TOML")
        self.finds({PROOFS: "[B1]\nguard = \"a\"\n"}, "B1", "[[B1]]")

    # ------------------------------------------------------------------- tests

    def test_given_a_test_with_the_named_title_then_it_is_found(self) -> None:
        for path in (TEST, MJS):
            with self.subTest(path):
                self.clean({PROOFS: test_entry(path), path: f'it("{TITLE}", async () => {{}});\n'})

    def test_given_a_title_written_another_way_then_it_is_still_found(self) -> None:
        forms = {
            "single quotes": f"test('{TITLE}', () => {{}});",
            "a template with nothing in it": f"it(`{TITLE}`, () => {{}});",
            "concurrent": f'it.concurrent("{TITLE}", () => {{}});',
            "a table": f'it.each([["a", (1)], ["b", 2]] as const)("{TITLE}", () => {{}});',
            "a typed table": f'it.each<{{ a: string }}>([{{ a: "x" }}])("{TITLE}", () => {{}});',
            "after a regular expression with a quote": f"const q = /[\"'/]/g;\nit(\"{TITLE}\", () => {{}});",
            "after a division": f'const n = a / b; const m = "/";\nit("{TITLE}", () => {{}});',
        }
        for what, text in forms.items():
            with self.subTest(what):
                self.clean({PROOFS: test_entry(), TEST: text + "\n"})

    def test_given_a_table_title_then_its_placeholders_are_part_of_the_name(self) -> None:
        self.clean({PROOFS: test_entry(name="then %s is refused"), TEST: 'it.each(["a"])("then %s is refused", () => {});\n'})

    def test_given_an_escaped_title_then_the_name_is_what_it_says(self) -> None:
        self.clean({PROOFS: test_entry(name='says "no" \u0435'), TEST: 'it("says \\"no\\" \\u0435", () => {});\n'})

    def test_given_a_renamed_or_deleted_test_then_it_names_the_boundary_guard_and_file(self) -> None:
        self.finds({PROOFS: test_entry(), TEST: 'it("another title", () => {});\n'}, "B1", "expired tokens", TEST, "no test")
        (self.root / TEST).unlink()
        self.finds({}, "B1", "expired tokens", TEST, "isn't there")

    def test_given_a_refused_edit_then_the_finding_says_who_merges_a_fix_pr(self) -> None:
        self.finds({PROOFS: test_entry(), TEST: 'it("another title", () => {});\n'}, "needs-owner")

    def test_given_two_tests_with_the_title_then_it_is_a_finding(self) -> None:
        self.finds({PROOFS: test_entry(), TEST: f'it("{TITLE}", () => {{}});\n' * 2}, TEST, "2 tests")

    def test_given_a_title_that_begins_another_then_only_the_whole_one_counts(self) -> None:
        self.clean({PROOFS: test_entry(), TEST: f'it("{TITLE}", () => {{}});\nit("{TITLE} at once", () => {{}});\n'})
        self.finds({TEST: f'it("{TITLE} at once", () => {{}});\n'}, "no test")

    def test_given_the_title_only_in_a_comment_a_string_or_a_describe_then_it_is_no_proof(self) -> None:
        for text in (
            f'// it("{TITLE}", () => {{}});',
            f'/* it("{TITLE}", () => {{}}); */',
            f"const code = `it(\"{TITLE}\", () => {{}});`;",
            f'const title = "{TITLE}";',
            f'describe("{TITLE}", () => {{}});',
            f'console.log("{TITLE}");',
        ):
            with self.subTest(text):
                self.finds({PROOFS: test_entry(), TEST: text + "\n"}, TEST, "no test")

    def test_given_a_title_also_in_a_comment_then_the_comment_does_not_count(self) -> None:
        self.clean({PROOFS: test_entry(), TEST: f'// "{TITLE}"\nit("{TITLE}", () => {{}});\n'})

    def test_given_a_file_that_skips_focuses_or_defers_any_test_then_it_is_no_proof(self) -> None:
        good = f'it("{TITLE}", () => {{}});\n'
        for other in (
            'it.skip("x", () => {});',
            'it.skipIf(slow)("x", () => {});',
            'it.runIf(fast)("x", () => {});',
            'it.todo("x");',
            'it.only("x", () => {});',
            'it.fails("x", () => {});',
            'it.concurrent.skip("x", () => {});',
            'it["skip"]("x", () => {});',
            "const later = it.skip;",
            'test("x", { skip: true }, () => {});',
            'test("x", { timeout: 5, skip: "slow" }, () => {});',
            'test("x", { "todo": true }, () => {});',
            'test("x", { only: true }, () => {});',
            'it("x", { fails: true }, () => {});',
            'test("x", (t) => { t.skip(); });',
            'it("x", ({ skip }) => { skip(); });',
            'import { skip } from "node:test";',
        ):
            with self.subTest(other):
                self.finds({PROOFS: test_entry(), TEST: good + other + "\n"}, "B1", TEST, "skips, focuses or defers")

    def test_given_a_test_with_a_title_and_no_body_then_nothing_in_its_file_is_a_proof(self) -> None:
        good = f'it("{TITLE}", () => {{}});\n'
        for other in (
            'it("x");',
            'test("x",);',
            'it(`x ${y}`);',
            'it("x", { timeout: 5 });',
            'it("x", undefined, 5);',
            'it.concurrent("x");',
            'it.each([1, 2])("x %s");',
        ):
            with self.subTest(other):
                self.finds({PROOFS: test_entry(), TEST: good + other + "\n"}, "B1", TEST, "skips, focuses or defers")
        self.finds({PROOFS: test_entry(), TEST: f'it("{TITLE}");\n'}, "B1", TEST, "skips, focuses or defers")

    def test_given_a_body_written_another_way_then_the_test_still_counts(self) -> None:
        for body in ("shared", "{ timeout: 5 }, () => {}", "async function () {}", "check(1, 2)", "() => {}, 5"):
            with self.subTest(body):
                self.clean({PROOFS: test_entry(), TEST: f'it("{TITLE}", {body});\n'})

    def test_given_a_test_inside_a_skipped_describe_then_it_is_no_proof(self) -> None:
        self.finds({PROOFS: test_entry(), TEST: f'describe.skip("all", () => {{\n  it("{TITLE}", () => {{}});\n}});\n'}, "skips, focuses or defers")

    def test_given_skip_as_an_ordinary_word_then_the_file_still_counts(self) -> None:
        self.clean({
            PROOFS: test_entry(),
            TEST: f'// it.skip is refused\nconst f = (text: string, skip: readonly string[]) => skip.length;\nconst why = "it.skip";\nit("{TITLE}", () => {{}});\n',
        })

    # -------------------------------------------------------------------- Rust

    def rust(self, body: str) -> dict[str, str]:
        return {PROOFS: entry(rust=RUST, name="a_late_token_is_refused"), RUST: body}

    def test_given_a_rust_test_with_the_name_then_it_is_found(self) -> None:
        for body in (
            "#[test]\nfn a_late_token_is_refused() {}\n",
            "#[test]\n#[should_panic(expected = \"]\")]\nfn a_late_token_is_refused() {}\n",
            "proptest! {\n    /// words\n    #[test]\n    fn a_late_token_is_refused(n in 0u8..9) {}\n}\n",
            "fn f<'a>(x: &'a str) -> char { '\"' }\n#[test]\nfn a_late_token_is_refused() {}\n",
            "const R: &str = r#\"a \" quote\"#;\n#[test]\nfn a_late_token_is_refused() {}\n",
        ):
            with self.subTest(body):
                self.clean(self.rust(body))

    def test_given_a_rust_function_that_is_no_test_then_it_is_no_proof(self) -> None:
        for body in (
            "fn a_late_token_is_refused() {}\n",
            "// #[test]\n// fn a_late_token_is_refused() {}\n",
            "/* outer /* inner */\n#[test]\nfn a_late_token_is_refused() {}\n*/\n",
            "const T: &str = r#\"\n#[test]\nfn a_late_token_is_refused() {}\n\"#;\n",
            "#[test]\nfn a_late_token_is_refused_twice() {}\n",
        ):
            with self.subTest(body):
                self.finds(self.rust(body), "B1", RUST, "no test")

    def test_given_a_rust_file_with_an_ignored_test_then_it_is_no_proof(self) -> None:
        good = "#[test]\nfn a_late_token_is_refused() {}\n"
        for other in ("#[test]\n#[ignore]\nfn x() {}\n", '#[test]\n#[ignore = "slow"]\nfn x() {}\n', "#[test]\n#[cfg_attr(windows, ignore)]\nfn x() {}\n"):
            with self.subTest(other):
                self.finds(self.rust(good + other), RUST, "ignored")

    # ---------------------------------------------------------- live scenarios

    BUILT = 'const scenario = (name, title, run) => ({ id: `demo.${name}`, title, run });\n'

    def live(self, id_: str, body: str) -> dict[str, str]:
        return {PROOFS: entry(live=LIVE, id=id_), LIVE: body}

    def test_given_a_live_id_written_whole_then_it_is_found(self) -> None:
        self.clean(self.live("demo.late", 'export default [{ id: "demo.late", run }];\n'))

    def test_given_a_live_id_the_file_builds_then_it_is_found_where_it_is_defined(self) -> None:
        self.clean(self.live("demo.late", self.BUILT + 'export default [\n  scenario(\n    "late",\n    "a title",\n    run),\n  { "late": "late" },\n];\n'))
        self.clean(self.live("demo.late", 'function step(name, key) {\n  return { id: `demo.${name}`, key };\n}\nexport default [step("late", "late")];\n'))

    def test_given_a_live_id_of_another_files_prefix_then_it_is_no_proof(self) -> None:
        self.finds(self.live("other.late", self.BUILT + 'export default [scenario("late", "t", run)];\n'), "B1", LIVE, "other.late")

    def test_given_a_live_id_gone_doubled_or_in_a_comment_then_it_is_no_proof(self) -> None:
        self.finds(self.live("demo.late", self.BUILT + 'export default [scenario("later", "t", run)];\n'), "no scenario")
        self.finds(self.live("demo.late", self.BUILT + '// scenario("late", "t", run)\nexport default [];\n'), "no scenario")
        self.finds(self.live("demo.late", self.BUILT + 'export default [scenario("late", "t", run), scenario("late", "u", run)];\n'), "2 scenarios")

    # ---------------------------------------------------------------- settings

    WRANGLER_TEXT = """{
  // "compatibility_flags": ["in_a_comment"],
  "workers_dev": false,
  "compatibility_flags": ["strict"],
  "ratelimits": [{ "name": "IP_LIMIT", "simple": { "limit": 5 } }],
  "env": {
    "staging": { "workers_dev": false, "compatibility_flags": ["strict"], "ratelimits": [{ "name": "IP_LIMIT" }] },
    "production": { "workers_dev": false, "compatibility_flags": ["strict"], "ratelimits": [{ "name": "IP_LIMIT" }], },
  },
}
"""

    def test_given_a_setting_of_the_environment_then_it_is_found(self) -> None:
        for setting in ("workers_dev = false", "compatibility_flags[strict]", "ratelimits[name=IP_LIMIT]"):
            for environment in ("local", "staging", "production"):
                with self.subTest(setting=setting, environment=environment):
                    self.clean({PROOFS: self.config(setting, environment), WRANGLER: self.WRANGLER_TEXT})

    def test_given_a_setting_removed_from_production_only_then_stagings_does_not_stand_in(self) -> None:
        line = '"production": { "workers_dev": false, "compatibility_flags": ["strict"], '
        for setting, left in (("compatibility_flags[strict]", '"production": { "workers_dev": false, '), ("workers_dev = false", '"production": { "workers_dev": true, "compatibility_flags": ["strict"], ')):
            with self.subTest(setting):
                self.assertIn(line, self.WRANGLER_TEXT)
                text = self.WRANGLER_TEXT.replace(line, left)
                self.finds({PROOFS: self.config(setting), WRANGLER: text}, "B1", WRANGLER, "production", setting)
                self.clean({PROOFS: self.config(setting, "staging"), WRANGLER: text})

    def test_given_a_setting_only_in_a_comment_then_it_is_no_proof(self) -> None:
        self.finds({PROOFS: self.config("compatibility_flags[in_a_comment]", "local"), WRANGLER: self.WRANGLER_TEXT}, WRANGLER, "in_a_comment")

    def test_given_a_setting_with_a_number_or_no_value_then_it_is_refused(self) -> None:
        for setting in ("ratelimits[name=IP_LIMIT].simple.limit = 5", "workers_dev", "workers_dev =", "a b", ""):
            with self.subTest(setting):
                self.finds({PROOFS: self.config(setting, "local"), WRANGLER: self.WRANGLER_TEXT}, "B1", "setting")

    def test_given_no_or_an_unknown_environment_then_it_is_refused(self) -> None:
        self.finds({PROOFS: entry(config=WRANGLER, setting="workers_dev = false"), WRANGLER: self.WRANGLER_TEXT}, "environment")
        self.finds({PROOFS: self.config("workers_dev = false", "prod"), WRANGLER: self.WRANGLER_TEXT}, "prod")

    def test_given_a_config_with_a_key_twice_then_it_is_refused(self) -> None:
        self.finds({PROOFS: self.config("workers_dev = false", "local"), WRANGLER: '{ "workers_dev": true, "workers_dev": false }\n'}, WRANGLER, "twice")

    TF = """# enforced = true
terraform {
  encryption {
    state {
      method   = method.aes
      enforced = true # always
    }
    plan {
      enforced = true
    }
  }
}

module "rate_limit" {
  source = "../../modules/demo-limit"
  note   = "a } in a string, ${join("}", ["{"])}"
  path   = "/mcp"
}
"""

    def tf(self, block: str, line: str, text: str | None = None) -> dict[str, str]:
        return {PROOFS: entry(config=ROOT_TF, block=block, line=line), ROOT_TF: self.TF if text is None else text}

    def test_given_a_line_in_a_tf_block_then_it_is_found_there_only(self) -> None:
        self.clean(self.tf("terraform > encryption > state", "enforced = true"))
        self.clean(self.tf("terraform > encryption > state", "method = method.aes"))
        self.clean(self.tf('module "rate_limit"', 'path = "/mcp"'))
        gone = self.TF.replace("      enforced = true # always\n", "      # enforced = true\n")
        self.finds(self.tf("terraform > encryption > state", "enforced = true", gone), "B1", ROOT_TF, "enforced = true")
        self.finds(self.tf('module "rate_limit"', "enforced = true"), ROOT_TF)

    def test_given_a_tf_block_gone_or_doubled_then_it_is_a_finding(self) -> None:
        self.finds(self.tf('module "other"', 'path = "/mcp"'), ROOT_TF, 'module "other"')
        self.finds(self.tf('module "rate_limit"', 'path = "/mcp"', self.TF * 2), ROOT_TF, "2 blocks")

    def test_given_a_line_repeated_in_its_block_or_in_a_heredoc_then_it_does_not_count(self) -> None:
        self.finds(self.tf("locals", "a = 1", "locals {\n  a = 1\n  a = 1\n}\n"), ROOT_TF, "2 times")
        self.finds(self.tf("locals", "a = 1", "locals {\n  t = <<-EOT\n  a = 1\n  EOT\n}\n"), ROOT_TF, "a = 1")

    def test_given_a_module_line_then_a_root_must_prove_it_uses_the_module(self) -> None:
        rule = entry(config=MODULE_TF, block='resource "ruleset" "limit"', line='action = "block"')
        files = {MODULE_TF: 'resource "ruleset" "limit" {\n  action = "block"\n}\n', ROOT_TF: self.TF}
        used = entry(config=ROOT_TF, block='module "rate_limit"', line='source = "../../modules/demo-limit"')
        self.finds({**files, PROOFS: rule}, "B1", MODULE_TF, "module")
        self.finds({**files, PROOFS: rule + used.replace("[[B1]]", "[[B2]]"), MODEL: model("B1", "B2")}, "B1", MODULE_TF, "module")
        self.clean({**files, PROOFS: rule + used, MODEL: model("B1")})

    # ------------------------------------------------ files that prove nothing

    def test_given_a_file_of_another_kind_then_it_is_refused(self) -> None:
        body = f'it("{TITLE}", () => {{}});\n'
        for field, path in (
            ("test", "development/scripts/tests/demo/demo.test.sh"),
            ("test", "development/review/checklist.md"),
            ("test", "edge/workers/demo/src/index.ts"),
            ("test", "infra/spikes/demo/tests/kit.test.mjs"),
            ("test", "development/scripts/tests/demo/fixtures/x.test.mjs"),
            ("rust", "crates/demo/README.md"),
            ("live", "development/scripts/tests/live/unit/x.mjs"),
            ("config", "edge/workers/demo/package.json"),
            ("config", "infra/spikes/demo/main.tf"),
        ):
            with self.subTest(path):
                extra = {"id": "a.b"} if field == "live" else {"environment": "local", "setting": "a = true"} if field == "config" else {"name": TITLE}
                self.finds({PROOFS: entry(**{field: path}, **extra), path: body}, "B1", path, "can't be a proof")

    def test_given_a_path_that_leaves_the_repo_then_it_is_refused_and_not_read(self) -> None:
        outside = self.root.parent / "outside.test.ts"
        outside.write_text(f'it("{TITLE}", () => {{}});\n', encoding="utf-8")
        for path in ("../outside.test.ts", str(outside), "edge/../../outside.test.ts", "./edge/x.test.ts", "edge//x.test.ts", "edge\\x.test.ts"):
            with self.subTest(path):
                self.finds({PROOFS: test_entry(path)}, "B1", "plain path")

    def test_given_a_path_through_a_link_then_it_is_refused_and_not_read(self) -> None:
        body = f'it("{TITLE}", () => {{}});\n'
        self.write({PROOFS: test_entry(), "real/security.test.ts": body})
        (self.root / TEST).parent.parent.mkdir(parents=True)
        (self.root / TEST).parent.symlink_to(self.root / "real")
        self.finds({}, "B1", TEST, "link")
        (self.root / TEST).parent.unlink()
        (self.root / TEST).parent.mkdir()
        (self.root / TEST).symlink_to(self.root / "real/security.test.ts")
        self.finds({}, "B1", TEST, "link")

    def test_given_a_file_that_cant_be_read_as_code_then_it_is_a_finding(self) -> None:
        self.finds({PROOFS: test_entry(), TEST: f'it("{TITLE}", () => {{}});\nconst x = "open\n'}, TEST, "line 2")

    # ---------------------------------------------------------------- unproven

    def test_given_an_unproven_guard_then_its_follow_up_must_be_open(self) -> None:
        proofs = {PROOFS: entry(unproven="FU-007")}
        self.clean({**proofs, **followup("open")})
        self.clean({**proofs, **followup("open: PR 1 merged, the guard comes in PR 3")})
        for status in ("done: #12", "closed by FU-008", "moved: TST-0002"):
            with self.subTest(status):
                self.finds({**proofs, **followup(status)}, "B1", "expired tokens", "FU-007", "add its proof")
        self.finds(followup("waived: Stephen 2026-12-23, small"), "FU-007", "Accepted risks")

    def test_given_an_unproven_guard_with_no_such_follow_up_then_it_is_a_finding(self) -> None:
        self.finds({PROOFS: entry(unproven="FU-008"), **followup("open")}, "FU-008", "no follow-up")
        self.finds({PROOFS: entry(unproven="later"), **followup("open")}, "later")

    # ---------------------------------------------------------- the real files

    def test_given_the_merge_scripts_then_they_still_load_the_lint(self) -> None:
        for script in (REPO / "development/scripts/changed-scope.py", REPO / "development/scripts/build-merge-message.py"):
            with self.subTest(script.name):
                run = subprocess.run([sys.executable, "-I", str(script), "--help"], capture_output=True, text=True, check=False)
                self.assertNotIn("Traceback", run.stderr)


if __name__ == "__main__":
    unittest.main(argv=[sys.argv[0], *(f"Proofs.{a}" for a in sys.argv[1:])], verbosity=1)
