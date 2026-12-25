// CAD-0005 PR 1: production's config before the launch. Cadence's MCP
// server name is deploy config per environment (D-367); Echo is never bound
// on production (D-18); Fermata's production pages get the site's name and
// /privacy on production's host (FU-644). REP-0007 PR 3: a binding to any
// Worker on staging-only.json may be left out of production, as Echo's is.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { SAMPLE_HOSTS } from "../../../../../edge/packages/testkit/src/environments.ts";
import { MCP_SERVER_NAME_VAR, VAR_PLACEHOLDERS, checkWorker, deployConfigFor, mcpServerNameProblem } from "../../../environments/lib/rules.mjs";
import { readJsonc } from "../../../environments/lib/jsonc.mjs";
import { checkTree } from "../../../environments/lib/tree.mjs";
import { CONDITIONAL_VARS, checkJob, requiredNames } from "../../../deploy/lib/config.mjs";
import { PRIVATE_CONFIG } from "../../../environments/lib/guard.mjs";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../..");
/** The Workers the deploy keeps off production: a binding to one may be left out there (REP-0007). */
const STAGING_ONLY = JSON.parse(readFileSync(join(REPO, "development/scripts/deploy/staging-only.json"), "utf8")).workers;
const OWNER = "FixtureOwnerSubject".padEnd(43, "_");
const GRANT = JSON.stringify({ limit: 41, period: 10 });
const facts = (over = {}) => ({ ownerSubjectId: OWNER, grantLimit: GRANT, pageLimit: GRANT, serverName: "fixture-server", siteName: "Fixture Site", healthPolicy: JSON.stringify({ open_after_failures: 3, close_after_successes: 2, probe_timeout_ms: 4321, slow_probe_ms: 1234, isolate_open_after: 3, isolate_cool_down_secs: 30, snapshot_fresh_secs: 10, snapshot_max_age_secs: 60 }), ...over });
const read = (component) => {
  const parsed = readJsonc(readFileSync(join(REPO, `edge/workers/${component}/wrangler.jsonc`), "utf8"));
  assert.ok(parsed.ok);
  return structuredClone(parsed.value);
};
const rules = (findings) => findings.map((f) => f.rule);

test("given the server name placeholder, it is filled in staging and production only, from the variable", () => {
  assert.equal(MCP_SERVER_NAME_VAR, "POLYPHONY_MCP_SERVER_NAME");
  assert.deepEqual(VAR_PLACEHOLDERS["{{mcp-server-name}}"], ["staging", "production"]);
  const r = deployConfigFor("cadence", "production", read("cadence"), SAMPLE_HOSTS, facts());
  assert.ok(r.ok, r.reason);
  assert.equal(r.value.env.production.vars.CADENCE_SERVER_NAME, "fixture-server");
});

test("security: given no server name or a bad one, the deploy refuses naming the variable, never the value", () => {
  for (const bad of [undefined, "", "Robin", "ab", "-x-y", "x-y-", "has space", "x".repeat(41), "{{mcp-server-name}}"]) {
    const r = deployConfigFor("cadence", "production", read("cadence"), SAMPLE_HOSTS, facts({ serverName: bad }));
    assert.equal(r.ok, false, String(bad));
    assert.match(r.reason, /POLYPHONY_MCP_SERVER_NAME/);
    if (typeof bad === "string" && bad.length > 3 && !bad.includes("{{")) assert.ok(!r.reason.includes(bad), r.reason);
  }
  for (const good of ["stephen-gilboy", "polyphony-staging", "abc"]) assert.equal(mcpServerNameProblem(good), null, good);
});

test("given a run that deploys Cadence, the job needs the server name and refuses a bad one by name", () => {
  assert.deepEqual(CONDITIONAL_VARS[MCP_SERVER_NAME_VAR], ["{{mcp-server-name}}"]);
  const uses = new Set(["{{mcp-server-name}}"]);
  for (const job of ["staging", "production"]) {
    const base = Object.fromEntries(requiredNames(job).map((n) => [n, "set"]));
    assert.ok(checkJob(job, base, { placeholders: uses }).some((x) => x.includes(`${MCP_SERVER_NAME_VAR} not set`)), job);
    assert.ok(!checkJob(job, base, { placeholders: new Set() }).some((x) => x.includes(MCP_SERVER_NAME_VAR)), job);
    const bad = checkJob(job, { ...base, [MCP_SERVER_NAME_VAR]: "Not A Name" }, { placeholders: uses });
    assert.ok(bad.some((x) => x.includes(MCP_SERVER_NAME_VAR)) && !bad.join(" ").includes("Not A Name"), bad.join("; "));
  }
});

test("given deploy.yml and the repo settings, staging and production pass and list the server name, and production its limits as secrets (D-428)", () => {
  const yml = readFileSync(join(REPO, ".github/workflows/deploy.yml"), "utf8");
  const job = (name, next) => yml.slice(yml.indexOf(`\n  ${name}:\n`), next ? yml.indexOf(`\n  ${next}:\n`) : undefined);
  const settings = JSON.parse(readFileSync(join(REPO, "development/scripts/repo-settings/settings.json"), "utf8"));
  const production = ["POLYPHONY_MCP_SERVER_NAME", "POLYPHONY_FERMATA_LIFETIMES", "POLYPHONY_FERMATA_SIGN_IN_LIMITS", "POLYPHONY_FERMATA_OAUTH_LIMIT", "POLYPHONY_CADENCE_GRANT_LIMIT", "POLYPHONY_CADENCE_PAGE_LIMIT", "POLYPHONY_CADENCE_HEALTH_POLICY"];
  for (const [name, next, names] of [["staging", "staging-live", ["POLYPHONY_MCP_SERVER_NAME"]], ["production", null, production]]) {
    for (const n of names) {
      const [from, list] = PRIVATE_CONFIG.includes(n) ? ["secrets", "secrets"] : ["vars", "variables"];
      assert.match(job(name, next), new RegExp(`\\n {10}${n}: \\$\\{\\{ ${from}\\.${n} \\}\\}\\n`), `${name}: ${n}`);
      assert.ok(settings.environments[name][list].includes(n), `${name} settings: ${n}`);
    }
  }
});

test("security: given a production service binding to Echo, the check refuses it (D-18); the repo's Cadence binds none", () => {
  assert.deepEqual(checkWorker("cadence", read("cadence"), STAGING_ONLY).findings, []);
  const c = read("cadence");
  c.env.production.services.push({ binding: "MOTIF_ECHO", service: "polyphony-motif-echo-production", entrypoint: "EchoMotif" });
  assert.ok(rules(checkWorker("cadence", c, STAGING_ONLY).findings).includes("no-echo-in-production"));
});

test("given Echo's binding missing from production only, the binding check allows it; missing from staging, it still refuses", () => {
  const c = read("cadence");
  assert.ok(!c.env.production.services.some((s) => s.binding === "MOTIF_ECHO"));
  assert.ok(!rules(checkWorker("cadence", c, STAGING_ONLY).findings).includes("binding-names"));
  c.env.staging.services = c.env.staging.services.filter((s) => s.binding !== "MOTIF_ECHO");
  c.env.production.services.push({ binding: "MOTIF_ECHO", service: "polyphony-motif-echo-production", entrypoint: "EchoMotif" });
  assert.ok(rules(checkWorker("cadence", c, STAGING_ONLY).findings).includes("binding-names"));
  const d = read("cadence");
  d.env.production.services = d.env.production.services.filter((s) => s.binding !== "MOTIF_TONIC");
  assert.ok(rules(checkWorker("cadence", d, STAGING_ONLY).findings).includes("binding-names"), "only a staging-only Worker's binding may be left out");
});

/** Cadence's config as while Repertoire is staging-only: no binding to it on production (as REP-0007 had it, and as a rollback of REP-0010 has it). */
const beforeRepertoire = () => {
  const c = read("cadence");
  c.env.production.services = c.env.production.services.filter((s) => s.binding !== "MOTIF_REPERTOIRE");
  return c;
};

test("given Repertoire listed as staging-only, Cadence's binding to it may be left out of production only; off the list, or bound to another Worker's name, it is refused (REP-0007)", () => {
  const list = [...STAGING_ONLY, "motif-repertoire"];
  const c = beforeRepertoire();
  assert.deepEqual(checkWorker("cadence", c, list).findings, []);
  assert.ok(rules(checkWorker("cadence", c).findings).includes("binding-names"), "without the list, only Echo's binding may be left out");
  assert.ok(rules(checkWorker("cadence", c, ["motif-tonic"]).findings).includes("binding-names"), "another Worker's listing doesn't let Repertoire's binding go");
  const d = beforeRepertoire();
  d.env.staging.services = d.env.staging.services.filter((s) => s.binding !== "MOTIF_REPERTOIRE");
  assert.ok(rules(checkWorker("cadence", d, list).findings).includes("binding-names"), "missing from staging, it is refused even when listed");
  const e = beforeRepertoire();
  for (const level of [e, e.env.staging]) for (const s of level.services) if (s.binding === "MOTIF_REPERTOIRE") s.service = s.service.replace("motif-repertoire", "motif-tonic");
  assert.ok(rules(checkWorker("cadence", e, list).findings).includes("binding-names"), "a binding named for Repertoire but bound to another Worker isn't let go");
});

test("given the repo's tree, Cadence binds Repertoire at every level (REP-0010), and leaving production's out is refused now that staging-only.json doesn't list it", () => {
  const c = read("cadence");
  for (const level of [c, c.env.staging, c.env.production]) assert.ok(level.services.some((s) => s.binding === "MOTIF_REPERTOIRE"));
  assert.ok(!STAGING_ONLY.includes("motif-repertoire"));
  assert.ok(rules(checkWorker("cadence", beforeRepertoire(), STAGING_ONLY).findings).includes("binding-names"));
  const { findings } = checkTree(REPO);
  assert.deepEqual(findings.filter((f) => f.file === "edge/workers/cadence/wrangler.jsonc"), []);
});

test("given a staging-only.json that names a Worker, the tree check reads it: Cadence's production binding to that Worker may be left out", () => {
  const t = mkdtempSync(join(tmpdir(), "staging-only-"));
  try {
    mkdirSync(join(t, "edge", "workers", "cadence"), { recursive: true });
    mkdirSync(join(t, "development", "scripts", "deploy"), { recursive: true });
    writeFileSync(join(t, "edge", "workers", "cadence", "wrangler.jsonc"), JSON.stringify(beforeRepertoire()));
    const list = (workers) => writeFileSync(join(t, "development", "scripts", "deploy", "staging-only.json"), JSON.stringify({ workers }));
    const refused = () => rules(checkTree(t).findings.filter((f) => f.file === "edge/workers/cadence/wrangler.jsonc")).includes("binding-names");
    list(["motif-repertoire"]);
    assert.equal(refused(), false);
    list([]);
    assert.equal(refused(), true);
  } finally {
    rmSync(t, { recursive: true, force: true });
  }
});

test("given Echo's production gap, it needs no list (Echo is always staging only)", () => {
  const c = read("cadence");
  assert.ok(!c.env.production.services.some((s) => s.binding === "MOTIF_ECHO"), "Echo is not bound on production");
  assert.deepEqual(checkWorker("cadence", c).findings, []);
  assert.deepEqual(checkWorker("cadence", c, []).findings, []);
});

test("given a staging-only.json that doesn't read as a list of components, then the tree check names it", () => {
  const cases = { "not JSON": "{", "no list": '{"workers": "motif-repertoire"}', "a non-string entry": '{"workers": ["motif-repertoire", 7]}', "not a component name": '{"workers": ["Motif Repertoire"]}' };
  for (const [name, text] of Object.entries(cases)) {
    const t = mkdtempSync(join(tmpdir(), "staging-only-"));
    try {
      mkdirSync(join(t, "edge", "workers"), { recursive: true });
      mkdirSync(join(t, "development", "scripts", "deploy"), { recursive: true });
      writeFileSync(join(t, "development", "scripts", "deploy", "staging-only.json"), text);
      assert.ok(rules(checkTree(t).findings).includes("staging-only-list"), name);
    } finally {
      rmSync(t, { recursive: true, force: true });
    }
  }
  const t = mkdtempSync(join(tmpdir(), "staging-only-"));
  try {
    mkdirSync(join(t, "edge", "workers"), { recursive: true });
    assert.ok(!rules(checkTree(t).findings).includes("staging-only-list"), "an absent list is an empty one");
  } finally {
    rmSync(t, { recursive: true, force: true });
  }
});

test("given Fermata's production config, its pages get the site's name and /privacy on production's host", () => {
  assert.deepEqual(VAR_PLACEHOLDERS["{{privacy-href}}"], ["staging", "production"]);
  assert.deepEqual(VAR_PLACEHOLDERS["{{site-name}}"], ["staging", "production"]);
  const c = read("fermata");
  assert.equal(c.env.production.vars.SITE_NAME, "{{site-name}}");
  assert.equal(c.env.production.vars.PRIVACY_HREF, "{{privacy-href}}");
  const vars = { SITE_NAME: "{{site-name}}", PRIVACY_HREF: "{{privacy-href}}" };
  const level = { ...read("cadence"), env: { production: { ...read("cadence").env.production, vars: { ...read("cadence").env.production.vars, ...vars } } } };
  const r = deployConfigFor("cadence", "production", level, SAMPLE_HOSTS, facts());
  assert.ok(r.ok, r.reason);
  assert.equal(r.value.env.production.vars.SITE_NAME, "Fixture Site");
  assert.equal(r.value.env.production.vars.PRIVACY_HREF, `https://${SAMPLE_HOSTS.production.host}/privacy`);
  const none = deployConfigFor("cadence", "production", level, SAMPLE_HOSTS, facts({ siteName: "" }));
  assert.equal(none.ok, false);
  assert.match(none.reason, /POLYPHONY_SITE_NAME/);
});

test("given Fermata's production Turnstile sitekey placeholder, it is filled from production's state in production only, and never with a test key (FU-497, D-267)", () => {
  assert.deepEqual(VAR_PLACEHOLDERS["{{fermata-turnstile-sitekey}}"], ["production"]);
  const c = read("fermata");
  assert.equal(c.env.production.vars.TURNSTILE_SITEKEY, "{{fermata-turnstile-sitekey}}");
  assert.equal(Object.hasOwn(c.env.production.vars, "TURNSTILE_SECRET"), false, "the secret is a Worker secret, never a var");
  const sitekey = ["0x4AAAAAAA", "FixtureSite", "key01"].join("");
  const level = { ...read("cadence"), env: { production: { ...read("cadence").env.production, vars: { ...read("cadence").env.production.vars, TURNSTILE_SITEKEY: "{{fermata-turnstile-sitekey}}" } } } };
  const r = deployConfigFor("cadence", "production", level, SAMPLE_HOSTS, facts({ turnstileSitekey: sitekey }));
  assert.ok(r.ok, r.reason);
  assert.equal(r.value.env.production.vars.TURNSTILE_SITEKEY, sitekey);
  for (const bad of [undefined, "short", ["1x", "0".repeat(20), "AA"].join("")]) {
    const no = deployConfigFor("cadence", "production", level, SAMPLE_HOSTS, facts({ turnstileSitekey: bad }));
    assert.equal(no.ok, false, String(bad));
    assert.match(no.reason, /fermata_turnstile_sitekey/);
  }
  const staging = read("fermata");
  staging.env.staging.vars.TURNSTILE_SITEKEY = "{{fermata-turnstile-sitekey}}";
  assert.ok(checkWorker("fermata", staging).findings.some((f) => f.path === "env.staging.vars.TURNSTILE_SITEKEY"), "staging keeps the test pair");
});
