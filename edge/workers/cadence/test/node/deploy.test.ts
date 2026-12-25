// What the deploy hands wrangler for Cadence (CAD-0002): the guard's own
// plan and generated config, run by the installed wrangler as a dry run
// (nothing leaves the machine; no Cloudflare credentials in the child).
// FU-102: the guard's provisioning off-switch and flags are ones this
// wrangler accepts (it refuses unknown flags, so a misspelt one fails).
// FU-103: the bindings wrangler reports are exactly the checker's view.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { mcpResourceUrl, oauthIssuerUrl, readHosts } from "@polyphony/testkit/environments";
import { afterAll, describe, expect, it } from "vitest";
import { dryRunEnv, wranglerBin } from "../../../../../development/scripts/edge/bundle.mjs";
import { PROVISIONING_OFF, planWranglerCall } from "../../../../../development/scripts/environments/lib/guard.mjs";
import { readJsonc } from "../../../../../development/scripts/environments/lib/jsonc.mjs";
import { checkWorker, deployConfigFor } from "../../../../../development/scripts/environments/lib/rules.mjs";

const worker = resolve(import.meta.dirname, "..", "..");
const edge = resolve(worker, "..", "..");
const scratch = mkdtempSync(join(tmpdir(), "cadence-deploy-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

// Fixture Access facts, shaped like staging's state outputs.
const ACCESS = { POLYPHONY_ACCESS_TEAM_DOMAIN: "https://example-team.cloudflareaccess.com", POLYPHONY_ACCESS_AUD: "fixture-audience-tag" };
// A fixture deploy config (D-104), not the synthetic sample the guard refuses.
const DEPLOY_CONFIG = {
  POLYPHONY_STAGING_HOST: "staging.example.net",
  POLYPHONY_STAGING_ZONE: "example.net",
  POLYPHONY_PRODUCTION_HOST: "example.net",
  POLYPHONY_PRODUCTION_ZONE: "example.net",
  POLYPHONY_OWNER_DISPLAY_NAME: "Fixture Owner",
  POLYPHONY_SITE_NAME: "Fixture Site",
  POLYPHONY_OWNER_EMAIL: "owner@example.net",
  // A SubjectId shape (43 base64url characters, D-207), filled into CADENCE_OWNER_SUBJECT_ID (CAD-0003 PR 2).
  POLYPHONY_OWNER_SUBJECT_ID: `${"B".repeat(42)}E`,
  POLYPHONY_ACCESS_OWNER_IDENTITY: "owner@example.net",
  POLYPHONY_LICENCE_HOLDER: "Fixture Owner",
  POLYPHONY_CONTENT_LICENCE: "Fixture licence",
  POLYPHONY_LICENCE_REQUEST_POINTER: "Fixture pointer",
};
// Made-up per-Grant limit numbers (CAD-0004 PR 1; the real ones are deploy config, D-06).
const GRANT_LIMIT = { limit: 41, period: 10 };
// And the pages' (FU-852).
const PAGE_LIMIT = { limit: 47, period: 60 };
// A made-up server name (CAD-0005, D-367; the real ones are deploy config).
const SERVER_NAME = "fixture-server";
// A made-up Health policy (CAD-0006 PR 3, D-391; the real ones are deploy config, D-06).
const HEALTH_POLICY = JSON.stringify({ open_after_failures: 3, close_after_successes: 2, probe_timeout_ms: 4321, slow_probe_ms: 1234, isolate_open_after: 3, isolate_cool_down_secs: 30, snapshot_fresh_secs: 10, snapshot_max_age_secs: 60 });
const processEnv = {
  ...DEPLOY_CONFIG,
  ...ACCESS,
  POLYPHONY_CADENCE_GRANT_LIMIT: JSON.stringify(GRANT_LIMIT),
  POLYPHONY_CADENCE_PAGE_LIMIT: JSON.stringify(PAGE_LIMIT),
  POLYPHONY_MCP_SERVER_NAME: SERVER_NAME,
  POLYPHONY_CADENCE_HEALTH_POLICY: HEALTH_POLICY,
};
const hosts = readHosts(DEPLOY_CONFIG);

type Env = "staging" | "production";

function raw(): Record<string, unknown> {
  const r = readJsonc(readFileSync(join(worker, "wrangler.jsonc"), "utf8"));
  if (!r.ok) throw new Error(`wrangler.jsonc: ${r.error}`);
  return r.value;
}

/** The guard's plan and config for `env`, then wrangler run with exactly its arguments (and extra ones), from edge/. */
function dryRun(env: Env, extra: string[] = []) {
  const plan = planWranglerCall(["deploy", "--env", env, "--dry-run"], processEnv, { workerDir: worker });
  if (!plan.ok) throw new Error(plan.reason);
  const generated = deployConfigFor("cadence", env, raw(), plan.hosts, { access: plan.access, ownerSubjectId: plan.ownerSubjectId, grantLimit: plan.grantLimit, pageLimit: plan.pageLimit, serverName: plan.serverName, healthPolicy: plan.healthPolicy });
  if (!generated.ok) throw new Error(generated.reason);
  writeFileSync(plan.configPath, JSON.stringify(generated.value), { flag: "wx", mode: 0o600 });
  try {
    const run = spawnSync(wranglerBin(edge), [...plan.args, "--outdir", join(scratch, env), ...extra], {
      cwd: edge,
      env: { ...dryRunEnv(), WRANGLER_LOG: "log" },
      encoding: "utf8",
    });
    return { plan, config: generated.value as { env: Record<Env, Record<string, unknown>> }, status: run.status, out: `${run.stdout}\n${run.stderr}` };
  } finally {
    rmSync(plan.configPath, { force: true });
  }
}

/** The binding names in wrangler's "has access to the following bindings" table. */
function reportedBindings(out: string): string[] {
  return [...out.matchAll(/^env\.([A-Z][A-Z0-9_]*)\b/gm)].map((m) => m[1] ?? "").sort();
}

/** The checker's view of an env's bindings: its service bindings, Durable Object bindings (CAD-0006), Rate Limiting bindings (CAD-0004) and vars. */
function checkedBindings(level: Record<string, unknown>): string[] {
  const services = (level.services as { binding: string }[] | undefined) ?? [];
  const objects = (level.durable_objects as { bindings?: { name: string }[] } | undefined)?.bindings ?? [];
  const limits = (level.ratelimits as { name: string }[] | undefined) ?? [];
  return [...services.map((s) => s.binding), ...objects.map((o) => o.name), ...limits.map((l) => l.name), ...Object.keys((level.vars as object | undefined) ?? {})].sort();
}

describe("the checker", () => {
  it("passes Cadence's wrangler.jsonc, given the deploy's staging-only list (REP-0007: production leaves out Repertoire's binding)", () => {
    const stagingOnly = (JSON.parse(readFileSync(join(edge, "..", "development", "scripts", "deploy", "staging-only.json"), "utf8")) as { workers: string[] }).workers;
    expect(checkWorker("cadence", raw(), stagingOnly).findings).toEqual([]);
  });
});

describe.each(["staging", "production"] as const)("the guard's %s deploy, as a wrangler dry run", (env) => {
  const r = dryRun(env);

  it("succeeds with the guard's flags, provisioning off and --strict (FU-102)", () => {
    expect(r.status, r.out).toBe(0);
    for (const flag of [...PROVISIONING_OFF, "--strict", "--config", "--env"]) expect(r.plan.args).toContain(flag);
  });

  it("reports exactly the bindings the checker sees (FU-103)", () => {
    const level = r.config.env[env];
    expect(reportedBindings(r.out)).toEqual(checkedBindings(level));
    // D-18 (CAD-0005): Echo is bound on staging only.
    if (env === "staging") {
      expect(reportedBindings(r.out)).toContain("MOTIF_ECHO");
      expect(r.out).toContain("polyphony-motif-echo-staging#EchoMotif");
    } else {
      expect(reportedBindings(r.out)).not.toContain("MOTIF_ECHO");
      expect(r.out).not.toContain("motif-echo");
    }
    expect(reportedBindings(r.out)).toContain("MOTIF_FUGUE");
    expect(r.out).toContain(`polyphony-motif-fugue-${env}#FugueMotif`);
    expect(reportedBindings(r.out)).toContain("MOTIF_REPERTOIRE");
    expect(r.out).toContain(`polyphony-motif-repertoire-${env}#RepertoireMotif`);
    expect(reportedBindings(r.out)).toContain("MOTIF_TONIC");
    expect(r.out).toContain(`polyphony-motif-tonic-${env}#TonicMotif`);
    expect(reportedBindings(r.out)).toContain("FERMATA");
    expect(r.out).toContain(`polyphony-fermata-${env}#TokenAuthority`);
  });

  it("fills the issuer with the environment's MCP URL, the authorization server with its Fermata issuer, the Owner's SubjectId, and staging's Access facts from the deploy, with no placeholder left", () => {
    const vars = r.config.env[env].vars as Record<string, string>;
    const url = mcpResourceUrl(env, hosts.ok ? hosts.value : undefined);
    expect(url.ok && vars.CADENCE_ISSUER).toBe(url.ok ? url.value : "");
    const as = oauthIssuerUrl(env, hosts.ok ? hosts.value : undefined);
    expect(as.ok && vars.CADENCE_AUTHORIZATION_SERVER).toBe(as.ok ? as.value : "");
    expect(vars.CADENCE_OWNER_SUBJECT_ID).toBe(DEPLOY_CONFIG.POLYPHONY_OWNER_SUBJECT_ID);
    expect(vars.CADENCE_SERVER_NAME).toBe(SERVER_NAME);
    expect(vars.CADENCE_HEALTH_POLICY).toBe(HEALTH_POLICY);
    if (env === "staging") {
      expect(vars.ACCESS_TEAM_DOMAIN).toBe(ACCESS.POLYPHONY_ACCESS_TEAM_DOMAIN);
      expect(vars.ACCESS_AUD).toBe(ACCESS.POLYPHONY_ACCESS_AUD);
    } else {
      expect(Object.keys(vars).sort()).toEqual(["CADENCE_AUTHORIZATION_SERVER", "CADENCE_HEALTH_POLICY", "CADENCE_ISSUER", "CADENCE_OWNER_SUBJECT_ID", "CADENCE_SERVER_NAME", "POLYPHONY_ENVIRONMENT"]);
    }
    expect(JSON.stringify(r.config)).not.toContain("{{");
  });

  it("fills each limit's numbers from its own variable, on this environment's own namespaces (CAD-0004, D-327; FU-852)", () => {
    const limits = r.config.env[env].ratelimits as { name: string; namespace_id: string; simple: unknown }[];
    expect(limits).toEqual([
      { name: "GRANT_LIMIT", namespace_id: env === "staging" ? "7032002" : "7032001", simple: GRANT_LIMIT },
      { name: "PAGE_LIMIT", namespace_id: env === "staging" ? "7032005" : "7032004", simple: PAGE_LIMIT },
    ]);
    expect(reportedBindings(r.out)).toEqual(expect.arrayContaining(["GRANT_LIMIT", "PAGE_LIMIT"]));
  });
});

describe.each(["staging", "production"] as const)("the probe run's schedule and policy in %s (CAD-0006 PR 3)", (env) => {
  const r = dryRun(env);

  it("declares the REGISTRY binding, the MotifRegistry class and the one-minute cron, as wrangler reads them", () => {
    expect(r.status, r.out).toBe(0);
    const level = r.config.env[env];
    expect(level.triggers).toEqual({ crons: ["* * * * *"] });
    expect(level.durable_objects).toEqual({ bindings: [{ name: "REGISTRY", class_name: "MotifRegistry" }] });
    expect(level.exports).toEqual({ MotifRegistry: { type: "durable-object", storage: "sqlite" } });
    expect(reportedBindings(r.out)).toContain("REGISTRY");
    expect(r.out).toContain("MotifRegistry");
  });

  it("security: without the Health policy the fill refuses, naming the variable and never a value", () => {
    const plan = planWranglerCall(["deploy", "--env", env, "--dry-run"], { ...processEnv, POLYPHONY_CADENCE_HEALTH_POLICY: "" }, { workerDir: worker });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    const generated = deployConfigFor("cadence", env, raw(), plan.hosts, { access: plan.access, ownerSubjectId: plan.ownerSubjectId, grantLimit: plan.grantLimit, pageLimit: plan.pageLimit, serverName: plan.serverName, healthPolicy: plan.healthPolicy });
    expect(generated).toEqual({ ok: false, reason: expect.stringMatching(/POLYPHONY_CADENCE_HEALTH_POLICY/) });
  });
});

describe("FU-102's control", () => {
  it("this wrangler refuses a flag it doesn't know, so the accepted off-switch is a real one", () => {
    const r = dryRun("staging", ["--no-x-not-a-wrangler-flag"]);
    expect(r.status).not.toBe(0);
    expect(r.out).toMatch(/Unknown argument/i);
  });
});

describe("security: staging without its Access facts", () => {
  it("is refused before wrangler runs, naming the variables and no value", () => {
    const plan = planWranglerCall(["deploy", "--env", "staging", "--dry-run"], DEPLOY_CONFIG, { workerDir: worker });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    const generated = deployConfigFor("cadence", "staging", raw(), plan.hosts, { access: plan.access, ownerSubjectId: plan.ownerSubjectId, serverName: SERVER_NAME, healthPolicy: HEALTH_POLICY });
    expect(generated).toEqual({ ok: false, reason: expect.stringMatching(/POLYPHONY_ACCESS_TEAM_DOMAIN and POLYPHONY_ACCESS_AUD/) });
  });
});
