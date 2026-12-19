// Run by the "local" project: the Worker as wrangler.jsonc's top level
// configures it (POLYPHONY_ENVIRONMENT local), called over a real service
// binding.
import { describe, expect, it } from "vitest";
import { call, reset } from "../fixtures/world.ts";

describe("given the Worker in local", () => {
  it("serves a call with valid claims (the sample Vocabulary's Categories)", async () => {
    await reset();
    const r = await call("antiphon.intake", {});
    expect(r.kind).toBe("ok");
  });
});
