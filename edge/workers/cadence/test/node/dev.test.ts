// The local manual check's set-up (CAD-0002): `pnpm run dev` serves Cadence
// on the dev entry with Echo beside it, local only.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { FORM_STUB_FLAG, devArgs, devConfigs } from "../dev/run.ts";
import { readJsonc } from "../../../../../development/scripts/environments/lib/jsonc.mjs";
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

describe("the dev session's Grant limit (CAD-0004, found in CAD-0012)", () => {
  it("gives Cadence the local GRANT_LIMIT binding from its own wrangler.jsonc, and the pages' beside it, so neither is refused as limit_unavailable", () => {
    const read = readJsonc(readFileSync(resolve(worker, "wrangler.jsonc"), "utf8")) as { ok: true; value: { ratelimits: { name: string }[] } };
    expect(read.ok).toBe(true);
    expect(devConfigs().cadence.ratelimits).toEqual(read.value.ratelimits);
    expect(read.value.ratelimits.map((r) => r.name)).toEqual(["GRANT_LIMIT", "PAGE_LIMIT"]);
  });
});

describe("the dev session's form stub (CAD-0012)", () => {
  it("is off unless asked: Echo serves its own src/index.ts", () => {
    expect(devArgs([]).formStub).toBe(false);
    expect(devConfigs().echo.main).toBe(resolve(worker, "..", "motif-echo", "src", "index.ts"));
  });

  it("with --form-stub, serves the stub under Echo's name, and changes nothing else", () => {
    const plain = devConfigs();
    const stub = devConfigs({ formStub: true });
    expect(stub.echo.main).toBe(resolve(worker, "test", "dev", "form_stub_entry.ts"));
    expect({ ...stub.echo, main: null }).toEqual({ ...plain.echo, main: null });
    expect(stub.cadence).toEqual(plain.cadence);
  });

  it.each([
    [["--", "--form-stub", "--port", "8788"]],
    [["--port", "8788", "--form-stub"]],
    [["--form-stub", "--form-stub", "--port", "8788"]],
  ])("never hands the flag to wrangler (%j)", (argv) => {
    const a = devArgs(argv);
    expect(a.formStub).toBe(true);
    expect(a.wrangler).toEqual(["--port", "8788"]);
    expect(a.wrangler).not.toContain(FORM_STUB_FLAG);
  });

  it("passes wrangler flags through untouched when the stub is off", () => {
    expect(devArgs(["--", "--port", "8788"])).toEqual({ formStub: false, wrangler: ["--port", "8788"] });
  });
});
