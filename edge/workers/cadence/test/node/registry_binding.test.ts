// CAD-0006 security line 3: nothing but Cadence's own code reaches the Motif
// registry. Every Worker's wrangler.jsonc in this repo, at the top level and
// under every env.*, is read as JSONC: no Durable Object binding names
// another Worker (`script_name`; the environments checker refuses it too,
// `do-script-name`), and no Worker but Cadence binds a MotifRegistry class.
// (Cadence's Durable Object has no fetch(): test/registry. A
// Worker in another repo on the same account can't be seen here: D-47's
// one-account risk, named in the threat model.)
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { readJsonc } from "../../../../../development/scripts/environments/lib/jsonc.mjs";

const workersDir = resolve(import.meta.dirname, "..", "..", "..");

type Do = { name?: string; class_name?: string; script_name?: string };
type Level = { durable_objects?: { bindings?: Do[] } };
type Config = Level & { env?: Record<string, Level> };

const doBindings = (c: Config): Do[] => [c, ...Object.values(c.env ?? {})].flatMap((l) => l.durable_objects?.bindings ?? []);

/** Each Worker and the Durable Object bindings in its config that could reach Cadence's registry. */
function registryReachers(configs: Readonly<Record<string, Config>>): string[] {
  return Object.entries(configs)
    .filter(([d, c]) => doBindings(c).some((b) => b.script_name !== undefined || (d !== "cadence" && b.class_name === "MotifRegistry")))
    .map(([d]) => d);
}

describe("security: only Cadence reaches the Motif registry", () => {
  it("given every Worker's wrangler.jsonc, then no Durable Object binding names another Worker and only Cadence binds MotifRegistry", () => {
    const dirs = readdirSync(workersDir).filter((d) => statSync(join(workersDir, d)).isDirectory());
    expect(dirs).toContain("cadence");
    const configs: Record<string, Config> = {};
    for (const d of dirs) {
      const read = readJsonc(readFileSync(join(workersDir, d, "wrangler.jsonc"), "utf8")) as { ok: true; value: unknown } | { ok: false };
      if (!read.ok) throw new Error(`${d}: wrangler.jsonc doesn't parse`);
      configs[d] = read.value as Config;
    }
    expect(doBindings(configs.cadence as Config).map((b) => b.class_name)).toEqual(["MotifRegistry", "MotifRegistry", "MotifRegistry"]);
    expect(registryReachers(configs)).toEqual([]);
  });

  it("given a Worker binding MotifRegistry, or any Durable Object through script_name, at any level, then the guard names it", () => {
    expect(registryReachers({ overture: { durable_objects: { bindings: [{ name: "R", class_name: "MotifRegistry" }] } } })).toEqual(["overture"]);
    expect(registryReachers({ fugue: { env: { staging: { durable_objects: { bindings: [{ name: "R", class_name: "Other", script_name: "polyphony-cadence-staging" }] } } } } })).toEqual(["fugue"]);
    expect(registryReachers({ cadence: { env: { production: { durable_objects: { bindings: [{ name: "R", class_name: "MotifRegistry", script_name: "polyphony-cadence-production" }] } } } } })).toEqual(["cadence"]);
  });
});
