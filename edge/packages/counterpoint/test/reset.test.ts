// CTR-0003 security 2 against the real wasm-bindgen glue (built with
// --experimental-reset-state-function): after the module is reset, as the
// shell does on a trap, the package's long-lived objects keep working. The
// first call through a handle made before the reset may give Internal (the
// glue refuses a stale handle), never a wrong answer; later calls answer
// correctly. A wasm-bindgen change that breaks reset fails here, where the
// FakeRaw test in runtime.test.ts can't see it.
import { BoundMotifs, type HealthPolicy, type Result, authorizeCall, judgeProbe, parseManifest, registryApply, signClaims, verifyClaims } from "@polyphony/counterpoint";
import { TEST_KEY, TEST_NOW, testClaims } from "@polyphony/testkit/claims";
import { describe, expect, it } from "vitest";
import * as raw from "../wasm/counterpoint_wasm.js";
import { ECHO, received, signer, testKeys, value } from "./helpers";

let internals = 0;

/** A Health policy for building a registry in these tests. */
const POLICY: HealthPolicy = {
  open_after_failures: 3,
  close_after_successes: 2,
  probe_timeout_ms: 5000,
  slow_probe_ms: 2000,
  isolate_open_after: 2,
  isolate_cool_down_secs: 30,
  snapshot_fresh_secs: 10,
  snapshot_max_age_secs: 60,
};

/** The answer, or Internal: what a call through a pre-reset handle may give. */
function answersOrInternal<T>(r: Result<T>, want: Result<T>): void {
  if (!r.ok && r.error.type === "Internal") internals += 1;
  else expect(r).toEqual(want);
}

async function setUp() {
  const keys = await testKeys();
  const manifest = value(parseManifest(ECHO));
  const signed = value(await signClaims(testClaims(), await signer(TEST_KEY, keys)));
  const verified = value(await verifyClaims(signed, keys, "echo", TEST_NOW));
  const bound = new BoundMotifs();
  value(bound.acceptManifest("MOTIF_ECHO", ECHO));
  const route = { motif: "echo", tool: value(parseManifest(ECHO)).manifest.tools[0], may_write: false };
  return { keys, manifest, signed, verified, bound, route };
}

describe("security: a reset of the real WASM module", () => {
  it("leaves the package's own reset-state function in the glue", () => {
    expect(typeof raw.__wbg_reset_state).toBe("function");
  });

  it.each(["manifest", "keys", "bound"] as const)(
    "gives a call through an existing handle (%s first) its answer or Internal, and then every handle answers",
    async (first) => {
      const s = await setUp();
      const calls = {
        manifest: () => answersOrInternal(authorizeCall(s.manifest, received("echo.say"), s.verified), { ok: true, value: null }),
        keys: async () => answersOrInternal(await verifyClaims(s.signed, s.keys, "echo", TEST_NOW), { ok: true, value: s.verified }),
        bound: () => answersOrInternal(s.bound.route("echo.say"), { ok: true, value: s.route }),
      };

      raw.__wbg_reset_state();
      await calls[first]();

      // Later calls answer correctly through every object made before the reset.
      expect(value(authorizeCall(s.manifest, received("echo.say"), s.verified))).toBeNull();
      expect(authorizeCall(s.manifest, received("echo.write"), s.verified)).toEqual({ ok: false, error: { type: "UnknownTool", detail: "echo.write" } });
      expect(value(await verifyClaims(s.signed, s.keys, "echo", TEST_NOW)).claims).toEqual(s.verified.claims);
      expect(value(s.bound.route("echo.say"))).toEqual(s.route);
      expect(value(s.bound.visibleTools("echo:read")).map((t) => t.name)).toEqual(["echo.say"]);
      // And objects made after it.
      const again = await setUp();
      expect(value(authorizeCall(again.manifest, received("echo.say"), again.verified))).toBeNull();
    },
  );

  // CAD-0007: a routing table built from a registry snapshot is rebuilt from that snapshot after a reset.
  it("keeps a routing table built from a snapshot routing after a reset", () => {
    const digest = value(judgeProbe("echo", { Answered: { text: ECHO, latency_ms: 1 } }, POLICY));
    if (!("Accepted" in digest)) throw new Error("echo's manifest was not accepted");
    const registry = value(registryApply({ version: 0, motifs: {}, history: [] }, "echo", { Probe: digest }, TEST_NOW, POLICY)).registry;
    const built = value(BoundMotifs.fromSnapshot(registry, { echo: ECHO }, ["echo"]));
    const want = value(built.motifs.route("echo.say"));
    raw.__wbg_reset_state();
    answersOrInternal(built.motifs.route("echo.say"), { ok: true, value: want });
    expect(value(built.motifs.route("echo.say"))).toEqual(want);
  });

  it("never grants through a stale handle, even after repeated resets", async () => {
    const s = await setUp();
    const refused = { ok: false, error: { type: "UnknownTool", detail: "echo.write" } } as const;
    for (let i = 0; i < 5; i++) {
      raw.__wbg_reset_state();
      answersOrInternal(authorizeCall(s.manifest, received("echo.write"), s.verified), refused);
      expect(authorizeCall(s.manifest, received("echo.write"), s.verified)).toEqual(refused);
    }
  });

  it("reset the package's own module instance: the glue refused a stale handle at least once", () => {
    // wasm-bindgen 0.2.130's glue throws on a handle from before a reset;
    // seeing Internal shows this file's import is the module the package
    // uses, so the tests above exercised the package's recovery.
    expect(internals).toBeGreaterThan(0);
  });
});
