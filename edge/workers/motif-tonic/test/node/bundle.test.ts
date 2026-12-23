// The Worker as production would get it, built by wrangler's own bundler
// (`deploy --dry-run --env production`: nothing leaves the machine, no
// Cloudflare credentials in the child), and Wrangler's own reading of
// wrangler.jsonc. Runs in Node: it spawns wrangler. From the Motif
// template, with Tonic's KV binding and fixtures (TON-0002).
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import { assertNoTestMaterial } from "@polyphony/testkit/claims";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { unstable_readConfig } from "wrangler";
import { dryRunBundle } from "../../../../../development/scripts/edge/bundle.mjs";
import { FRAME, FRAME_MARKER, PUBLISH_KEY } from "../fixtures/config.ts";

const COMPONENT = "motif-tonic";
const worker = resolve(import.meta.dirname, "..", "..");
const edge = resolve(worker, "..", "..");
const scratch = mkdtempSync(join(tmpdir(), `${COMPONENT}-bundle-`));
let bundle: { meta: { inputs: Record<string, unknown> }; text: string };

// A sentence only TON-0001's synthetic document holds.
const SYNTHETIC = (JSON.parse(readFileSync(join(edge, "packages", "tonic", "test", "fixtures", "synthetic-profile.json"), "utf8")) as { person: { summary: { text: string } } }).person.summary.text;

beforeAll(() => {
  bundle = dryRunBundle(edge, worker, scratch, "production");
});
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

describe("security: given a production build, when it is inspected", () => {
  it("then testkit keys, the claims marker, the test publish key, the test frame and the synthetic document are absent", () => {
    expect(bundle.text.length).toBeGreaterThan(0);
    assertNoTestMaterial(bundle.text);
    for (const s of [FRAME_MARKER, FRAME.about, PUBLISH_KEY.jwk.x, PUBLISH_KEY.publicKeyHex, SYNTHETIC, "Robin Example"]) expect(bundle.text.includes(s), s).toBe(false);
  });

  it("has no input from the testkits, or any test or fixture path, nor synthetic-profile.json", () => {
    const inputs = Object.keys(bundle.meta.inputs).map((p) => resolve(worker, p));
    expect(inputs.length).toBeGreaterThan(0);
    const banned = [join(edge, "packages", "testkit") + sep, join(edge, "packages", "a11y-testkit") + sep];
    for (const input of inputs) {
      for (const b of banned) expect(input.startsWith(b), input).toBe(false);
      expect(/[\\/](test|tests|fixtures)[\\/]/.test(input.slice(edge.length)), input).toBe(false);
      expect(input.endsWith("synthetic-profile.json"), input).toBe(false);
    }
  });

  it("makes no outbound fetch and holds no KV write", () => {
    // Only Tonic's own code is checked here; the source scan in repo.test.ts covers src/.
    expect(bundle.text).not.toMatch(/\bPROFILE\.(put|delete|list)\(/);
  });
});

describe("Wrangler's own reading of wrangler.jsonc", () => {
  it.each([
    ["staging", `polyphony-${COMPONENT}-staging`],
    ["production", `polyphony-${COMPONENT}-production`],
    [undefined, `polyphony-${COMPONENT}-local`],
  ] as const)("gives %s the name %s, no routes, workers_dev and preview_urls false, and KV PROFILE as its only binding", (env, name) => {
    const config = unstable_readConfig({ config: join(worker, "wrangler.jsonc"), ...(env === undefined ? {} : { env }) }, { hideWarnings: true });
    expect(config.name).toBe(name);
    expect(config.routes ?? []).toEqual([]);
    expect(config.route).toBeUndefined();
    expect(config.workers_dev).toBe(false);
    expect(config.preview_urls).toBe(false);
    // The environment, and on the deployed levels the placeholders the guard fills
    // (TON-0005 PR 3): the issuer and the frame. No publish keys (TON-0007), and
    // the claims keys are a generated secret.
    const filled = env === undefined ? {} : { CADENCE_ISSUER: "{{mcp-url}}", TONIC_FRAME: "{{tonic-frame}}", BACKUP_SETTINGS: "{{backup-settings}}" };
    expect(config.vars).toEqual({ POLYPHONY_ENVIRONMENT: env ?? "local", ...filled });
    expect(config.kv_namespaces.map((k) => [k.binding, k.id])).toEqual([["PROFILE", env === undefined ? "00000000000040008000000000070002" : `{{tonic-kv-id-${env}}}`]]);
    expect(config.d1_databases).toEqual([]);
    expect(config.r2_buckets).toEqual([]);
    expect(config.services).toEqual([]);
    expect(config.durable_objects.bindings).toEqual([]);
    expect(config.queues.producers ?? []).toEqual([]);
    expect(config.analytics_engine_datasets ?? []).toEqual([]);
    expect(config.secrets_store_secrets ?? []).toEqual([]);
  });
});
