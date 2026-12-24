// The Worker as production would get it, built by wrangler's own bundler
// (`deploy --dry-run --env production`: nothing leaves the machine, no
// Cloudflare credentials in the child), and Wrangler's own reading of
// wrangler.jsonc. Runs in Node: it spawns wrangler. Generic: the Motif
// template carries this file with only the Motif's names changed.
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import { assertNoTestMaterial } from "@polyphony/testkit/claims";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { unstable_readConfig } from "wrangler";
import { dryRunBundle } from "../../../../../development/scripts/edge/bundle.mjs";

// Wrangler's own copy, which runs its local workerd: no dependency of ours.
const { Miniflare, convertV4MiniflareOptions } = createRequire(createRequire(import.meta.url).resolve("wrangler"))("miniflare") as {
  Miniflare: new (options: object) => LocalWorkers;
  convertV4MiniflareOptions(options: object): object;
};
type LocalDb = { prepare(sql: string): { bind(...v: unknown[]): { run(): Promise<unknown> }; run(): Promise<unknown>; all(): Promise<{ results: unknown[] }> } };
type LocalWorkers = {
  getD1Database(binding: string, worker: string): Promise<LocalDb>;
  getWorker(name: string): Promise<{ scheduled(options: { cron: string }): Promise<{ outcome: string }> }>;
  dispatchFetch(url: string): Promise<{ text(): Promise<string> }>;
  dispose(): Promise<void>;
};

const COMPONENT = "motif-antiphon";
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

  it("has no input from the testkits, or any test or fixture path", () => {
    const inputs = Object.keys(bundle.meta.inputs).map((p) => resolve(worker, p));
    expect(inputs.length).toBeGreaterThan(0);
    const banned = [join(edge, "packages", "testkit") + sep, join(edge, "packages", "a11y-testkit") + sep];
    for (const input of inputs) {
      for (const b of banned) expect(input.startsWith(b), input).toBe(false);
      expect(/[\\/](test|tests|fixtures)[\\/]/.test(input.slice(edge.length)), input).toBe(false);
    }
  });
});

describe("the daily Cron Trigger (ANT-0007)", () => {
  it("in local workerd, runs the purge on the very class Cadence binds, which still answers calls", async () => {
    const out = join(scratch, "out");
    const modules = readdirSync(out)
      .filter((f) => /\.(js|wasm)$/.test(f))
      .sort((a) => (a === "index.js" ? -1 : 1))
      .map((f) => ({ type: f.endsWith(".js") ? ("ESModule" as const) : ("CompiledWasm" as const), path: join(out, f) }));
    const mf = new Miniflare(convertV4MiniflareOptions({
      workers: [
        {
          name: "cadence",
          compatibilityDate: "2026-12-01",
          modules: true,
          script: "export default { fetch: async (_r, env) => new Response(await env.ANTIPHON.manifest()) }",
          serviceBindings: { ANTIPHON: { name: "antiphon", entrypoint: "AntiphonMotif" } },
        },
        { name: "antiphon", modules, modulesRoot: out, compatibilityDate: "2026-12-01", bindings: { POLYPHONY_ENVIRONMENT: "production" }, d1Databases: { DB: "db" } },
      ],
    }));
    try {
      const db = await mf.getD1Database("DB", "antiphon");
      for (const f of readdirSync(join(worker, "migrations")).sort()) {
        const sql = readFileSync(join(worker, "migrations", f), "utf8").replace(/--.*$/gm, "");
        for (const statement of sql.split(";").filter((x) => x.trim() !== "")) await db.prepare(statement).run();
      }
      const today = Math.floor(Date.now() / 86_400_000) * 86_400;
      // Tomorrow's too, so a run across midnight counts the same.
      for (const [key, start] of [["ended", today - 86_400], ["now", today + 86_400]]) await db.prepare("INSERT INTO counts (key, window_start, n) VALUES (?, ?, 1)").bind(key, start).run();
      const antiphon = await mf.getWorker("antiphon");
      expect((await antiphon.scheduled({ cron: "23 4 * * *" })).outcome).toBe("ok");
      expect((await db.prepare("SELECT key FROM counts").all()).results).toEqual([{ key: "now" }]);
      expect(JSON.parse(await (await mf.dispatchFetch("http://cadence/")).text())).toMatchObject({ motif: "antiphon" });
    } finally {
      await mf.dispose();
    }
  });
});

describe("Wrangler's own reading of wrangler.jsonc", () => {
  it.each([
    ["staging", `polyphony-${COMPONENT}-staging`],
    ["production", `polyphony-${COMPONENT}-production`],
    [undefined, `polyphony-${COMPONENT}-local`],
  ] as const)("gives %s the name %s, no routes, workers_dev and preview_urls false, and (on staging) the issuer the deploy fills", (env, name) => {
    const config = unstable_readConfig({ config: join(worker, "wrangler.jsonc"), ...(env === undefined ? {} : { env }) }, { hideWarnings: true });
    expect(config.name).toBe(name);
    expect(config.routes ?? []).toEqual([]);
    expect(config.route).toBeUndefined();
    expect(config.workers_dev).toBe(false);
    expect(config.preview_urls).toBe(false);
    // The purge runs daily wherever the Worker is (ANT-0007).
    expect(config.triggers).toEqual({ crons: ["23 4 * * *"] });
    // The guard fills {{mcp-url}} with Cadence's MCP URL at deploy (CAD-0002).
    expect(config.vars).toEqual({ POLYPHONY_ENVIRONMENT: env ?? "local", ...(env === "staging" ? { CADENCE_ISSUER: "{{mcp-url}}" } : {}) });
  });
});
