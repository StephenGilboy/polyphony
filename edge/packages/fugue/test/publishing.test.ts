// FUG-0004 PR 3, in the Workers runtime: the Owner's publishing through
// @polyphony/fugue. The next index, the stale-replaces refusal and the
// restored draft are fugue-core's; these tests check the package reaches
// them, signs only bytes the core built, checks the signing key against
// the verifying set before it signs anything, and never shows the key.
import { TEST_KEY } from "@polyphony/testkit/claims";
import { asksFirst, checkDraft, importIndexSigningKey, nextIndexQuestion, publishIndex, restoreDraft, signNextIndex, unpublishIndex, unpublishQuestion, verifyPostIndex, withdrawQuestion } from "@polyphony/fugue";
import { describe, expect, it } from "vitest";
import { FIRST_POST, INDEX_KEY, NOW, contentHash, postText } from "./fixtures/fugue";
import { errorOf, rules, value, world } from "./helpers";

/** The pair's private half as the deploy stores it: a private JWK naming its kid. */
const JWK = JSON.stringify({ ...INDEX_KEY.jwk, kid: INDEX_KEY.kid });

/** The core's canonical draft for `text`. */
async function drafted(text: string) {
  const { config } = await world();
  return value(checkDraft(text, "staging", NOW, "", config));
}

describe("security: the signing key is checked against the verifying set before anything is signed", () => {
  it("given the pair's private half, then it imports; its kid is the verifying key's, and the handle holds no key material", async () => {
    const { indexKeys } = await world();
    const key = value(await importIndexSigningKey(JWK, indexKeys));
    expect(key.kid).toBe(INDEX_KEY.kid);
    expect(JSON.stringify(key)).not.toContain(INDEX_KEY.jwk.d ?? "unset");
  });

  it("given another key under the right kid, then bad_signature; an unknown kid, a missing secret or broken JSON, then malformed", async () => {
    const { indexKeys } = await world();
    const impostor = JSON.stringify({ ...TEST_KEY.jwk, kid: INDEX_KEY.kid });
    expect(rules(await importIndexSigningKey(impostor, indexKeys))).toEqual(["bad_signature"]);
    expect(errorOf(await importIndexSigningKey(JSON.stringify({ ...TEST_KEY.jwk, kid: TEST_KEY.kid }), indexKeys)).type).toBe("MalformedInput");
    expect(errorOf(await importIndexSigningKey(JSON.stringify(INDEX_KEY.jwk), indexKeys)).type).toBe("MalformedInput");
    expect(errorOf(await importIndexSigningKey(undefined, indexKeys)).type).toBe("MalformedInput");
    expect(errorOf(await importIndexSigningKey("{not json", indexKeys)).type).toBe("MalformedInput");
    expect(JSON.stringify(await importIndexSigningKey(impostor, indexKeys))).not.toContain(TEST_KEY.jwk.d ?? "unset");
  });

  it("given a draft that isn't the named version, or a stale replaces, then refused and there is nothing to sign", async () => {
    const { config, index } = await world();
    const d = await drafted(postText("third-post", 1));
    const wrong = publishIndex(index, { slug: "third-post", version: await contentHash("other"), text: d.text, push: "use_default", replaces: 3 }, "staging", NOW, "", config);
    expect(rules(wrong)).toEqual(["hash_mismatch"]);
    const stale = publishIndex(index, { slug: "third-post", version: d.version, text: d.text, push: "use_default", replaces: 2 }, "staging", NOW, "", config);
    expect(rules(stale)).toEqual(["replaces_stale"]);
    expect(rules(unpublishIndex(index, "first-post", 0, "staging", NOW, config))).toEqual(["replaces_stale"]);
  });

  it("given a forged handle or a replaces that isn't a count, then malformed", async () => {
    const { config, index, indexKeys } = await world();
    const d = await drafted(postText("third-post", 1));
    expect(errorOf(publishIndex(index, { slug: "third-post", version: d.version, text: d.text, push: "push", replaces: -1 }, "staging", NOW, "", config)).type).toBe("MalformedInput");
    const key = value(await importIndexSigningKey(JWK, indexKeys));
    const next = value(publishIndex(index, { slug: "third-post", version: d.version, text: d.text, push: "push", replaces: 3 }, "staging", NOW, "", config));
    expect(errorOf(await signNextIndex({ ...next }, key)).type).toBe("MalformedInput");
    expect(errorOf(await signNextIndex(next, { ...key })).type).toBe("MalformedInput");
  });
});

describe("acceptance: a publish or unpublish is built by the core, signed, and verifies as the next generation", () => {
  it("given a new Post, then generation 4 lists it, signed with the pair, and verifies at floor 3", async () => {
    const { config, index, indexKeys } = await world();
    const d = await drafted(postText("third-post", 1));
    const next = value(publishIndex(index, { slug: "third-post", version: d.version, text: d.text, push: "use_default", replaces: 3 }, "staging", NOW, "", config));
    expect(next.status).toEqual({ unchanged: false, generation: 4 });
    const signed = value(await signNextIndex(next, value(await importIndexSigningKey(JWK, indexKeys))));
    const read = value(await verifyPostIndex(signed, indexKeys, "staging", 3));
    expect(read.index.generation).toBe(4);
    expect(read.index.posts.map((p) => p.slug)).toEqual(["first-post", "second-post", "third-post"]);
  });

  it("given no index, then the first publish is generation 1; given an unpublish, the Post leaves the list and keeps its record", async () => {
    const { config, index, indexKeys } = await world();
    const key = value(await importIndexSigningKey(JWK, indexKeys));
    const d = await drafted(postText("third-post", 1));
    const first = value(publishIndex(undefined, { slug: "third-post", version: d.version, text: d.text, push: "push", replaces: 0 }, "staging", NOW, "", config));
    expect(first.status.generation).toBe(1);
    expect(value(await verifyPostIndex(value(await signNextIndex(first, key)), indexKeys, "staging", 0)).index.generation).toBe(1);
    const gone = value(unpublishIndex(index, "second-post", 3, "staging", NOW, config));
    const read = value(await verifyPostIndex(value(await signNextIndex(gone, key)), indexKeys, "staging", 3));
    expect(read.index.posts.map((p) => p.slug)).toEqual(["first-post"]);
    expect(read.index.unpublished.map((u) => u.slug)).toEqual(["second-post"]);
    expect(rules(unpublishIndex(index, "third-post", 3, "staging", NOW, config))).toEqual(["not_listed"]);
  });

  it("given a stored version, then restoreDraft makes a canonical draft at the next revision", async () => {
    const { config, index } = await world();
    const d = value(restoreDraft(index, { slug: "first-post", version: await contentHash(FIRST_POST), text: FIRST_POST }, "staging", NOW, "", config));
    expect((JSON.parse(d.text) as { revision: number }).revision).toBe(3);
    expect(d.version).toBe(await contentHash(d.text));
    expect(rules(restoreDraft(index, { slug: "first-post", version: await contentHash("x"), text: FIRST_POST }, "staging", NOW, "", config))).toEqual(["hash_mismatch"]);
  });
});

describe("the Confirmation question (FUG-0018)", () => {
  it("given a publish's next index, then the core's question about that draft; a forged handle or an unpublish's index has none", async () => {
    const { config, index } = await world();
    const d = await drafted(postText("third-post", 1));
    const next = value(publishIndex(index, { slug: "third-post", version: d.version, text: d.text, push: "use_default", replaces: 3 }, "staging", NOW, "", config));
    expect(value(nextIndexQuestion(next))).toMatch(/^Publish this post on your blog[?] .*"third-post"/);
    const site = "https://www.example.com";
    expect(value(nextIndexQuestion(next, { origin: site, code: "4821" }))).toContain(" on example.com/draft/ and show the code 4821. ");
    for (const page of [{ origin: site, code: "" }, { origin: "", code: "4821" }, { origin: "example.com", code: "4821" }, { origin: site, code: "48211" }]) expect(nextIndexQuestion(next, page).ok, JSON.stringify(page)).toBe(false);
    expect(errorOf(nextIndexQuestion({ ...next })).type).toBe("MalformedInput");
    const gone = value(unpublishIndex(index, "first-post", 3, "staging", NOW, config));
    expect(nextIndexQuestion(gone).ok).toBe(false);
  });

  it("given a stored text that is missing, too long or another's, then a question without its title, never a refusal", async () => {
    const d = await drafted(postText("third-post", 1));
    for (const ask of [unpublishQuestion, withdrawQuestion]) {
      expect(value(ask("third-post", d.version, d.text))).toContain("its title is");
      for (const text of [undefined, "", "x".repeat(2 * 1024 * 1024), FIRST_POST]) expect(value(ask("third-post", d.version, text))).toMatch(/Its slug is "third-post"[.]$/);
      expect(ask("Not a slug", d.version, d.text).ok).toBe(false);
    }
  });

  it("given a Tool's name, then whether it asks first, or null", () => {
    expect(value(asksFirst("fugue.publish_post"))).toBe(true);
    expect(value(asksFirst("fugue.draft_post"))).toBe(false);
    expect(value(asksFirst("fugue.new_tool"))).toBeNull();
    expect(asksFirst("x".repeat(1000)).ok).toBe(false);
  });
});
