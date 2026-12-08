// FUG-0003 acceptance 8: every Tool answer, the not-found included, carries
// the Content licence and the Source line from required config.
import { beforeEach, describe, expect, it } from "vitest";
import { CONFIG } from "./fixtures/config.ts";
import { type ToolResult, body, call, motif, now, postText, publish, reset, seedNote } from "./fixtures/world.ts";

beforeEach(reset);

const FRAME = { licence: CONFIG.frame.licence, about: CONFIG.frame.about, source: CONFIG.frame.source };

function frameOf(r: ToolResult): Record<string, unknown> {
  expect(r.kind).toBe("ok");
  const b = body(r);
  return { licence: b["licence"], about: b["about"], source: b["source"] };
}

function itemsOf(r: ToolResult): unknown[] {
  return body<{ body: { items?: unknown[] } }>(r).body.items ?? [];
}

describe("acceptance 8: every Tool answer, the not-found included, carries the Content licence and the Source line from required config", () => {
  it("fugue.latest, on a page with items and on an empty page", async () => {
    await publish(1, []);
    const empty = await call(motif, "fugue.latest");
    expect(itemsOf(empty)).toEqual([]);
    expect(frameOf(empty)).toEqual(FRAME);

    await publish(2, [{ text: postText("alpha-post", 1, "Alpha words."), slug: "alpha-post", revision: 1 }]);
    await seedNote("n1", "A short Note.", now() - 10);
    const page = await call(motif, "fugue.latest");
    expect(itemsOf(page).length).toBeGreaterThan(0);
    expect(frameOf(page)).toEqual(FRAME);
  });

  it("fugue.search, with hits and with none", async () => {
    await publish(1, [{ text: postText("alpha-post", 1, "Gardening with tomatoes."), slug: "alpha-post", revision: 1 }]);
    await seedNote("n1", "Tomatoes again, briefly.", now() - 10);
    let hits: ToolResult = await call(motif, "fugue.search", { words: "tomatoes" });
    // Each call syncs one window; search until both have been indexed.
    for (let i = 0; i < 6 && itemsOf(hits).length < 2; i++) hits = await call(motif, "fugue.search", { words: "tomatoes" });
    expect(itemsOf(hits).length).toBe(2);
    expect(frameOf(hits)).toEqual(FRAME);

    const none = await call(motif, "fugue.search", { words: "bicycles" });
    expect(itemsOf(none)).toEqual([]);
    expect(frameOf(none)).toEqual(FRAME);
  });

  it("fugue.read, for a listed Post and for a slug not found", async () => {
    await publish(1, [{ text: postText("alpha-post", 1, "Alpha words."), slug: "alpha-post", revision: 1 }]);
    expect(frameOf(await call(motif, "fugue.read", { slug: "alpha-post" }))).toEqual(FRAME);
    expect(frameOf(await call(motif, "fugue.read", { slug: "never-post" }))).toEqual(FRAME);
  });
});
