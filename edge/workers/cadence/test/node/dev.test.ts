// The local manual check's set-up (CAD-0002): `pnpm run dev` serves Cadence
// on the dev entry with Echo beside it, local only.
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { devConfigs } from "../dev/run.ts";
import { TEST_HEALTH_POLICY_TEXT } from "../registry/fixtures.ts";

const worker = resolve(import.meta.dirname, "..", "..");

describe("the dev session's configs", () => {
  const c = devConfigs();

  it("are local Workers named as local's service binding names them, with no route and no workers.dev", () => {
    expect(c.cadence.name).toBe("polyphony-cadence-local");
    expect(c.echo.name).toBe("polyphony-motif-echo-local");
    for (const cfg of [c.cadence, c.echo]) {
      expect(cfg).not.toHaveProperty("routes");
      expect(cfg).not.toHaveProperty("env");
      expect(cfg.workers_dev).toBe(false);
      expect(cfg.preview_urls).toBe(false);
      expect((cfg.vars as Record<string, string>).POLYPHONY_ENVIRONMENT).toBe("local");
    }
    expect(c.cadence.services).toEqual([{ binding: "MOTIF_ECHO", service: "polyphony-motif-echo-local", entrypoint: "EchoMotif" }]);
  });

  it("serve Cadence from the dev entry, never src/index.ts, and give both Workers the same issuer and keys", () => {
    expect(c.cadence.main).toBe(resolve(worker, "test", "dev", "entry.ts"));
    const cv = c.cadence.vars as Record<string, string>;
    const ev = c.echo.vars as Record<string, string>;
    expect(ev.CADENCE_ISSUER).toBe(cv.CADENCE_ISSUER);
    expect(ev.CADENCE_VERIFYING_KEYS).toBe(cv.CADENCE_VERIFYING_KEYS);
    expect(JSON.parse(cv.CADENCE_SIGNING_KEY ?? "{}").kid).toBe(JSON.parse(cv.CADENCE_VERIFYING_KEYS ?? "{}").keys[0].kid);
  });

  it("give Cadence its registry, a Health policy and a probe schedule, since it routes from the registry (CAD-0007)", () => {
    expect(c.cadence.durable_objects).toEqual({ bindings: [{ name: "REGISTRY", class_name: "MotifRegistry" }] });
    expect(c.cadence.exports).toEqual({ MotifRegistry: { type: "durable-object", storage: "sqlite" } });
    expect(c.cadence.triggers).toEqual({ crons: ["* * * * *"] });
    expect((c.cadence.vars as Record<string, string>).CADENCE_HEALTH_POLICY).toBe(TEST_HEALTH_POLICY_TEXT);
  });
});
