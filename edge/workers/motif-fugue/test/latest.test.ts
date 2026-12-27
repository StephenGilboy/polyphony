// FUG-0003 acceptance: fugue.latest (A4a-e, the append, the Note hash and
// a Post's missing or changed text).
import { beforeEach, describe, expect, it } from "vitest";
import { REPLACED_CURSOR_KEYS } from "./fixtures/config.ts";
import {
  DB,
  POSTS,
  type ToolResult,
  body,
  call,
  count,
  fugueWith,
  indexJson,
  listed,
  motif,
  now,
  postText,
  publish,
  putIndex,
  putPost,
  reset,
  seedNote,
  sha256,
  signIndex,
} from "./fixtures/world.ts";

beforeEach(reset);

type Item = { kind: string; id?: string; slug?: string; feed_at: string; [k: string]: unknown };
type Page = { body: { items: Item[]; cursor?: string | null } };

async function latest(cursor?: string, m: { call(s: string, t: string, a: string): Promise<string> } = motif): Promise<Page> {
  return body<Page>(await call(m, "fugue.latest", cursor === undefined ? {} : { cursor }));
}

function keyOf(i: Item): string {
  return i.kind === "post" ? `post:${i.slug}:${String(i["feed_at"])}` : `${i.kind}:${i.id}`;
}

/** Follows the cursor until a page comes back empty; every item seen, in order. */
async function drain(cursor: string | undefined, max = 20): Promise<{ items: Item[]; cursor: string | undefined }> {
  const items: Item[] = [];
  let c = cursor;
  for (let i = 0; i < max; i++) {
    const p = await latest(c);
    c = p.body.cursor ?? undefined;
    if (p.body.items.length === 0) break;
    items.push(...p.body.items);
  }
  return { items, cursor: c };
}

const A = postText("alpha-post", 1, "Alpha words.");
const B = postText("beta-post", 1, "Beta words.");
/** Posts published in the past, at two different times. */
const OLD_A = postText("alpha-post", 1, "Alpha words.", [], { published: "2026-01-01T00:00:00Z", updated: "2026-01-01T00:00:00Z" });
const OLD_B = postText("beta-post", 1, "Beta words.", [], { published: "2026-01-02T00:00:00Z", updated: "2026-01-02T00:00:00Z" });

describe("acceptance: given Posts and Notes at different feed times, when fugue.latest is called", () => {
  it("then the newest page comes newest first with a cursor, and following it gives only newer items, each once", async () => {
    const t = now();
    await seedNote("n1", "First note.", t - 500);
    await seedNote("n2", "Second note.", t - 400);
    await seedNote("n3", "Third note.", t - 300);
    await publish(1, [
      { text: OLD_A, slug: "alpha-post", revision: 1, feedAt: "2026-01-01T00:00:00Z" },
      { text: OLD_B, slug: "beta-post", revision: 1, feedAt: "2026-01-02T00:00:00Z" },
    ]);
    const first = await latest();
    expect(first.body.items.map(keyOf)).toEqual(["note:n3", "note:n2", "note:n1"]);
    const times = first.body.items.map((i) => Date.parse(String(i.feed_at)));
    expect([...times].sort((a, b) => b - a)).toEqual(times);
    expect(first.body.cursor).toEqual(expect.any(String));
    const none = await drain(first.body.cursor ?? undefined);
    expect(none.items).toEqual([]);
    await seedNote("n4", "Fourth note.", t - 100);
    await seedNote("n5", "Fifth note.", t - 50);
    const newer = await drain(none.cursor);
    expect(newer.items.map(keyOf)).toEqual(["note:n5", "note:n4"]);
    expect((await drain(newer.cursor)).items).toEqual([]);
  });

  it("then a Post item carries its slug, title and summary, a Note item its Note, and no item a generation or feed revision", async () => {
    await seedNote("n1", "A note.", now() - 100);
    await publish(1, [{ text: A, slug: "alpha-post", revision: 1 }]);
    const items = (await latest()).body.items;
    const post = items.find((i) => i.kind === "post");
    const note = items.find((i) => i.kind === "note");
    expect(Object.keys(post ?? {}).sort()).toEqual(["feed_at", "kind", "slug", "summary", "title"]);
    expect(post).toMatchObject({ slug: "alpha-post", title: "About alpha-post", summary: "A summary of alpha-post." });
    expect(Object.keys(note ?? {}).sort()).toEqual(["feed_at", "id", "kind", "published", "text"]);
    for (const i of items) {
      expect(i).not.toHaveProperty("generation");
      expect(i).not.toHaveProperty("feed_revision");
    }
  });
});

describe("acceptance: a Post revised without push and then with push", () => {
  it("enters the feed once for its first publish and once more for the pushed revision only", async () => {
    await publish(1, [{ text: postText("alpha-post", 1), slug: "alpha-post", revision: 1 }]);
    const first = await latest();
    expect(first.body.items.map((i) => i.kind)).toEqual(["post"]);
    await publish(2, [{ text: postText("alpha-post", 2, "Edited quietly."), slug: "alpha-post", revision: 2, feedRevision: 1 }]);
    const quiet = await drain(first.body.cursor ?? undefined);
    expect(quiet.items).toEqual([]);
    await publish(3, [{ text: postText("alpha-post", 3, "Edited and pushed."), slug: "alpha-post", revision: 3, feedRevision: 3 }]);
    const pushed = await drain(quiet.cursor);
    expect(pushed.items.map((i) => [i.kind, i.slug])).toEqual([["post", "alpha-post"]]);
    expect(await count("feed_log", "kind = 'post'")).toBe(2);
  });
});

/** A small deterministic generator, so a failing order can be replayed. */
function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

describe("acceptance: paging across more items than a page", () => {
  it.each([1, 2, 3, 4, 5])("delivers each entry appended after the first page exactly once, over random arrival orders (seed %i)", async (seed) => {
    await reset();
    const rand = lcg(seed);
    const t = now();
    await publish(1, [{ text: OLD_A, slug: "alpha-post", revision: 1, feedAt: "2026-01-01T00:00:00Z" }]);
    const start = await latest();
    const seen: string[] = start.body.items.map(keyOf);
    let cursor: string | undefined = start.body.cursor ?? undefined;
    let made = 0;
    for (let round = 0; round < 4; round++) {
      const arrivals = Math.floor(rand() * 4);
      for (let k = 0; k < arrivals; k++) {
        made++;
        await seedNote(`n${made}`, `Note ${made}.`, t - 1000 + made);
      }
      const steps = 1 + Math.floor(rand() * 3);
      for (let s = 0; s < steps; s++) {
        const p = await latest(cursor);
        cursor = p.body.cursor ?? undefined;
        seen.push(...p.body.items.map(keyOf));
      }
    }
    const rest = await drain(cursor);
    seen.push(...rest.items.map(keyOf));
    expect(new Set(seen).size).toBe(seen.length);
    expect(seen.length).toBe(made + 1);
  });
});

describe("acceptance: appending to the feed log", () => {
  it("given two concurrent first calls on a new index, then each Post entry is appended once", async () => {
    await publish(1, [
      { text: A, slug: "alpha-post", revision: 1 },
      { text: B, slug: "beta-post", revision: 1 },
    ]);
    const results = await Promise.all([call(fugueWith(), "fugue.latest"), call(fugueWith(), "fugue.latest")]);
    for (const r of results) expect(r.kind).toBe("ok");
    expect(await count("feed_log", "kind = 'post'")).toBe(2);
  });

  it("given a stale index and a newer one in storage, then phase two is retried once and answered", async () => {
    const old = await publish(1, [{ text: A, slug: "alpha-post", revision: 1 }]);
    await call(motif, "fugue.latest");
    const newer = await publish(2, [
      { text: A, slug: "alpha-post", revision: 1 },
      { text: B, slug: "beta-post", revision: 1 },
    ]);
    // Another isolate appended from the newer index...
    await call(fugueWith(), "fugue.latest");
    // ...while this one read the older index first: its first read of
    // index/current gives the old text, later reads the stored one.
    await DB.prepare("UPDATE index_state SET generation = 1").run();
    let reads = 0;
    const posts = {
      async get(key: string) {
        if (key === "index/current" && reads++ === 0) return { text: async () => old };
        return POSTS.get(key);
      },
    };
    const r = await call(fugueWith({ POSTS: posts }), "fugue.latest");
    expect(r.kind).toBe("ok");
    expect(newer).not.toBe(old);
  });

  it("given the cursor key replaced, then a cursor sealed with the old key goes on where it was while that key is accepted, and starts again after", async () => {
    await publish(1, [{ text: postText("first-post", 1), slug: "first-post", revision: 1 }]);
    const start = await latest();
    expect(start.body.items).toHaveLength(1);
    const using = (keys: object) => latest(start.body.cursor ?? undefined, fugueWith({ FUGUE_CURSOR_KEYS: JSON.stringify(keys) }));
    expect((await using(REPLACED_CURSOR_KEYS)).body.items).toEqual([]);
    expect((await using({ ...REPLACED_CURSOR_KEYS, accepted: [] })).body.items).toHaveLength(1);
  });

  it("given an index older than the feed log's entries and no newer one, then unavailable and no cursor", async () => {
    await publish(1, [{ text: A, slug: "alpha-post", revision: 1 }]);
    await DB.prepare("INSERT INTO feed_log (seq, feed_time, kind, slug, feed_revision, generation) VALUES (1, ?1, 'post', 'beta-post', 1, 2)").bind(now() - 10).run();
    const r = await call(motif, "fugue.latest");
    expect(r).toEqual({ kind: "err", code: "unavailable", message: "unavailable" });
  });

  it("given a feed tail after now, then nothing is appended", async () => {
    await publish(1, [{ text: A, slug: "alpha-post", revision: 1 }]);
    await seedNote("n1", "A note.", now() - 10);
    await DB.prepare("INSERT INTO feed_log (seq, feed_time, kind, item_id) VALUES (1, ?1, 'note', 'n0')").bind(now() + 100_000).run();
    await call(motif, "fugue.latest");
    expect(await count("feed_log")).toBe(1);
  });
});

describe("acceptance: unpublished items are passed over", () => {
  it("given an appended Note later unpublished, or an appended Post later unpublished, then neither is shown", async () => {
    await seedNote("n1", "Soon gone.", now() - 100);
    await seedNote("n2", "Stays.", now() - 90);
    await publish(1, [
      { text: A, slug: "alpha-post", revision: 1 },
      { text: B, slug: "beta-post", revision: 1 },
    ]);
    expect((await latest()).body.items).toHaveLength(3);
    await DB.prepare("UPDATE notes SET unpublished_at = ?1 WHERE id = 'n1'").bind(now()).run();
    await publish(2, [{ text: B, slug: "beta-post", revision: 1 }], [{ slug: "alpha-post", revision: 1, feed_revision: 1, feed_at: "2027-01-02T09:30:00Z" }]);
    const keys = (await drain(undefined)).items.map(keyOf);
    expect(keys.some((k) => k === "note:n1" || k.startsWith("post:alpha-post"))).toBe(false);
    expect(keys).toContain("note:n2");
  });
});

describe("security: a Note row that doesn't hash to its stored body_sha256", () => {
  it("is passed over by fugue.latest, and the rest of the page is served", async () => {
    await seedNote("n1", "Good.", now() - 100);
    await seedNote("n2", "Damaged.", now() - 90, { sha: await sha256("something else") });
    await publish(1, [{ text: A, slug: "alpha-post", revision: 1 }]);
    const keys = (await latest()).body.items.map(keyOf);
    expect(keys).toContain("note:n1");
    expect(keys).not.toContain("note:n2");
    expect(keys.some((k) => k.startsWith("post:alpha-post"))).toBe(true);
  });
});

describe("security: a listed Post whose stored text is missing or changed", () => {
  it("fails the page closed (unavailable), never a partial page", async () => {
    await seedNote("n1", "A note.", now() - 100);
    const entry = await listed(A, "alpha-post", 1);
    await putIndex(await signIndex(indexJson(1, [entry])));
    const missing: ToolResult = await call(motif, "fugue.latest");
    expect(missing).toEqual({ kind: "err", code: "unavailable", message: "unavailable" });
    await POSTS.put(`posts/${entry.version}`, postText("alpha-post", 1, "Changed in storage."));
    expect(await call(motif, "fugue.latest")).toEqual({ kind: "err", code: "unavailable", message: "unavailable" });
    await putPost(A);
    expect((await call(motif, "fugue.latest")).kind).toBe("ok");
  });
});
