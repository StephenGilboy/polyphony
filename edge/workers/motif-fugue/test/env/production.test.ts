// Run by the "production" project: the Worker as wrangler.jsonc's
// env.production configures it, called over a real service binding.
// Unlike the template's Motifs, Fugue serves production (FUG-0003): it is
// held from the deploy by held.json, not by a refusal here.
import { describe, expect, it } from "vitest";
import { TOOLS, body, call, motif, now, postText, publish, seedNote } from "../fixtures/world.ts";
import { REFUSED, claimsNow, sign } from "../helpers.ts";

describe("given the Worker running in production", () => {
  it("serves valid claims, with its index signed for production", async () => {
    await seedNote("n1", "A production note.", now() - 10);
    await publish(1, [{ text: postText("first-post", 1), slug: "first-post", revision: 1 }], [], "production");
    for (const tool of TOOLS) {
      const r = await call(motif, tool, tool === "fugue.read" ? { slug: "first-post" } : tool === "fugue.search" ? { words: "note" } : {});
      expect(r.kind, tool).toBe("ok");
    }
    expect(body<{ body: { slug: string } }>(await call(motif, "fugue.read", { slug: "first-post" })).body.slug).toBe("first-post");
  });

  it("answers a Tool nobody lists, with invalid claims, with the fixed refusal, not not_found", async () => {
    expect(JSON.parse(await motif.call(await sign(claimsNow({ audience: "echo" })), "nobody.lists_this", "{}"))).toEqual(REFUSED);
  });
});
