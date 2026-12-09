// Run by the "local" project: the Worker as wrangler.jsonc's top level
// configures it (POLYPHONY_ENVIRONMENT local), called over a real service
// binding, with a Profile version signed for local.
import { describe, expect, it } from "vitest";
import { call, motif, publish, sampleDoc, servedVersion } from "../fixtures/world.ts";

describe("given the Worker in local", () => {
  it("serves a call with valid claims from a version signed for local", async () => {
    const version = await publish(sampleDoc(), { environment: "local" });
    expect(servedVersion(await call(motif, "tonic.profile"))).toBe(version);
  });
});
