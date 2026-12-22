// CAD-0011 PR 2: the Copies Overture holds fresh, and the page's size. A
// fresh Copy's key saves its read and nothing else; a key for a Panel the
// Viewer can't see changes nothing. All values together stay under the RPC
// limit, so one big page fails by parts instead of as a whole.
import { MAX_PANEL_ANSWER_BYTES, copyKey } from "@polyphony/counterpoint";
import { createExecutionContext } from "cloudflare:test";
import { env as workerEnv } from "cloudflare:workers";
import { afterEach, describe, expect, it } from "vitest";
import { MAX_PAGE_ANSWER_BYTES } from "../src/domain/limits.ts";
import { type ReadOutcome, capValues } from "../src/domain/page_read.ts";
import { PublicChat } from "../src/index.ts";
import { logsOf } from "./helpers.ts";
import { disable, probe, resetClock } from "./registry/states.ts";
import { GOOD, LATEST, MANIFESTS, ONLINE, PROFILE, RID, ends, ok, own, page, panel, post, read, readText, world } from "./page_read_world.ts";

afterEach(resetClock);

const keyOf = (kind: string, args = {}): string => {
  const k = copyKey(kind, args, "public");
  if (!k.ok || k.value === null) throw new Error("copyKey");
  return k.value;
};
const LATEST_KEY = keyOf("fugue.latest");
const PROFILE_KEY = keyOf("tonic.profile");
const RPC_LIMIT = 32 * 1024 * 1024;

describe("given Copy keys Overture holds fresh", () => {
  it("when their Panel is kept, then it is not read and not contacted, and its Motif's state still comes back", async () => {
    const w = await world({}, ...ONLINE, disable("fugue"));
    const a = await read(w, page(LATEST, PROFILE), 1_000, [LATEST_KEY]);
    expect(ends(a)).toEqual(["not_read:fresh_copy", "answered:ok"]);
    expect(a.panels?.[0]).toEqual({ section: 1, key: LATEST_KEY, read: { type: "not_read" }, code: "fresh_copy" });
    expect(a.motifs).toEqual({ fugue: "Disabled", tonic: "Online" });
    expect(w.fugue.calls).toEqual([]);
  });

  it("when every Panel is fresh, then no Motif is contacted and nothing is counted, and Lockdown and the states are this request's", async () => {
    const counted: string[] = [];
    const w = await world({ GRANT_LIMIT: { limit: async (o: { key: string }) => (counted.push(o.key), { success: false }) } });
    const a = await read(w, page(LATEST, PROFILE), 1_000, [PROFILE_KEY, LATEST_KEY, LATEST_KEY]);
    expect(ends(a)).toEqual(["not_read:fresh_copy", "not_read:fresh_copy"]);
    expect([a.lockdown, a.motifs, w.calls(), counted]).toEqual(["off", { fugue: "Online", tonic: "Online" }, 0, []]);
    w.env.FERMATA = { lockdownState: async () => "on" };
    expect(await read(w, page(LATEST), 1_000, [LATEST_KEY])).toEqual({ lockdown: "on" });
  });

  it("when a fresh Panel is written many times or comes before others, then it takes none of the page's reads", async () => {
    const w = await world();
    const slugs = Array.from({ length: 9 }, (_, i) => `s${i}`);
    const a = await read(w, page(LATEST, ...slugs.map(post), LATEST), 1_000, [LATEST_KEY, keyOf("fugue.read", { slug: "s0" })]);
    expect(ends(a)).toEqual(["not_read:fresh_copy", "not_read:fresh_copy", ...Array<string>(8).fill("answered:ok"), "not_read:fresh_copy"]);
    expect(w.fugue.calls).toHaveLength(8);
  });

  it("as many as a Page can have Blocks are taken; one more is a bad request", async () => {
    const w = await world();
    const slugs = Array.from({ length: 200 }, (_, i) => `s${i}`);
    const keys = slugs.map((slug) => keyOf("fugue.read", { slug }));
    expect(new Set(ends(await read(w, page(...slugs.map(post)), 5_000, keys)))).toEqual(new Set(["not_read:fresh_copy"]));
    expect(await read(w, page(LATEST), 1_000, [...keys, LATEST_KEY])).toEqual({ problem: "bad_request" });
    // Counterpoint takes no more Panels than that either: were its MAX_PAGE_BLOCKS raised alone, a Page could have more fresh Copies than Overture may name.
    expect(await read(w, page(...slugs.map(post), post("one-more")), 5_000)).toEqual({ lockdown: "off", problem: "bad_request" });
    expect(w.calls()).toBe(0);
  });
});

describe("security: Copy keys are data (Composed page leaks)", () => {
  it.each<[string, unknown]>([
    ["not a list", LATEST_KEY],
    ["false", false],
    ["null", null],
    ["an object", { 0: LATEST_KEY, length: 1 }],
    ["a list with a number", [LATEST_KEY, 7]],
    ["a list with null", [null]],
    ["a list with a very long string", ["k".repeat(1_000)]],
  ])("given keys that are %s, then it is a bad request and nothing is contacted", async (_, keys) => {
    const w = await world();
    expect(await read(w, page(LATEST), 1_000, keys)).toEqual({ problem: "bad_request" });
    expect([w.calls(), w.reg.reads.count]).toEqual([0, 0]);
  });

  it("given a key in another case or with a space, then it is no key: the Panel is read", async () => {
    const w = await world();
    expect(ends(await read(w, page(LATEST), 1_000, [LATEST_KEY.toUpperCase(), ` ${LATEST_KEY}`, ""]))).toEqual(["answered:ok"]);
  });

  it("given a hidden Panel and a Copy key for it, then the answer is byte-identical to the page without either", async () => {
    // Fugue isn't in the registry, so its Panels are hidden.
    const w = await world({}, probe({ MOTIF_ECHO: MANIFESTS.MOTIF_ECHO, MOTIF_TONIC: MANIFESTS.MOTIF_TONIC }));
    const without = await readText(w, page(own, PROFILE));
    expect(await readText(w, page(LATEST, own, PROFILE, post("a")), 1_000, [LATEST_KEY, keyOf("fugue.read", { slug: "a" })])).toBe(without);
    expect(w.fugue.calls).toEqual([]);
  });

  it("given random Pages with Panels that can't be shown and keys that match nothing kept, then each answer is byte-identical to the page without them", async () => {
    const w = await world();
    // A small fixed generator (mulberry32), so a failure repeats.
    let seed = 0xcad0011;
    const rand = (n: number): number => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) % n;
    };
    const shown = [own, PROFILE, LATEST, post("a"), post("b"), panel("site.chat")];
    const hidden = [panel("vault.open"), panel("fugue.page"), post("Bad Slug"), panel("fugue.latest", { x: 1 }), panel("fugue.publish_post"), panel("site.nope")];
    const stray = [keyOf("fugue.read", { slug: "zz" }), "panel-copy:v1:0", "vault.open", ""];
    for (let i = 0; i < 60; i++) {
      const blocks = Array.from({ length: rand(8) }, () => (rand(2) === 0 ? { block: shown[rand(shown.length)], kept: true } : { block: hidden[rand(hidden.length)], kept: false }));
      const fresh = rand(2) === 0 ? [PROFILE_KEY] : [];
      const kept = page(...blocks.filter((b) => b.kept).map((b) => b.block));
      const strays = Array.from({ length: rand(3) }, () => stray[rand(stray.length)]);
      // A key for a kept kind that this page doesn't hold is a stray too.
      if (!blocks.some((b) => b.block === LATEST)) strays.push(LATEST_KEY);
      expect(await readText(w, page(...blocks.map((b) => b.block)), 1_000, [...strays, ...fresh])).toBe(await readText(w, kept, 1_000, fresh));
    }
  });
});

describe("security: the page's size (the RPC limit)", () => {
  const value = (n: number): ReadOutcome => ({ read: { type: "answered", items: 1 }, code: "ok", value: { v: "x".repeat(n) } });
  const size = (n: number) => JSON.stringify({ v: "x".repeat(n) }).length;
  const codes = (list: readonly ReadOutcome[]) => list.map((o) => `${o.read.type}:${o.code}`);

  it("keeps values in the Page's order up to the cap exactly, fails one that doesn't fit, and keeps a later one that does", () => {
    const cap = size(10) + size(20);
    expect(codes(capValues([value(10), value(20)], cap))).toEqual(["answered:ok", "answered:ok"]);
    expect(codes(capValues([value(10), value(20)], cap - 1))).toEqual(["answered:ok", "failed:page_too_large"]);
    expect(codes(capValues([value(10), value(30), value(20)], cap))).toEqual(["answered:ok", "failed:page_too_large", "answered:ok"]);
    expect(capValues([value(30)], 1)[0]?.value).toBeUndefined();
  });

  it("counts a value again for each Panel that shows it, in UTF-8 bytes, and never an outcome without one", () => {
    const one = value(10);
    expect(codes(capValues([one, one, one], size(10) * 2))).toEqual(["answered:ok", "answered:ok", "failed:page_too_large"]);
    const euro: ReadOutcome = { ...one, value: { v: "€" } };
    const bytes = new TextEncoder().encode(JSON.stringify(euro.value)).byteLength;
    expect(codes(capValues([euro], bytes))).toEqual(["answered:ok"]);
    expect(codes(capValues([euro], bytes - 1))).toEqual(["failed:page_too_large"]);
    const no: ReadOutcome = { read: { type: "failed" }, code: "deadline" };
    expect(capValues([no], 0)).toEqual([no]);
  });

  it("holds the largest answer one Panel may have, and stays under the RPC limit with the plan", () => {
    expect(MAX_PAGE_ANSWER_BYTES).toBeGreaterThan(MAX_PANEL_ANSWER_BYTES);
    expect(MAX_PAGE_ANSWER_BYTES).toBeLessThan(RPC_LIMIT - 4 * 1024 * 1024);
  });

  it("given Posts that together pass the cap, then those that fit arrive, whole, and the rest are failed", async () => {
    const w = await world();
    const text = `€${"x".repeat(9 * 1024 * 1024)}`;
    w.fugue.answer = () => ok({ about: "a", licence: {}, source: "s", body: { blocks: [], slug: "s", title: text } });
    const { result: a, records } = await logsOf(() => read(w, page(post("a"), post("b"), post("c"), PROFILE), 10_000));
    expect(records.at(-1)).toMatchObject({ outcome: "ok", reason: "page:page-read:page_too_large" });
    expect(ends(a)).toEqual(["answered:ok", "answered:ok", "failed:page_too_large", "answered:ok"]);
    // Compared as a boolean, so a failure doesn't print 9 MiB.
    expect(JSON.stringify(a.panels?.[1]?.value).includes(text)).toBe(true);
    expect(a.panels?.[3]?.value).toEqual(GOOD["tonic.profile"]);
  });

  it("crosses as UTF-8 bytes, because a string with one character past Latin-1 costs two bytes a character over a binding", async () => {
    const binding = (workerEnv as Record<string, unknown>)["TEST_RECORDING_ECHO"] as { call(v: unknown): Promise<string> };
    /** Whether `v` crosses the binding. Awaited directly: an RPC promise handed to expect() leaves a second rejection unhandled. */
    const crosses = async (v: unknown): Promise<string> => {
      try {
        await binding.call(v);
        return "crossed";
      } catch (e) {
        return String(e);
      }
    };
    const chars = 17 * 1024 * 1024;
    expect(await crosses("x".repeat(chars))).toBe("crossed");
    expect(await crosses(`€${"x".repeat(chars)}`)).toContain("limited to 32MiB");
    expect(await crosses(new TextEncoder().encode(`€${"x".repeat(chars)}`))).toBe("crossed");
    const w = await world();
    const answer: unknown = await new PublicChat(createExecutionContext(), w.env as never).readPage(page(PROFILE), 1_000, [], RID);
    expect(answer).toBeInstanceOf(Uint8Array);
  });
});
