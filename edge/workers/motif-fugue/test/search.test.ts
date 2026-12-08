// FUG-0003 acceptance and security: fugue.search, through the sync (A5a-c,
// 26b-d, S5, the stale FTS row, S6).
import { beforeEach, describe, expect, it } from "vitest";
import {
  DB,
  POSTS,
  body,
  call,
  callLogged,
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

type Hit = { kind: string; slug?: string; id?: string };
type Page = { body: { items: Hit[] }; licence: unknown };

async function search(words: string, m: { call(s: string, t: string, a: string): Promise<string> } = motif): Promise<string[]> {
  const p = body<Page>(await call(m, "fugue.search", { words }));
  return p.body.items.map((h) => (h.kind === "post" ? `post:${h.slug}` : `note:${h.id}`));
}

/** Searches until the sync has caught up (each call syncs one window), at most `n` calls; the last answer. */
async function settle(words: string, n = 6): Promise<string[]> {
  let last: string[] = [];
  for (let i = 0; i < n; i++) last = await search(words);
  return last;
}

describe("acceptance: given published Posts in storage and Notes only as notes rows, when searched", () => {
  it("then a Post's words and a Note's words each find it through the sync, best first, within a page", async () => {
    await publish(1, [
      { text: postText("alpha-post", 1, "Gardening with tomatoes."), slug: "alpha-post", revision: 1 },
      { text: postText("beta-post", 1, "Notes on bicycles."), slug: "beta-post", revision: 1 },
    ]);
    await seedNote("n1", "Tomatoes again, briefly.", now() - 10);
    expect(await count("search")).toBe(0);
    const hits = await settle("tomatoes");
    expect(hits.sort()).toEqual(["note:n1", "post:alpha-post"]);
    expect(await search("bicycles")).toEqual(["post:beta-post"]);
    // A page holds at most the page size (3 in the test config).
    for (let i = 2; i <= 6; i++) await seedNote(`n${i}`, `Tomatoes number ${i}.`, now() - 10 + i);
    expect((await settle("tomatoes", 10)).length).toBe(3);
  });

  it("given two concurrent first searches, then each Post and Note has exactly one row in each table", async () => {
    await publish(1, [{ text: postText("alpha-post", 1, "Gardening with tomatoes."), slug: "alpha-post", revision: 1 }]);
    await seedNote("n1", "Tomatoes again.", now() - 10);
    const results = await Promise.all([call(fugueWith(), "fugue.search", { words: "tomatoes" }), call(fugueWith(), "fugue.search", { words: "tomatoes" })]);
    for (const r of results) expect(r.kind).toBe("ok");
    await settle("tomatoes");
    expect(await count("search", "kind = 'post' AND key = 'alpha-post'")).toBe(1);
    expect(await count("search", "kind = 'note' AND key = 'n1'")).toBe(1);
    expect(await count("search_posts")).toBe(1);
    expect(await count("search_notes")).toBe(1);
  });
});

describe("acceptance: a Note found by its words, then unpublished", () => {
  it("is not returned by the next search (the Rust filter), and that call's sync removes its rows", async () => {
    await seedNote("n1", "Unusual marmalade recipe.", now() - 10);
    expect(await settle("marmalade")).toEqual(["note:n1"]);
    await DB.prepare("UPDATE notes SET unpublished_at = ?1 WHERE id = 'n1'").bind(now()).run();
    expect(await search("marmalade")).toEqual([]);
    expect(await count("search", "kind = 'note'")).toBe(0);
    expect(await count("search_notes")).toBe(0);
  });
});

describe("security: a Note row that doesn't hash to its stored body_sha256", () => {
  it("is never indexed and never returned, and the rest is", async () => {
    await seedNote("n1", "Quince jelly, good.", now() - 10);
    await seedNote("n2", "Quince jelly, damaged.", now() - 9, { sha: await sha256("something else") });
    expect(await settle("quince")).toEqual(["note:n1"]);
    expect(await count("search_notes", "id = 'n2'")).toBe(0);
  });
});

describe("acceptance: a newly signed index with a changed Post version", () => {
  it("stops matching the old words and matches the new ones after the sync", async () => {
    await publish(1, [{ text: postText("alpha-post", 1, "Old apricot words."), slug: "alpha-post", revision: 1 }]);
    expect(await settle("apricot")).toEqual(["post:alpha-post"]);
    await publish(2, [{ text: postText("alpha-post", 2, "New damson words."), slug: "alpha-post", revision: 2 }]);
    expect(await search("apricot")).toEqual([]);
    expect(await settle("damson")).toEqual(["post:alpha-post"]);
    expect(await search("apricot")).toEqual([]);
  });
});

describe("security: a found Post whose stored text no longer hashes to the served index (change 13)", () => {
  it("answers unavailable, never the hit or a partial page, the log naming hash_mismatch; restored, it is found again", async () => {
    const text = postText("alpha-post", 1, "Medlar words.");
    await publish(1, [{ text, slug: "alpha-post", revision: 1 }]);
    expect(await settle("medlar")).toEqual(["post:alpha-post"]);
    await POSTS.put(`posts/${await sha256(text)}`, postText("alpha-post", 1, "Medlar words, changed in storage."));
    const { result, line } = await callLogged(motif, "fugue.search", { words: "medlar" });
    expect(result).toEqual({ kind: "err", code: "unavailable", message: "unavailable" });
    expect(line["reason"]).toBe("refused:hash_mismatch");
    await putPost(text);
    expect(await search("medlar")).toEqual(["post:alpha-post"]);
  });
});

describe("acceptance: more pending Posts than one sync batch", () => {
  it("converge over successive calls, and never return a Post the served index doesn't list at that version", async () => {
    const posts = Array.from({ length: 8 }, (_, i) => ({ text: postText(`post-${i}`, 1, `Shared walnut words ${i}.`), slug: `post-${i}`, revision: 1 }));
    await publish(1, posts);
    const seen = new Set<string>();
    for (let i = 0; i < 6; i++) {
      for (const h of await search("walnut")) {
        expect(posts.map((p) => `post:${p.slug}`)).toContain(h);
        seen.add(h);
      }
    }
    expect(await count("search_posts")).toBe(8);
    await publish(2, posts.slice(0, 2));
    for (let i = 0; i < 6; i++) {
      for (const h of await search("walnut")) expect(["post:post-0", "post:post-1"]).toContain(h);
    }
    expect(await count("search_posts")).toBe(2);
    expect(seen.size).toBeGreaterThan(0);
  });
});

describe("security: drafts, unpublished and withdrawn Posts are never found", () => {
  it("given each one's exact words, then none is returned", async () => {
    // A draft is never in storage. An unpublished Post is in the index's
    // unpublished list. A withdrawn Post's version is deleted from R2.
    const gone = postText("gone-post", 1, "Cardamom unpublished.");
    const withdrawn = postText("withdrawn-post", 1, "Saffron withdrawn.");
    await publish(1, [
      { text: gone, slug: "gone-post", revision: 1 },
      { text: withdrawn, slug: "withdrawn-post", revision: 1 },
    ]);
    await settle("cardamom");
    await publish(2, [{ text: withdrawn, slug: "withdrawn-post", revision: 1 }], [{ slug: "gone-post", revision: 1, feed_revision: 1, feed_at: "2027-01-02T09:30:00Z" }]);
    await POSTS.delete(`posts/${await sha256(withdrawn)}`);
    for (const words of ["cardamom", "saffron", "draft nutmeg"]) expect(await settle(words, 3)).toEqual([]);
  });

  it("given an FTS row for a slug at an old version, then it is not returned", async () => {
    const current = postText("alpha-post", 2, "Current words.");
    await publish(2, [{ text: current, slug: "alpha-post", revision: 2 }]);
    await DB.batch([
      DB.prepare("INSERT INTO search (kind, key, version, text) VALUES ('post', 'alpha-post', ?1, 'Stale fennel words.')").bind(await sha256("old version")),
      DB.prepare("INSERT INTO search_posts (slug, version) VALUES ('alpha-post', ?1)").bind(await sha256(current)),
    ]);
    expect(await search("fennel")).toEqual([]);
  });
});

describe("security: the reader's words are only ever words", () => {
  const LITERALS = ['"quoted"', "star*", "caret^", "NEAR(", "col:umn", "OR", "'; DROP TABLE notes; --", ")", "AND NOT"];

  it.each(LITERALS)("given %j, then it is a plain word: no SQL or FTS error, and a Post with that text is found", async (literal) => {
    await publish(1, [{ text: postText("alpha-post", 1, `Find ${literal.replaceAll("*", "\\*")} here.`), slug: "alpha-post", revision: 1 }]);
    const r = await call(motif, "fugue.search", { words: literal });
    expect(r.kind).toBe("ok");
    const hits = await settle(literal);
    // Punctuation-only words match nothing; every word with letters finds the Post.
    if (/[a-z]/i.test(literal)) expect(hits).toEqual(["post:alpha-post"]);
    expect(await count("notes")).toBe(0);
  });

  it("given random strings, then every call answers, never an error from SQL or FTS", async () => {
    await publish(1, [{ text: postText("alpha-post", 1, "Some words."), slug: "alpha-post", revision: 1 }]);
    let s = 7;
    const rand = () => {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      return s;
    };
    const alphabet = ` "'*^():-+.,;NEARORANDNOTab\\{}[]éİ`;
    for (let i = 0; i < 40; i++) {
      const len = 1 + (rand() % 20);
      let w = "";
      for (let k = 0; k < len; k++) w += alphabet[rand() % alphabet.length];
      const r = await call(motif, "fugue.search", { words: w });
      if (r.kind === "err") expect(r.code).toBe("invalid_arguments");
    }
  });
});

describe("acceptance: search with no index in storage", () => {
  it("returns Note hits only", async () => {
    await seedNote("n1", "Lonely persimmon.", now() - 10);
    expect(await settle("persimmon")).toEqual(["note:n1"]);
    const entry = await listed(postText("alpha-post", 1, "Persimmon post."), "alpha-post", 1);
    await putPost(postText("alpha-post", 1, "Persimmon post."));
    await putIndex(await signIndex(indexJson(1, [entry], [], "production")));
    expect(await settle("persimmon")).toEqual(["note:n1"]);
  });
});
