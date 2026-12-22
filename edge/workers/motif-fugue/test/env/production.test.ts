// Run by the "production" project: the Worker as wrangler.jsonc's
// env.production configures it, called over a real service binding.
// Unlike the template's Motifs, Fugue serves production (FUG-0003): it is
// held from the deploy by held.json, not by a refusal here.
import { beforeEach, describe, expect, it } from "vitest";
import { READ_TOOLS, base, body, call, fugueWith, motif, now, postText, publish, reset, seedNote } from "../fixtures/world.ts";
import { INDEX_KEY, OWNER_SUBJECT } from "../fixtures/config.ts";
import { REFUSED, claimsNow, sign } from "../helpers.ts";
import { CLOSED } from "../../src/domain/respond.ts";
import { RESPOND_TOOLS } from "../../src/domain/manifest.ts";

describe("given the Worker running in production", () => {
  beforeEach(reset);

  it("serves valid claims, with its index signed for production", async () => {
    await seedNote("n1", "A production note.", now() - 10);
    await publish(1, [{ text: postText("first-post", 1), slug: "first-post", revision: 1 }], [], "production");
    for (const tool of READ_TOOLS) {
      const r = await call(motif, tool, tool === "fugue.read" ? { slug: "first-post" } : tool === "fugue.search" ? { words: "note" } : {});
      expect(r.kind, tool).toBe("ok");
    }
    expect(body<{ body: { slug: string } }>(await call(motif, "fugue.read", { slug: "first-post" })).body.slug).toBe("first-post");
  });

  it("answers a Tool nobody lists, with invalid claims, with the fixed refusal, not not_found", async () => {
    expect(JSON.parse(await motif.call(await sign(claimsNow({ audience: "echo" })), "nobody.lists_this", "{}"))).toEqual(REFUSED);
  });

  it("refuses a draft whose slug starts synthetic- (FUG-0004): stored false, synthetic_slug, nothing stored", async () => {
    const at = { published: "2026-01-01T10:00:00Z", updated: "2026-01-02T09:30:00Z" };
    const signed = await sign(claimsNow({ audience: "fugue", subject: OWNER_SUBJECT, scopes: ["fugue:read", "fugue:read_private", "fugue:write"] }));
    const post = JSON.parse(postText("synthetic-check", 1, "Words.", [], at)) as unknown;
    const r = JSON.parse(await motif.call(signed, "fugue.draft_post", JSON.stringify({ post }))) as Parameters<typeof body>[0];
    expect(body<{ stored: boolean; findings: { path: string; rule: string }[] }>(r)).toEqual({ stored: false, findings: [{ path: "$.slug", rule: "synthetic_slug" }] });
    const list = JSON.parse(await motif.call(signed, "fugue.drafts", "{}")) as Parameters<typeof body>[0];
    expect(body(list)).toEqual({ drafts: [] });
  });

  it("keeps readers' Responses closed (FUG-0011, D-389): every fugue:respond Tool answers the closed refusal", async () => {
    await publish(1, [{ text: postText("first-post", 1), slug: "first-post", revision: 1 }], [], "production");
    const signed = await sign(claimsNow({ audience: "fugue", scopes: ["fugue:read", "fugue:respond"] }));
    for (const tool of RESPOND_TOOLS) {
      const args = tool === "fugue.respond" ? { post: "first-post", kind: "thought", text: "A thought.", feature_consent: false } : {};
      expect(JSON.parse(await motif.call(signed, tool, JSON.stringify(args))), tool).toEqual(CLOSED);
    }
  });

  it("serves fugue.page while Responses are closed (FUG-0014, D-389 closes only readers' write Tools)", async () => {
    expect(base.FUGUE_RESPONSES).toBe("closed");
    const m = fugueWith({ POLYPHONY_ENVIRONMENT: "production", FUGUE_INDEX_SIGNING_KEY: JSON.stringify({ ...INDEX_KEY.jwk, kid: INDEX_KEY.kid }) });
    const owner = await sign(claimsNow({ audience: "fugue", subject: OWNER_SUBJECT, scopes: ["fugue:read", "fugue:read_private", "fugue:write"] }));
    const at = { published: "2026-01-01T10:00:00Z", updated: "2026-01-02T09:30:00Z" };
    const page = { slug: "welcome", title: "Welcome", ...at, revision: 1, blocks: [{ kind: "text", text: "Words." }] };
    const drafted = JSON.parse(await m.call(owner, "fugue.draft_page", JSON.stringify({ page }))) as Parameters<typeof body>[0];
    const version = body<{ version: string }>(drafted).version;
    const published = JSON.parse(await m.call(owner, "fugue.publish_page", JSON.stringify({ slug: "welcome", version, replaces: 0, slot: "home" }))) as Parameters<typeof body>[0];
    expect(body<{ done: boolean }>(published).done).toBe(true);
    expect(body<{ body: { slug: string } }>(await call(motif, "fugue.page", { slot: "home" })).body.slug).toBe("welcome");
  });

  it("answers an empty blog before the first publish, not unavailable", async () => {
    expect(body<{ body: unknown }>(await call(motif, "fugue.latest", {})).body).toEqual({ items: [] });
  });
});
