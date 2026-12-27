// The Worker as production would get it, built by wrangler's own bundler
// (`deploy --dry-run --env production`: nothing leaves the machine, no
// Cloudflare credentials in the child), and Wrangler's own reading of
// wrangler.jsonc. Runs in Node: it spawns wrangler. From the Motif
// template, with Repertoire's D1 binding and Owner variable (REP-0003).
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import { assertNoTestMaterial } from "@polyphony/testkit/claims";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { unstable_readConfig } from "wrangler";
import { dryRunBundle } from "../../../../../development/scripts/edge/bundle.mjs";

const COMPONENT = "motif-repertoire";
const worker = resolve(import.meta.dirname, "..", "..");
const edge = resolve(worker, "..", "..");
const scratch = mkdtempSync(join(tmpdir(), `${COMPONENT}-bundle-`));
let bundle: { meta: { inputs: Record<string, unknown> }; text: string };

beforeAll(() => {
  bundle = dryRunBundle(edge, worker, scratch, "production");
});
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

describe("security: the production bundle", () => {
  it("holds no test key or claims marker", () => {
    expect(bundle.text.length).toBeGreaterThan(0);
    assertNoTestMaterial(bundle.text);
  });

  it("has no input from the testkits, or any test, fixture or evals path", () => {
    const inputs = Object.keys(bundle.meta.inputs).map((p) => resolve(worker, p));
    expect(inputs.length).toBeGreaterThan(0);
    const banned = [join(edge, "packages", "testkit") + sep, join(edge, "packages", "a11y-testkit") + sep];
    for (const input of inputs) {
      for (const b of banned) expect(input.startsWith(b), input).toBe(false);
      expect(/[\\/](test|tests|fixtures|evals)[\\/]/.test(input.slice(edge.length)), input).toBe(false);
    }
  });
});

describe("Wrangler's own reading of wrangler.jsonc", () => {
  it.each([
    ["staging", `polyphony-${COMPONENT}-staging`],
    ["production", `polyphony-${COMPONENT}-production`],
    [undefined, `polyphony-${COMPONENT}-local`],
  ] as const)("gives %s the name %s, no routes, workers_dev and preview_urls false, the vars the deploy fills, and D1 with a placeholder id off local", (env, name) => {
    const config = unstable_readConfig({ config: join(worker, "wrangler.jsonc"), ...(env === undefined ? {} : { env }) }, { hideWarnings: true });
    expect(config.name).toBe(name);
    expect(config.routes ?? []).toEqual([]);
    expect(config.route).toBeUndefined();
    expect(config.workers_dev).toBe(false);
    expect(config.preview_urls).toBe(false);
    // The guard fills {{mcp-url}} with Cadence's MCP URL at deploy (CAD-0002).
    // OWNER_SUBJECT_ID is the plain {{owner-subject-id}} deploy variable, as Fermata's.
    const owner = env === undefined ? {} : { OWNER_SUBJECT_ID: "{{owner-subject-id}}", BACKUP_SETTINGS: "{{backup-settings}}" };
    // Agents hand Lessons in on local and staging alone, until REP-0004's last PR (D-465).
    const propose = { REPERTOIRE_PROPOSE: env === "production" ? "closed" : "open" };
    expect(config.vars).toEqual({ POLYPHONY_ENVIRONMENT: env ?? "local", ...propose, ...(env === undefined ? {} : { CADENCE_ISSUER: "{{mcp-url}}" }), ...owner });
    // The deploy fills each D1 id from that environment's state; the guard refuses a placeholder.
    expect(config.d1_databases.map((d) => [d.binding, d.database_id])).toEqual([["DB", env === undefined ? "00000000-0000-4000-8000-000000ae0003" : `{{repertoire-d1-id-${env}}}`]]);
  });
});
