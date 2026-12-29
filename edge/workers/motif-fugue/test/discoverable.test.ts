// FUG-0017 PR 1, through a real FugueMotif over local D1 and R2: a Post
// turned off in the signed index stays readable and leaves fugue.latest and
// fugue.search. No Tool sets the mark yet, so the tests sign indexes that
// hold it. Security scenarios first (D-35), then acceptance (D-32).
import { beforeEach, describe, expect, it } from "vitest";
import { INDEX_KEY, OWNER_SUBJECT } from "./fixtures/config.ts";
import { DB, POSTS, body, call, confirmed, count, fugueClaims, fugueWith, motif, now, postText, publish, reset, sha256 } from "./fixtures/world.ts";

beforeEach(reset);

type Item = { kind: string; slug?: string; feed_at: string };
type Page = { body: { items: Item[]; cursor?: string | null } };

const at = (day: string) => ({ published: `${day}T00:00:00Z`, updated: `${day}T00:00:00Z` });
/** A Post published on `day`, ready for an index. */
const post = (slug: string, day: string, over: { off?: boolean } = {}) => ({ text: postText(slug, 1, `Words of ${slug}, quincunx.`, [], at(day)), slug, revision: 1, feedAt: `${day}T00:00:00Z`, ...over });
/** The same Post at revision 2, edited on `day` and pushed to the Feed. */
const pushed = (slug: string, from: string, day: string, over: { off?: boolean } = {}) => ({
  text: postText(slug, 2, `New words of ${slug}, quincunx.`, [], { published: `${from}T00:00:00Z`, updated: `${day}T00:00:00Z` }),
  slug,
  revision: 2,
  feedAt: `${day}T00:00:00Z`,
  ...over,
});
const OFF = { off: true };

async function latest(cursor?: string | null): Promise<Page["body"]> {
  return body<Page>(await call(motif, "fugue.latest", typeof cursor === "string" ? { cursor } : {})).body;
}
const slugs = (p: Page["body"]) => p.items.map((i) => i.slug);

/** Searches until the sync has caught up, and gives every answer on the way. */
async function searches(words: string, n = 4): Promise<string[][]> {
  const out: string[][] = [];
  for (let i = 0; i < n; i++) out.push(body<{ body: { items: { slug: string }[] } }>(await call(motif, "fugue.search", { words })).body.items.map((h) => h.slug).sort());
  return out;
}

describe("security: given a Post that is turned off", () => {
  it("then no answer of fugue.latest or fugue.search shows it, planted rows included, and fugue.read still gives it", async () => {
    const quiet = post("quiet-post", "2026-01-02", OFF);
    const loud = post("loud-post", "2026-01-01");
    await publish(1, [loud]);
    const before = await latest();
    await publish(2, [loud, quiet]);
    const version = await sha256(quiet.text);
    // The rows a listed Post would have, put there by hand.
    await DB.batch([
      DB.prepare("INSERT INTO feed_log (seq, feed_time, kind, slug, feed_revision, generation) VALUES (2, ?1, 'post', 'quiet-post', 1, 2)").bind(now() - 10),
      DB.prepare("INSERT INTO search (kind, key, version, text) VALUES ('post', 'quiet-post', ?1, 'quincunx')").bind(version),
      DB.prepare("INSERT INTO search_posts (slug, version) VALUES ('quiet-post', ?1)").bind(version),
      // This window starts after the row, so the sync doesn't reach it first.
      DB.prepare("UPDATE search_state SET post_after = 'zz-post'"),
    ]);
    const answers = [await call(motif, "fugue.latest"), await call(motif, "fugue.latest", { cursor: before.cursor }), await call(motif, "fugue.search", { words: "quincunx" })];
    // The row was still there when the search was answered.
    expect(await count("search", "key = 'quiet-post'")).toBe(1);
    for (let i = 0; i < 3; i++) answers.push(await call(motif, "fugue.search", { words: "quincunx" }));
    for (const a of answers) {
      expect(a.kind).toBe("ok");
      expect(JSON.stringify(a)).not.toContain("quiet-post");
    }
    expect(slugs(await latest())).toEqual(["loud-post"]);
    expect((await searches("quincunx", 1))[0]).toEqual(["loud-post"]);
    expect(await count("search", "key = 'quiet-post'")).toBe(0);
    expect(JSON.stringify(await call(motif, "fugue.read", { slug: "quiet-post" }))).toContain("Words of quiet-post");
  });
});

describe("acceptance: given a listed Post that the Feed holds", () => {
  it("when it is turned off and on again, then it is back at its old place and day, and a follower isn't told again", async () => {
    const [a, b, c] = [post("a-post", "2026-01-01"), post("b-post", "2026-01-02"), post("c-post", "2026-01-03")];
    await publish(1, [a, b, c]);
    const first = await latest();
    expect(slugs(first)).toEqual(["c-post", "b-post", "a-post"]);
    await publish(2, [a, { ...b, ...OFF }, c]);
    expect(slugs(await latest())).toEqual(["c-post", "a-post"]);
    await publish(3, [a, b, c]);
    expect((await latest()).items).toEqual(first.items);
    expect((await latest(first.cursor)).items).toEqual([]);
    expect(await count("feed_log")).toBe(3);
  });

  it("when it is edited with push while it is off, then it comes back on top, as any pushed edit does", async () => {
    const [a, b] = [post("a-post", "2026-01-01"), post("b-post", "2026-01-02")];
    await publish(1, [a, b]);
    const first = await latest();
    await publish(2, [{ ...a, ...OFF }, b]);
    await publish(3, [pushed("a-post", "2026-01-01", "2026-02-01", OFF), b]);
    expect(slugs(await latest())).toEqual(["b-post"]);
    await publish(4, [pushed("a-post", "2026-01-01", "2026-02-01"), b]);
    const back = await latest();
    expect(back.items.map((i) => [i.slug, i.feed_at])).toEqual([
      ["a-post", "2026-02-01T00:00:00Z"],
      ["b-post", "2026-01-02T00:00:00Z"],
    ]);
    expect(slugs(await latest(first.cursor))).toEqual(["a-post"]);
  });
});

describe("acceptance: given a Post the Feed never held", () => {
  it.each([
    ["off from the start", false],
    ["turned off before anyone read the Feed", true],
  ])("%s, when it is turned on, then it enters once, on top, with the day of the last entry if that is later", async (_, listedFirst) => {
    const [old, quiet] = [post("old-post", "2026-01-05"), post("quiet-post", "2026-01-01")];
    if (listedFirst) await publish(1, [old, quiet]);
    await publish(2, [old, { ...quiet, ...OFF }]);
    const before = await latest();
    expect(slugs(before)).toEqual(["old-post"]);
    expect(await count("feed_log", "slug = 'quiet-post'")).toBe(0);
    await publish(3, [old, quiet]);
    const after = await latest();
    expect(after.items.map((i) => [i.slug, i.feed_at])).toEqual([
      ["quiet-post", "2026-01-05T00:00:00Z"],
      ["old-post", "2026-01-05T00:00:00Z"],
    ]);
    const told = await latest(before.cursor);
    expect(slugs(told)).toEqual(["quiet-post"]);
    expect((await latest(told.cursor)).items).toEqual([]);
    expect(await count("feed_log", "slug = 'quiet-post'")).toBe(1);
  });

  it("and nothing later is listed, when it is turned on, then it shows its own publish day", async () => {
    await publish(1, [post("old-post", "2026-01-01"), post("quiet-post", "2026-01-05", OFF)]);
    await latest();
    await publish(2, [post("old-post", "2026-01-01"), post("quiet-post", "2026-01-05")]);
    expect((await latest()).items[0]).toMatchObject({ slug: "quiet-post", feed_at: "2026-01-05T00:00:00Z" });
  });
});

describe("acceptance: given only Posts that are off", () => {
  it("then fugue.latest has no items but a cursor, unlike a blog where nothing was ever published", async () => {
    await publish(1, [post("quiet-post", "2026-01-01", OFF)]);
    const p = await latest();
    expect(p.items).toEqual([]);
    expect(p.cursor).toEqual(expect.any(String));
    expect(await searches("quincunx")).toEqual([[], [], [], []]);
  });
});

describe("acceptance: given a feed log that holds a Post now turned off", () => {
  it("when another Post is published, then the new one still enters the Feed", async () => {
    const a = post("a-post", "2026-01-01");
    await publish(1, [a]);
    await latest();
    await publish(2, [{ ...a, ...OFF }, post("new-post", "2026-01-02")]);
    expect(slugs(await latest())).toEqual(["new-post"]);
    expect(await count("feed_log", "slug = 'new-post'")).toBe(1);
  });
});

describe("acceptance: given a Post found by its words", () => {
  it("when it is turned off, then it is found no more and its row goes; turned on, it is found again", async () => {
    const [a, b] = [post("a-post", "2026-01-01"), post("b-post", "2026-01-02")];
    await publish(1, [a, b]);
    expect((await searches("quincunx")).at(-1)).toEqual(["a-post", "b-post"]);
    await publish(2, [{ ...a, ...OFF }, b]);
    for (const found of await searches("quincunx")) expect(found).toEqual(["b-post"]);
    expect(await count("search", "key = 'a-post'")).toBe(0);
    await publish(3, [a, b]);
    expect((await searches("quincunx")).at(-1)).toEqual(["a-post", "b-post"]);
  });
});

describe("acceptance: given an index that holds a Post turned off, when the Owner publishes and unpublishes", () => {
  it("then every index Fugue signs keeps the mark", async () => {
    await publish(1, [post("quiet-post", "2026-01-01", OFF)]);
    const m = fugueWith({ FUGUE_INDEX_SIGNING_KEY: JSON.stringify({ ...INDEX_KEY.jwk, kid: INDEX_KEY.kid }) });
    const owner = (tool: string, args: unknown) => confirmed(m, fugueClaims({ subject: OWNER_SUBJECT, scopes: ["fugue:read", "fugue:read_private", "fugue:write"] }), tool, args);
    const release = async (slug: string, revision: number, replaces: number) => {
      const { version } = body<{ version: string }>(await owner("fugue.draft_post", { post: JSON.parse(postText(slug, revision, "New words.", [], at("2026-01-01"))) as unknown }));
      expect(await owner("fugue.publish_post", { slug, version, replaces })).toMatchObject({ kind: "ok" });
    };
    const stored = async () => {
      const payload = ((await (await POSTS.get("index/current"))?.text()) ?? "").split(".")[2] ?? "";
      const index = JSON.parse(atob(payload.replaceAll("-", "+").replaceAll("_", "/"))) as Record<"posts" | "unpublished", { slug: string; discoverable?: unknown }[]>;
      const marks = (list: "posts" | "unpublished") => index[list].map((e) => [e.slug, e.discoverable]);
      return { posts: marks("posts"), unpublished: marks("unpublished") };
    };
    await release("other-post", 1, 1);
    await release("quiet-post", 2, 2);
    expect(await stored()).toEqual({ posts: [["quiet-post", false], ["other-post", undefined]], unpublished: [] });
    expect(await owner("fugue.unpublish_post", { slug: "quiet-post", replaces: 3 })).toMatchObject({ kind: "ok" });
    expect(await stored()).toEqual({ posts: [["other-post", undefined]], unpublished: [["quiet-post", false]] });
    await release("quiet-post", 3, 4);
    expect(await stored()).toEqual({ posts: [["other-post", undefined], ["quiet-post", false]], unpublished: [] });
    expect(slugs(await latest())).toEqual(["other-post"]);
  });
});
