// FUG-0003 acceptance: fugue.read, and the manifest (A1, A2, A2b, A3, A6).
import { parseManifest } from "@polyphony/counterpoint";
import { createIndexVerifyingKeys, limits, loadConfig, publicPost, verifyPostIndex } from "@polyphony/fugue";
import { bytesOfHex } from "@polyphony/testkit/claims";
import { beforeEach, describe, expect, it } from "vitest";
import { CONFIG, LOADED_CONFIG_TEXT, INDEX_KEY } from "./fixtures/config.ts";
import {
  MANIFEST,
  PROMPT_AND_POLL,
  type ToolResult,
  body,
  call,
  callLogged,
  DB,
  indexJson,
  listed,
  motif,
  postText,
  publish,
  putIndex,
  putPost,
  reset,
  signIndex,
  signedClaims,
} from "./fixtures/world.ts";

beforeEach(reset);

const FIRST = postText("first-post", 1, "Some *plain* words.", PROMPT_AND_POLL);
const SECOND = postText("second-post", 1, "Other words.");
const FRAME = { licence: CONFIG.frame.licence, about: CONFIG.frame.about, source: CONFIG.frame.source };

function frameOf(r: ToolResult): Record<string, unknown> {
  const b = body(r);
  return { licence: b["licence"], about: b["about"], source: b["source"] };
}

describe("acceptance: the manifest", () => {
  it("lists the three reading Tools needing only fugue:read, fugue.respond, fugue.react, fugue.vote, fugue.my_responses and fugue.withdraw needing fugue:respond, the Owner's draft and publishing Tools needing a Private Scope, and fugue.shared_draft needing a page call's, each refusing other members, and Counterpoint parses it", async () => {
    const scopes = Object.fromEntries(MANIFEST.tools.map((t) => [t.name, t.required_scope]));
    expect(scopes).toEqual({
      "fugue.latest": "fugue:read",
      "fugue.search": "fugue:read",
      "fugue.read": "fugue:read",
      "fugue.page": "fugue:read",
      "fugue.draft_post": "fugue:write",
      "fugue.drafts": "fugue:read_private",
      "fugue.show_draft": "fugue:read_private",
      "fugue.discard_draft": "fugue:write",
      "fugue.publish_post": "fugue:write",
      "fugue.unpublish_post": "fugue:write",
      "fugue.restore_version": "fugue:write",
      "fugue.post_versions": "fugue:read_private",
      "fugue.posts": "fugue:read_private",
      "fugue.withdraw_version": "fugue:write",
      "fugue.draft_page": "fugue:write",
      "fugue.show_page_draft": "fugue:read_private",
      "fugue.discard_page_draft": "fugue:write",
      "fugue.draft_link": "fugue:write",
      "fugue.shared_draft": "fugue:preview",
      "fugue.publish_page": "fugue:write",
      "fugue.unpublish_page": "fugue:write",
      "fugue.pages": "fugue:read_private",
      "fugue.respond": "fugue:respond",
      "fugue.react": "fugue:respond",
      "fugue.vote": "fugue:respond",
      "fugue.my_responses": "fugue:respond",
      "fugue.withdraw": "fugue:respond",
    });
    const destructive = MANIFEST.tools.filter((t) => t.annotations?.destructiveHint === true).map((t) => t.name);
    expect(destructive.sort()).toEqual(["fugue.discard_draft", "fugue.discard_page_draft", "fugue.publish_page", "fugue.publish_post", "fugue.unpublish_page", "fugue.unpublish_post", "fugue.withdraw", "fugue.withdraw_version"]);
    for (const t of MANIFEST.tools) {
      expect((t.input_schema as { additionalProperties?: unknown }).additionalProperties).toBe(false);
    }
    expect(parseManifest(JSON.stringify(MANIFEST)).ok).toBe(true);
    expect(JSON.parse(await motif.manifest())).toEqual(MANIFEST);
  });
});

describe("acceptance: given a signed index and two Posts, when fugue.read is called with a listed slug", () => {
  it("then the Blocks, empty tallies, no featured Responses, the frame and how to answer come back, equal to the package's publicPost", async () => {
    await publish(1, [
      { text: FIRST, slug: "first-post", revision: 1 },
      { text: SECOND, slug: "second-post", revision: 1 },
    ]);
    const r = await call(motif, "fugue.read", { slug: "first-post" });
    const b = body<{ body: Record<string, unknown> }>(r);
    expect(frameOf(r)).toEqual(FRAME);
    expect(b.body["slug"]).toBe("first-post");
    // Empty tallies and featured rows are left out of the answer.
    expect(b.body["featured"] ?? []).toEqual([]);
    expect(String(b.body["how_to_answer"])).toMatch(/^To answer a Prompt in this Post/);
    // The same answer the package gives on the same inputs.
    const keys = await createIndexVerifyingKeys([{ kid: INDEX_KEY.kid, publicKey: bytesOfHex(INDEX_KEY.publicKeyHex) }]);
    if (!keys.ok) throw new Error("keys");
    const signed = await signIndex(indexJson(1, [await listed(FIRST, "first-post", 1), await listed(SECOND, "second-post", 1)]));
    const index = await verifyPostIndex(signed, keys.value, "staging", 0);
    const config = loadConfig(LOADED_CONFIG_TEXT);
    if (!index.ok || !config.ok) throw new Error("fixture");
    const expected = publicPost(index.value, "first-post", FIRST, { polls: {}, reactions: { verified: {}, web: {} }, featured: [] }, config.value);
    if (!expected.ok) throw new Error(JSON.stringify(expected.error));
    expect(body(r)).toEqual(JSON.parse(JSON.stringify(expected.value)));
  });

  it("then rows seeded in reactions, votes and featured responses appear as tallies and featured rows", async () => {
    await publish(1, [{ text: FIRST, slug: "first-post", revision: 1 }]);
    const row = JSON.stringify({ disposition: "collected", consent: "person_confirmed", kind: "thought", text: "A useful thought." });
    await DB.batch([
      DB.prepare("INSERT INTO reactions (post, sender_key, verified, reaction, at) VALUES ('first-post', 's1', 1, 'useful', 1), ('first-post', 's2', 0, 'useful', 2)"),
      DB.prepare("INSERT INTO votes (post, poll, sender_key, verified, choice, at) VALUES ('first-post', 'favourite', 's1', 0, 'code', 1)"),
      DB.prepare(
        "INSERT INTO responses (id, post, sender_key, row, disposition, featured, arrived) VALUES ('r1', 'first-post', 's1', ?1, 'collected', 1, 1), ('r2', 'first-post', 's2', ?1, 'collected', 0, 2)",
      ).bind(row),
    ]);
    const b = body<{ body: { reactions: unknown; polls: unknown; featured: { text: string }[] } }>(await call(motif, "fugue.read", { slug: "first-post" }));
    expect(JSON.stringify(b.body.reactions)).toContain("useful");
    expect(JSON.stringify(b.body.polls)).toContain("code");
    expect(b.body.featured.map((f) => f.text)).toEqual(["A useful thought."]);
  });
});

describe("acceptance: a slug never published, unpublished, with its version missing, or with no index at all", () => {
  it("gives the same answer bytes in every case", async () => {
    const answers: string[] = [];
    const args = JSON.stringify({ slug: "first-post" });
    answers.push(await motif.call(await signedClaims("fugue.read", args), "fugue.read", args));
    const unpublished = [{ slug: "gone-post", revision: 1, feed_revision: 1, feed_at: "2027-01-02T09:30:00Z" }];
    await publish(2, [{ text: SECOND, slug: "second-post", revision: 1 }], unpublished);
    const missingVersion = await listed(FIRST, "first-post", 1);
    await putIndex(await signIndex(indexJson(3, [missingVersion, await listed(SECOND, "second-post", 1)], unpublished)));
    await putPost(SECOND);
    for (const slug of ["never-post", "gone-post", "first-post"]) {
      answers.push(JSON.stringify(await call(motif, "fugue.read", { slug })));
    }
    expect(new Set(answers).size).toBe(1);
    expect(frameOf(JSON.parse(answers[0] ?? "") as ToolResult)).toEqual(FRAME);
  });
});

describe("given more grouped Reaction or Poll counts than the core takes (limits().items.public_post)", () => {
  it.each([
    ["reactions", "answers.reactions", (i: number) => `INSERT INTO reactions (post, sender_key, verified, reaction, at) VALUES ('first-post', 's${i}', ${i % 2}, 'r${i}', 1)`],
    ["votes", "answers.polls", (i: number) => `INSERT INTO votes (post, poll, sender_key, verified, choice, at) VALUES ('first-post', 'favourite', 's${i}', ${i % 2}, 'c${i}', 1)`],
  ] as const)("in %s, then fugue.read answers internal, never a tally cut short, the log naming it", async (_table, item, insert) => {
    await publish(1, [{ text: FIRST, slug: "first-post", revision: 1 }]);
    const ceiling = limits().items.public_post?.[item] ?? 0;
    expect(ceiling).toBeGreaterThan(0);
    await DB.batch(Array.from({ length: ceiling + 1 }, (_, i) => DB.prepare(insert(i))));
    const { result, line } = await callLogged(motif, "fugue.read", { slug: "first-post" });
    expect(result).toEqual({ kind: "err", code: "internal", message: "internal" });
    expect(line["reason"]).toBe("tallies-over-ceiling");
  });
});
