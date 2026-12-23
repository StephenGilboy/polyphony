// ACC-0003 (D-126, D-128): the workflow policy's screen-reader rules.
// Security scenarios first (D-35). Each refusal changes one thing in a
// baseline pull-request or nightly screen-reader workflow the policy accepts,
// and checks the refusal names the rule, so a refusal for another reason
// can't pass.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ALLOWED_USES, checkScreenReaderPair, checkWorkflow, readYaml } from "../../lib/workflow-policy.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../../../..");
const CHECKOUT = "actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1";
const SETUP_NODE = "actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce";
const UPLOAD = "actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9";
const MAIN_SCHEDULE = "github.event_name == 'schedule' && github.ref == 'refs/heads/main'";
const PR = ".github/workflows/screen-readers.yml";
const NIGHTLY = ".github/workflows/screen-readers-nightly.yml";
const SCRIPT = "edge/packages/a11y-testkit/scripts/screen-readers.sh";

function readerJob(id, runner, reader, { iff = "", extraStep = "", run = null } = {}) {
  return `  ${id}:
${iff ? `    if: ${iff}\n` : ""}    runs-on: ${runner}
    timeout-minutes: 60
    defaults:
      run:
        shell: bash
    outputs:
      passed: \${{ steps.outputs.outputs.passed }}
      failed: \${{ steps.outputs.outputs.failed }}
      outside: \${{ steps.outputs.outputs.outside }}
      artifact-url: \${{ steps.upload.outputs.artifact-url }}
    steps:
      - uses: ${CHECKOUT} # v7.0.1
        with:
          persist-credentials: false
      - uses: ${SETUP_NODE} # v7.2.0
        with:
          node-version-file: .node-version
          package-manager-cache: false
      - name: Install the pinned pnpm from its lockfile
        run: |
          npm ci --prefix development/scripts/lib/bootstrap --no-audit --no-fund
          echo "$PWD/development/scripts/lib/bootstrap/node_modules/.bin" >> "$GITHUB_PATH"
      - name: Set up ${reader}
        run: ${SCRIPT} setup ${reader}
      - name: Run ${reader}
        run: ${run ?? `${SCRIPT} run ${reader}`}
      - name: Outputs
        id: outputs
        if: always()
        run: ${SCRIPT} outputs ${reader}
      - name: Upload the transcripts
        id: upload
        if: always()
        uses: ${UPLOAD} # v7.0.2
        with:
          name: screen-readers-${reader}
          path: target/a11y/screen-readers/
          retention-days: 14
          if-no-files-found: warn
${extraStep}`;
}

function prWorkflow({ on = null, top = "", jobs = null } = {}) {
  return `name: screen-readers
on:
${on ?? "  pull_request:\n    paths:\n      - 'edge/**'\n      - .node-version"}
permissions:
  contents: read
concurrency:
  group: screen-readers-\${{ github.ref }}
  cancel-in-progress: true
${top}jobs:
${jobs ?? readerJob("voiceover", "macos-26", "voiceover") + readerJob("nvda", "windows-2025", "nvda")}`;
}

function reportJob({ iff = `always() && ${MAIN_SCHEDULE}`, perms = "      contents: read\n      issues: write\n", env = "", runner = "ubuntu-24.04", run = "node edge/packages/a11y-testkit/scripts/issues.mjs" } = {}) {
  return `  report:
    needs: [voiceover, nvda]
    if: ${iff}
    runs-on: ${runner}
    timeout-minutes: 10
${env}    permissions:
${perms}    steps:
      - uses: ${CHECKOUT} # v7.0.1
        with:
          persist-credentials: false
      - uses: ${SETUP_NODE} # v7.2.0
        with:
          node-version-file: .node-version
          package-manager-cache: false
      - name: Open, update or close the issues
        env:
          GITHUB_TOKEN: \${{ github.token }}
          VOICEOVER_RESULT: \${{ needs.voiceover.result }}
        run: ${run}
`;
}

function nightlyWorkflow({ on = null, top = "", report = reportJob(), readerIf = MAIN_SCHEDULE } = {}) {
  return `name: screen-readers-nightly
on:
${on ?? "  schedule:\n    - cron: '23 3 * * *'"}
permissions:
  contents: read
${top}jobs:
${readerJob("voiceover", "macos-26", "voiceover", { iff: readerIf })}${readerJob("nvda", "windows-2025", "nvda", { iff: readerIf })}${report}`;
}

// D-129: the parked shapes, workflow_dispatch alone with no inputs.
const parkedReport = reportJob({ perms: "      contents: read\n" });

const problems = (text, name) => checkWorkflow(readYaml(text, name), name);
const accepted = (text, name) => assert.deepEqual(problems(text, name), [], `expected no problems for ${name}`);
const refused = (text, re, name) => {
  const p = problems(text, name);
  assert.ok(p.some((x) => re.test(x)), `expected ${re} in:\n${p.join("\n") || "(no problems)"}`);
};

// ------------------------------------------------------------ security

test("given the baseline pull-request and nightly screen-reader workflows, the policy accepts them", () => {
  accepted(prWorkflow(), PR);
  accepted(nightlyWorkflow(), NIGHTLY);
  assert.deepEqual(checkScreenReaderPair(readYaml(prWorkflow(), PR), readYaml(nightlyWorkflow(), NIGHTLY)), []);
});

test("security: given issues write on a job in the pull-request workflow, it is refused", () => {
  const jobs = readerJob("voiceover", "macos-26", "voiceover").replace("    runs-on: macos-26\n", "    runs-on: macos-26\n    permissions:\n      issues: write\n") + readerJob("nvda", "windows-2025", "nvda");
  refused(prWorkflow({ jobs }), /issues: write is allowed only/, PR);
});

test("security: given issues write at the workflow level, even in a schedule-only workflow, it is refused", () => {
  refused(nightlyWorkflow().replace("permissions:\n  contents: read\n", "permissions:\n  contents: read\n  issues: write\n"), /permissions\.issues: write is broader than read/, NIGHTLY);
});

test("security: given issues write without one of the two exact main-only if: strings, it is refused", () => {
  for (const iff of [MAIN_SCHEDULE.replace("main", "dev"), `success() && ${MAIN_SCHEDULE}`, `!cancelled() && ${MAIN_SCHEDULE}`, `${MAIN_SCHEDULE} || true`, "always()", "github.ref == 'refs/heads/main'"]) {
    // A leading "!" needs quotes in YAML (the reader refuses it bare).
    refused(nightlyWorkflow({ report: reportJob({ iff: iff.startsWith("!") ? JSON.stringify(iff) : iff }) }), /issues: write is allowed only/, NIGHTLY);
  }
  accepted(nightlyWorkflow({ report: reportJob({ iff: MAIN_SCHEDULE }) }), NIGHTLY);
});

test("security: given issues write beside contents write, or on a job with an environment, it is refused", () => {
  refused(nightlyWorkflow({ report: reportJob({ perms: "      contents: write\n      issues: write\n" }) }), /issues: write is allowed only/, NIGHTLY);
  refused(nightlyWorkflow({ report: reportJob({ perms: "      pull-requests: write\n      issues: write\n" }) }), /issues: write is allowed only/, NIGHTLY);
  refused(nightlyWorkflow({ report: reportJob({ env: "    environment: drift\n" }) }), /issues: write is allowed only|environment is allowed only/, NIGHTLY);
});

test("security: given issues write on a main-guarded job in a workflow a pull request can trigger, it is refused", () => {
  refused(nightlyWorkflow({ on: "  schedule:\n    - cron: '23 3 * * *'\n  pull_request:" }), /issues: write is allowed only/, NIGHTLY);
});

test("security: given schedule together with pull_request, push or workflow_dispatch, it is refused", () => {
  for (const other of ["  pull_request:", "  push:\n    branches: [main]", "  workflow_dispatch:"]) {
    refused(nightlyWorkflow({ on: `  schedule:\n    - cron: '23 3 * * *'\n${other}` }), /schedule is allowed only|trigger workflow_dispatch is allowed only|on: must be/, NIGHTLY);
  }
  // A schedule-only workflow of any name is fine (it runs main only).
  accepted(`name: weekly\non:\n  schedule:\n    - cron: '0 6 * * 1'\npermissions:\n  contents: read\njobs:\n  x:\n    runs-on: ubuntu-24.04\n    steps:\n      - run: echo hi\n`, ".github/workflows/weekly.yml");
  refused(`name: weekly\non:\n  schedule:\n    - cron: '0 6 * * 1'\n  pull_request:\npermissions:\n  contents: read\njobs:\n  x:\n    runs-on: ubuntu-24.04\n    steps:\n      - run: echo hi\n`, /schedule is allowed only in a workflow whose only trigger is schedule/, ".github/workflows/weekly.yml");
});

test("security: given macos-26 or windows-2025 in check.yml or any other workflow, it is refused", () => {
  const t = `name: check\non:\n  pull_request:\npermissions:\n  contents: read\njobs:\n  gate:\n    runs-on: RUNNER\n    steps:\n      - run: echo hi\n`;
  refused(t.replace("RUNNER", "macos-26"), /runs-on must be one of ubuntu-24.04/, ".github/workflows/check.yml");
  refused(t.replace("RUNNER", "windows-2025"), /runs-on must be one of ubuntu-24.04/, ".github/workflows/other.yml");
});

test("security: given a -latest, larger, Intel or other macOS or Windows label in a screen-reader workflow, it is refused", () => {
  for (const label of ["macos-latest", "windows-latest", "macos-15", "macos-26-xlarge", "macos-26-large", "macos-26-intel", "windows-2025-vs2026", "windows-2022", "ubuntu-latest"]) {
    const jobs = readerJob("voiceover", label, "voiceover") + readerJob("nvda", "windows-2025", "nvda");
    refused(prWorkflow({ jobs }), /runs-on must be one of ubuntu-24.04, macos-26, windows-2025/, PR);
  }
});

test("security: given upload-artifact at another SHA, at a tag, or in a job with an environment, it is refused", () => {
  refused(prWorkflow().replace(UPLOAD, "actions/upload-artifact@043fb46d1a93c77aae656e7c1c64a875d1fc6a0a"), /not an allowed action at a reviewed commit/, PR);
  refused(prWorkflow().replace(UPLOAD, "actions/upload-artifact@v7"), /must be pinned to a full commit SHA/, PR);
  const deploy = `name: drift\non:\n  schedule:\n    - cron: '0 6 * * 1'\npermissions:\n  contents: read\njobs:\n  drift:\n    if: github.ref == 'refs/heads/main'\n    runs-on: ubuntu-24.04\n    environment: drift\n    steps:\n      - run: development/scripts/repo-settings/drift.sh\n      - uses: ${UPLOAD} # v7.0.2\n        with:\n          path: target/drift\n`;
  refused(deploy, /upload-artifact is not allowed in a job with an environment/, ".github/workflows/drift.yml");
});

test("security: given guidepup/setup-action at any ref, it is refused", () => {
  for (const ref of ["acf1a64cc26292ebe0db6a28d1341bd1bae93c65", "0.21.0", "main"]) {
    const t = prWorkflow().replace("      - name: Set up voiceover\n", `      - uses: guidepup/setup-action@${ref}\n      - name: Set up voiceover\n`);
    refused(t, /guidepup\/setup-action@\S+ (is not an allowed action|must be pinned)/, PR);
  }
  assert.ok(![...ALLOWED_USES].some((u) => u.startsWith("guidepup/")), "no Guidepup action is allowed (D-128)");
});

test("security: given a screen-reader run: line other than the testkit's script and the bootstrap, it is refused", () => {
  for (const run of [`${SCRIPT} setup voiceover; curl https://example.com`, `${SCRIPT} record voiceover`, `${SCRIPT} run safari`, "sudo defaults write com.apple.VoiceOver4/default SCREnableAppleScript -bool true", "bash -c 'echo hi'", `./${SCRIPT} run voiceover`]) {
    const jobs = readerJob("voiceover", "macos-26", "voiceover", { run }) + readerJob("nvda", "windows-2025", "nvda");
    refused(prWorkflow({ jobs }), /run: may only call the testkit's screen-readers\.sh/, PR);
  }
  // issues.mjs runs only in the nightly report job.
  const jobs = readerJob("voiceover", "macos-26", "voiceover", { run: "node edge/packages/a11y-testkit/scripts/issues.mjs" }) + readerJob("nvda", "windows-2025", "nvda");
  refused(prWorkflow({ jobs }), /run: may only call the testkit's screen-readers\.sh/, PR);
});

test("security: given shell: pwsh, or a step shell other than bash, in a screen-reader workflow, it is refused", () => {
  refused(prWorkflow().replace("        shell: bash\n", "        shell: pwsh\n"), /shell: must be bash/, PR);
  refused(prWorkflow().replace("        run: edge/packages/a11y-testkit/scripts/screen-readers.sh run nvda\n", "        shell: cmd\n        run: edge/packages/a11y-testkit/scripts/screen-readers.sh run nvda\n"), /shell: must be bash/, PR);
});

test("security: given NODE_OPTIONS or another interpreter-startup name in a screen-reader job, it is refused", () => {
  refused(prWorkflow({ top: "env:\n  NODE_OPTIONS: --require ./x.js\n" }), /env NODE_OPTIONS is not allowed in a screen-reader workflow/, PR);
  const jobs = readerJob("voiceover", "macos-26", "voiceover").replace("    timeout-minutes: 60\n", "    timeout-minutes: 60\n    env:\n      BASH_ENV: ./x.sh\n") + readerJob("nvda", "windows-2025", "nvda");
  refused(prWorkflow({ jobs }), /env BASH_ENV is not allowed in a screen-reader workflow/, PR);
});

test("security: given screen-readers.yml with any trigger but pull_request with paths (or parked, workflow_dispatch alone), or the nightly with any but schedule (or parked), it is refused", () => {
  refused(prWorkflow({ on: "  push:\n    branches: [main]" }), /screen-readers\.yml: on: must be pull_request with paths:/, PR);
  refused(prWorkflow({ on: "  pull_request:" }), /screen-readers\.yml: on: must be pull_request with paths:/, PR);
  refused(prWorkflow({ on: "  pull_request_target:\n    paths: ['edge/**']" }), /trigger pull_request_target is not allowed/, PR);
  refused(nightlyWorkflow({ on: "  push:\n    branches: [main]" }), /screen-readers-nightly\.yml: on: must be schedule only/, NIGHTLY);
  // Parked (D-129): workflow_dispatch alone, never with inputs or beside
  // another trigger.
  refused(prWorkflow({ on: "  workflow_dispatch:\n    inputs:\n      ref:\n        type: string" }), /screen-readers\.yml: on: must be pull_request with paths:/, PR);
  refused(prWorkflow({ on: "  workflow_dispatch:\n  pull_request:\n    paths: ['edge/**']" }), /screen-readers\.yml: on: must be pull_request with paths:/, PR);
  refused(nightlyWorkflow({ on: "  workflow_dispatch:\n    inputs:\n      ref:\n        type: string", report: parkedReport }), /screen-readers-nightly\.yml: on: must be schedule only/, NIGHTLY);
  refused(`name: other\non:\n  workflow_dispatch:\npermissions:\n  contents: read\njobs:\n  x:\n    runs-on: ubuntu-24.04\n    steps:\n      - run: echo hi\n`, /trigger workflow_dispatch is allowed only in deploy\.yml and drift\.yml/, ".github/workflows/other.yml");
});

test("given the parked screen-reader workflows (D-129), workflow_dispatch alone with no inputs and a report job without issues write, the policy accepts them as a pair", () => {
  accepted(prWorkflow({ on: "  workflow_dispatch:" }), PR);
  accepted(nightlyWorkflow({ on: "  workflow_dispatch:", report: parkedReport }), NIGHTLY);
  assert.deepEqual(checkScreenReaderPair(readYaml(prWorkflow({ on: "  workflow_dispatch:" }), PR), readYaml(nightlyWorkflow({ on: "  workflow_dispatch:", report: parkedReport }), NIGHTLY)), []);
});

test("security: given the parked nightly (D-129) with issues write on its report job, it is refused: issues write needs a schedule-only workflow", () => {
  refused(nightlyWorkflow({ on: "  workflow_dispatch:" }), /issues: write is allowed only/, NIGHTLY);
});

test("security: given the parked nightly (D-129) with a reader job not guarded to scheduled runs on main, or a report job running anything but issues.mjs, it is refused", () => {
  refused(nightlyWorkflow({ on: "  workflow_dispatch:", report: parkedReport, readerIf: "always()" }), /if: must be exactly/, NIGHTLY);
  refused(nightlyWorkflow({ on: "  workflow_dispatch:", report: reportJob({ perms: "      contents: read\n", run: `${SCRIPT} run voiceover` }) }), /run: may only call/, NIGHTLY);
});

test("security: given a nightly reader job without the main-only if:, it is refused", () => {
  refused(nightlyWorkflow({ readerIf: "always()" }), /if: must be exactly/, NIGHTLY);
  refused(nightlyWorkflow({ readerIf: "" }), /if: must be exactly/, NIGHTLY);
});

test("security: given reader jobs that differ between the two files, apart from if:, the pair is refused", () => {
  const pr = readYaml(prWorkflow(), PR);
  const differs = readYaml(nightlyWorkflow().replace("retention-days: 14", "retention-days: 90"), NIGHTLY);
  const p = checkScreenReaderPair(pr, differs);
  assert.ok(p.some((x) => /reader job voiceover differs between screen-readers\.yml and screen-readers-nightly\.yml|reader job nvda differs/.test(x)), p.join("\n"));
  const missing = readYaml(prWorkflow({ jobs: readerJob("voiceover", "macos-26", "voiceover") }), PR);
  assert.ok(checkScreenReaderPair(missing, readYaml(nightlyWorkflow(), NIGHTLY)).some((x) => /nvda/.test(x)));
});

test("security: given the committed workflows, the policy accepts each, and the two screen-reader files as a pair", () => {
  for (const f of ["check.yml", "a11y-nightly.yml", "deploy.yml", "drift.yml", "screen-readers.yml", "screen-readers-nightly.yml"]) {
    const name = `.github/workflows/${f}`;
    accepted(readFileSync(join(ROOT, name), "utf8"), name);
  }
  const pr = readYaml(readFileSync(join(ROOT, PR), "utf8"), PR);
  const nightly = readYaml(readFileSync(join(ROOT, NIGHTLY), "utf8"), NIGHTLY);
  assert.deepEqual(checkScreenReaderPair(pr, nightly), []);
});

test("security: given the committed screen-reader workflows, parked (D-129), neither runs on a pull request or a schedule, no job holds issues write, and every nightly job keeps the main-only if:", () => {
  const nightly = readYaml(readFileSync(join(ROOT, NIGHTLY), "utf8"), NIGHTLY);
  assert.deepEqual(nightly.on, { workflow_dispatch: null });
  for (const [id, job] of Object.entries(nightly.jobs)) {
    assert.notEqual(job.permissions?.issues, "write", `${id} holds issues: write while parked`);
    assert.ok([MAIN_SCHEDULE, `always() && ${MAIN_SCHEDULE}`].includes(job.if), `${id}: if: ${job.if}`);
  }
  assert.equal(nightly.jobs.report.if, `always() && ${MAIN_SCHEDULE}`);
  const pr = readYaml(readFileSync(join(ROOT, PR), "utf8"), PR);
  assert.deepEqual(pr.on, { workflow_dispatch: null });
  assert.ok(!JSON.stringify(pr).includes("issues"), "the pull-request workflow names no issues permission");
  for (const step of nightly.jobs.report.steps) {
    assert.ok(!/download-artifact/.test(String(step.uses ?? "")), "the report downloads no artifact");
  }
});

test("security: given the committed workflows' uploads, each names explicit directories under target/, never the workspace, node_modules or .git", () => {
  for (const f of ["check.yml", "a11y-nightly.yml", "screen-readers.yml", "screen-readers-nightly.yml"]) {
    const doc = readYaml(readFileSync(join(ROOT, ".github/workflows", f), "utf8"), f);
    for (const job of Object.values(doc.jobs)) {
      for (const step of job.steps ?? []) {
        if (!String(step.uses ?? "").startsWith("actions/upload-artifact@")) continue;
        const paths = String(step.with?.path ?? "").split("\n").map((p) => p.trim()).filter(Boolean);
        assert.ok(paths.length > 0, `${f}: an upload with no path`);
        for (const p of paths) {
          assert.match(p, /^target\/a11y\/[A-Za-z0-9*_./-]+\/$/, `${f}: upload path ${p}`);
          assert.ok(!/node_modules|\.git|\.\./.test(p), `${f}: upload path ${p}`);
        }
        assert.equal(String(step.with?.["include-hidden-files"] ?? "false"), "false", `${f}: hidden files stay out`);
      }
    }
  }
});

test("security: given the repo settings and zizmor config, upload-artifact is allowed at exactly the policy's SHA, and nothing else is added", () => {
  const settings = JSON.parse(readFileSync(join(ROOT, "development/scripts/repo-settings/settings.json"), "utf8"));
  assert.deepEqual([...settings.actions.patterns_allowed].sort(), [...ALLOWED_USES].sort());
  assert.ok(ALLOWED_USES.has(UPLOAD));
  const zizmor = readFileSync(join(ROOT, ".github/zizmor.yml"), "utf8");
  assert.deepEqual(readYaml(zizmor, "zizmor.yml").rules["forbidden-uses"].config.allow, ["actions/checkout", "actions/setup-node", "actions/upload-artifact"]);
});

// ---------------------------------------------------------- acceptance

test("given a screen-reader job, then neither workflow's jobs are required checks, so a red reader never blocks merging (acceptance 3)", () => {
  const settings = JSON.parse(readFileSync(join(ROOT, "development/scripts/repo-settings/settings.json"), "utf8"));
  const required = settings.ruleset_main.required_status_checks;
  for (const f of ["screen-readers.yml", "screen-readers-nightly.yml"]) {
    const doc = readYaml(readFileSync(join(ROOT, ".github/workflows", f), "utf8"), f);
    for (const id of Object.keys(doc.jobs)) {
      assert.ok(!required.includes(id), `${f}: ${id} is a required check`);
      if (doc.jobs[id].name) assert.ok(!required.includes(doc.jobs[id].name), `${f}: ${doc.jobs[id].name} is a required check`);
    }
  }
  assert.deepEqual(required, ["check"]);
});

test("given the committed workflows (D-129), the browser a11y job is not in check.yml and runs only from a11y-nightly.yml's schedule (or its manual run, OVT-0007), ending with the offline a11y step", () => {
  const check = readYaml(readFileSync(join(ROOT, ".github/workflows/check.yml"), "utf8"), "check.yml");
  assert.deepEqual(Object.keys(check.jobs).sort(), ["check", "gate", "plan", "suites"]);
  assert.ok(!JSON.stringify(check).includes("upload-artifact"), "check.yml uploads nothing");
  const doc = readYaml(readFileSync(join(ROOT, ".github/workflows/a11y-nightly.yml"), "utf8"), "a11y-nightly.yml");
  assert.deepEqual(Object.keys(doc.on), ["schedule", "workflow_dispatch"]);
  assert.deepEqual(Object.keys(doc.jobs), ["a11y"]);
  const steps = doc.jobs.a11y.steps;
  assert.equal(String(steps[steps.length - 1].run).trim(), "unshare -rn development/scripts/check.sh --only a11y");
  assert.ok(!JSON.stringify(doc).includes("upload-artifact"), "the nightly a11y job uploads nothing");
});

test("security: given the testkit's screen-readers.sh, its only system-changing calls are Guidepup's setup and install from the lockfile, each retried once", () => {
  const script = readFileSync(join(ROOT, SCRIPT), "utf8");
  const code = script.split("\n").filter((l) => !/^\s*#/.test(l)).join("\n");
  for (const word of ["defaults", "sudo", "csrutil", "tccutil", "sqlite3", "reg add", "Set-ItemProperty", "osascript", "curl", "wget", "npx"]) {
    assert.ok(!new RegExp(`(^|[^A-Za-z-])${word.replace(" ", "\\s+")}([^A-Za-z-]|$)`).test(code), `screen-readers.sh calls ${word}`);
  }
  assert.match(code, /pnpm exec guidepup setup --ci/);
  assert.match(code, /pnpm exec guidepup install "\$reader"/);
  assert.match(code, /--frozen-lockfile/);
});
