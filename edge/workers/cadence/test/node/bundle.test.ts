// Cadence as production would get it (CAD-0002), built by wrangler's own
// bundler (`deploy --dry-run`: nothing leaves the machine, no Cloudflare
// credentials in the child), and Wrangler's own reading of wrangler.jsonc.
// Runs in Node: it spawns wrangler.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import { TEST_ACCESS_AUD, TEST_ACCESS_CLIENT_ID, TEST_ACCESS_TEAM } from "@polyphony/testkit/access";
import { assertNoTestMaterial } from "@polyphony/testkit/claims";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { unstable_readConfig } from "wrangler";
import { dryRunBundle } from "../../../../../development/scripts/edge/bundle.mjs";
import { readJsonc } from "../../../../../development/scripts/environments/lib/jsonc.mjs";

const COMPONENT = "cadence";
const worker = resolve(import.meta.dirname, "..", "..");
const edge = resolve(worker, "..", "..");
const scratch = mkdtempSync(join(tmpdir(), `${COMPONENT}-bundle-`));
type Bundle = { meta: { inputs: Record<string, unknown> }; text: string };
const bundles = new Map<string, Bundle>();
const bundle = (env: string): Bundle => {
  const b = bundles.get(env);
  if (b === undefined) throw new Error(`no ${env} bundle`);
  return b;
};

beforeAll(() => {
  for (const env of ["staging", "production"] as const) bundles.set(env, dryRunBundle(edge, worker, join(scratch, env), env));
});
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

describe.each(["staging", "production"])("security: the %s bundle", (env) => {
  it("holds no test key, claims marker or test Access fact", () => {
    const { text } = bundle(env);
    expect(text.length).toBeGreaterThan(0);
    assertNoTestMaterial(text);
    for (const fact of [TEST_ACCESS_TEAM, TEST_ACCESS_AUD, TEST_ACCESS_CLIENT_ID]) expect(text.includes(fact), fact).toBe(false);
  });

  it("has no input from the testkits, the dev entry, or any test or fixture path", () => {
    const inputs = Object.keys(bundle(env).meta.inputs).map((p) => resolve(worker, p));
    expect(inputs.length).toBeGreaterThan(0);
    const banned = [join(edge, "packages", "testkit") + sep, join(edge, "packages", "a11y-testkit") + sep];
    for (const input of inputs) {
      for (const b of banned) expect(input.startsWith(b), input).toBe(false);
      expect(/[\\/](test|tests|fixtures|dev)[\\/]/.test(input.slice(edge.length)), input).toBe(false);
    }
  });

  it("serves MCP through the SDK's server alone, with no Agents SDK (D-210)", () => {
    const inputs = Object.keys(bundle(env).meta.inputs).map((p) => resolve(worker, p));
    expect(inputs.some((i) => i.includes(`${sep}@modelcontextprotocol${sep}server${sep}`))).toBe(true);
    for (const i of inputs) expect(/[\\/](agents|@modelcontextprotocol[\\/]client)[\\/]/.test(i), i).toBe(false);
  });
});

describe("Wrangler's own reading of wrangler.jsonc", () => {
  const read = (env: "staging" | "production" | undefined) =>
    unstable_readConfig({ config: join(worker, "wrangler.jsonc"), ...(env === undefined ? {} : { env }) }, { hideWarnings: true });

  it.each([
    ["staging", `polyphony-${COMPONENT}-staging`],
    ["production", `polyphony-${COMPONENT}-production`],
    [undefined, `polyphony-${COMPONENT}-local`],
  ] as const)("gives %s the name %s, and workers_dev and preview_urls false", (env, name) => {
    const config = read(env);
    expect(config.name).toBe(name);
    expect(config.route).toBeUndefined();
    expect(config.workers_dev).toBe(false);
    expect(config.preview_urls).toBe(false);
  });

  it("routes only the route table's paths, on the deploy's host, under staging and production; local has none", () => {
    const want = [
      { pattern: "{{host}}/mcp*", zone_name: "{{zone}}" },
      { pattern: "{{host}}/.well-known/oauth-protected-resource/mcp*", zone_name: "{{zone}}" },
    ];
    expect(read("staging").routes).toEqual(want);
    expect(read("production").routes).toEqual(want);
    expect(read(undefined).routes ?? []).toEqual([]);
  });

  it("binds Echo's, Fugue's, Repertoire's and Tonic's entrypoints in each environment by their full names (TON-0005, FUG-0011, REP-0007), and production binds no Echo (D-18, CAD-0005) or Repertoire (until REP-0010)", () => {
    for (const env of ["local", "staging", "production"] as const) {
      expect(read(env === "local" ? undefined : env).services?.filter((s) => s.binding.startsWith("MOTIF_"))).toEqual([
        ...(env === "production" ? [] : [{ binding: "MOTIF_ECHO", service: `polyphony-motif-echo-${env}`, entrypoint: "EchoMotif" }]),
        { binding: "MOTIF_FUGUE", service: `polyphony-motif-fugue-${env}`, entrypoint: "FugueMotif" },
        ...(env === "production" ? [] : [{ binding: "MOTIF_REPERTOIRE", service: `polyphony-motif-repertoire-${env}`, entrypoint: "RepertoireMotif" }]),
        { binding: "MOTIF_TONIC", service: `polyphony-motif-tonic-${env}`, entrypoint: "TonicMotif" },
      ]);
    }
  });

  it("binds the Motif registry, Cadence's own Durable Object, in every environment, declared in exports, never another Worker's (CAD-0006)", () => {
    for (const env of [undefined, "staging", "production"] as const) {
      const config = read(env);
      expect(config.durable_objects.bindings).toEqual([{ name: "REGISTRY", class_name: "MotifRegistry" }]);
      expect(config.migrations ?? []).toEqual([]);
    }
    const raw = (env: "staging" | "production" | undefined) => {
      const parsed = readJsonc(readFileSync(join(worker, "wrangler.jsonc"), "utf8"));
      if (!parsed.ok) throw new Error(parsed.error);
      const top = parsed.value as { exports?: unknown; env: Record<string, { exports?: unknown }> };
      return env === undefined ? top.exports : top.env[env]?.exports;
    };
    for (const env of [undefined, "staging", "production"] as const) expect(raw(env)).toEqual({ MotifRegistry: { type: "durable-object", storage: "sqlite" } });
  });

  it("leaves the issuer, the authorization server, the Owner's SubjectId, the server name, the Health policy and the Access facts to the deploy: placeholders in staging and production, none locally", () => {
    expect(read(undefined).vars).toEqual({ POLYPHONY_ENVIRONMENT: "local" });
    expect(read("staging").vars).toEqual({
      POLYPHONY_ENVIRONMENT: "staging",
      CADENCE_ISSUER: "{{mcp-url}}",
      CADENCE_AUTHORIZATION_SERVER: "{{oauth-issuer}}",
      CADENCE_OWNER_SUBJECT_ID: "{{owner-subject-id}}",
      CADENCE_SERVER_NAME: "{{mcp-server-name}}",
      ACCESS_TEAM_DOMAIN: "{{access-team-domain}}",
      ACCESS_AUD: "{{access-aud}}",
      CADENCE_HEALTH_POLICY: "{{cadence-health-policy}}",
    });
    expect(read("production").vars).toEqual({
      POLYPHONY_ENVIRONMENT: "production",
      CADENCE_ISSUER: "{{mcp-url}}",
      CADENCE_AUTHORIZATION_SERVER: "{{oauth-issuer}}",
      CADENCE_OWNER_SUBJECT_ID: "{{owner-subject-id}}",
      CADENCE_SERVER_NAME: "{{mcp-server-name}}",
      CADENCE_HEALTH_POLICY: "{{cadence-health-policy}}",
    });
  });

  it("runs the probe from a one-minute Cron Trigger at every level, as Wrangler reads it (CAD-0006 PR 3, D-390)", () => {
    for (const env of [undefined, "staging", "production"] as const) {
      expect((read(env) as { triggers?: { crons?: string[] } }).triggers?.crons, String(env)).toEqual(["* * * * *"]);
    }
  });

  it("binds its environment's Fermata TokenAuthority as FERMATA at every level, and Fermata's resource is Cadence's own MCP URL (CAD-0003 PR 2)", () => {
    for (const [env, name] of [
      [undefined, "polyphony-fermata-local"],
      ["staging", "polyphony-fermata-staging"],
      ["production", "polyphony-fermata-production"],
    ] as const) {
      expect(read(env).services).toContainEqual({ binding: "FERMATA", service: name, entrypoint: "TokenAuthority" });
    }
    const fermata = (env: "staging" | "production") =>
      unstable_readConfig({ config: join(edge, "workers", "fermata", "wrangler.jsonc"), env }, { hideWarnings: true }).vars as Record<string, unknown>;
    for (const env of ["staging", "production"] as const) expect(fermata(env)["FERMATA_RESOURCE"], env).toBe(read(env).vars["CADENCE_ISSUER"]);
  });
});
