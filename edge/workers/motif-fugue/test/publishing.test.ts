// FUG-0004 PR 3, through a real FugueMotif over local D1 and R2: the
// Owner's publishing Tools. Security scenarios first (D-35), then
// acceptance in the story's words (D-32). Every value is synthetic: the
// index key is the testkit's other key, and the Owner a made-up Subject.
import { beforeEach, describe, expect, it } from "vitest";
import { INDEX_KEY, OWNER_SUBJECT } from "./fixtures/config.ts";
import { DB, PAGE_TOOLS, POSTS, type ToolResult, body, confirmed, count, floor, fugueClaims, fugueWith, postText, publish, putIndex, reset, sha256, signIndex } from "./fixtures/world.ts";
import { OWNER_TOOLS } from "../src/domain/manifest.ts";
import { REFUSED, logsOf } from "./helpers.ts";

beforeEach(reset);

const OWNER = OWNER_SUBJECT;
const OWNER_SCOPES = ["fugue:read", "fugue:read_private", "fugue:write"];
const NOT_FOUND = { kind: "err", code: "not_found", message: "not found" };
const UNAVAILABLE = { kind: "err", code: "unavailable", message: "unavailable" };
const INVALID = { kind: "err", code: "invalid_arguments", message: "invalid arguments" };

/** Dates in the past of the test clock, so the date rule passes. */
const PAST = { published: "2026-01-01T10:00:00Z", updated: "2026-01-02T09:30:00Z" };
const LATER = { published: "2026-01-01T10:00:00Z", updated: "2026-02-01T09:30:00Z" };

/** The index signing key as the deploy stores it: the pair's private JWK, naming its kid. */
const SIGNING_KEY = JSON.stringify({ ...INDEX_KEY.jwk, kid: INDEX_KEY.kid });

type Caller = { call(s: string, t: string, a: string): Promise<string> };

/** Fugue with the signing key set (staging, its own store). */
function fugue(over: Record<string, unknown> = {}) {
  return fugueWith({ FUGUE_INDEX_SIGNING_KEY: SIGNING_KEY, ...over });
}

async function asOwner(m: Caller, tool: string, args: unknown, over: Record<string, unknown> = {}): Promise<ToolResult> {
  // The Owner says yes to every question here; asking.test.ts holds the question itself.
  return confirmed(m, fugueClaims({ subject: OWNER, scopes: OWNER_SCOPES, ...over }), tool, args);
}

function doc(slug: string, revision: number, words = "Kohlrabi words.", at = PAST): unknown {
  return JSON.parse(postText(slug, revision, words, [], at)) as unknown;
}

/** Drafts `slug` and gives its version. */
async function draft(m: Caller, slug: string, revision: number, words?: string, at?: typeof PAST): Promise<string> {
  return body<{ version: string }>(await asOwner(m, "fugue.draft_post", { post: doc(slug, revision, words, at) })).version;
}

/** The stored index's payload, decoded (no check: the Worker's own reads check it). */
async function storedIndex(): Promise<{ generation: number; posts: { slug: string; version: string; revision: number; feed_revision: number }[]; unpublished: { slug: string }[] } | undefined> {
  const o = await POSTS.get("index/current");
  if (o === null) return undefined;
  const payload = (await o.text()).split(".")[2] ?? "";
  const b64 = payload.replaceAll("-", "+").replaceAll("_", "/");
  return JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)))) as never;
}

async function indexText(): Promise<string | undefined> {
  const o = await POSTS.get("index/current");
  return o === null ? undefined : o.text();
}

async function r2Keys(): Promise<string[]> {
  return (await POSTS.list()).objects.map((o) => o.key).sort();
}

/** Plants a draft row straight into D1. */
async function plant(slug: string, text: string, version = "0".repeat(64)): Promise<void> {
  await DB.prepare("INSERT INTO post_drafts (slug, body, body_sha256, updated_at) VALUES (?1, ?2, ?3, 1) ON CONFLICT (slug) DO UPDATE SET body = excluded.body")
    .bind(slug, text, version)
    .run();
}

/** Every Owner Tool with good arguments; a test below pins it to the manifest's OWNER_TOOLS. */
const NEW_TOOLS: [string, unknown][] = [
  ["fugue.draft_post", { post: doc("first-post", 1) }],
  ["fugue.drafts", {}],
  ["fugue.show_draft", { slug: "first-post" }],
  ["fugue.discard_draft", { slug: "first-post" }],
  ["fugue.publish_post", { slug: "first-post", version: "a".repeat(64), replaces: 0 }],
  ["fugue.unpublish_post", { slug: "first-post", replaces: 0 }],
  ["fugue.restore_version", { slug: "first-post", version: "a".repeat(64) }],
  ["fugue.post_versions", { slug: "first-post" }],
  ["fugue.posts", {}],
  ["fugue.withdraw_version", { slug: "first-post", version: "a".repeat(64) }],
  ["fugue.draft_link", { slug: "first-post", kind: "post" }],
];

// ------------------------------------------------------------ security

describe("security: only the Owner, with the Tool's Scope, reaches a publishing Tool", () => {
  it("the refusal cases below call every Owner Tool the manifest has", () => {
    // The Page Tools (FUG-0014) have their own refusal cases in pages.test.ts.
    expect([...NEW_TOOLS.map(([tool]) => tool), ...PAGE_TOOLS].sort()).toEqual([...OWNER_TOOLS].sort());
  });

  it("given Public claims (fugue:read only), when each new Tool is called, then not_found and nothing is written", async () => {
    const m = fugue();
    await draft(m, "first-post", 1);
    for (const [tool, args] of NEW_TOOLS) expect(await asOwner(m, tool, args, { scopes: ["fugue:read"] }), tool).toEqual(NOT_FOUND);
    expect(await r2Keys()).toEqual([]);
    expect(await count("post_history")).toBe(0);
  });

  it("given every Private Scope for a Subject that isn't the configured Owner, then the fixed refusal and nothing is written", async () => {
    const m = fugue();
    for (const [tool, args] of NEW_TOOLS) expect(await asOwner(m, tool, args, { subject: `${"S".repeat(42)}A` }), tool).toEqual(REFUSED);
    expect(await r2Keys()).toEqual([]);
  });

  it("given expired claims for the Owner, then the fixed refusal and nothing is written", async () => {
    const m = fugue();
    const version = await draft(m, "first-post", 1);
    const past = Math.floor(Date.now() / 1000) - 120;
    expect(await asOwner(m, "fugue.publish_post", { slug: "first-post", version, replaces: 0 }, { issued_at: past, expires_at: past + 30 })).toEqual(REFUSED);
    expect(await r2Keys()).toEqual([]);
  });
});

describe("security: only bytes the core checks again, and that hash to the version the Owner named, are signed", () => {
  it("given a draft planted in D1 in place of the one the Owner read, when he publishes his version, then hash_mismatch and nothing is written", async () => {
    const m = fugue();
    const read = await draft(m, "first-post", 1);
    const other = await draft(m, "first-post", 1, "Planted words.");
    expect(other).not.toBe(read);
    const r = body(await asOwner(m, "fugue.publish_post", { slug: "first-post", version: read, replaces: 0 }));
    expect(r).toEqual({ done: false, refusal: "refused", findings: [{ path: "$", rule: "hash_mismatch" }] });
    expect(await r2Keys()).toEqual([]);
  });

  it("given a planted draft holding the signing key's private part, when published, then run_credential, by path and rule, in neither answer nor log", async () => {
    const m = fugue();
    const d = INDEX_KEY.jwk.d ?? "";
    // The core's canonical print with a placeholder in a Code Block, then d
    // put in its place: a row only a D1 write could make.
    const plain = fugueWith({ FUGUE_INDEX_SIGNING_KEY: undefined });
    const placeholder = "placeholder for the key";
    const code = { kind: "code", text: placeholder };
    const placed = body<{ version: string }>(
      await asOwner(plain, "fugue.draft_post", { post: JSON.parse(postText("first-post", 1, "Words.", [code], PAST)) as unknown }),
    );
    expect(placed.version).toMatch(/^[0-9a-f]{64}$/);
    const row = await DB.prepare("SELECT body FROM post_drafts WHERE slug = 'first-post'").first<{ body: string }>();
    const plantedText = (row?.body ?? "").replace(placeholder, d);
    const stored = await sha256(plantedText);
    await plant("first-post", plantedText, stored);
    let r: ToolResult | undefined;
    const lines = await logsOf(async () => {
      r = await asOwner(m, "fugue.publish_post", { slug: "first-post", version: stored, replaces: 0 });
    });
    expect(body(r as ToolResult)).toEqual({ done: false, refusal: "refused", findings: [{ path: "$.blocks[1].text", rule: "run_credential" }] });
    expect(JSON.stringify(r)).not.toContain(d);
    expect(lines.join("\n")).not.toContain(d);
    expect(await r2Keys()).toEqual([]);
  });

  it("given a planted synthetic- draft in production, when published, then synthetic_slug and nothing is written", async () => {
    const staged = fugue();
    const version = await draft(staged, "synthetic-check", 1);
    const prod = fugue({ POLYPHONY_ENVIRONMENT: "production" });
    const r = body(await asOwner(prod, "fugue.publish_post", { slug: "synthetic-check", version, replaces: 0 }));
    expect(r).toEqual({ done: false, refusal: "refused", findings: [{ path: "$.slug", rule: "synthetic_slug" }] });
    expect(await r2Keys()).toEqual([]);
  });

  it("given no signing key, a key that isn't the verifying key's pair, or one naming an unknown kid, then publishing is unavailable and reading and drafting still work", async () => {
    await publish(1, [{ text: postText("first-post", 1, "Kohlrabi words.", [], PAST), slug: "first-post", revision: 1, feedAt: PAST.updated }]);
    const before = await indexText();
    const impostor = JSON.stringify({ kty: "OKP", crv: "Ed25519", kid: INDEX_KEY.kid, d: "A".repeat(43), x: INDEX_KEY.jwk.x });
    for (const key of [undefined, impostor, JSON.stringify(INDEX_KEY.jwk), "{not json"]) {
      const m = fugueWith({ FUGUE_INDEX_SIGNING_KEY: key });
      const version = await draft(m, "second-post", 1);
      expect(await asOwner(m, "fugue.publish_post", { slug: "second-post", version, replaces: 1 })).toEqual(UNAVAILABLE);
      expect(await asOwner(m, "fugue.unpublish_post", { slug: "first-post", replaces: 1 })).toEqual(UNAVAILABLE);
      expect(JSON.stringify(await asOwner(m, "fugue.read", { slug: "first-post" }))).toContain("Kohlrabi");
    }
    expect(await indexText()).toBe(before);
  });
});

describe("security: an index Fugue didn't sign, or an older one put back, is never built on", () => {
  it("given an index written straight to R2, or one signed by another key, when publishing, then unavailable and the index is untouched", async () => {
    const m = fugue();
    const version = await draft(m, "first-post", 1);
    await putIndex("fugue-post-index-v1.test-2.e30.AAAA");
    expect(await asOwner(m, "fugue.publish_post", { slug: "first-post", version, replaces: 0 })).toEqual(UNAVAILABLE);
    const json = JSON.stringify({ environment: "staging", generation: 1, posts: [], unpublished: [] });
    const { TEST_KEY } = await import("@polyphony/testkit/claims");
    await putIndex(await signIndex(json, TEST_KEY, INDEX_KEY.kid));
    expect(await asOwner(m, "fugue.publish_post", { slug: "first-post", version, replaces: 1 })).toEqual(UNAVAILABLE);
    expect(await count("post_history")).toBe(0);
  });

  it("given an older signed index put back after two publishes, then publishing and reading refuse it by the floor", async () => {
    const m = fugue();
    await asOwner(m, "fugue.publish_post", { slug: "first-post", version: await draft(m, "first-post", 1), replaces: 0 });
    const first = await indexText();
    await asOwner(m, "fugue.publish_post", { slug: "second-post", version: await draft(m, "second-post", 1), replaces: 1 });
    expect(await floor()).toBe(2);
    await putIndex(first ?? "");
    expect(await asOwner(m, "fugue.publish_post", { slug: "third-post", version: await draft(m, "third-post", 1), replaces: 1 })).toEqual(UNAVAILABLE);
    // Reading refuses the put-back index too: nothing is served from it.
    expect(JSON.stringify(await asOwner(fugue(), "fugue.read", { slug: "first-post" }))).not.toContain("Kohlrabi");
  });

  it("given a staging index replayed into production storage, then a production publish is unavailable", async () => {
    await publish(1, [{ text: postText("first-post", 1, "Kohlrabi words.", [], PAST), slug: "first-post", revision: 1, feedAt: PAST.updated }]);
    const prod = fugue({ POLYPHONY_ENVIRONMENT: "production" });
    const version = await draft(prod, "second-post", 1);
    expect(await asOwner(prod, "fugue.publish_post", { slug: "second-post", version, replaces: 1 })).toEqual(UNAVAILABLE);
  });
});

describe("security: a publish whose replaces is no longer current refuses and writes no index", () => {
  it("given replaces 0 after a first publish, or an older generation, then replaces_stale with the current generation", async () => {
    const m = fugue();
    await asOwner(m, "fugue.publish_post", { slug: "first-post", version: await draft(m, "first-post", 1), replaces: 0 });
    const before = await indexText();
    const version = await draft(m, "second-post", 1);
    for (const replaces of [0, 2]) {
      expect(body(await asOwner(m, "fugue.publish_post", { slug: "second-post", version, replaces }))).toEqual({ done: false, refusal: "replaces_stale", generation: 1 });
    }
    expect(body(await asOwner(m, "fugue.unpublish_post", { slug: "first-post", replaces: 0 }))).toEqual({ done: false, refusal: "replaces_stale", generation: 1 });
    expect(await indexText()).toBe(before);
  });

  it("given two first publishes racing from the same read, then exactly one index is written and the other is replaces_stale", async () => {
    const a = fugue();
    const b = fugue();
    const va = await draft(a, "first-post", 1);
    const vb = await draft(b, "second-post", 1);
    const answers = await Promise.all([
      asOwner(a, "fugue.publish_post", { slug: "first-post", version: va, replaces: 0 }),
      asOwner(b, "fugue.publish_post", { slug: "second-post", version: vb, replaces: 0 }),
    ]);
    const done = answers.map((r) => body<{ done: boolean; refusal?: string }>(r));
    expect(done.filter((d) => d.done)).toHaveLength(1);
    expect(done.filter((d) => !d.done).map((d) => d.refusal)).toEqual(["replaces_stale"]);
    expect((await storedIndex())?.generation).toBe(1);
  });
});

describe("security: arguments that aren't the Tool's are invalid", () => {
  it("given a missing replaces, a fractional or negative one, an extra member or a non-boolean push_to_feed, then invalid_arguments", async () => {
    const m = fugue();
    const v = "a".repeat(64);
    for (const args of [
      { slug: "first-post", version: v },
      { slug: "first-post", version: v, replaces: 1.5 },
      { slug: "first-post", version: v, replaces: -1 },
      { slug: "first-post", version: v, replaces: 0, extra: 1 },
      { slug: "first-post", version: v, replaces: 0, push_to_feed: "yes" },
      { slug: "first-post", version: "not a version", replaces: 0 },
    ]) {
      expect(await asOwner(m, "fugue.publish_post", args), JSON.stringify(args)).toEqual(INVALID);
    }
    expect(await asOwner(m, "fugue.post_versions", {})).toEqual(INVALID);
  });
});

// ---------------------------------------------------------- acceptance

describe("acceptance: given a draft, when fugue.publish_post names its version and the generation it replaces", () => {
  it("then the core's next index is signed and swapped in, the floor raised, history written and the draft dropped; readers see it", async () => {
    const m = fugue();
    const version = await draft(m, "first-post", 1);
    expect(body(await asOwner(m, "fugue.publish_post", { slug: "first-post", version, replaces: 0 }))).toEqual({ done: true, slug: "first-post", version, generation: 1 });
    expect(await storedIndex()).toMatchObject({ generation: 1, posts: [{ slug: "first-post", version, revision: 1 }] });
    expect(await r2Keys()).toEqual(["index/current", `posts/${version}`]);
    expect(await floor()).toBe(1);
    expect(await count("post_history", `slug = 'first-post' AND version = '${version}' AND generation = 1`)).toBe(1);
    expect(await count("post_drafts")).toBe(0);
    expect(JSON.stringify(await asOwner(fugue(), "fugue.read", { slug: "first-post" }))).toContain("Kohlrabi");
  });

  it("then publishing the listed version again writes nothing", async () => {
    const m = fugue();
    const version = await draft(m, "first-post", 1);
    await asOwner(m, "fugue.publish_post", { slug: "first-post", version, replaces: 0 });
    await draft(m, "first-post", 1);
    const before = await indexText();
    expect(body(await asOwner(m, "fugue.publish_post", { slug: "first-post", version, replaces: 1 }))).toEqual({ done: true, unchanged: true, slug: "first-post", version, generation: 1 });
    expect(await indexText()).toBe(before);
    expect(await count("post_history")).toBe(1);
  });

  it("then with no draft for the slug, or a lower revision than the last, it is refused and nothing is written", async () => {
    const m = fugue();
    expect(body(await asOwner(m, "fugue.publish_post", { slug: "first-post", version: "a".repeat(64), replaces: 0 }))).toEqual({ done: false, refusal: "not_found" });
    await asOwner(m, "fugue.publish_post", { slug: "first-post", version: await draft(m, "first-post", 2), replaces: 0 });
    const lower = await draft(m, "first-post", 1, "Older words.");
    expect(body(await asOwner(m, "fugue.publish_post", { slug: "first-post", version: lower, replaces: 1 }))).toEqual({
      done: false,
      refusal: "refused",
      findings: [{ path: "$.revision", rule: "revision_went_back" }],
    });
  });

  it("then push_to_feed is followed when given, otherwise the Owner config's default (D-132)", async () => {
    const m = fugue();
    await asOwner(m, "fugue.publish_post", { slug: "first-post", version: await draft(m, "first-post", 1), replaces: 0 });
    await asOwner(m, "fugue.publish_post", { slug: "first-post", version: await draft(m, "first-post", 2, "Revised.", LATER), replaces: 1 });
    expect((await storedIndex())?.posts[0]).toMatchObject({ revision: 2, feed_revision: 1 });
    await asOwner(m, "fugue.publish_post", { slug: "first-post", version: await draft(m, "first-post", 3, "Again.", LATER), replaces: 2, push_to_feed: true });
    expect((await storedIndex())?.posts[0]).toMatchObject({ revision: 3, feed_revision: 3 });
    await asOwner(m, "fugue.publish_post", { slug: "first-post", version: await draft(m, "first-post", 4, "Quiet.", LATER), replaces: 3, push_to_feed: false });
    expect((await storedIndex())?.posts[0]).toMatchObject({ revision: 4, feed_revision: 3 });
  });
});

describe("acceptance: given a listed Post, when fugue.unpublish_post is called", () => {
  it("then the next index leaves it out and keeps its feed record; readers no longer see it; an unlisted slug is not_listed", async () => {
    const m = fugue();
    await asOwner(m, "fugue.publish_post", { slug: "first-post", version: await draft(m, "first-post", 1), replaces: 0 });
    expect(body(await asOwner(m, "fugue.unpublish_post", { slug: "first-post", replaces: 1 }))).toEqual({ done: true, slug: "first-post", generation: 2 });
    expect(await storedIndex()).toMatchObject({ generation: 2, posts: [], unpublished: [{ slug: "first-post" }] });
    expect(JSON.stringify(await asOwner(fugue(), "fugue.read", { slug: "first-post" }))).not.toContain("Kohlrabi");
    expect(body(await asOwner(m, "fugue.unpublish_post", { slug: "first-post", replaces: 2 }))).toEqual({ done: false, refusal: "not_listed" });
    expect(body(await asOwner(fugue(), "fugue.unpublish_post", { slug: "other-post", replaces: 2 }))).toEqual({ done: false, refusal: "not_listed" });
  });
});

describe("acceptance: given a stored earlier version, when fugue.restore_version is called", () => {
  it("then a new draft is made from it at the next revision, updated now, and it publishes like any draft", async () => {
    const m = fugue();
    const one = await draft(m, "first-post", 1);
    await asOwner(m, "fugue.publish_post", { slug: "first-post", version: one, replaces: 0 });
    await asOwner(m, "fugue.publish_post", { slug: "first-post", version: await draft(m, "first-post", 2, "Revised.", LATER), replaces: 1 });
    const r = body<{ stored: boolean; version: string; diff: { status: string } }>(await asOwner(m, "fugue.restore_version", { slug: "first-post", version: one }));
    expect(r).toMatchObject({ stored: true, diff: { status: "revision" } });
    const row = await DB.prepare("SELECT body FROM post_drafts WHERE slug = 'first-post'").first<{ body: string }>();
    const restored = JSON.parse(row?.body ?? "{}") as { revision: number; updated: string; blocks: { text: string }[] };
    expect(restored.revision).toBe(3);
    expect(restored.blocks[0]?.text).toBe("Kohlrabi words.");
    expect(Date.parse(restored.updated)).toBeGreaterThan(Date.now() - 120_000);
    expect(body(await asOwner(m, "fugue.publish_post", { slug: "first-post", version: r.version, replaces: 2 }))).toMatchObject({ done: true, generation: 3 });
  });

  it("then a version never stored for that slug, or withdrawn, is not_found", async () => {
    const m = fugue();
    expect(body(await asOwner(m, "fugue.restore_version", { slug: "first-post", version: "a".repeat(64) }))).toEqual({ done: false, refusal: "not_found" });
  });
});

describe("acceptance: fugue.post_versions and fugue.withdraw_version", () => {
  it("given a slug, then its stored versions newest first, the listed one marked from the verified index, history marked unsigned", async () => {
    const m = fugue();
    expect(body(await asOwner(m, "fugue.post_versions", { slug: "first-post" }))).toEqual({ versions: [] });
    const one = await draft(m, "first-post", 1);
    await asOwner(m, "fugue.publish_post", { slug: "first-post", version: one, replaces: 0 });
    const two = await draft(m, "first-post", 2, "Revised.", LATER);
    await asOwner(m, "fugue.publish_post", { slug: "first-post", version: two, replaces: 1 });
    const r = body<{ versions: { version: string; generation: number; listed: boolean; unsigned: boolean }[] }>(await asOwner(m, "fugue.post_versions", { slug: "first-post" }));
    expect(r.versions.map((v) => [v.version, v.generation, v.listed, v.unsigned])).toEqual([
      [two, 2, true, true],
      [one, 1, false, true],
    ]);
  });

  it("given the listed version's history row lost after a swap, then post_versions shows it from the index and writes nothing (read-only)", async () => {
    const m = fugue();
    const one = await draft(m, "first-post", 1);
    await asOwner(m, "fugue.publish_post", { slug: "first-post", version: one, replaces: 0 });
    await DB.prepare("DELETE FROM post_history").run();
    const r = body<{ versions: { version: string; generation: number; published_at: number | null; listed: boolean }[] }>(await asOwner(m, "fugue.post_versions", { slug: "first-post" }));
    expect(r.versions.map((v) => [v.version, v.generation, v.published_at, v.listed])).toEqual([[one, 1, null, true]]);
    expect(await count("post_history")).toBe(0);
  });

  it("given a history row that pairs this slug with a version listed under another slug, then withdraw refuses it as listed", async () => {
    const m = fugue();
    const other = await draft(m, "second-post", 1);
    await asOwner(m, "fugue.publish_post", { slug: "second-post", version: other, replaces: 0 });
    await DB.prepare("INSERT INTO post_history (slug, version, published_at, generation) VALUES ('first-post', ?1, 1, 1)").bind(other).run();
    expect(body(await asOwner(m, "fugue.withdraw_version", { slug: "first-post", version: other }))).toEqual({ done: false, refusal: "listed" });
    expect(await r2Keys()).toContain(`posts/${other}`);
  });

  it("given the index deleted after a publish (floor above 0), then no Owner Tool acts on it as if nothing were published", async () => {
    const m = fugue();
    const one = await draft(m, "first-post", 1);
    await asOwner(m, "fugue.publish_post", { slug: "first-post", version: one, replaces: 0 });
    await POSTS.delete("index/current");
    for (const [tool, args] of [
      ["fugue.publish_post", { slug: "first-post", version: one, replaces: 0 }],
      ["fugue.restore_version", { slug: "first-post", version: one }],
      ["fugue.post_versions", { slug: "first-post" }],
      ["fugue.withdraw_version", { slug: "first-post", version: one }],
    ] as const) {
      expect(await asOwner(m, tool, args), tool).toEqual(UNAVAILABLE);
    }
    expect(await r2Keys()).toEqual([`posts/${one}`]);
  });

  it("given a stored version that isn't listed, then withdraw deletes it; the listed one is refused; an unknown one is not_found", async () => {
    const m = fugue();
    const one = await draft(m, "first-post", 1);
    await asOwner(m, "fugue.publish_post", { slug: "first-post", version: one, replaces: 0 });
    const two = await draft(m, "first-post", 2, "Revised.", LATER);
    await asOwner(m, "fugue.publish_post", { slug: "first-post", version: two, replaces: 1 });
    expect(body(await asOwner(m, "fugue.withdraw_version", { slug: "first-post", version: two }))).toEqual({ done: false, refusal: "listed" });
    expect(body(await asOwner(m, "fugue.withdraw_version", { slug: "first-post", version: one }))).toEqual({ done: true });
    expect(await r2Keys()).toEqual(["index/current", `posts/${two}`]);
    expect(body(await asOwner(m, "fugue.withdraw_version", { slug: "first-post", version: one }))).toEqual({ done: false, refusal: "not_found" });
    expect(body(await asOwner(m, "fugue.restore_version", { slug: "first-post", version: one }))).toEqual({ done: false, refusal: "not_found" });
    expect(JSON.stringify(await asOwner(fugue(), "fugue.read", { slug: "first-post" }))).toContain("Revised.");
  });
});

describe("the log: one line per publishing call, never Post text or the key", () => {
  it("names the Tool and outcome only", async () => {
    const m = fugue();
    const version = await draft(m, "first-post", 1, "Secret-ish turnip words.");
    const lines = await logsOf(() => asOwner(m, "fugue.publish_post", { slug: "first-post", version, replaces: 0 }));
    // One call that asks and one that carries the yes (FUG-0018).
    expect(lines).toHaveLength(2);
    expect(lines.map((l) => JSON.parse(l) as Record<string, unknown>)).toMatchObject([
      { outcome: "ok", reason: "input_required", tool: "fugue.publish_post" },
      { outcome: "ok", tool: "fugue.publish_post" },
    ]);
    for (const line of lines) {
      expect(line).not.toMatch(/turnip|first-post/);
      expect(line).not.toContain(INDEX_KEY.jwk.d ?? "unset");
    }
  });
});
