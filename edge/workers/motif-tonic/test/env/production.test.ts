// Run by the "production" project: the Worker as wrangler.jsonc's
// env.production configures it, called over a real service binding. Tonic
// serves production: CAD-0005 releases it, and a release list, never a
// refusal here, is what keeps a Worker out (FU-401).
import { describe, expect, it } from "vitest";
import { UNAVAILABLE, call, motif, publish, putPointer, putVersion, canonical, docVariant, sampleDoc, servedVersion } from "../fixtures/world.ts";
import { REFUSED, claimsNow, received, send, sign } from "../helpers.ts";

describe("given the Worker running in production", () => {
  it("serves valid claims from a version and pointer signed for production", async () => {
    const version = await publish(sampleDoc(), { environment: "production" });
    expect(servedVersion(await call(motif, "tonic.work_history"))).toBe(version);
  });

  it("security: refuses a version and pointer signed for staging", async () => {
    const version = await putVersion(canonical(docVariant(60)), { environment: "staging" });
    await putPointer(version, { environment: "staging" });
    expect(await call(motif, "tonic.profile")).toEqual(UNAVAILABLE);
  });

  it("answers a Tool nobody lists, with invalid claims, with the fixed refusal, not not_found", async () => {
    const signed = await sign(claimsNow({ audience: "echo" }), received("echo.hello", "{}"));
    expect(await send(motif, signed, received("tonic.nobody_lists_this", "{}"))).toEqual(REFUSED);
  });
});
