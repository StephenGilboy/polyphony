// OVT-0003: only Overture may bind Cadence's PublicChat entrypoint (D-82).
// Every Worker's wrangler.jsonc in this repo, at the top level and under
// every env.*, is read as JSONC; a services entry naming the PublicChat
// entrypoint anywhere but Overture fails. (A Worker in another repo on the
// same account can't be seen here; the threat model says so, B5.)
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { readJsonc } from "../../../../../development/scripts/environments/lib/jsonc.mjs";

const workersDir = resolve(import.meta.dirname, "..", "..", "..");

type Svc = { binding?: string; service?: string; entrypoint?: string };
type Config = { services?: Svc[]; env?: Record<string, { services?: Svc[] }> };

const services = (c: Config): Svc[] => [...(c.services ?? []), ...Object.values(c.env ?? {}).flatMap((e) => e.services ?? [])];

/** Each Worker directory and the services entries naming PublicChat in its config. */
function publicChatBinders(configs: Readonly<Record<string, Config>>): string[] {
  return Object.entries(configs)
    .filter(([, c]) => services(c).some((s) => s.entrypoint === "PublicChat"))
    .map(([d]) => d);
}

describe("security: only Overture binds PublicChat (OVT-0003)", () => {
  it("given every Worker's wrangler.jsonc, then no Worker but Overture binds the PublicChat entrypoint", () => {
    const dirs = readdirSync(workersDir).filter((d) => statSync(join(workersDir, d)).isDirectory());
    expect(dirs).toContain("cadence");
    const configs: Record<string, Config> = {};
    for (const d of dirs) {
      const read = readJsonc(readFileSync(join(workersDir, d, "wrangler.jsonc"), "utf8")) as { ok: true; value: unknown } | { ok: false };
      if (!read.ok) throw new Error(`${d}: wrangler.jsonc doesn't parse`);
      configs[d] = read.value as Config;
    }
    for (const d of publicChatBinders(configs)) expect(d, `${d} binds PublicChat`).toBe("overture");
  });

  it("given a Worker other than Overture binding PublicChat at the top level or under an environment, then the guard names it", () => {
    const bad: Record<string, Config> = {
      overture: { services: [{ binding: "CHAT", service: "polyphony-cadence-local", entrypoint: "PublicChat" }] },
      tonic: { env: { staging: { services: [{ binding: "X", service: "polyphony-cadence-staging", entrypoint: "PublicChat" }] } } },
      fugue: { services: [{ binding: "X", service: "polyphony-cadence-local", entrypoint: "PublicChat" }] },
      echo: { services: [{ binding: "FERMATA", service: "polyphony-fermata-local", entrypoint: "TokenAuthority" }] },
    };
    expect(publicChatBinders(bad).sort()).toEqual(["fugue", "overture", "tonic"]);
  });
});
