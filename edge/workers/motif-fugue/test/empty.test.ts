// FUG-0011 (drift 10): before the first publish there is no index and the
// floor is 0. A reader then sees an empty blog, never "unavailable": latest
// is an empty page with no cursor, search has no hits and read is the
// not-found answer. An index missing above floor 0 was lost, and stays
// unavailable (FUG-0004's rule).
import { beforeEach, describe, expect, it } from "vitest";
import { CONFIG } from "./fixtures/config.ts";
import { POSTS, body, call, callLogged, floor, fugueWith, motif, postText, publish, reset } from "./fixtures/world.ts";

beforeEach(reset);

const UNAVAILABLE = { kind: "err", code: "unavailable", message: "unavailable" };
const FRAME = { about: CONFIG.frame.about, source: CONFIG.frame.source };

describe("acceptance: given nothing published yet", () => {
  it("when fugue.latest is called, then it answers no items and no cursor, in the frame", async () => {
    expect(await floor()).toBe(0);
    const r = body<{ body: Record<string, unknown>; about: string; source: string; licence: unknown }>(await call(motif, "fugue.latest"));
    expect(r.body).toEqual({ items: [] });
    expect(r).toMatchObject(FRAME);
    expect(r.licence).toEqual(expect.any(Object));
  });

  it("when fugue.latest is called with a cursor, then the same empty page", async () => {
    const r = body<{ body: Record<string, unknown> }>(await call(motif, "fugue.latest", { cursor: "anything" }));
    expect(r.body).toEqual({ items: [] });
  });

  it("when fugue.search is called, then it answers no hits", async () => {
    const r = body<{ body: { items: unknown[] } }>(await call(motif, "fugue.search", { words: "anything" }));
    expect(r.body.items).toEqual([]);
  });

  it("when fugue.read is called, then it answers the not-found answer", async () => {
    const r = await call(motif, "fugue.read", { slug: "first-post" });
    expect(r.kind).toBe("ok");
    expect(body<{ body: { message: string } }>(r).body.message).toEqual(expect.any(String));
  });

  it("then the log line says ok for latest, with no reason", async () => {
    const { line } = await callLogged(motif, "fugue.latest");
    expect(line["outcome"]).toBe("ok");
    expect(line["reason"] ?? null).toBeNull();
  });
});

describe("security: given an index missing above floor 0 (lost, not never published)", () => {
  /** Publishes, has a fresh isolate accept it (raising the floor to 1), then loses the stored index. */
  async function lose(): Promise<void> {
    await publish(1, [{ text: postText("first-post", 1), slug: "first-post", revision: 1 }]);
    expect((await call(fugueWith(), "fugue.latest")).kind).toBe("ok");
    expect(await floor()).toBe(1);
    await POSTS.delete("index/current");
  }

  it("when fugue.latest is called, then unavailable, never an empty page", async () => {
    await lose();
    expect(await call(fugueWith(), "fugue.latest")).toEqual(UNAVAILABLE);
  });

  it("when fugue.read is called, then unavailable, never not-found", async () => {
    await lose();
    expect(await call(fugueWith(), "fugue.read", { slug: "first-post" })).toEqual(UNAVAILABLE);
  });

  it("when fugue.search is called, then unavailable, never no hits", async () => {
    await lose();
    expect(await call(fugueWith(), "fugue.search", { words: "first" })).toEqual(UNAVAILABLE);
  });

  it("then the log names index-missing", async () => {
    await lose();
    const { line } = await callLogged(fugueWith(), "fugue.latest");
    expect(line["reason"]).toBe("index-missing");
  });
});
