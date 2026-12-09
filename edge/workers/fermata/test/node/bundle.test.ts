// Fermata as production would get it, built by wrangler's own bundler
// (`deploy --dry-run --env production`: nothing leaves the machine), and
// Wrangler's own reading of wrangler.jsonc. Runs in Node: it spawns wrangler.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import { assertNoTestMaterial } from "@polyphony/testkit/claims";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { unstable_readConfig } from "wrangler";
import { dryRunBundle } from "../../../../../development/scripts/edge/bundle.mjs";
import { identityOf } from "../fixtures/config.ts";

const COMPONENT = "fermata";
const worker = resolve(import.meta.dirname, "..", "..");
const edge = resolve(worker, "..", "..");
const scratch = mkdtempSync(join(tmpdir(), `${COMPONENT}-bundle-`));
let bundle: { meta: { inputs: Record<string, unknown> }; text: string };

beforeAll(() => {
  bundle = dryRunBundle(edge, worker, scratch, "production");
});
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

describe("security: given a production build, when it is inspected", () => {
  it("then no test pepper, Owner email, Owner SubjectId or vectors file is in it", () => {
    expect(bundle.text.length).toBeGreaterThan(0);
    assertNoTestMaterial(bundle.text);
    for (const env of ["local", "staging", "production"] as const) {
      const id = identityOf(env);
      for (const s of [id.pepper, id.ownerEmail, id.ownerSubjectId]) expect(bundle.text.includes(s), s).toBe(false);
    }
  });

  it("has no input from the testkits, any test or fixture path, or the vectors", () => {
    const inputs = Object.keys(bundle.meta.inputs).map((p) => resolve(worker, p));
    expect(inputs.length).toBeGreaterThan(0);
    const banned = [join(edge, "packages", "testkit") + sep, join(edge, "packages", "a11y-testkit") + sep];
    for (const input of inputs) {
      for (const b of banned) expect(input.startsWith(b), input).toBe(false);
      expect(/[\\/](test|tests|fixtures|vectors)[\\/]/.test(input.slice(edge.length)), input).toBe(false);
    }
  });
});

describe("Wrangler's own reading of wrangler.jsonc", () => {
  const routes = (host: string) => [
    { pattern: `${host}/oauth*`, zone_name: "{{zone}}" },
    { pattern: `${host}/.well-known/oauth-authorization-server*`, zone_name: "{{zone}}" },
    { pattern: `${host}/.well-known/openid-configuration*`, zone_name: "{{zone}}" },
  ];

  it.each([
    ["staging", `polyphony-${COMPONENT}-staging`],
    ["production", `polyphony-${COMPONENT}-production`],
    [undefined, `polyphony-${COMPONENT}-local`],
  ] as const)("gives %s the name %s, workers_dev and preview_urls false, the route table's rows only outside local, and no binding but its environment and its own D1", (env, name) => {
    const config = unstable_readConfig({ config: join(worker, "wrangler.jsonc"), ...(env === undefined ? {} : { env }) }, { hideWarnings: true });
    expect(config.name).toBe(name);
    expect(config.workers_dev).toBe(false);
    expect(config.preview_urls).toBe(false);
    expect(config.route).toBeUndefined();
    expect(config.routes ?? []).toEqual(env === undefined ? [] : routes("{{host}}"));
    // Plain vars only: the environment. The pepper, Owner and lifetimes are deploy config.
    expect(config.vars).toEqual({ POLYPHONY_ENVIRONMENT: env ?? "local" });
    expect(config.kv_namespaces).toEqual([]);
    // One binding, Fermata's own D1 (FER-0002): a synthetic local id, a placeholder elsewhere.
    expect(config.d1_databases.map((d) => [d.binding, d.database_name, d.database_id])).toEqual([
      ["DB", `polyphony-${COMPONENT}-${env ?? "local"}`, env === undefined ? "00000000-0000-4000-8000-00000fe40002" : `{{fermata-d1-id-${env}}}`],
    ]);
    expect(config.r2_buckets).toEqual([]);
    expect(config.services).toEqual([]);
    expect(config.durable_objects.bindings).toEqual([]);
    expect(config.secrets_store_secrets ?? []).toEqual([]);
  });
});
