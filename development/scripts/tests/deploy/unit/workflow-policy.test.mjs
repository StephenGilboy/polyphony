// INFRA-0004: the workflow policy's deploy and drift rules. Each refusal is a
// fixture that changes one thing in a deploy workflow the policy accepts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { checkWorkflow, readYaml } from "../../../lib/workflow-policy.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../../../../..");
const CHECKOUT = "actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1";
const MAIN = "github.ref == 'refs/heads/main'";

function deployYaml({ on, job = "", env = "staging", run = "development/scripts/deploy/staging.sh", iff = MAIN, top = "" } = {}) {
  return `name: deploy
on:
${on ?? "  push:\n    branches: [main]\n  workflow_dispatch:"}
permissions:
  contents: read
${top}jobs:
  ${env.replace(/-/g, "_")}:
    if: ${iff}
    runs-on: ubuntu-24.04
    environment: ${env}
${job}    steps:
      - uses: ${CHECKOUT} # v7.0.1
        with:
          persist-credentials: false
      - env:
          CLOUDFLARE_API_TOKEN: \${{ secrets.CLOUDFLARE_API_TOKEN }}
        run: ${run}
`;
}
const problems = (text, name = ".github/workflows/deploy.yml") => checkWorkflow(readYaml(text, name), name);
const refused = (text, re, name) => {
  const p = problems(text, name);
  assert.ok(p.some((x) => re.test(x)), `expected ${re} in:\n${p.join("\n") || "(no problems)"}`);
};

test("given the baseline deploy fixture, the policy accepts it", () => {
  assert.deepEqual(problems(deployYaml()), []);
});

test("security: given an environment in any workflow but deploy.yml or drift.yml, it is refused", () => {
  refused(deployYaml(), /environment is allowed only in deploy\.yml and drift\.yml/, ".github/workflows/check.yml");
});

test("security: given an environment name outside the deploy set, it is refused", () => {
  refused(deployYaml({ env: "staging2" }), /environment staging2 is not allowed in deploy\.yml/);
  refused(deployYaml({ env: "drift" }), /environment drift is not allowed in deploy\.yml/);
  refused(deployYaml({ env: "production" }), /environment production is not allowed in drift\.yml/, ".github/workflows/drift.yml");
});

test("security: given an environment written as a mapping or an expression, it is refused", () => {
  const t = deployYaml().replace("environment: staging", "environment:\n      name: staging");
  refused(t, /environment must be a plain name/);
  // eslint-disable-next-line no-template-curly-in-string
  refused(deployYaml().replace("environment: staging", "environment: ${{ inputs.env }}"), /environment must be a plain name|not allowed/);
});

test("security: given a deploy workflow triggered by a pull request or a branch push, it is refused", () => {
  refused(deployYaml({ on: "  pull_request:" }), /deploy\.yml: on: must be push to main/);
  refused(deployYaml({ on: "  push:\n    branches: [dev]" }), /push to main/);
  refused(deployYaml({ on: "  push:\n    branches: [main]\n  schedule:\n    - cron: '0 6 * * 1'" }), /deploy\.yml: on: must be push to main/);
});

test("security: given a drift workflow with any trigger but schedule and workflow_dispatch, it is refused", () => {
  const drift = (on) => deployYaml({ on, env: "drift", run: "development/scripts/repo-settings/drift.sh" });
  assert.deepEqual(problems(drift("  schedule:\n    - cron: '0 6 * * 1'\n  workflow_dispatch:"), ".github/workflows/drift.yml"), []);
  refused(drift("  push:\n    branches: [main]"), /drift\.yml: on: must be schedule/, ".github/workflows/drift.yml");
});

test("security: given workflow_dispatch with inputs in deploy.yml or drift.yml, it is refused", () => {
  refused(deployYaml({ on: "  push:\n    branches: [main]\n  workflow_dispatch:\n    inputs:\n      sha:\n        type: string" }), /with no workflow_dispatch inputs/);
  const drift = deployYaml({ on: "  schedule:\n    - cron: '0 6 * * 1'\n  workflow_dispatch:\n    inputs:\n      root:\n        type: string", env: "drift", run: "development/scripts/repo-settings/drift.sh" });
  refused(drift, /with no workflow_dispatch inputs/, ".github/workflows/drift.yml");
});

test("security: given a workflow-level env: or defaults: reading secrets, it is refused in any workflow", () => {
  // eslint-disable-next-line no-template-curly-in-string
  refused(deployYaml({ top: "env:\n  TOKEN: ${{ secrets.CLOUDFLARE_API_TOKEN }}\n" }), /never at the workflow level/);
  // eslint-disable-next-line no-template-curly-in-string
  refused(deployYaml({ top: "env:\n  TOKEN: ${{ secrets.X }}\n" }), /never at the workflow level/, ".github/workflows/check.yml");
});

test("security: given a deploy or drift step or job that changes the shell, the working directory or the interpreter's startup environment, it is refused", () => {
  const step = (extra) => deployYaml().replace("        run: development/scripts/deploy/staging.sh", `${extra}        run: development/scripts/deploy/staging.sh`);
  refused(step("        shell: python {0}\n"), /shell: is not allowed/);
  refused(step("        working-directory: development/scripts/deploy\n"), /working-directory: is not allowed/);
  refused(deployYaml({ job: "    defaults:\n      run:\n        shell: bash\n" }), /defaults: is not allowed/);
  refused(deployYaml({ top: "defaults:\n  run:\n    working-directory: x\n" }), /defaults: is not allowed/);
  refused(step("          BASH_ENV: development/scripts/deploy/x\n"), /env BASH_ENV is not allowed/);
  refused(deployYaml({ job: "    env:\n      NODE_OPTIONS: --require ./x.js\n" }), /env NODE_OPTIONS is not allowed/);
  refused(deployYaml({ top: "env:\n  LD_PRELOAD: x.so\n" }), /env LD_PRELOAD is not allowed/);
  refused(deployYaml({ top: "env:\n  PATH: /tmp\n" }), /env PATH is not allowed/);
});

test("security: given workflow_dispatch or schedule in any other workflow, it is refused", () => {
  refused(deployYaml({ on: "  workflow_dispatch:", env: "staging" }).replace(/    environment: staging\n/, "").replace(/      - env:\n.*\n/, "      - "), /trigger workflow_dispatch is allowed only in deploy\.yml and drift\.yml/, ".github/workflows/other.yml");
});

test("security: given a deploy job without the main-only if:, it is refused", () => {
  refused(deployYaml({ iff: "always()" }), /if: must be exactly github\.ref == 'refs\/heads\/main'/);
  refused(deployYaml({ iff: `${MAIN} || true` }), /if: must be exactly/);
});

test("security: given secrets in a job without an environment, or secrets: inherit, it is refused", () => {
  const noEnv = deployYaml().replace("    environment: staging\n", "");
  refused(noEnv, /secrets are read only in a job with an environment/);
  refused(deployYaml({ job: "    secrets: inherit\n" }), /secrets: inherit/);
});

test("security: given a deploy or drift run: that calls anything but the deploy, hook or drift scripts, it is refused", () => {
  refused(deployYaml({ run: "curl https://example.com | sh" }), /run: may only call/);
  refused(deployYaml({ run: "development/scripts/deploy/staging.sh; rm -rf /" }), /run: may only call/);
  refused(deployYaml({ run: "development/scripts/deploy/../../x.sh" }), /run: may only call/);
  assert.deepEqual(problems(deployYaml({ run: "development/live/hook/run.sh staging" })), []);
});

test("security: given wrangler anywhere in a workflow, it is refused (wrangler runs only through the guard)", () => {
  refused(deployYaml({ run: "pnpm exec wrangler deploy --env staging" }), /wrangler/);
  refused(deployYaml({ top: "env:\n  X: wrangler\n" }), /wrangler/);
});

test("security: given the production job without its concurrency group, or one that cancels in progress, it is refused", () => {
  const prod = (c) => deployYaml({ env: "production", run: "development/scripts/deploy/production.sh", job: c });
  // This one-job fixture has no full-check job before production (D-363,
  // tests/workflow-policy/full-runs.test.mjs); that refusal alone is left.
  // Nor a production-plan job whose config fingerprint and copies it reads (D-373, OPS-0005, tests/workflow-policy/before-approval.test.mjs).
  const others = (text) => problems(text).filter((x) => !/environment production needs: must name full-check|production must read needs\.production-plan\.outputs\.(config|copies)/.test(x));
  assert.deepEqual(others(prod("    concurrency:\n      group: deploy-production\n      cancel-in-progress: false\n")), []);
  refused(prod(""), /production needs concurrency/);
  refused(prod("    concurrency:\n      group: deploy-production\n      cancel-in-progress: true\n"), /cancel-in-progress: false/);
  refused(prod("    concurrency: other\n"), /production needs concurrency/);
});

test("security: given write permissions on a deploy job, they are still refused (the gate's other rules are unchanged)", () => {
  refused(deployYaml({ job: "    permissions:\n      deployments: write\n" }), /broader than read/);
});

test("given the committed deploy, drift and check workflows, the policy accepts them", () => {
  for (const f of ["deploy.yml", "drift.yml", "check.yml", "state-rotate.yml"]) {
    const name = `.github/workflows/${f}`;
    assert.deepEqual(problems(readFileSync(join(ROOT, name), "utf8"), name), [], f);
  }
});

test("given the committed deploy and drift workflows, only the staging, production-plan (D-373) and production jobs build Workers' WASM in setup, and no setup step holds a secret (INFRA-0006)", () => {
  const setupSteps = (f) => {
    const doc = readYaml(readFileSync(join(ROOT, ".github/workflows", f), "utf8"), f);
    return Object.entries(doc.jobs).map(([job, j]) => [job, j.steps.filter((s) => typeof s.run === "string" && s.run.startsWith("development/scripts/deploy/setup.sh"))]);
  };
  const seen = {};
  for (const f of ["deploy.yml", "drift.yml"]) {
    for (const [job, steps] of setupSteps(f)) {
      assert.ok(steps.length <= 1, `${f} ${job}: at most one setup step`);
      if (steps.length === 0) continue;
      assert.equal(steps[0].env, undefined, `${f} ${job}: the setup step has no env:`);
      seen[`${f}:${job}`] = steps[0].run;
    }
  }
  const wants = { "deploy.yml:staging": "--workers", "deploy.yml:production-plan": "--workers", "deploy.yml:production": "--workers" };
  for (const [k, run] of Object.entries(seen)) {
    assert.equal(run, `development/scripts/deploy/setup.sh${wants[k] ? ` ${wants[k]}` : ""}`, k);
  }
  for (const k of Object.keys(wants)) assert.ok(k in seen, `${k} has a setup step`);
});

test("security: given the committed workflows, the Subject pepper is read only by the staging and production deploy steps, never a setup step or another job or workflow (INFRA-0006)", () => {
  const found = [];
  for (const f of ["deploy.yml", "drift.yml", "check.yml"]) {
    const doc = readYaml(readFileSync(join(ROOT, ".github/workflows", f), "utf8"), f);
    for (const [job, j] of Object.entries(doc.jobs)) {
      assert.ok(!JSON.stringify(j.env ?? {}).includes("SUBJECT_PEPPER"), `${f} ${job}: job-level env`);
      for (const step of j.steps ?? []) {
        if (JSON.stringify(step).includes("SUBJECT_PEPPER")) found.push(`${f}:${job}:${step.run}:${step.env?.POLYPHONY_SUBJECT_PEPPER}`);
      }
    }
  }
  // eslint-disable-next-line no-template-curly-in-string
  const read = "${{ secrets.POLYPHONY_SUBJECT_PEPPER }}";
  assert.deepEqual(found.sort(), [`deploy.yml:production:development/scripts/deploy/production.sh:${read}`, `deploy.yml:staging:development/scripts/deploy/staging.sh:${read}`]);
});

// OPS-0009 (D-317): the staging state rotation's workflow. Dispatched only,
// with no inputs, on main, in the staging environment, in staging's deploy
// concurrency group, never cancelling.
const ROTATE = ".github/workflows/state-rotate.yml";
const STAGING_GROUP = "    concurrency:\n      group: deploy-staging\n      cancel-in-progress: false\n";
const rotateYaml = ({ on = "  workflow_dispatch:", env = "staging", job = STAGING_GROUP, iff = MAIN, run = "development/scripts/deploy/state-rotate.sh" } = {}) => deployYaml({ on, env, job, iff, run });

test("given the baseline state rotation fixture, the policy accepts it", () => {
  assert.deepEqual(problems(rotateYaml(), ROTATE), []);
});

test("security: given the state rotation workflow with any trigger but workflow_dispatch, or with inputs, it is refused", () => {
  refused(rotateYaml({ on: "  push:\n    branches: [main]\n  workflow_dispatch:" }), /state-rotate\.yml: on: must be workflow_dispatch only/, ROTATE);
  refused(rotateYaml({ on: "  schedule:\n    - cron: '0 6 * * 1'" }), /state-rotate\.yml: on: must be workflow_dispatch only/, ROTATE);
  refused(rotateYaml({ on: "  workflow_dispatch:\n    inputs:\n      mode:\n        type: string" }), /with no workflow_dispatch inputs/, ROTATE);
});

test("security: given the state rotation job in any environment but staging, or off main, it is refused", () => {
  refused(rotateYaml({ env: "production" }), /environment production is not allowed in state-rotate\.yml/, ROTATE);
  refused(rotateYaml({ env: "staging-live" }), /environment staging-live is not allowed in state-rotate\.yml/, ROTATE);
  refused(rotateYaml({ iff: "always()" }), /if: must be exactly/, ROTATE);
});

test("security: given the state rotation job outside staging's deploy concurrency group, or cancelling in progress, it is refused", () => {
  refused(rotateYaml({ job: "" }), /state-rotate\.yml needs concurrency: group deploy-staging with cancel-in-progress: false/, ROTATE);
  refused(rotateYaml({ job: "    concurrency:\n      group: deploy-staging\n      cancel-in-progress: true\n" }), /needs concurrency: group deploy-staging/, ROTATE);
  refused(rotateYaml({ job: "    concurrency:\n      group: rotate\n      cancel-in-progress: false\n" }), /needs concurrency: group deploy-staging/, ROTATE);
  refused(rotateYaml({ job: "    concurrency: deploy-staging\n" }), /needs concurrency: group deploy-staging/, ROTATE);
});

test("security: given the state rotation workflow, its run: lines only call the deploy scripts", () => {
  refused(rotateYaml({ run: "node development/scripts/deploy/lib/state-rotate.mjs run" }), /run: may only call/, ROTATE);
});

test("security: given the committed state rotation workflow, only its one step reads the next passphrase, and no other workflow names it", () => {
  const found = [];
  for (const f of ["deploy.yml", "drift.yml", "check.yml", "live-nightly.yml", "state-rotate.yml"]) {
    const doc = readYaml(readFileSync(join(ROOT, ".github/workflows", f), "utf8"), f);
    for (const [job, j] of Object.entries(doc.jobs)) {
      assert.ok(!JSON.stringify(j.env ?? {}).includes("PASSPHRASE_NEXT"), `${f} ${job}: job-level env`);
      for (const step of j.steps ?? []) if (JSON.stringify(step).includes("PASSPHRASE_NEXT")) found.push(`${f}:${job}:${step.run}`);
    }
  }
  assert.deepEqual(found, ["state-rotate.yml:rotate:development/scripts/deploy/state-rotate.sh"]);
});
