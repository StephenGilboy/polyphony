// PLAT-0020 (D-372): staging runs what production runs. The parity model
// lists what each environment runs; every difference needs a written reason
// in parity-allowed.json; an unlisted or stale one fails. Names only: never a
// value, a host, an id or a limit's number.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { KNOWN_KEYS, deployJobEnv, differences, judge, parityFacts, readRepoFacts, refExistsIn, renderMarkdown } from "../../../environments/lib/parity.mjs";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../..");
const CLI = resolve(REPO, "development/scripts/environments/parity.mjs");

const MARKER = { limit: 1, period: 60 };
// A synthetic tree: Cadence (routes, an Echo binding staging-only, a filled limit),
// Fermata (a staging-only test secret var, a production-only generated secret),
// Echo (staging-only), Overture (a staging-only route and a production prefix row staging covers).
function inputs(over = {}) {
  const level = (env, extra = {}) => ({ name: `polyphony-x-${env}`, vars: { POLYPHONY_ENVIRONMENT: env }, ...extra });
  const configs = {
    cadence: {
      vars: { POLYPHONY_ENVIRONMENT: "local", SERVER_NAME: "local-name" },
      env: {
        staging: level("staging", {
          vars: { POLYPHONY_ENVIRONMENT: "staging", SERVER_NAME: "{{mcp-server-name}}", ACCESS_AUD: "{{access-aud}}" },
          services: [{ binding: "FERMATA", service: "polyphony-fermata-staging" }, { binding: "MOTIF_ECHO", service: "polyphony-motif-echo-staging" }],
          kv_namespaces: [{ binding: "REGISTRY", id: "0123456789abcdef0123456789abcdef" }],
          ratelimits: [{ name: "GRANT_LIMIT", namespace_id: "1001", simple: MARKER }],
        }),
        production: level("production", {
          vars: { POLYPHONY_ENVIRONMENT: "production", SERVER_NAME: "{{mcp-server-name}}" },
          services: [{ binding: "FERMATA", service: "polyphony-fermata-production" }],
          kv_namespaces: [{ binding: "REGISTRY", id: "fedcba9876543210fedcba9876543210" }],
          ratelimits: [{ name: "GRANT_LIMIT", namespace_id: "1002", simple: MARKER }],
        }),
      },
    },
    fermata: {
      vars: { POLYPHONY_ENVIRONMENT: "local" },
      env: {
        staging: level("staging", { vars: { POLYPHONY_ENVIRONMENT: "staging", TURNSTILE_SECRET: "1x0000000000000000000000000000000AA", SITE_NAME: "{{site-name}}" }, triggers: { crons: ["0 * * * *"] } }),
        production: level("production", { vars: { POLYPHONY_ENVIRONMENT: "production", SITE_NAME: "{{site-name}}" }, triggers: { crons: ["0 * * * *"] } }),
      },
    },
    "motif-echo": { vars: {}, env: { staging: level("staging"), production: level("production") } },
    overture: { vars: {}, env: { staging: level("staging"), production: level("production") } },
  };
  return {
    all: ["cadence", "fermata", "motif-echo", "overture"],
    lists: { stagingOnly: { workers: ["motif-echo"] }, held: { workers: [] } },
    configs,
    routeTable: {
      cadence: [{ path: "/mcp", match: "prefix" }],
      overture: [
        { path: "/", match: "exact" },
        { path: "/connect", match: "prefix", environments: ["staging"] },
        { path: "/connect/assets", match: "prefix", environments: ["production"] },
        { path: "/chat", match: "prefix", environments: ["staging"] },
      ],
    },
    manifest: {
      workers: {
        cadence: [
          { name: "CADENCE_SIGNING_KEY", kind: "ed25519-private", pair: "claims" },
          { name: "CADENCE_VERIFYING_KEYS", kind: "ed25519-public", pair: "claims" },
        ],
        fermata: [{ name: "SIGN_IN_LINK_KEY", kind: "random32" }, { name: "TURNSTILE_SECRET", kind: "turnstile-secret" }],
        "motif-echo": [{ name: "CADENCE_VERIFYING_KEYS", kind: "ed25519-public", pair: "claims" }],
      },
    },
    jobEnv: {
      staging: ["CLOUDFLARE_API_TOKEN", "POLYPHONY_STAGING_HOST", "TF_VAR_access_owner_emails"],
      production: ["CLOUDFLARE_API_TOKEN", "POLYPHONY_STAGING_HOST", "POLYPHONY_OWNER_TOTP_SECRET"],
    },
    ...over,
  };
}
const subjects = (ds, kind) => ds.filter((d) => d.kind === kind).map((d) => d.subject);

test("given the repo's facts, when the parity report runs, then it lists each environment's Workers, routes, vars, bindings, secrets and key pairs, limits, schedules and deploy config names", () => {
  const f = parityFacts(inputs());
  assert.deepEqual(f.staging.workers, ["cadence", "fermata", "motif-echo", "overture"]);
  assert.deepEqual(f.production.workers, ["cadence", "fermata", "overture"]);
  assert.ok(f.staging.routes.some((r) => r.component === "overture" && r.path === "/chat"));
  assert.ok(!f.production.routes.some((r) => r.path === "/chat"));
  assert.equal(f.staging.config.cadence.vars.SERVER_NAME, "{{mcp-server-name}}");
  assert.deepEqual(f.staging.config.cadence.bindings.services, { FERMATA: "polyphony-fermata-ENV", MOTIF_ECHO: "polyphony-motif-echo-ENV" });
  assert.deepEqual(f.staging.config.cadence.limits, { GRANT_LIMIT: { period: 60, filledBy: "POLYPHONY_CADENCE_GRANT_LIMIT" } });
  assert.deepEqual(f.production.config.fermata.secrets, ["SIGN_IN_LINK_KEY", "TURNSTILE_SECRET"]);
  assert.deepEqual(f.staging.config.fermata.secrets, ["SIGN_IN_LINK_KEY"]);
  assert.deepEqual(f.staging.pairs.claims, { holder: "cadence", verifiers: ["cadence", "motif-echo"] });
  assert.deepEqual(f.production.pairs.claims, { holder: "cadence", verifiers: ["cadence"] });
  assert.deepEqual(f.staging.config.fermata.crons, ["0 * * * *"]);
  assert.ok(f.production.deployConfig.includes("POLYPHONY_OWNER_TOTP_SECRET"));
  assert.deepEqual(f.top.cadence.vars, ["POLYPHONY_ENVIRONMENT", "SERVER_NAME"]);
  const md = renderMarkdown(f, judge(differences(f), [], () => true));
  for (const h of ["Workers", "Routes", "Vars", "Bindings", "Secrets and key pairs", "Limits", "Schedules", "Deploy config names"]) assert.match(md, new RegExp(`## ${h}`));
});

test("given a Worker on staging's deploy list only, then it is a difference, and its routes and config aren't compared again", () => {
  const ds = differences(parityFacts(inputs()));
  assert.deepEqual(subjects(ds, "worker"), ["motif-echo: staging only"]);
  assert.ok(!ds.some((d) => d.kind !== "worker" && d.kind !== "pair" && d.subject.startsWith("motif-echo")));
});

test("given routes, then a staging-only row is a difference, and a production row a staging prefix row of the same Worker covers is not", () => {
  const ds = differences(parityFacts(inputs()));
  assert.deepEqual(subjects(ds, "route").sort(), ["overture /chat (prefix): staging only", "overture /connect (prefix): staging only"]);
});

test("given a production route no staging row covers, then it is a difference", () => {
  const i = inputs();
  i.routeTable.overture.push({ path: "/about", match: "exact", environments: ["production"] });
  assert.ok(subjects(differences(parityFacts(i)), "route").includes("overture /about (exact): production only"));
});

test("given vars, then a var on one side only, and a var filled from different places, are differences; names that carry the environment are not", () => {
  const i = inputs();
  i.configs.fermata.env.staging.vars.SITE_NAME = "Literal staging name";
  const ds = differences(parityFacts(i));
  assert.ok(subjects(ds, "var").includes("cadence ACCESS_AUD: staging only"));
  assert.ok(subjects(ds, "var").includes("fermata SITE_NAME: staging literal, production {{site-name}}"));
  assert.ok(!subjects(ds, "var").some((s) => s.includes("POLYPHONY_ENVIRONMENT")));
  assert.ok(!ds.some((d) => d.kind === "binding" && d.subject.startsWith("cadence FERMATA")));
});

test("given a generated secret production holds that staging holds as a committed var, then it shows as var-versus-secret, not two unrelated differences", () => {
  const ds = differences(parityFacts(inputs()));
  assert.ok(subjects(ds, "secret").includes("fermata TURNSTILE_SECRET: var on staging, secret on production"));
  assert.ok(!subjects(ds, "var").some((s) => s.startsWith("fermata TURNSTILE_SECRET")));
});

test("given the claims pair, when Echo verifies it on staging only, then its verifier sets differ and that is a difference", () => {
  const ds = differences(parityFacts(inputs()));
  assert.deepEqual(subjects(ds, "pair"), ["claims verifiers: staging cadence, motif-echo; production cadence"]);
});

test("given a binding on one side only, or one naming different Workers, then it is a difference", () => {
  const ds = differences(parityFacts(inputs()));
  assert.ok(subjects(ds, "binding").includes("cadence services MOTIF_ECHO: staging only"));
});

test("given a limit filled from a deploy var on one side and left at the committed marker on the other, then it is a difference, and no limit number appears", () => {
  const i = inputs();
  i.configs.cadence.env.production.ratelimits = [{ name: "GRANT_LIMIT", namespace_id: "1002", simple: MARKER }];
  const unfilled = { ...i, fills: { "cadence:GRANT_LIMIT": ["staging"] } };
  const f = parityFacts(unfilled);
  assert.equal(f.production.config.cadence.limits.GRANT_LIMIT.filledBy, "committed marker");
  const ds = differences(f);
  assert.ok(subjects(ds, "limit").includes("cadence GRANT_LIMIT: filled by POLYPHONY_CADENCE_GRANT_LIMIT on staging, committed marker on production"));
  assert.ok(!JSON.stringify(ds).includes("1002"));
});

test("given a cron on one side only, then it is a difference", () => {
  const i = inputs();
  i.configs.fermata.env.production.triggers = { crons: [] };
  assert.ok(subjects(differences(parityFacts(i)), "schedule").includes("fermata 0 * * * *: staging only"));
});

test("given the deploy jobs' env names, then a name one job passes and the other doesn't is a difference", () => {
  const ds = differences(parityFacts(inputs()));
  assert.deepEqual(subjects(ds, "deploy-config").sort(), ["POLYPHONY_OWNER_TOTP_SECRET: production only", "TF_VAR_access_owner_emails: staging only"]);
});

test("given a difference the allowed file names with a reason, when the check runs, then it passes and the report shows the reason", () => {
  const ds = differences(parityFacts(inputs()));
  const allowed = ds.map((d) => ({ ...d, why: `because of ${d.kind}`, ref: "D-18" }));
  const j = judge(ds, allowed, () => true);
  assert.deepEqual([j.unexplained, j.stale, j.invalid], [[], [], []]);
  const md = renderMarkdown(parityFacts(inputs()), j);
  assert.match(md, /motif-echo: staging only \| because of worker \| D-18/);
});

test("given a difference the allowed file doesn't name, when the check runs, then it fails naming it", () => {
  const ds = differences(parityFacts(inputs()));
  const j = judge(ds, [], () => true);
  assert.ok(j.unexplained.some((d) => d.subject === "motif-echo: staging only"));
});

test("given an allowed entry whose difference is gone, when the check runs, then it fails naming the stale entry", () => {
  const j = judge([], [{ kind: "worker", subject: "gone: staging only", why: "old", ref: "D-18" }], () => true);
  assert.deepEqual(j.stale.map((e) => e.subject), ["gone: staging only"]);
});

test("given an allowed entry with no reason, or a reference that names no decision or follow-up file, then it is refused", () => {
  const d = { kind: "worker", subject: "motif-echo: staging only" };
  const j = judge([d], [{ ...d, why: "", ref: "D-18" }, { ...d, subject: "x", why: "y", ref: "D-99999" }, { ...d, subject: "z", why: "y", ref: "nope" }], (ref) => ref === "D-18");
  assert.equal(j.invalid.length, 3);
});

// Code review round 1: an env-level key the model doesn't know fails, never passes silently.
const withLevel = (component, env, extra) => {
  const i = inputs();
  i.configs[component].env[env] = { ...i.configs[component].env[env], ...extra };
  return i;
};

test("given a staging-only binding kind the check doesn't know (vectorize), when the check runs, then it fails naming the Worker and the key, and no allowed entry can excuse it", () => {
  const ds = differences(parityFacts(withLevel("cadence", "staging", { vectorize: [{ binding: "INDEX", index_name: "x" }] })));
  const d = ds.find((x) => x.kind === "unknown");
  assert.match(d.subject, /^cadence vectorize: a staging setting the parity check doesn't know/);
  const j = judge(ds, [{ ...d, why: "try to excuse it", ref: "D-18" }], () => true);
  assert.equal(j.invalid.length, 1);
  assert.ok(j.unexplained.some((x) => x.kind === "unknown"));
  assert.match(renderMarkdown(parityFacts(withLevel("cadence", "staging", { vectorize: [{ binding: "INDEX", index_name: "x" }] })), j), /## Settings the check doesn't know/);
});

test("given Workers AI (D-387), it is compared as a binding: on staging only it is a difference, and the same binding on both sides is none", () => {
  const one = differences(parityFacts(withLevel("cadence", "staging", { ai: { binding: "AI" } })));
  assert.ok(!one.some((x) => x.kind === "unknown"));
  assert.ok(subjects(one, "binding").includes("cadence ai AI: staging only"), JSON.stringify(subjects(one, "binding")));
  const i = withLevel("cadence", "staging", { ai: { binding: "AI" } });
  i.configs.cadence.env.production.ai = { binding: "AI" };
  assert.ok(!differences(parityFacts(i)).some((x) => x.subject.includes(" ai ")));
});

test("given workers_dev on production only, or compatibility_flags that differ, when the check runs, then each is a setting difference and no value appears", () => {
  const a = differences(parityFacts(withLevel("cadence", "production", { workers_dev: true })));
  assert.deepEqual(subjects(a, "setting"), ["cadence workers_dev: production only"]);
  const i = withLevel("cadence", "staging", { compatibility_flags: ["nodejs_compat", "secret_flag_value"] });
  i.configs.cadence.env.production.compatibility_flags = ["nodejs_compat"];
  const b = differences(parityFacts(i));
  assert.deepEqual(subjects(b, "setting"), ["cadence compatibility_flags: differs"]);
  assert.doesNotMatch(JSON.stringify(b) + renderMarkdown(parityFacts(i), judge(b, [], () => true)), /secret_flag_value/);
});

test("given settings that differ only by the environment in a name, then they are not a difference", () => {
  const i = withLevel("cadence", "staging", { observability: { enabled: true, logs: { destination: "polyphony-cadence-staging" } } });
  i.configs.cadence.env.production.observability = { logs: { destination: "polyphony-cadence-production" }, enabled: true };
  assert.deepEqual(subjects(differences(parityFacts(i)), "setting"), []);
});

test("given every env-level key the repo's Workers use, then each is known: compared, or ignored with a reason", () => {
  const f = parityFacts(readRepoFacts(REPO));
  for (const env of ["staging", "production"]) for (const c of f[env].workers) assert.deepEqual(f[env].config[c].unknown, [], `${env} ${c}`);
  for (const [k, why] of Object.entries(KNOWN_KEYS)) assert.ok(why.trim() !== "", k);
});

test("given two different committed literals for the same var, then it is a difference that names neither value", () => {
  const i = withLevel("fermata", "staging", { vars: { POLYPHONY_ENVIRONMENT: "staging", SITE_NAME: "{{site-name}}", HSTS: "max-age=1-staging-literal" } });
  i.configs.fermata.env.production.vars = { POLYPHONY_ENVIRONMENT: "production", SITE_NAME: "{{site-name}}", HSTS: "max-age=2-production-literal" };
  const ds = differences(parityFacts(i));
  assert.ok(subjects(ds, "var").includes("fermata HSTS: committed literals differ"));
  assert.doesNotMatch(JSON.stringify(ds), /literal"|max-age/);
});

test("given a limit whose committed period differs, then it is a limit difference", () => {
  const i = inputs();
  i.configs.cadence.env.production.ratelimits = [{ name: "GRANT_LIMIT", namespace_id: "1002", simple: { ...MARKER, period: 10 } }];
  assert.ok(subjects(differences(parityFacts(i)), "limit").includes("cadence GRANT_LIMIT: committed period differs"));
});

test("given a well-formed reference whose file doesn't exist, then the entry is refused", () => {
  const d = { kind: "worker", subject: "motif-echo: staging only" };
  const j = judge([d], [{ ...d, why: "a reason", ref: "FU-9999" }], (ref) => ref !== "FU-9999");
  assert.deepEqual(j.invalid.map((e) => e.problems), [["ref names no decision or follow-up file"]]);
  assert.equal(j.unexplained.length, 1);
});

test("given a repo tree, refExistsIn pads the number to four digits, needs a .md file, and is false for a missing directory", () => {
  const dir = mkdtempSync(join(tmpdir(), "parity-refs-"));
  try {
    assert.equal(refExistsIn(dir)("D-18"), false, "no decisions directory");
    mkdirSync(join(dir, "requirements/decisions"), { recursive: true });
    writeFileSync(join(dir, "requirements/decisions/D-0018-echo.md"), "");
    writeFileSync(join(dir, "requirements/decisions/D-0019-notes.txt"), "");
    const has = refExistsIn(dir);
    assert.equal(has("D-18"), true);
    assert.equal(has("D-0018"), true);
    assert.equal(has("D-180"), false);
    assert.equal(has("D-19"), false, "not a .md file");
    assert.equal(has("FU-18"), false, "no follow-ups directory");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("given env at the workflow, the job and the deploy step, then the deploy config names include all three", () => {
  const yml = `env:\n  WF_LEVEL: x\njobs:\n  staging:\n    env:\n      JOB_LEVEL: x\n    steps:\n      - run: development/scripts/deploy/staging.sh\n        env:\n          STEP_LEVEL: x\n  production:\n    steps:\n      - run: development/scripts/deploy/production.sh\n`;
  const e = deployJobEnv(yml);
  assert.deepEqual(e.staging, ["JOB_LEVEL", "STEP_LEVEL", "WF_LEVEL"]);
  assert.deepEqual(e.production, ["WF_LEVEL"]);
});

test("given the repo as it is, when the parity check runs, then every difference is explained by parity-allowed.json", () => {
  const r = spawnSync(process.execPath, [CLI], { cwd: REPO, encoding: "utf8" });
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test("given the repo as it is, then the report lists production's Workers and Echo as staging only", () => {
  const f = parityFacts(readRepoFacts(REPO));
  assert.ok(!f.production.workers.includes("motif-echo"));
  assert.ok(f.staging.workers.includes("motif-echo"));
});

// Security (D-372; story security line 1).
test("security: given vars that hold a literal value, a host or a resource id, when the report and the differences are written, then no value, host or id appears in them", () => {
  const i = inputs();
  i.configs.fermata.env.staging.vars.SITE_NAME = "Secret-ish literal value";
  i.configs.cadence.env.staging.vars.HOST_HINT = "staging.example.org";
  const f = parityFacts(i);
  const ds = differences(f);
  const out = renderMarkdown(f, judge(ds, [], () => true)) + JSON.stringify(ds) + JSON.stringify(f);
  for (const bad of ["Secret-ish literal value", "staging.example.org", "0123456789abcdef0123456789abcdef", "fedcba9876543210fedcba9876543210", "1x0000000000000000000000000000000AA", "1001", "1002"]) {
    assert.ok(!out.includes(bad), `the report holds ${bad}`);
  }
});

test("security: given the CLI, when it reports, then it prints the report from repo files only and reads no environment variable values", () => {
  const r = spawnSync(process.execPath, [CLI, "--markdown"], { cwd: REPO, encoding: "utf8", env: { PATH: process.env.PATH, POLYPHONY_STAGING_HOST: "leak.example.org" } });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(!r.stdout.includes("leak.example.org"));
  assert.match(r.stdout, /## Workers/);
});
