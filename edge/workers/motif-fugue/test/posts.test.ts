// FUG-0017 PR 2, through a real FugueMotif over local D1 and R2: fugue.posts
// tells the Owner which Posts are published and which are off, and a Post
// draft's answers say whether it will be listed. No Tool sets the mark yet,
// so the tests sign indexes that hold it. Security scenarios first (D-35),
// then acceptance (D-32).
import { beforeEach, describe, expect, it } from "vitest";
import { INDEX_KEY, OWNER_SUBJECT } from "./fixtures/config.ts";
import { DB, POSTS, STRANGER, type ToolResult, body, confirmed, count, floor, fugueClaims, fugueWith, indexJson, listed, postText, publish, putIndex, reset, sha256, signIndex } from "./fixtures/world.ts";
import { REFUSED } from "./helpers.ts";

beforeEach(reset);

const SCOPES = ["fugue:read", "fugue:read_private", "fugue:write"];
const UNAVAILABLE = { kind: "err", code: "unavailable", message: "unavailable" };
const NOT_FOUND = { kind: "err", code: "not_found", message: "not found" };
const INVALID = { kind: "err", code: "invalid_arguments", message: "invalid arguments" };
const DAY = "2026-01-01T00:00:00Z";
const AT = { published: DAY, updated: DAY };

const fugue = () => fugueWith({ FUGUE_INDEX_SIGNING_KEY: JSON.stringify({ ...INDEX_KEY.jwk, kid: INDEX_KEY.kid }) });
/** Calls `tool` as the Owner, who says yes to every question. */
const owner = (tool: string, args: unknown = {}, over: Record<string, unknown> = {}): Promise<ToolResult> =>
  confirmed(fugue(), fugueClaims({ subject: OWNER_SUBJECT, scopes: SCOPES, ...over }), tool, args);

type Row = { slug: string; version: string; revision: number; discoverable: boolean };
type Posts = { generation: number; posts: Row[]; more?: true; unpublished_off: string[]; more_unpublished?: true };
const posts = async (): Promise<Posts> => body<Posts>(await owner("fugue.posts"));

/** A Post that entered the Feed on `day`, ready for an index. */
const post = (slug: string, day = "2026-01-01", over: { off?: boolean } = {}) => ({ text: postText(slug, 1, `Words of ${slug}.`, [], AT), slug, revision: 1, feedAt: `${day}T00:00:00Z`, ...over });
const OFF = { off: true };
/** What an index keeps of an unpublished Post. */
const gone = (slug: string, day = "2026-01-01", mark: { discoverable?: false } = {}) => ({ slug, revision: 1, feed_revision: 1, feed_at: `${day}T00:00:00Z`, ...mark });
const GONE_OFF = { discoverable: false } as const;
const number = (i: number) => String(i).padStart(3, "0");

/** Signs an index of made-up entries, whose texts nothing here reads. */
async function manyPosts(n: number, off: (i: number) => boolean, unpublished: unknown[] = []): Promise<void> {
  const entries = [];
  for (let i = 0; i < n; i++) {
    const at = new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString().replace(".000Z", "Z");
    const entry = await listed(`text ${i}`, `post-${number(i)}`, 1, 1, at);
    entries.push(off(i) ? { ...entry, discoverable: false as const } : entry);
  }
  await putIndex(await signIndex(indexJson(1, entries, unpublished)));
}

// ------------------------------------------------------------ security

describe("security: given an app without the Owner's fugue:read_private", () => {
  it("then fugue.posts isn't answered, also with fugue:write or for another Subject, and no quiet slug comes back", async () => {
    await publish(1, [post("quiet-post", "2026-01-01", OFF)]);
    const answers = [
      await owner("fugue.posts", {}, { scopes: ["fugue:read"] }),
      await owner("fugue.posts", {}, { scopes: ["fugue:read", "fugue:write"] }),
      await owner("fugue.posts", {}, { subject: `${"S".repeat(42)}A` }),
    ];
    expect(answers).toEqual([NOT_FOUND, NOT_FOUND, REFUSED]);
    expect(JSON.stringify(answers)).not.toContain("quiet-post");
  });
});

describe("security: given a Post index that can't be used", () => {
  it.each<[string, () => Promise<unknown>]>([
    ["signed by another key", async () => putIndex(await signIndex(indexJson(1, []), STRANGER))],
    ["signed for another environment", async () => putIndex(await signIndex(indexJson(1, [], [], "production")))],
    ["with a mark that isn't false", async () => putIndex(await signIndex(indexJson(1, [], [{ ...gone("a-post"), discoverable: true }])))],
    ["lost, once something was published", async () => (await DB.prepare("UPDATE index_state SET generation = 3").run(), POSTS.delete("index/current"))],
    ["older than the floor", async () => (await publish(2, [post("a-post")]), DB.prepare("UPDATE index_state SET generation = 3").run())],
    ["whose floor can't be read", async () => (await publish(1, [post("a-post")]), DB.prepare("DELETE FROM index_state").run())],
  ])("%s, then fugue.posts is unavailable, never an empty list, and a draft is stored with discoverable null", async (_, spoil) => {
    await spoil();
    expect(await owner("fugue.posts")).toEqual(UNAVAILABLE);
    const drafted = body(await owner("fugue.draft_post", { post: JSON.parse(postText("a-post", 1, "Words.", [], AT)) as unknown }));
    expect(drafted).toMatchObject({ stored: true, diff: null, discoverable: null });
    expect(await count("post_drafts", "slug = 'a-post'")).toBe(1);
    expect(body(await owner("fugue.show_draft", { slug: "a-post" }))).toMatchObject({ diff: null, discoverable: null });
  });
});

// ---------------------------------------------------------- acceptance

describe("acceptance: given the Owner asks fugue.posts", () => {
  it("when nothing was ever published, then generation 0 and empty lists; and it takes no arguments", async () => {
    expect(await posts()).toEqual({ generation: 0, posts: [], unpublished_off: [] });
    expect(await owner("fugue.posts", { all: true })).toEqual(INVALID);
  });

  it("when one Post is published, then its slug, version, revision and that it is listed; and nothing is written", async () => {
    const a = post("a-post");
    await publish(7, [a]);
    expect(await posts()).toEqual({ generation: 7, posts: [{ slug: "a-post", version: await sha256(a.text), revision: 1, discoverable: true }], unpublished_off: [] });
    expect(await floor()).toBe(0);
    expect(await count("feed_log")).toBe(0);
  });

  it("when some are off, then those come first, then the newest in the Feed, whatever the index's order", async () => {
    await publish(1, [post("old-post", "2026-01-01"), post("quiet-old", "2026-01-02", OFF), post("new-post", "2026-01-05"), post("quiet-new", "2026-01-03", OFF), post("mid-post", "2026-01-04")]);
    expect((await posts()).posts.map((p) => [p.slug, p.discoverable])).toEqual([
      ["quiet-new", false],
      ["quiet-old", false],
      ["new-post", true],
      ["mid-post", true],
      ["old-post", true],
    ]);
  });

  it("when Posts entered the Feed at one time, then they stand as fugue.latest shows them", async () => {
    await publish(1, [post("b-post"), post("c-post"), post("a-post")]);
    const feed = body<{ body: { items: { slug: string }[] } }>(await owner("fugue.latest")).body.items.map((i) => i.slug);
    expect((await posts()).posts.map((p) => p.slug)).toEqual(feed);
  });

  it("when an unpublished Post is off, then its slug is given, and one that isn't off is left out", async () => {
    await publish(3, [post("a-post")], [gone("gone-post"), gone("gone-quiet", "2026-01-02", GONE_OFF), gone("gone-later", "2026-01-03", GONE_OFF)]);
    const p = await posts();
    expect(p.posts.map((x) => x.slug)).toEqual(["a-post"]);
    expect(p.unpublished_off).toEqual(["gone-later", "gone-quiet"]);
  });

  it("when there are 100 of each, then all are given and nothing says there are more", async () => {
    await manyPosts(100, () => false, Array.from({ length: 100 }, (_, i) => gone(`gone-${number(i)}`, "2026-01-01", GONE_OFF)));
    const p = await posts();
    expect([p.posts.length, p.unpublished_off.length]).toEqual([100, 100]);
    expect(Object.keys(p)).toEqual(["generation", "posts", "unpublished_off"]);
  });

  it("when there are 101 Posts and the oldest is off, then it is first of 100, the oldest listed one is left out, and more says so", async () => {
    await manyPosts(101, (i) => i === 0);
    const p = await posts();
    expect(p.posts).toHaveLength(100);
    expect(p.posts.slice(0, 2).map((x) => x.slug)).toEqual(["post-000", "post-100"]);
    expect(p.posts.map((x) => x.slug)).not.toContain("post-001");
    expect([p.more, p.more_unpublished]).toEqual([true, undefined]);
  });

  it("when all of 101 are off, published and unpublished alike, then 100 of each and both say there are more", async () => {
    await manyPosts(101, () => true, Array.from({ length: 101 }, (_, i) => gone(`gone-${number(i)}`, "2026-01-01", GONE_OFF)));
    const p = await posts();
    expect(p.posts).toHaveLength(100);
    expect(p.posts.every((x) => !x.discoverable)).toBe(true);
    expect(p.unpublished_off).toHaveLength(100);
    expect([p.more, p.more_unpublished]).toEqual([true, true]);
  });

  it("then what it answers is all that publishing and unpublishing need", async () => {
    await publish(4, [post("a-post")]);
    const p = await posts();
    expect(body(await owner("fugue.unpublish_post", { slug: p.posts[0]?.slug, replaces: p.generation }))).toMatchObject({ done: true, generation: 5 });
    expect(await posts()).toEqual({ generation: 5, posts: [], unpublished_off: [] });
  });
});

describe("acceptance: given a Post draft, when it is stored, restored or shown", () => {
  const draft = async (slug: string, revision = 1) => body<{ version: string; discoverable: unknown }>(await owner("fugue.draft_post", { post: JSON.parse(postText(slug, revision, "New words.", [], AT)) as unknown }));
  const shown = async (slug: string) => body<{ discoverable: unknown }>(await owner("fugue.show_draft", { slug })).discoverable;

  it("then a first Post says that it will be listed, with no index yet and with one that doesn't know it", async () => {
    expect((await draft("a-post")).discoverable).toBe(true);
    expect(await shown("a-post")).toBe(true);
    await publish(1, [post("quiet-post", "2026-01-01", OFF)], [gone("gone-quiet", "2026-01-01", GONE_OFF)]);
    expect(await shown("a-post")).toBe(true);
  });

  it.each<[string, boolean, () => Promise<unknown>]>([
    ["published and listed", true, () => publish(1, [post("a-post")])],
    ["published and off", false, () => publish(1, [post("a-post", "2026-01-01", OFF)])],
    ["unpublished, and not off", true, () => publish(1, [], [gone("a-post")])],
    ["unpublished while off", false, () => publish(1, [], [gone("a-post", "2026-01-01", GONE_OFF)])],
  ])("then a Post that is %s keeps what it has: %s", async (_, discoverable, before) => {
    await before();
    expect((await draft("a-post", 2)).discoverable).toBe(discoverable);
    expect(await shown("a-post")).toBe(discoverable);
  });

  it("then what the draft's answer said is what publishing it gives", async () => {
    await publish(1, [], [gone("quiet-post", "2026-01-01", GONE_OFF)]);
    for (const [slug, replaces] of [["quiet-post", 1], ["new-post", 2]] as const) {
      const d = await draft(slug, 2);
      expect(body(await owner("fugue.publish_post", { slug, version: d.version, replaces }))).toMatchObject({ done: true });
      expect((await posts()).posts.find((p) => p.slug === slug)?.discoverable).toBe(d.discoverable);
    }
  });

  it("then a restored version says it too", async () => {
    for (const [generation, over, discoverable] of [[1, OFF, false], [2, {}, true]] as const) {
      const a = post("a-post", "2026-01-01", over);
      await publish(generation, [a]);
      expect(body(await owner("fugue.restore_version", { slug: "a-post", version: await sha256(a.text) }))).toMatchObject({ stored: true, discoverable });
    }
  });

  it("then if only the published text can't be read, there is no diff but the answer still says it", async () => {
    const a = post("a-post", "2026-01-01", OFF);
    await publish(1, [a]);
    await POSTS.delete(`posts/${await sha256(a.text)}`);
    expect(await draft("a-post", 2)).toMatchObject({ stored: true, diff: null, served_unavailable: true, discoverable: false });
    expect(body(await owner("fugue.show_draft", { slug: "a-post" }))).toMatchObject({ diff: null, discoverable: false });
  });

  it("then a Page draft's answers say nothing of it, also when a Post of the same slug is off", async () => {
    await publish(1, [post("a-post", "2026-01-01", OFF)]);
    const page = { slug: "a-post", title: "A Page", published: DAY, updated: DAY, revision: 1, blocks: [{ kind: "text", text: "Page words." }] };
    const stored = body(await owner("fugue.draft_page", { page }));
    expect(stored).toMatchObject({ stored: true });
    expect(stored).not.toHaveProperty("discoverable");
    expect(body(await owner("fugue.show_page_draft", { slug: "a-post" }))).not.toHaveProperty("discoverable");
  });
});
