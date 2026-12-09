// The Worker as production would get it (security 5), built by wrangler's
// own bundler (`deploy --dry-run --env production`: nothing leaves the
// machine), and Wrangler's own reading of wrangler.jsonc (acceptance 11).
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { unstable_readConfig } from "wrangler";
import { dryRunBundle } from "../../../../../development/scripts/edge/bundle.mjs";

const COMPONENT = "overture";
const worker = resolve(import.meta.dirname, "..", "..");
const edge = resolve(worker, "..", "..");
const scratch = mkdtempSync(join(tmpdir(), `${COMPONENT}-bundle-`));
let bundle: { meta: { inputs: Record<string, unknown> }; text: string };

beforeAll(() => {
  bundle = dryRunBundle(edge, worker, scratch, "production");
});
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const ROUTES = ["/connect*", "/chat*", "/", "/index.md", "/llms.txt", "/.well-known/ai-catalog.json"];
const ASSETS = { directory: "./public", binding: "ASSETS", run_worker_first: true, html_handling: "none", not_found_handling: "none" };

describe("security: the production bundle", () => {
  it("has no input from the testkits, or any test or fixture path, and no sample site config", () => {
    const inputs = Object.keys(bundle.meta.inputs).map((p) => resolve(worker, p));
    expect(inputs.length).toBeGreaterThan(0);
    const banned = [join(edge, "packages", "testkit") + sep, join(edge, "packages", "a11y-testkit") + sep];
    for (const input of inputs) {
      for (const b of banned) expect(input.startsWith(b), input).toBe(false);
      expect(/[\\/](test|tests|fixtures)[\\/]/.test(input.slice(edge.length)), input).toBe(false);
    }
    expect(bundle.text.length).toBeGreaterThan(0);
    expect(bundle.text).not.toContain("Example Owner");
  });

  it("has no source map, and no preview banner", () => {
    expect(readdirSync(join(scratch, "out")).filter((f) => f.endsWith(".map"))).toEqual([]);
    expect(bundle.text).not.toMatch(/sourceMappingURL|preview/i);
  });
});

describe("Wrangler's own reading of wrangler.jsonc", () => {
  it.each([
    ["staging", `polyphony-${COMPONENT}-staging`],
    ["production", `polyphony-${COMPONENT}-production`],
    [undefined, `polyphony-${COMPONENT}-local`],
  ] as const)("gives %s the name %s, workers_dev and preview_urls false, the assets settings, and (deployed) exactly the route table's paths", (env, name) => {
    const config = unstable_readConfig({ config: join(worker, "wrangler.jsonc"), ...(env === undefined ? {} : { env }) }, { hideWarnings: true });
    expect(config.name).toBe(name);
    expect(config.workers_dev).toBe(false);
    expect(config.preview_urls).toBe(false);
    expect(config.route).toBeUndefined();
    expect(config.upload_source_maps).toBeFalsy();
    expect(config.assets).toMatchObject({ ...ASSETS, directory: expect.stringMatching(/public$/) });
    const patterns = (config.routes ?? []).map((r) => (typeof r === "string" ? r : r.pattern));
    expect(patterns).toEqual(env === undefined ? [] : ROUTES.map((p) => `{{host}}${p}`));
    if (env !== undefined) {
      // Staging and production hold only the MCP URL the deploy fills; the rest of the site config is FU-480's.
      expect(config.vars).toEqual({ POLYPHONY_ENVIRONMENT: env, MCP_URL: "{{mcp-url}}" });
    }
  });
});
