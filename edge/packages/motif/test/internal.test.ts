// Counterpoint's own Internal fault while the keys load: it may pass, so it
// isn't kept (MOT-0001's review note 3). In a file of its own, because it
// replaces the module.
import { TEST_ISSUER, TEST_KEY } from "@polyphony/testkit/claims";
import { expect, it, vi } from "vitest";
import { handleCall } from "../src/index.ts";
import { garden } from "./fixtures/garden.ts";
import { REFUSED, claimsNow, keySet, logsOf, received, result, sign, text } from "./testing.ts";

const fault = vi.hoisted(() => ({ left: 0 }));
vi.mock("@polyphony/counterpoint", async (original) => {
  const real = await original<typeof import("@polyphony/counterpoint")>();
  return {
    ...real,
    createVerifyingKeys: async (...args: Parameters<typeof real.createVerifyingKeys>) => (fault.left-- > 0 ? { ok: false, error: { type: "Internal" } } : real.createVerifyingKeys(...args)),
  };
});

it("is refused with its name in the log, and the next call builds the configuration again", async () => {
  const env = { POLYPHONY_ENVIRONMENT: "local", CADENCE_ISSUER: TEST_ISSUER, CADENCE_VERIFYING_KEYS: keySet({ kid: TEST_KEY.kid, x: TEST_KEY.jwk.x }) };
  const call = received("garden.beds", "{}");
  const signed = await sign(claimsNow({ audience: "garden", scopes: ["garden:read"] }), call);
  fault.left = 1;
  const lines = await logsOf(async () => {
    expect(result(await handleCall(garden, env, signed, call))).toEqual(REFUSED);
    expect(result(await handleCall(garden, env, signed, call))).toEqual(text("garden.beds"));
  });
  expect(lines.map((l) => JSON.parse(l).reason)).toEqual(["config:Internal", null]);
});
