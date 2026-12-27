// OPS-0005 PR 6c: what a restore of Fugue's stores counts on. Its bucket is
// loaded through an API that takes an object's bytes and type alone, and its
// database can come back older than the index beside it.
import { beforeEach, describe, expect, it } from "vitest";
import { backup } from "../src/shell/backup.ts";
import { INDEX_KEY, OWNER_SUBJECT } from "./fixtures/config.ts";
import { DB, body, call, confirmed, count, fugueClaims, fugueWith, postText, reset } from "./fixtures/world.ts";
import { env } from "cloudflare:workers";

beforeEach(reset);

type Listed = { key: string; httpMetadata?: Record<string, unknown>; customMetadata?: Record<string, string> };
const BUCKET = (env as unknown as { POSTS: { list(o: object): Promise<{ objects: Listed[] }>; get(key: string): Promise<{ text(): Promise<string> } | null> } }).POSTS;
const owner = fugueWith({ FUGUE_INDEX_SIGNING_KEY: JSON.stringify({ ...INDEX_KEY.jwk, kid: INDEX_KEY.kid }) });
const claims = fugueClaims({ subject: OWNER_SUBJECT, scopes: ["fugue:read", "fugue:read_private", "fugue:write"] });
const asOwner = (tool: string, args: unknown) => confirmed(owner, claims, tool, args);

async function publishPost(slug: string, words: string, replaces = 0): Promise<string> {
  const before = await (await BUCKET.get("index/current"))?.text();
  const post = JSON.parse(postText(slug, 1, words, [], { published: "2026-01-01T10:00:00Z", updated: "2026-01-02T09:30:00Z" })) as unknown;
  const { version } = body<{ version: string }>(await asOwner("fugue.draft_post", { post }));
  await asOwner("fugue.publish_post", { slug, version, replaces });
  expect(await (await BUCKET.get("index/current"))?.text()).not.toBe(before);
  return version;
}
const pointer = (key: string) => {
  const found = backup.stores.flatMap((s) => (s.kind === "d1" ? [] : (s.pointers ?? []))).find((p) => p.key === key);
  if (found?.floor === undefined) throw new Error(`${key} has no floor`);
  return { ...found, floor: found.floor };
};

describe("Given what Fugue publishes", () => {
  it("then no object has metadata that a restore couldn't put back", async () => {
    await publishPost("alpha", "Kohlrabi words.");
    const { objects } = await BUCKET.list({ include: ["httpMetadata", "customMetadata"] });
    expect(objects.map((o) => o.key.split("/")[0]).toSorted()).toEqual(["index", "posts"]);
    for (const o of objects) expect([Object.entries(o.httpMetadata ?? {}).filter(([k, v]) => k !== "contentType" && v !== undefined), o.customMetadata ?? {}]).toEqual([[], {}]);
  });

  it("then its index says its generation and what it serves, each with a row in the history its declaration names", async () => {
    const version = await publishPost("alpha", "Kohlrabi words.");
    const { floor } = pointer("index/current");
    expect(floor.read((await (await BUCKET.get("index/current"))?.text()) ?? "")).toEqual({ generation: 1, items: [{ slug: "alpha", version }] });
    expect((await DB.prepare(`SELECT slug, version FROM ${floor.history}`).all()).results).toEqual([{ slug: "alpha", version }]);
    for (const text of ["", "a.b.PRIVATE.c", `a.b.${btoa('{"posts":[]}')}.c`]) expect(() => floor.read(text)).toThrow(/^a signed index can't be read$/);
  });
});

describe("Given a database that came back older than the index in the bucket", () => {
  it("when a reader asks, then the Feed, search and the Post itself still have what was published since", async () => {
    await publishPost("alpha", "Kohlrabi words.");
    const TABLES = ["index_state", "post_history", "post_drafts", "feed_log", "search", "search_posts"];
    const older = await Promise.all(TABLES.map(async (t) => [t, (await DB.prepare(`SELECT * FROM ${t}`).all<Record<string, unknown>>()).results] as const));
    await publishPost("beta", "Bicycles words.", 1);
    expect(await call(fugueWith(), "fugue.search", { words: "bicycles" })).toMatchObject({ kind: "ok" });
    for (const [t, rows] of older) {
      await DB.prepare(`DELETE FROM ${t}`).run();
      for (const r of rows) await DB.prepare(`INSERT INTO ${t} (${Object.keys(r).join(", ")}) VALUES (${Object.keys(r).map(() => "?").join(", ")})`).bind(...Object.values(r)).run();
    }
    expect(await count("post_history", "slug = 'beta'")).toBe(0);
    const slugs = (r: Awaited<ReturnType<typeof call>>) => body<{ body: { items: { slug?: string }[] } }>(r).body.items.map((i) => i.slug);
    expect(slugs(await call(fugueWith(), "fugue.latest"))).toEqual(expect.arrayContaining(["alpha", "beta"]));
    await call(fugueWith(), "fugue.search", { words: "bicycles" });
    expect(JSON.stringify(await call(fugueWith(), "fugue.search", { words: "bicycles" }))).toContain("beta");
    expect(await call(fugueWith(), "fugue.read", { slug: "beta" })).toMatchObject({ kind: "ok" });
  });
});
