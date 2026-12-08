// Run by the "local" project: the Worker as wrangler.jsonc's top level
// configures it (POLYPHONY_ENVIRONMENT local), called over a real service
// binding.
import { describe, expect, it } from "vitest";
import { call, motif } from "../fixtures/world.ts";

describe("given the Worker in local", () => {
  it("serves a call with valid claims (no index yet: the core's not-found answer)", async () => {
    const r = await call(motif, "fugue.read", { slug: "first-post" });
    expect(r.kind).toBe("ok");
  });
});
