// The Worker as production would get it (security 5), built by wrangler's
// own bundler (`deploy --dry-run --env production`: nothing leaves the
// machine), and Wrangler's own reading of wrangler.jsonc (acceptance 11).
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { unstable_readConfig } from "wrangler";
import { dryRunBundle } from "../../../../../development/scripts/edge/bundle.mjs";
import { TEST_SECRET } from "../fixtures/chat.ts";

const COMPONENT = "overture";
const worker = resolve(import.meta.dirname, "..", "..");
const edge = resolve(worker, "..", "..");
const scratch = mkdtempSync(join(tmpdir(), `${COMPONENT}-bundle-`));
let bundle: { meta: { inputs: Record<string, unknown> }; text: string };

beforeAll(() => {
  bundle = dryRunBundle(edge, worker, scratch, "production");
});
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const ROUTES = {
  staging: ["/connect*", "/chat*", "/pages*", "/draft*", "/", "/index.md", "/llms.txt", "/.well-known/ai-catalog.json", "/privacy", "/privacy.md", "/terms", "/terms.md", "/robots.txt", "/*"],
  // CAD-0005, D-369: production serves the home page, the legal pages, the page shell's assets and (OVT-0007) the chat.
  production: ["/connect/assets*", "/chat*", "/pages*", "/draft*", "/", "/index.md", "/privacy", "/privacy.md", "/terms", "/terms.md", "/robots.txt", "/*"],
};
const ASSETS = { directory: "./public", binding: "ASSETS", run_worker_first: true, html_handling: "none", not_found_handling: "none" };

describe("security: the production bundle", () => {
  it("has no input from the testkits, or any test, fixture or eval path, and no sample site config", () => {
    const inputs = Object.keys(bundle.meta.inputs).map((p) => resolve(worker, p));
    expect(inputs.length).toBeGreaterThan(0);
    const banned = [join(edge, "packages", "testkit") + sep, join(edge, "packages", "a11y-testkit") + sep];
    for (const input of inputs) {
      for (const b of banned) expect(input.startsWith(b), input).toBe(false);
      expect(/[\\/](test|tests|fixtures|evals)[\\/]/.test(input.slice(edge.length)), input).toBe(false);
    }
    expect(bundle.text.length).toBeGreaterThan(0);
    expect(bundle.text).not.toContain("Example Owner");
    // OVT-0005: the fake Workers AI and PublicChat are test fixtures; their marker strings never reach a deploy.
    for (const marker of ["fake AI: no step left", "Hello from the fake.", "lockdown unreachable"]) expect(bundle.text).not.toContain(marker);
  });

  it("loads Counterpoint's WASM and no other: what a Panel shows is its rule (OVT-0010 PR 4)", () => {
    const names = readdirSync(join(scratch, "out")).filter((f) => f.endsWith(".wasm"));
    expect(names).toHaveLength(1);
    expect(names[0]).toMatch(/-counterpoint_wasm_bg\.wasm$/);
  });

  it("never uploads a source map, and nothing it serves points to one or carries a preview banner", () => {
    // wrangler always writes index.js.map beside a dry run's bundle; it is
    // uploaded only with upload_source_maps, which is written false at every level.
    for (const env of ["staging", "production", undefined] as const) {
      const config = unstable_readConfig({ config: join(worker, "wrangler.jsonc"), ...(env === undefined ? {} : { env }) }, { hideWarnings: true });
      expect(config.upload_source_maps, String(env)).toBe(false);
    }
    const assets = join(worker, "public", "connect", "assets");
    for (const f of readdirSync(assets)) {
      expect(f.endsWith(".map"), f).toBe(false);
      expect(readFileSync(join(assets, f), "utf8")).not.toMatch(/sourceMappingURL|preview/i);
    }
    // The one thing named so is the picture shared links show (OVT-0016).
    expect(bundle.text.replaceAll("preview.png", "")).not.toMatch(/preview/i);
  });
});

describe("Wrangler's own reading of wrangler.jsonc", () => {
  it("gives every level the home Page's Copy, in a namespace of its own (OVT-0011)", () => {
    const ids = ([undefined, "staging", "production"] as const).map((env) => unstable_readConfig({ config: join(worker, "wrangler.jsonc"), ...(env === undefined ? {} : { env }) }, { hideWarnings: true }).kv_namespaces);
    expect(ids).toEqual([[{ binding: "HOME_COPY", id: expect.stringMatching(/^0{8}/) }], [{ binding: "HOME_COPY", id: "{{overture-kv-id-staging}}" }], [{ binding: "HOME_COPY", id: "{{overture-kv-id-production}}" }]]);
  });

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
    expect(config.upload_source_maps).toBe(false);
    expect(config.assets).toMatchObject({ ...ASSETS, directory: expect.stringMatching(/public$/) });
    const patterns = (config.routes ?? []).map((r) => (typeof r === "string" ? r : r.pattern));
    expect(patterns).toEqual(env === undefined ? [] : ROUTES[env].map((p) => `{{host}}${p}`));
    if (env !== undefined) {
      // Staging and production hold only placeholders the deploy fills (OVT-0009 PR 4; the site config, FU-480; the chat's, OVT-0007),
      // apart from staging's committed Turnstile test secret (D-267).
      expect(config.vars).toEqual({
        POLYPHONY_ENVIRONMENT: env,
        MCP_URL: "{{mcp-url}}",
        SITE_NAME: "{{site-name}}",
        OWNER_DISPLAY_NAME: "{{owner-display-name}}",
        SITE_DESCRIPTION: "{{site-description}}",
        SITE_LINKS: "{{site-links}}",
        AGENT_EXAMPLES: "{{agent-examples}}",
        HSTS: "{{hsts}}",
        OWNER_JURISDICTION: "{{owner-jurisdiction}}",
        CONTACT_HREF: "{{contact-href}}",
        LIVE_COMPONENTS: "{{live-components}}",
        FERMATA_LIFETIMES: "{{fermata-lifetimes}}",
        CONTENT_LICENCE: "{{content-licence}}",
        LICENCE_HOLDER: "{{licence-holder}}",
        SHOWCASE: "{{showcase}}",
        CHAT: "{{overture-chat}}",
        PAGES: "on",
        SITE_NUMBERS: "{{site-numbers}}",
        ...(env === "staging" ? { CHAT_TURNSTILE_SECRET: TEST_SECRET } : {}),
      });
    }
  });
});
