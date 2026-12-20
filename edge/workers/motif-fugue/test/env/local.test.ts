// Run by the "local" project: the Worker as wrangler.jsonc's top level
// configures it (POLYPHONY_ENVIRONMENT local), called over a real service
// binding.
import { describe, expect, it } from "vitest";
import { CLOSED } from "../../src/domain/respond.ts";
import { asReader } from "../fixtures/respond.ts";
import { call, motif } from "../fixtures/world.ts";

describe("given the Worker in local", () => {
  it("serves a call with valid claims (no index yet: the core's not-found answer)", async () => {
    const r = await call(motif, "fugue.read", { slug: "first-post" });
    expect(r.kind).toBe("ok");
  });

  it("has readers' Responses open (FUG-0011): fugue.respond gets past the closed check", async () => {
    const r = await asReader(motif, "fugue.respond", { post: "first-post", kind: "thought", text: "A thought.", feature_consent: false });
    expect(r).not.toEqual(CLOSED);
  });
});
