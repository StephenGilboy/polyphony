// Copies, their refresh and Resting (OVT-0010, D-384, D-395), in the Workers
// runtime: the real Cache API, Counterpoint's own planPage, copyKey and
// panelOutcome, a fake Cadence that skips the keys it is told to, and a clock
// the test moves.
import { type MotifHealth, type MotifState, type PageBlock, type PanelArgs, type ReadResult, type Registry, type ViewerTier, copyKey, planPage } from "@polyphony/counterpoint";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PagesConfig } from "../../src/domain/compose/config.ts";
import { restingTables } from "../../src/domain/compose/resting.ts";
import { copyStore } from "../../src/shell/pages/copies.ts";
import { copyKeys } from "../../src/shell/pages/outcomes.ts";
import { servePage } from "../../src/shell/pages/serve.ts";
import type { PageLine } from "../../src/shell/pages/visit.ts";
import { KINDS, NOW, own, pageInput } from "../fixtures/compose.ts";

const PAGES: PagesConfig = { pageDeadlineMs: 2_000, readDeadlineMs: 1_000, sourceDeadlineMs: 500, refreshDeadlineMs: 5_000, copyFreshSecs: 60, copyStaleSecs: 3_600, retrySecs: 45 };
const ONLINE: MotifHealth = { state: "Online", reason: "ProbeRecovered", failures: 0, successes: 0, last_change_at: 1, last_probe_at: 1, probe_due: false, digest: "0".repeat(64) };
const REGISTRY: Registry = { version: 1, history: [], motifs: { fugue: ONLINE, tonic: ONLINE } };
const LATEST = { type: "panel", kind: "fugue.latest", args: {} } as const satisfies PageBlock;
const PROFILE = { type: "panel", kind: "tonic.profile", args: {} } as const satisfies PageBlock;
const LINE = "Some parts of this page may be missing right now.";

const keyOf = (b: { kind: string; args: PanelArgs }): string => {
  const k = copyKey(b.kind, b.args, "public");
  if (!k.ok || k.value === null) throw new Error("no key");
  return k.value;
};
const [LATEST_KEY, PROFILE_KEY] = [keyOf(LATEST), keyOf(PROFILE)];

type Got = { readonly read: ReadResult; readonly code: string; readonly value?: unknown };
const answered = (...lines: string[]): Got => ({ read: { type: "answered", items: lines.length }, code: "ok", value: { lines } });
const failed = (code: string): Got => ({ read: { type: "failed" }, code });
type Call = { readonly place: string; readonly deadlineMs: number; readonly kinds: string[]; readonly read: string[] };

const never = () => new Promise<never>(() => undefined);

let worlds = 0;

/** One isolate, data centre and Cadence of a test's own. */
function world(blocks: readonly PageBlock[] = [LATEST]) {
  const environment = `test-${++worlds}`;
  const w = {
    ms: NOW * 1000,
    blocks,
    lockdown: "off" as unknown,
    live: ["fugue", "tonic"],
    state: "Online" as MotifState,
    tier: "public" as ViewerTier,
    place: "home" as "home" | "path",
    /** What a read of each kind gets, given the deadline: a page's own, or a refresh's. */
    reads: { "fugue.latest": () => answered("post one"), "tonic.profile": () => answered("a role") } as Record<string, (refresh: boolean) => Got>,
    /** Replaces Cadence whole when set. */
    cadence: null as null | ((refresh: boolean) => Promise<unknown>),
    calls: [] as Call[],
    logged: [] as { outcome: string; line: PageLine }[],
    tables: restingTables(PAGES),
    /** The Resting table of this page's place. */
    get resting() {
      return w.tables[w.place];
    },
    store: copyStore(environment, "https://site.example", PAGES.copyStaleSecs),
    copies: async () => Object.fromEntries([...(await w.store.find([LATEST_KEY, PROFILE_KEY], 1_000))].map(([k, c]) => [k === LATEST_KEY ? "latest" : "profile", c])),
    pass: (secs: number) => void (w.ms += secs * 1000),
    async readPage(text: string, deadlineMs: number, skip: readonly string[]) {
      const refresh = deadlineMs === PAGES.refreshDeadlineMs;
      const { place, blocks } = JSON.parse(text) as { place: string; blocks: PageBlock[] };
      const call: Call = { place, deadlineMs, kinds: blocks.flatMap((b) => (b.type === "panel" ? [b.kind] : [])), read: [] };
      w.calls.push(call);
      if (w.cadence !== null) return (await w.cadence(refresh)) as Uint8Array;
      const bytes = (v: unknown) => new TextEncoder().encode(JSON.stringify(v));
      if (w.lockdown !== "off") return bytes({ lockdown: w.lockdown });
      const r = planPage("public", text, w.live, REGISTRY);
      if (!r.ok) throw new Error(r.error.type);
      const panels = (r.value.type === "page" ? r.value.items : []).flatMap((i) => {
        if (i.type !== "panel" || !i.read) return [];
        const key = keyOf(i);
        if (skip.includes(key)) return [{ section: i.section, key, read: { type: "not_read" }, code: "fresh_copy" }];
        call.read.push(i.kind);
        return [{ section: i.section, key, ...(w.reads[i.kind] as (refresh: boolean) => Got)(refresh) }];
      });
      return bytes({ lockdown: "off", plan: r.value, motifs: { fugue: w.state, tonic: w.state }, panels });
    },
    /** Serves the page; its work after the response is done too, unless `leave`. */
    async ask(leave = false) {
      const work: Promise<unknown>[] = [];
      const page = await servePage(
        w,
        { input: pageInput({ place: w.place, kinds: KINDS, tier: w.tier, own: w.blocks.filter((b) => b.type === "own").map((_b, i) => own("motif", `o${i}`)) }), blocksText: JSON.stringify({ place: w.place, blocks: w.blocks }), pages: PAGES, environment, origin: "https://site.example", format: "markdown", hsts: true, startedMs: w.ms },
        (outcome, line) => w.logged.push({ outcome, line }),
        { waitUntil: (p) => work.push(p), now: () => w.ms, resting: w.tables },
      );
      const done = Promise.all(work);
      if (!leave) await done;
      return { body: page?.body ?? "", cache: page?.headers["cache-control"], work: done, worked: work.length };
    },
    /** The kinds read by the calls since the last look, a refresh's marked. */
    reads_made: () => w.calls.splice(0).map((c) => `${c.deadlineMs === PAGES.refreshDeadlineMs ? "refresh " : ""}${c.read.join("+") || "nothing"}`),
  };
  return w;
}

afterEach(() => (vi.useRealTimers(), void vi.restoreAllMocks()));

describe("given a Panel with no Copy", () => {
  it("then its good answer is stored after the response, with when it was made", async () => {
    const w = world();
    const p = await w.ask();
    expect(p.body).toContain("post one");
    expect(p.body).not.toContain("As of");
    expect(await w.copies()).toEqual({ latest: { madeAt: NOW, value: { lines: ["post one"] } } });
  });

  it("then a Panel written twice is read, stored and refreshed once", async () => {
    const w = world([LATEST, LATEST]);
    w.reads["fugue.latest"] = (refresh) => (refresh ? answered("slow post") : failed("deadline"));
    await w.ask();
    expect(w.calls.map((c) => c.kinds)).toEqual([["fugue.latest", "fugue.latest"], ["fugue.latest"]]);
  });

  // Cadence counts the home page's reads apart from every other page's, by their place (D-442).
  it.each(["home", "path"] as const)("security: then a late Panel's refresh is asked for from the page's own place, %s", async (place) => {
    const w = world();
    w.place = place;
    w.reads["fugue.latest"] = (refresh) => (refresh ? answered("slow post") : failed("deadline"));
    await w.ask();
    expect(w.calls.map((c) => c.place)).toEqual([place, place]);
    expect(await w.copies()).toMatchObject({ latest: { value: { lines: ["slow post"] } } });
  });

  it.each(["transport", "motif_unavailable", "limited", "too_large"])("then a read that failed as %s stores nothing, isn't refreshed, and rests", async (code) => {
    const w = world();
    w.reads["fugue.latest"] = () => failed(code);
    const p = await w.ask();
    expect(p.body).toContain("Latest can't load right now.");
    await w.ask();
    expect(w.reads_made()).toEqual(["fugue.latest", "nothing"]);
    expect(w.logged.map((l) => l.line.reason)).toEqual([code, "resting"]);
    expect(await w.copies()).toEqual({});
  });

  it("then an answer in the wrong shape is a failure too", async () => {
    const w = world();
    w.reads["fugue.latest"] = () => ({ ...answered("x"), value: { posts: [] } });
    await w.ask();
    expect(await w.copies()).toEqual({});
    expect(w.resting.rests(LATEST_KEY, w.ms)).toBe(true);
  });

  it.each(["deadline", "over_ceiling", "page_too_large"])("then a read that failed as %s is refreshed once, and fills the Copy", async (code) => {
    const w = world();
    w.reads["fugue.latest"] = (refresh) => (refresh ? answered("slow post") : failed(code));
    expect((await w.ask()).body).toContain("Latest can't load right now.");
    expect(w.reads_made()).toEqual(["fugue.latest", "refresh fugue.latest"]);
    const next = await w.ask();
    expect(next.body).toContain("slow post");
    expect(next.cache).toBe("public, max-age=0, must-revalidate");
    expect(w.reads_made()).toEqual(["nothing"]);
  });
});

describe("given a Copy", () => {
  it("then while fresh it shows with no 'as of', and nothing reads or refreshes it", async () => {
    const w = world();
    await w.ask();
    w.calls.length = 0;
    w.reads["fugue.latest"] = () => answered("post two");
    w.pass(60);
    const p = await w.ask();
    expect(p.body).toContain("post one");
    expect(p.body).not.toContain("As of");
    expect(p.worked).toBe(0);
    expect(w.reads_made()).toEqual(["nothing"]);
  });

  it("then past the fresh time its Motif is asked first, and only the new answer shows (D-402)", async () => {
    const w = world();
    await w.ask();
    w.calls.length = 0;
    w.reads["fugue.latest"] = () => answered("post two");
    w.pass(61);
    const p = await w.ask();
    expect(p.body).toContain("post two");
    expect(p.body).not.toMatch(/As of|post one/);
    expect(w.reads_made()).toEqual(["fugue.latest"]);
    expect(await w.copies()).toEqual({ latest: { madeAt: NOW + 61, value: { lines: ["post two"] } } });
  });

  it.each(["transport", "limited", "deadline"])("then past the fresh time it shows, marked 'as of', when Cadence says the read failed as %s", async (code) => {
    const w = world();
    await w.ask();
    w.calls.length = 0;
    w.reads["fugue.latest"] = (refresh) => (refresh ? answered("post two") : failed(code));
    w.pass(61);
    const p = await w.ask();
    expect(p.body).toMatch(/As of .*post one/s);
    expect(p.cache).toBe("public, max-age=0, must-revalidate");
    // Only a late read is made once more, after the response.
    expect(w.reads_made()).toEqual(code === "deadline" ? ["fugue.latest", "refresh fugue.latest"] : ["fugue.latest"]);
    expect(await w.copies()).toEqual({ latest: code === "deadline" ? { madeAt: NOW + 61, value: { lines: ["post two"] } } : { madeAt: NOW, value: { lines: ["post one"] } } });
  });

  it("then past the fresh time only its own Panel is asked for: one still fresh is not", async () => {
    const w = world([LATEST, PROFILE]);
    await w.store.put(LATEST_KEY, { madeAt: NOW - 61, value: { lines: ["old post"] } });
    await w.store.put(PROFILE_KEY, { madeAt: NOW - 60, value: { lines: ["kept role"] } });
    const p = await w.ask();
    expect(p.body).toMatch(/post one.*kept role/s);
    expect(w.reads_made()).toEqual(["fugue.latest"]);
  });

  it("then past the stale limit it isn't one: its Panel is read", async () => {
    const w = world();
    await w.ask();
    w.reads["fugue.latest"] = () => failed("transport");
    w.calls.length = 0;
    w.pass(3_601);
    expect((await w.ask()).body).toContain("Latest can't load right now.");
    expect(w.reads_made()).toEqual(["fugue.latest"]);
  });

  it("then a failed read changes nothing, and the Copy shows while its key rests", async () => {
    const w = world();
    await w.ask();
    w.reads["fugue.latest"] = () => failed("transport");
    w.pass(100);
    await w.ask();
    w.calls.length = 0;
    w.pass(44);
    expect((await w.ask()).body).toMatch(/As of .*post one/s);
    expect(w.reads_made()).toEqual(["nothing"]);
    w.pass(1);
    expect((await w.ask()).body).toMatch(/As of .*post one/s);
    expect(w.reads_made()).toEqual(["fugue.latest"]);
    expect(await w.copies()).toMatchObject({ latest: { madeAt: NOW } });
  });

  it.each<[string, Got]>([
    ["withdrawn", { read: { type: "refused" }, code: "not_found" }],
    ["refused by its Motif", { read: { type: "opaque" }, code: "opaque" }],
  ])("then a read that finds it %s removes it, and the visitor who asked doesn't see it", async (_, got) => {
    const w = world();
    await w.ask();
    w.reads["fugue.latest"] = () => got;
    w.pass(100);
    expect((await w.ask()).body).not.toContain("post one");
    expect(await w.copies()).toEqual({});
    expect(w.resting.rests(LATEST_KEY, w.ms)).toBe(false);
  });

  it("then an empty one leaves no heading and no gap", async () => {
    const w = world([PROFILE, LATEST]);
    w.reads["fugue.latest"] = () => answered();
    const first = await w.ask();
    w.pass(10);
    const second = await w.ask();
    expect(second.body).toBe(first.body);
    expect(second.body).not.toContain("Latest");
    expect(w.reads_made()).toEqual(["tonic.profile+fugue.latest", "nothing"]);
  });
});

describe.each([["fresh", 0], ["stale", 100]])("security: given the Owner's stop switches and a %s Copy", (_age, secs) => {
  it.each<[string, (w: ReturnType<typeof world>) => void, string]>([
    ["Lockdown on", (w) => (w.lockdown = "on"), "Paused by the owner"],
    ["Lockdown unknown", (w) => (w.lockdown = "unknown"), LINE],
    ["Cadence failing", (w) => (w.cadence = () => Promise.reject(new Error("down"))), LINE],
    ["Cadence silent", (w) => (w.cadence = never), LINE],
    ["Cadence unable to plan", (w) => (w.cadence = () => Promise.resolve(new TextEncoder().encode('{"lockdown":"off","problem":"unavailable"}'))), LINE],
    ["the Motif Disabled", (w) => (w.state = "Disabled"), "Latest can't load right now."],
  ])("then with %s no Copy shows, and it shows again after", async (_, stop, says) => {
    const w = world();
    await w.ask();
    const before = await w.copies();
    w.pass(secs);
    // A read that fails would let a stale Copy show, were the page not stopped.
    if (secs > 0) w.reads["fugue.latest"] = () => failed("transport");
    stop(w);
    const p = await w.ask();
    expect(p.body).toContain(says);
    expect(p.body).not.toContain("post one");
    expect(p.cache).toBe("no-store");
    expect(await w.copies()).toEqual(before);
    Object.assign(w, { lockdown: "off", state: "Online", cadence: null });
    expect((await w.ask()).body).toContain("post one");
  });

  it("then a refresh under Lockdown stores nothing, though the page came before it", async () => {
    const w = world();
    await w.ask();
    w.pass(100);
    w.cadence = (refresh) => Promise.resolve(new TextEncoder().encode(refresh ? '{"lockdown":"on"}' : ""));
    const real = w.cadence;
    w.cadence = null;
    w.reads["fugue.latest"] = () => failed("deadline");
    const read = w.readPage;
    w.readPage = async (text, ms, skip) => {
      if (ms === PAGES.refreshDeadlineMs) w.cadence = real;
      return read(text, ms, skip);
    };
    await w.ask();
    expect(await w.copies()).toMatchObject({ latest: { madeAt: NOW } });
    expect(w.resting.rests(LATEST_KEY, w.ms)).toBe(true);
  });
});

describe("given reads that end out of order (D-402)", () => {
  /** Serves a page whose read is asked for now and answered `secs` later with `got`. */
  const slow = async (w: ReturnType<typeof world>, secs: number, got: Got, meanwhile: () => Promise<unknown> = async () => undefined) => {
    const read = w.readPage;
    w.readPage = async (text, ms, skip) => {
      w.readPage = read;
      w.reads["fugue.latest"] = () => got;
      const answer = await read(text, ms, skip);
      w.pass(secs);
      await meanwhile();
      return answer;
    };
    await w.ask();
  };

  it("then a Copy is dated from when its read was asked for", async () => {
    const w = world();
    await slow(w, 7, answered("slow post"));
    expect(await w.copies()).toMatchObject({ latest: { madeAt: NOW } });
  });

  it("then a refresh's is dated from when the refresh was asked for", async () => {
    const w = world();
    const read = w.readPage;
    w.reads["fugue.latest"] = (refresh) => (refresh ? answered("slow post") : failed("deadline"));
    w.readPage = async (text, ms, skip) => {
      const answer = await read(text, ms, skip);
      w.pass(3);
      return answer;
    };
    await w.ask();
    expect(await w.copies()).toMatchObject({ latest: { madeAt: NOW + 3 } });
  });

  it("then an older answer never replaces a newer one's Copy", async () => {
    const w = world();
    await slow(w, 7, answered("before the edit"), () => w.store.put(LATEST_KEY, { madeAt: NOW + 2, value: { lines: ["after the edit"] } }));
    expect(await w.copies()).toEqual({ latest: { madeAt: NOW + 2, value: { lines: ["after the edit"] } } });
  });

  it.each([
    ["asked for in the same second", NOW],
    ["dated ahead, which is no Copy", NOW + 1_000],
  ])("then one %s is replaced", async (_, madeAt) => {
    const w = world();
    await slow(w, 7, answered("the answer"), () => w.store.put(LATEST_KEY, { madeAt, value: { lines: ["kept"] } }));
    expect(await w.copies()).toEqual({ latest: { madeAt: NOW, value: { lines: ["the answer"] } } });
  });
});

describe("security: given what may and may not be a Copy", () => {
  it.each<[string, unknown]>([
    ["text that isn't JSON", "{"],
    ["no value", JSON.stringify({ made_at: NOW })],
    ["no time", JSON.stringify({ value: { lines: ["planted"] } })],
    ["an odd time", JSON.stringify({ made_at: "now", value: { lines: ["planted"] } })],
    ["a time in the future", JSON.stringify({ made_at: NOW + 1, value: { lines: ["planted"] } })],
    ["another shape", JSON.stringify({ made_at: NOW, value: { posts: ["planted"] } })],
  ])("then an entry with %s is no Copy: its Panel is read", async (_, entry) => {
    const w = world();
    const cache = await caches.open(`overture-copies-v1-test-${worlds}`);
    await cache.put(`https://site.example/copies/v1/${encodeURIComponent(LATEST_KEY)}`, new Response(entry as string, { headers: { "cache-control": "public, max-age=60" } }));
    const p = await w.ask();
    expect(p.body).toContain("post one");
    expect(w.reads_made()).toEqual(["fugue.latest"]);
  });

  it("then an entry that is no Copy goes too when the Motif says no", async () => {
    const w = world();
    await w.store.put(LATEST_KEY, { madeAt: NOW - 3_601, value: { lines: ["withdrawn"] } });
    w.reads["fugue.latest"] = () => ({ read: { type: "refused" }, code: "not_found" });
    await w.ask();
    expect(await w.copies()).toEqual({});
  });

  it("then no more keys are made than a Page has Blocks, and none from Blocks nobody can read", () => {
    const posts = Array.from({ length: 300 }, (_, i) => ({ type: "panel", kind: "fugue.read", args: { slug: `post-${i}` } }));
    expect(copyKeys(JSON.stringify({ place: "home", blocks: posts }), "public").size).toBe(200);
    for (const text of ["{", "null", "[]", '{"blocks":7}', '{"blocks":[null,7,{"type":"panel"},{"type":"panel","kind":"fugue.latest"}]}']) expect(copyKeys(text, "public").size, text).toBe(0);
  });

  it("then a page for another tier finds, stores, removes and refreshes none", async () => {
    const w = world();
    await w.ask();
    const before = await w.copies();
    w.tier = "owner";
    w.reads["fugue.latest"] = () => answered("the owner's post");
    const p = await w.ask();
    expect(p.body).toContain("the owner's post");
    for (const got of [failed("deadline"), { read: { type: "refused" }, code: "not_found" } as Got]) {
      w.reads["fugue.latest"] = () => got;
      const q = await w.ask();
      expect(q.body).not.toContain("post one");
      expect(q.worked).toBe(0);
    }
    expect(await w.copies()).toEqual(before);
  });

  it("then a Copy planted for a Panel the plan dropped never shows, and is left alone", async () => {
    const w = world([PROFILE, LATEST]);
    await w.store.put(LATEST_KEY, { madeAt: NOW - 100, value: { lines: ["planted"] } });
    w.live = ["tonic"];
    const p = await w.ask();
    expect(p.body).not.toMatch(/planted|Latest/);
    expect(w.reads_made()).toEqual(["tonic.profile"]);
    expect(await w.copies()).toMatchObject({ latest: { madeAt: NOW - 100 } });
  });

  it("then hidden Panels change nothing: not the page, its log, its reads or its Copies, fresh, stale or resting", async () => {
    const hidden: readonly PageBlock[] = [{ type: "panel", kind: "secret.thing", args: {} }, { type: "panel", kind: "fugue.page", args: { slot: "home" } }, { type: "panel", kind: "fugue.latest", args: { limit: 3 } }];
    const story = async (blocks: readonly PageBlock[]) => {
      const w = world(blocks);
      const seen: unknown[] = [];
      w.reads["tonic.profile"] = () => failed("transport");
      for (const secs of [0, 10, 80, 10, 4_000]) {
        w.pass(secs);
        const p = await w.ask();
        seen.push(p.body, p.cache, p.worked, w.reads_made(), await w.copies());
      }
      return [seen, w.logged.map(({ outcome, line }) => [outcome, line.reason, line.status])];
    };
    expect(await story([hidden[0] as PageBlock, { type: "own" }, LATEST, hidden[1] as PageBlock, PROFILE, hidden[2] as PageBlock])).toEqual(await story([{ type: "own" }, LATEST, PROFILE]));
  });
});

describe("security: given a flood while a Motif is down", () => {
  it("then first visitors each read, one refresh goes out, and nobody reads again until the retry time", async () => {
    const w = world();
    w.reads["fugue.latest"] = () => failed("deadline");
    // All five have asked before any is answered.
    const read = w.readPage;
    let together: () => void = () => undefined;
    const five = new Promise<void>((r) => (together = r));
    w.readPage = async (text, ms, skip) => {
      const got = await read(text, ms, skip);
      if (w.calls.length === 5) together();
      await five;
      return got;
    };
    await Promise.all(Array.from({ length: 5 }, () => w.ask()));
    w.readPage = read;
    expect(w.reads_made().sort()).toEqual([...Array(5).fill("fugue.latest"), "refresh fugue.latest"]);
    w.pass(44);
    await Promise.all(Array.from({ length: 5 }, () => w.ask()));
    expect(w.reads_made()).toEqual(Array(5).fill("nothing"));
    w.pass(1);
    await Promise.all(Array.from({ length: 5 }, () => w.ask()));
    expect(w.reads_made().sort()).toEqual(["fugue.latest", ...Array(4).fill("nothing"), "refresh fugue.latest"]);
  });

  it("then once the rest is over one request reads, and the others see it resting though it isn't answered yet", async () => {
    const w = world();
    w.reads["fugue.latest"] = () => failed("transport");
    await w.ask();
    w.calls.length = 0;
    w.pass(45);
    const read = w.readPage;
    let all: () => void = () => undefined;
    const five = new Promise<void>((r) => (all = r));
    w.readPage = async (text, ms, skip) => {
      const got = await read(text, ms, skip);
      if (w.calls.length === 5) all();
      await five;
      return got;
    };
    await Promise.all(Array.from({ length: 5 }, () => w.ask()));
    expect(w.reads_made().sort()).toEqual(["fugue.latest", ...Array(4).fill("nothing")]);
    // Its failure rests from now, not until its hold would have ended.
    expect([w.resting.rests(LATEST_KEY, w.ms + 44_999), w.resting.rests(LATEST_KEY, w.ms + 45_000)]).toEqual([true, false]);
  });

  it("then a second first visitor's failure during a refresh neither shortens the rest nor starts another", async () => {
    const w = world();
    w.reads["fugue.latest"] = () => failed("deadline");
    // Both ask before either is answered; the second is answered while the first's refresh runs.
    const answer: (() => void)[] = [];
    let both: () => void = () => undefined;
    const asked = new Promise<void>((r) => (both = r));
    const read = w.readPage;
    w.readPage = async (text, ms, skip) => {
      const got = await read(text, ms, skip);
      if (ms === PAGES.refreshDeadlineMs) return never();
      const mine = new Promise<void>((r) => answer.push(r));
      if (answer.length === 2) both();
      await mine;
      return got;
    };
    const visits = [w.ask(true), w.ask(true)] as const;
    await asked;
    answer[0]?.();
    await Promise.race(visits);
    w.pass(1);
    answer[1]?.();
    expect((await Promise.all(visits)).map((p) => p.worked).sort()).toEqual([0, 1]);
    expect(w.reads_made()).toEqual(["fugue.latest", "fugue.latest", "refresh fugue.latest"]);
    // Held from the first refresh's start for its deadline and the retry time.
    expect([w.resting.rests(LATEST_KEY, (NOW + 49) * 1000), w.resting.rests(LATEST_KEY, (NOW + 50) * 1000)]).toEqual([true, false]);
  });

  it.each<[string, () => Promise<unknown>]>([
    ["throws", () => Promise.reject(new Error("down"))],
    ["comes back without a plan", () => Promise.resolve(new TextEncoder().encode('{"lockdown":"unknown"}'))],
  ])("then a refresh that %s rests the key for the retry time", async (_, how) => {
    const w = world();
    w.reads["fugue.latest"] = () => failed("deadline");
    const read = w.readPage;
    w.readPage = (text, ms, skip) => (ms === PAGES.refreshDeadlineMs ? (how() as Promise<Uint8Array>) : read(text, ms, skip));
    await w.ask();
    expect([w.resting.rests(LATEST_KEY, w.ms + 44_999), w.resting.rests(LATEST_KEY, w.ms + 45_000)]).toEqual([true, false]);
  });

  it("then a request that took a rested key and learned nothing gives it back to the next", async () => {
    for (const learn of [(w: ReturnType<typeof world>) => (w.lockdown = "unknown"), (w: ReturnType<typeof world>) => (w.live = ["tonic"])]) {
      const w = world([PROFILE, LATEST]);
      w.reads["fugue.latest"] = () => failed("transport");
      await w.ask();
      w.pass(45);
      learn(w);
      await w.ask();
      Object.assign(w, { lockdown: "off", live: ["fugue", "tonic"] });
      w.calls.length = 0;
      w.reads["fugue.latest"] = () => answered("back");
      expect((await w.ask()).body).toContain("back");
    }
  });
});

describe("given the Cache API itself in trouble", () => {
  it("then a lookup that never ends counts as no Copy, inside the page's deadline", async () => {
    const w = world();
    vi.spyOn(caches, "open").mockImplementation(never);
    // Timers that run by hand: what counts is the time given, not how fast this machine is.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    const from = Date.now();
    const asked = w.ask(true).then(({ body }) => ({ body, tookMs: Date.now() - from }));
    await vi.runAllTimersAsync();
    const { body, tookMs } = await asked;
    expect(body).toContain("post one");
    expect(tookMs).toBeLessThan(PAGES.pageDeadlineMs);
  });

  it("then a lookup or a store that fails still leaves a whole page, and the log says a store failed and nothing more", async () => {
    const w = world();
    vi.spyOn(caches, "open").mockImplementation(() => Promise.reject(new Error("post one couldn't be kept")));
    expect((await w.ask()).body).toContain("post one");
    expect(w.logged.map((l) => [l.outcome, l.line.reason])).toEqual([["page_ok", null], ["page_copy_failed", "store"]]);
    expect(JSON.stringify(w.logged)).not.toMatch(/post one|panel-copy/);
  });
});

describe("given what OVT-0010's review asked to pin (OVT-0011)", () => {
  it("then a refresh asks only for the keys it holds", async () => {
    const w = world([LATEST, PROFILE]);
    w.reads["fugue.latest"] = (refresh) => (refresh ? answered("slow post") : failed("deadline"));
    await w.ask();
    expect(w.calls.map((c) => c.kinds)).toEqual([["fugue.latest", "tonic.profile"], ["fugue.latest"]]);
  });

  it("then a removal that fails is one line in the log, naming nothing", async () => {
    const w = world();
    w.reads["fugue.latest"] = () => ({ read: { type: "refused" }, code: "not_found" });
    const open = caches.open.bind(caches);
    vi.spyOn(caches, "open").mockImplementation(async (name) => {
      const cache = await open(name);
      return { match: cache.match.bind(cache), delete: () => Promise.reject(new Error("no")) } as unknown as Cache;
    });
    await w.ask();
    expect(w.logged.map((l) => [l.outcome, l.line.reason])).toEqual([["page_ok", null], ["page_copy_failed", "remove"]]);
    expect(JSON.stringify(w.logged)).not.toContain(LATEST_KEY);
  });

  it("then an isolate's requests for one place share a Resting table", async () => {
    const skipped: unknown[] = [];
    const down = {
      readPage: (text: string, _ms: number, skip: readonly string[]) => {
        skipped.push(skip);
        const r = planPage("public", text, ["fugue"], REGISTRY);
        return Promise.resolve(new TextEncoder().encode(JSON.stringify({ lockdown: "off", plan: r.ok && r.value, motifs: { fugue: "Online" }, panels: [{ section: 1, key: LATEST_KEY, ...failed("transport") }] })));
      },
    };
    for (let i = 0; i < 2; i++) await servePage(down, { input: pageInput({ kinds: KINDS }), blocksText: JSON.stringify({ place: "home", blocks: [LATEST] }), pages: PAGES, environment: "test-shared", origin: "https://site.example", format: "markdown", hsts: true, startedMs: Date.now() }, () => undefined);
    expect(skipped).toEqual([[], [LATEST_KEY]]);
  });
});

describe("given a refresh that never ends", () => {
  it("then Overture stops waiting just after its deadline, and the key rests", async () => {
    const w = world();
    const times: number[] = [];
    const real = globalThis.setTimeout;
    vi.spyOn(globalThis, "setTimeout").mockImplementation(((f: () => void, ms: number) => (times.push(ms), real(f, ms >= PAGES.refreshDeadlineMs ? 5 : ms))) as typeof setTimeout);
    w.reads["fugue.latest"] = () => failed("deadline");
    const read = w.readPage;
    w.readPage = (text, ms, skip) => (ms === PAGES.refreshDeadlineMs ? never() : read(text, ms, skip));
    await w.ask();
    expect(times.at(-1)).toBe(PAGES.refreshDeadlineMs + 1_000);
    expect(w.resting.rests(LATEST_KEY, w.ms + 44_999)).toBe(true);
    expect(w.resting.rests(LATEST_KEY, w.ms + 45_000)).toBe(false);
  });
});
